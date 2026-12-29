import { ChatHistory } from "./ChatHistory";
import { quotedText, resolveQuotes } from "./agent-quote";
import { jumpToQuote, ReplyAction, ReplyPreview, ReplyQuote, type ReplyTarget } from "./MessageReply";
import { useConversationPages } from "./FriendsAccount";
import { TurnTools, type TurnReactionCommand, type TurnReactions } from "./MessageReactions";
import { MessageActions, ForwardDraft, turnRows } from "./MessageActions";
import { CopyMessageButton } from "./ChatMessage";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { activeLocale, intlTag, t, type MessageId } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { AppWindow, Download, Laptop, Link2, Terminal } from "lucide-react";
import { ShareField } from "./FriendShare";
import { RichText } from "./Markdown";
import { ChatComposer } from "./ChatComposer";
import { ChatSendButton } from "./ChatMessage";
import { submitComposerOnEnter } from "./ComposerEmojiButton";
import { RequestError } from "./api";
import { webSessionChanged } from "./web-agent-api";
import { pairedRunnerAction, pairedRunnerSummary, readPairedRunnerCatalog, runnerIdPattern, runnerTaskHref, type PairedRunner, type RunnerTurnStatus } from "./paired-runner-api";

type Turn = TurnReactions & {
  id: string;
  outgoingClientId?: string;
  text: string;
  reply: string | null;
  createdAt: string;
  finishedAt: string | null;
  status: RunnerTurnStatus;
  reason: string | null;
};
type Chat = { runner: PairedRunner; turns: Turn[]; nextBefore: string | null; historyLoaded?: boolean; locatedTurn?: Turn | null };
type Pair = { code: string; expiresAt: string };
type PendingSend = { clientId: string; text: string; jobId?: string; detached?: true; abandoned?: true };
type Draft = { text: string; pending: PendingSend | null };

const failureIds: Record<string, MessageId> = {
  model_unavailable: "runner.failure.modelUnavailable",
  execution_timeout: "runner.failure.executionTimeout", runner_stopped: "runner.failure.runnerStopped",
  queue_timeout: "runner.failure.queueTimeout", lease_expired: "runner.failure.leaseExpired",
  stop_unconfirmed: "runner.failure.stopUnconfirmed", runner_revoked: "runner.failure.runnerRevoked",
};
const turnStatusIds = { queued: "runner.turn.queued", running: "runner.turn.running", cancelling: "runner.turn.cancelling", cancelled: "runner.turn.cancelled" } as const;
const statusNoteIds: Partial<Record<PairedRunner["status"], MessageId>> = {
  waiting: "runner.note.waiting",
  offline: "runner.note.offline",
  stopped: "runner.note.stopped",
  configuration_changed: "runner.note.configurationChanged",
  stop_unconfirmed: "runner.note.stopUnconfirmed",
  revoked: "runner.note.revoked",
};
const statusNote = (runner: PairedRunner) => {
  const id = runner.ready ? undefined : statusNoteIds[runner.status];
  return id ? t(id) : undefined;
};
const archivePath = "/downloads/pile-in-runner";
const platforms = [
  { id: "darwin", label: "macOS", detailId: "", Icon: Laptop },
  { id: "wsl2", label: "Windows", detailId: "runner.platform.wsl2Detail", Icon: AppWindow },
  { id: "linux", label: "Linux", detailId: "", Icon: Terminal },
] as const;
const message = (error: unknown) => error instanceof RequestError ? error.message : t("runner.error.connect");
const shellArgument = (value: string) => "'" + value.replace(/'/g, "'\\''") + "'";
function readChat(actorCode: string | undefined, runnerId: string, signal?: AbortSignal,
  { before, task, pending }: { before?: string; task?: string; pending?: PendingSend | null } = {}) {
  const lookup = task ? { jobId: task, limit: 1 } : actorCode && pending ? { clientId: pending.clientId, jobId: pending.jobId } : {};
  return pairedRunnerAction<Chat>(actorCode, "chat", { runnerId, limit: 30, before, ...lookup }, signal);
}

// Only the normal latest page belongs in the conversation cache. A receipt may
// have been requested by another tab or point outside the loaded history.
const cachePage = ({ runner, turns, nextBefore }: Chat): Chat => ({ runner, turns, nextBefore });
const matchesReceipt = (turn: Turn, pending: PendingSend) => turn.text === pending.text.trim()
  && (!pending.jobId || turn.id === pending.jobId)
  && (turn.outgoingClientId ? turn.outgoingClientId === pending.clientId : turn.id === pending.jobId);

function TurnStatus({ turn }: { turn: Turn }) {
  if (turn.status === "failed") return <small>{t(failureIds[turn.reason || ""] ?? "runner.failure.fallback")}</small>;
  return turn.status === "completed" ? null : <small>{t(turnStatusIds[turn.status])}</small>;
}

const draftKey = (account: string, runnerId: string) => `agentroom.runner-draft.${account}.${runnerId}`;
const defaultDraft: Draft = { text: "", pending: null };

function storedDraft(account: string | undefined, runnerId: string): Draft {
  if (!account) return defaultDraft;
  try {
    const value = JSON.parse(sessionStorage.getItem(draftKey(account, runnerId)) || "null");
    if (typeof value?.text !== "string" || value.text.length > 4000) return defaultDraft;
    const pending = value.pending;
    if (!pending || typeof pending.clientId !== "string" || !runnerIdPattern.test(pending.clientId) ||
        typeof pending.text !== "string" || !pending.text.trim() || pending.text.length > 4000) {
      return { text: value.text, pending: null };
    }
    return { text: pending.detached !== true && value.text.trim() === pending.text ? "" : value.text,
      pending: { clientId: pending.clientId, text: pending.text, jobId: typeof pending.jobId === "string" && runnerIdPattern.test(pending.jobId) ? pending.jobId : undefined, detached: true,
        ...(pending.abandoned === true ? { abandoned: true as const } : {}) } };

  } catch { return defaultDraft; }
}

function latestChat(previous: Chat | undefined, next: Chat | undefined) {
  if (!previous?.historyLoaded || previous.runner.id !== next?.runner.id) return next;
  const turns = new Map(previous.turns.map(turn => [turn.id, turn]));
  // Another device can advance past an entire page. Joining disjoint windows
  // would lose the only cursor that can retrieve the intervening turns.
  if (next.nextBefore && !next.turns.some(turn => turns.has(turn.id))) return next;
  if (next.locatedTurn && turns.has(next.locatedTurn.id)) turns.set(next.locatedTurn.id, next.locatedTurn);
  for (const turn of next.turns) turns.set(turn.id, turn);
  return { ...next, turns: [...turns.values()], nextBefore: previous.nextBefore, historyLoaded: true };
}

type PairedRunnerPanelProps = {
  deviceSetup?: boolean;
  initiallySetupOpen?: boolean;
  accountScope?: string;
  conversationId?: string;
  jobId?: string;
  onOpenConversation?: (runnerId: string) => void;
  onSessionChanged?: () => void;
};

export function PairedRunnerPanel(props: PairedRunnerPanelProps) {
  return <RunnerPanel key={JSON.stringify([props.accountScope, props.conversationId, props.jobId])} {...props} />;
}

function RunnerPanel({ deviceSetup, initiallySetupOpen = false, accountScope, conversationId, jobId: task, onOpenConversation, onSessionChanged }: PairedRunnerPanelProps) {
  useI18n();
  const [expanded, setExpanded] = useState(false);
  const unfolded = Boolean(conversationId || deviceSetup) || expanded;
  const [runners, setRunners] = useState<PairedRunner[]>([]);
  const [catalogRead, setCatalogRead] = useState(false);
  const [selected, setSelected] = useState(conversationId || "");
  const pages = useConversationPages(accountScope);
  const [chat, setChat] = useState<Chat | undefined>(() => conversationId && !task ? pages?.peek<Chat>("runner/" + conversationId) : undefined);
  const [verified, setVerified] = useState(false);
  const [setupOpen, setSetupOpen] = useState(initiallySetupOpen);
  const [macHelp, setMacHelp] = useState<"open" | "download">();
  const mac = /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints < 2;
  const mobile = /Android|iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && !mac);
  const setupId = useId();
  const [platform, setPlatform] = useState<PairedRunner["platform"] | "">("");
  const [pair, setPair] = useState<Pair>();
  const [harness, setHarness] = useState<PairedRunner["harness"]>("codex");
  const [initialDraft] = useState(() => conversationId && !task ? storedDraft(accountScope, conversationId) : defaultDraft);
  const composer = useRef<HTMLTextAreaElement>(null);
  const [reply, setReply] = useState<ReplyTarget>();
  const quotes = resolveQuotes(chat?.turns ?? []);
  function target(id: string, text: string) {
    return { id, text, name: id.endsWith("/reply") ? chat?.runner.name ?? "" : t("timeline.sender.you") };
  }
  function replyAction(id: string, text: string) {
    return !chat?.runner.revoked && !awaiting.current && <ReplyAction onReply={() => {
      setReply(target(id, text));
      composer.current?.focus();
    }} />;
  }
  function question(turn: Turn) {
    const quote = quotes.get(turn.id + "/question");
    return <>
      {quote && <ReplyQuote target={target(quote.id, quote.text)} jump={jumpToQuote} />}
      <span>{quote?.body ?? turn.text}</span>
    </>;
  }
  const [draft, setDraft] = useState(initialDraft.text);
  const [pendingSend, setPendingSend] = useState(initialDraft.pending);
  const [recoveredJob, setRecoveredJob] = useState<string>();
  const [taskCopied, setTaskCopied] = useState(false);
  const [taskUnavailable, setTaskUnavailable] = useState(false);
  const [sessionInvalid, setSessionInvalid] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState("");
  const [connectionError, setConnectionError] = useState("");
  const [notice, setNotice] = useState("");
  const awaiting = useRef<PendingSend | null>(initialDraft.pending);
  const drafts = useRef(new Map<string, Draft>());
  const applying = useRef(false);
  const latest = useRef(0);
  const messages = useRef<HTMLDivElement>(null);
  const loadingScroll = useRef<{ head: string; height: number; top: number } | null>(null);
  const headId = chat?.turns[0]?.id;
  const tailId = chat?.turns.at(-1)?.id;
  const tailStatus = chat?.turns.at(-1)?.status;
  const locatedReceipt = verified && pendingSend && chat?.locatedTurn && matchesReceipt(chat.locatedTurn, pendingSend)
    ? chat.locatedTurn : undefined;
  const committed = verified && pendingSend && (locatedReceipt || chat?.turns.some(turn => matchesReceipt(turn, pendingSend)));
  const outgoing = committed || pendingSend?.abandoned ? null : pendingSend;
  const pendingRetry = pendingSend && !pendingSend.abandoned ? pendingSend : null;
  const pairExpired = pair !== undefined && Date.parse(pair.expiresAt) <= Date.now();

  useLayoutEffect(() => {
    const scroll = loadingScroll.current;
    loadingScroll.current = null;
    if (messages.current && scroll && scroll.head === headId) {
      messages.current.scrollTop = scroll.top + messages.current.scrollHeight - scroll.height;
      return;
    }
    if (messages.current) messages.current.scrollTop = messages.current.scrollHeight;
  }, [headId, tailId, tailStatus, outgoing?.clientId]);

  const sessionFailed = useCallback((error: unknown) => {
    if (!webSessionChanged(error)) return;
    latest.current++;
    setSessionInvalid(true);
    if (selected) pages?.forget("runner/" + selected);
    setChat(undefined);
    setRunners([]);
    setPair(undefined);
    onSessionChanged?.();
  }, [onSessionChanged, pages, selected]);

  useEffect(() => {
    if (!unfolded || sessionInvalid || taskUnavailable) return;
    const controller = new AbortController();
    let timeout: number;
    // One chain only: a wake-up while a read is in flight must not start a second chain that keeps polling on its own.
    let inFlight = false;
    const poll = async () => {
      if (inFlight) return;
      inFlight = true;
      const request = ++latest.current;
      try {
        if (document.visibilityState === "hidden") return;
        const [state, current] = await Promise.all([
          conversationId ? undefined : readPairedRunnerCatalog(accountScope, controller.signal),
          selected ? readChat(accountScope, selected, controller.signal, { task, pending: awaiting.current }) : undefined,
        ]);
        if (controller.signal.aborted || request !== latest.current) return;
        if (state) { setRunners(state); setCatalogRead(true); }
        setVerified(!!current);
        if (current && !task) pages?.put("runner/" + current.runner.id, cachePage(current));
        setChat(previous => latestChat(previous, current));
        setConnectionError("");
      } catch (error) {
        if (!controller.signal.aborted && request === latest.current) {
          setVerified(false);
          setChat(undefined);
          if (selected) pages?.forget("runner/" + selected);
          if (task && error instanceof RequestError && error.code === "runner_not_found") setTaskUnavailable(true);
          else setConnectionError(message(error));
          sessionFailed(error);
        }
      } finally {
        inFlight = false;
        // A hidden tab makes no requests, so it stops scheduling them and resumes when it becomes visible again.
        if (!controller.signal.aborted && document.visibilityState !== "hidden") timeout = window.setTimeout(() => void poll(), 4000);
      }
    };
    const wake = () => { if (document.visibilityState !== "hidden") { window.clearTimeout(timeout); void poll(); } };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    void poll();
    return () => {
      controller.abort();
      latest.current++;
      window.clearTimeout(timeout);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
    };
  }, [accountScope, conversationId, pages, selected, sessionFailed, sessionInvalid, task, taskUnavailable, unfolded]);

  async function apply(task: () => Promise<void>) {
    if (applying.current || sessionInvalid) return;
    applying.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try { await task(); }
    catch (error) { setError(message(error)); sessionFailed(error); }
    finally { applying.current = false; setBusy(false); }
  }

  function saveDraft(runnerId: string, text: string, pending: PendingSend | null, requireSaved = false) {
    const value = { text, pending };
    if (accountScope) {
      try {
        const key = draftKey(accountScope, runnerId);
        if (text || pending) sessionStorage.setItem(key, JSON.stringify(value));
        else sessionStorage.removeItem(key);
      } catch {
        if (requireSaved) return false;
      }
    }
    if (text || pending) drafts.current.set(runnerId, value);
    else drafts.current.delete(runnerId);
    return true;
  }

  function selectPending(pending: PendingSend | null) {
    awaiting.current = pending;
    setPendingSend(pending);
  }

  useEffect(() => {
    if (!busy && committed && chat && awaiting.current?.clientId === pendingSend?.clientId) {
      if (locatedReceipt && !chat.turns.some(turn => turn.id === locatedReceipt.id)) setRecoveredJob(locatedReceipt.id);
      saveDraft(chat.runner.id, draft, null);
      selectPending(null);
    }
  });

  function open(runnerId: string) {
    if (onOpenConversation) {
      onOpenConversation(runnerId);
      return;
    }
    if (runnerId === selected) return;
    latest.current++;
    const saved = drafts.current.get(runnerId) || storedDraft(accountScope, runnerId);
    selectPending(saved.pending);
    setRecoveredJob(undefined);
    setTaskCopied(false);
    loadingScroll.current = null;
    setReply(undefined);
    setVerified(false);
    setSelected(runnerId);
    setChat(undefined);
    setDraft(saved.text);
    setConfirm(false);
    setError("");
  }

  async function refresh(runnerId: string) {
    const request = ++latest.current;
    const next = await readChat(accountScope, runnerId, undefined, { pending: awaiting.current });
    if (request !== latest.current) return;
    setRunners(previous => previous.map(runner => runner.id === next.runner.id ? next.runner : runner));
    setVerified(true);
    pages?.put("runner/" + runnerId, cachePage(next));
    setChat(previous => latestChat(previous, next));
  }

  function loadOlder() {
    if (!chat?.nextBefore) return;
    const { runner, nextBefore } = chat;
    void apply(async () => {
      setChat(previous => previous && { ...previous, historyLoaded: true });
      const page = await readChat(accountScope, runner.id, undefined, { before: nextBefore });
      const box = messages.current;
      if (box && page.turns[0]) loadingScroll.current = { head: page.turns[0].id, height: box.scrollHeight, top: box.scrollTop };
      // A concurrent refresh can reset the window while this older page is in flight.
      setChat(previous => previous?.runner.id === runner.id && previous.nextBefore === nextBefore ? {
        ...previous, turns: [...page.turns, ...previous.turns], nextBefore: page.nextBefore,
      } : previous);
    });
  }

  function send() {
    if (!verified || !chat || applying.current || sessionInvalid || committed || awaiting.current?.jobId) return;
    const runnerId = chat.runner.id;
    const retry = awaiting.current && !awaiting.current.abandoned ? awaiting.current : null;
    const text = quotedText(draft, reply);
    if (text.length > 4000) { setError(t("message.selection.tooLong")); return; }
    // An abandoned send keeps its client id, so retyping the same text cannot run the request twice.
    const reused = pendingSend?.abandoned && pendingSend.text === text
      ? { clientId: pendingSend.clientId, text, detached: true as const } : null;
    const input: PendingSend | null = retry ?? reused ?? (text ? {
      clientId: crypto.randomUUID(), text, detached: true,
    } : null);
    if (!input) return;
    if (!retry) {
      if (!saveDraft(runnerId, "", input, true)) {
        setError(t("friends.group.draftSaveFailed"));
        return;
      }
      setReply(undefined);
      selectPending(input);
      setDraft("");
    }
    void apply(async () => {
      const { jobId } = await pairedRunnerAction<{ jobId: string }>(accountScope, "send",
        { runnerId, clientId: input.clientId, text: input.text }).catch(error => {
          // A definite rejection has no delivery receipt. Keep the text editable for the next send.
          if (error instanceof RequestError && ["runner_busy", "runner_offline"].includes(error.code)) {
            const saved = accountScope ? storedDraft(accountScope, runnerId) : drafts.current.get(runnerId);
            if (saved?.pending?.clientId === input.clientId && awaiting.current?.clientId === input.clientId) {
              const restored = [saved.text, input.text].filter(Boolean).join("\n");
              if (saveDraft(runnerId, restored, null, true)) {
                selectPending(null);
                setDraft(restored);
              }
            }
          }
          throw error;
        });
      const saved = accountScope ? storedDraft(accountScope, runnerId) : drafts.current.get(runnerId);
      if (awaiting.current?.clientId === input.clientId && saved?.pending?.clientId === input.clientId) {
        const confirmed = { ...input, jobId };
        saveDraft(runnerId, saved.text, confirmed);
        selectPending(confirmed);
      }
      await refresh(runnerId);
    });
  }

  const note = chat && !(chat.runner.status === "stopped" && chat.turns.at(-1)?.reason === "model_unavailable")
    ? statusNote(chat.runner) : undefined;
  const waiting = chat?.turns.some(turn => ["queued", "running", "cancelling"].includes(turn.status));
  const downloads = <>
    <a className="friends-text" href={archivePath} download data-testid="runner-download">{t("runner.download")}</a>
    <a className="friends-text" href="/downloads/pile-in-runner-checksum" download>SHA-256</a>
  </>;
  const saveReaction = async (command: TurnReactionCommand) => {
    const update = (turn: Turn) => turn.id === command.jobId
      ? { ...turn, [command.part + "Reaction"]: command.emoji ?? undefined } : turn;
    if (!chat || !accountScope) return false;
    try {
      await pairedRunnerAction(accountScope, "react", { runnerId: chat.runner.id, ...command });
      setChat(previous => previous?.runner.id === chat.runner.id ? { ...previous, turns: previous.turns.map(update) } : previous);
      return true;
    } catch (error) {
      setError(message(error));
      sessionFailed(error);
      return false;
    }
  };

  function copyTask(turn: Turn, part: "question" | "reply") {
    return <button type="button" className="im-icon" aria-label={t("runner.task.copy")} title={t("runner.task.copy")}
      data-testid={`runner-copy-task-${turn.id}-${part}`} onClick={async () => {
        try {
          await navigator.clipboard.writeText(location.origin + runnerTaskHref(selected, turn.id));
          setTaskCopied(true);
        } catch { setError(t("message.copy.failed")); }
      }}><Link2 size={15} aria-hidden="true" /></button>;
  }

  useEffect(() => {
    if (!taskCopied) return;
    const timer = window.setTimeout(() => setTaskCopied(false), 4000);
    return () => window.clearTimeout(timer);
  }, [taskCopied]);

  // A task link is read-only and never loads local drafts, offers a resend, or
  // implies that an old turn will be the runner's current execution context.
  if (task) {
    if (taskUnavailable) return <p role="status" data-testid="web-conversation-unavailable">{t("webworkspace.detail.unavailable")}</p>;
    const turn = chat?.locatedTurn?.id === task ? chat.locatedTurn : null;
    return <div className="runner-panel" data-testid="runner-panel">
      <section className="friends-chat runner-conversation" data-testid="runner-task">
        {connectionError && <p role="alert" className="friends-error">{connectionError}</p>}
        {chat && <div className="friends-row">
          <strong>{chat.runner.name}</strong>
          {turn && <time dateTime={turn.createdAt}>{new Date(turn.createdAt).toLocaleString(intlTag(activeLocale()))}</time>}
        </div>}
        {chat && !turn && <p role="status" data-testid="runner-task-missing">{t("runner.task.missing")}</p>}
        {turn && <div className="friends-messages runner-timeline" aria-live="polite" data-testid="runner-messages">
          <div className="friends-message mine"><span>{turn.text}</span></div>
          {turn.reply && <div className="friends-message" data-testid={`runner-reply-${turn.id}`}><RichText text={turn.reply} /></div>}
          <TurnStatus turn={turn} />
        </div>}
        {chat && onOpenConversation && <button type="button" className="friends-button" data-testid="runner-task-latest"
          onClick={() => open(chat.runner.id)}>{t("webchat.jump.latest")}</button>}
      </section>
    </div>;
  }

  const management = !sessionInvalid && !conversationId && <>
      {deviceSetup && <div className="runner-management-bar">
        <div className="web-devices-heading">
          <span className="web-identity"><Laptop size={20} aria-hidden="true" /></span>
          <div><h3>{t(mac ? "runner.mac.title" : "runner.mac.other")}</h3>
            <p>{t(mobile ? "runner.mac.mobile" : mac ? "runner.mac.hint" : "runner.mac.manual")}</p>
          </div>
        </div>
        {!mobile && <div className="friends-actions">
          {mac && <a className="friends-button primary" href="agentroom://connect" data-testid="web-mac-open"
            onClick={() => setMacHelp("open")}>{t("social.entry.openApp")}</a>}
          <a className="friends-button" href="/downloads/pile-in-mac" onClick={() => setMacHelp("download")} target="_blank" rel="noreferrer"
            data-testid="web-mac-download"><Download size={15} aria-hidden="true" />{t("social.entry.downloadMac")} · Apple Silicon</a>
        </div>}
      </div>}
      {macHelp && <p className="friends-muted" role="status" data-testid="web-mac-help">{t(macHelp === "open" ? "runner.mac.help" : "runner.mac.install")}</p>}
      <div className="friends-actions">
        <button className={deviceSetup && (mac || mobile) ? "friends-text" : `friends-button${setupOpen ? "" : " primary"}`} type="button" disabled={busy}
          data-testid="runner-setup-open" aria-expanded={setupOpen} aria-controls={setupOpen ? setupId : undefined} onClick={() => {
            setSetupOpen(!setupOpen);
            setPair(undefined);
            setNotice("");
            setError("");
          }}>
          {!deviceSetup && <Laptop size={15} aria-hidden="true" />} {setupOpen ? t("runner.setup.collapse") : t(deviceSetup ? "runner.mac.advanced" : "runner.setup.add")}
        </button>
        {!deviceSetup && !setupOpen && downloads}
      </div>
      {setupOpen && <div className="runner-setup" id={setupId} data-testid="runner-setup">
        <fieldset className="runner-platforms" disabled={busy} data-testid="runner-platform">
          <legend>{t("runner.setup.platformLegend")}</legend>
          <div className="runner-platform-options">
            {platforms.map(({ id, label, detailId, Icon }) => <label className="runner-platform-option" key={id}>
              <Icon size={19} aria-hidden="true" />
              <span><strong>{label}</strong>{detailId && <small>{t(detailId)}</small>}</span>
              <input type="radio" name={setupId} value={id} checked={platform === id} data-testid={`runner-platform-${id}`}
                onChange={() => {
                  setPlatform(id);
                  setPair(undefined);
                  setNotice("");
                  setError("");
                }} />
            </label>)}
          </div>
        </fieldset>
        {platform && <>
          <section className="runner-setup-step">
            <h3>{t("runner.setup.prepare")}</h3>
            {platform === "wsl2" && <div className="runner-wsl-help" data-testid="runner-wsl-help">
              <p>{t("runner.wsl.checkBefore")}<code>wsl --list --verbose</code>{t("runner.wsl.checkAfter")}<code>{t("runner.wsl.distroCommand")}</code>{t("runner.wsl.distroAfter")}<code>cd ~</code>{t("runner.wsl.homeAfter")}</p>
              <p>{t("runner.wsl.sameDistro")}</p>
              <p>{t("runner.wsl.nativeUnavailable")}</p>
              <a className="friends-text" href="https://learn.microsoft.com/windows/wsl/install" target="_blank" rel="noreferrer">{t("runner.wsl.installLink")}</a>
            </div>}
            <label className="friends-field">{t("runner.setup.harness")}
              <select value={harness} disabled={busy} data-testid="runner-harness" onChange={event => {
                setHarness(event.target.value as PairedRunner["harness"]);
                setPair(undefined);
                setNotice("");
                setError("");
              }}>
                <option value="codex">Codex</option>
                <option value="pi">Pi</option>
              </select>
            </label>
            <ShareField label={platform === "wsl2" ? t("runner.setup.downloadWsl") : t("runner.setup.downloadHost")}
              value={`curl -fSLo pile-in-runner.tar.gz ${shellArgument(location.origin + archivePath)} && tar -xzf pile-in-runner.tar.gz && cd agentroom-runner`}
              testId="runner-install-command" onCopied={setNotice} />
            <div className="friends-actions">{downloads}</div>
            <p className="friends-muted">{t("runner.setup.doctorBefore")}<code>node runner.mjs doctor --harness {harness}</code>{t("runner.setup.doctorAfter")}</p>
          </section>
          <section className="runner-setup-step">
            <h3>{t("runner.setup.pairTitle")}</h3>
            {!pair && <p className="friends-muted">{t("runner.setup.pairHint")}</p>}
            <button className={`friends-button${pair ? "" : " primary"}`} type="button" disabled={busy} data-testid="runner-pair-start"
              onClick={() => void apply(async () => setPair(await pairedRunnerAction<Pair>(accountScope, "start-pair", { platform, harness })))}>
              {pair ? t("runner.setup.pairRegenerate") : t("runner.setup.pairGenerate")}
            </button>
            {pair && <>
              <ShareField label={t("runner.setup.pairCommandLabel")} value={`node runner.mjs pair --origin ${shellArgument(location.origin)} --harness ${harness}`}
                testId="runner-pair-command" onCopied={setNotice} />
              {!pairExpired && <ShareField label={t("runner.setup.pairCodeLabel")} value={pair.code} testId="runner-pair-code" onCopied={setNotice} />}
              <p className="friends-muted">{t("runner.setup.pairRunBefore")}<code>node runner.mjs run</code>{t("runner.setup.pairRunAfter", { status: t("runner.status.ready") })}</p>
              {pairExpired
                ? <small role="status" data-testid="runner-pair-expired">{t("runner.pair.expired")}</small>
                : <small>{t("runner.pair.validBefore")}<time dateTime={pair.expiresAt}>{new Date(pair.expiresAt).toLocaleTimeString(intlTag(activeLocale()))}</time>{t("runner.pair.validAfter")}</small>}
            </>}
          </section>
          {notice && <small role="status">{notice}</small>}
        </>}
      </div>}
      {(!deviceSetup || setupOpen) && catalogRead && runners.length === 0 && <p className="friends-muted" role="status" data-testid="runner-empty">
        {t("runner.empty")}
      </p>}
      {runners.map(runner => <div className="friends-row" key={runner.id}>
        <button className="friends-person" type="button" disabled={busy} aria-pressed={selected === runner.id}
          data-testid={`runner-open-${runner.id}`} onClick={() => open(runner.id)}>
          <strong>{runner.name}</strong><small>{pairedRunnerSummary(runner)}</small>
        </button>
      </div>)}
  </>;
  const content = unfolded && <div className="friends-chat">
    {(error || connectionError) && <div className="friends-error" role="alert" data-testid="runner-error">{error || connectionError}</div>}
    {management}
    {!sessionInvalid && <>
      {chat && <MessageActions scope={JSON.stringify([accountScope, chat.runner.id])} rows={turnRows(chat.turns)}><section className="friends-chat runner-conversation" data-testid="runner-chat">
        <div className="friends-row">
          <span><strong>{chat.runner.name}</strong><small>{pairedRunnerSummary(chat.runner)}</small>
            {chat.runner.lastSeenAt && <small>{t("runner.lastSeen")}<time dateTime={chat.runner.lastSeenAt}>{new Date(chat.runner.lastSeenAt).toLocaleString(intlTag(activeLocale()))}</time></small>}
          </span>
          <ChatHistory key={chat.runner.id} title={chat.runner.name} timeline={messages}
            paging={{ hasMore: Boolean(chat.nextBefore), loading: busy, older: loadOlder }}
            rows={() => chat.turns.flatMap(turn => [
              { id: turn.id + "/question", text: turn.text, name: t("timeline.sender.you"), at: turn.createdAt },
              { id: turn.id + "/reply", text: turn.reply ?? "", name: chat.runner.name, at: turn.finishedAt ?? turn.createdAt },
            ].filter(row => row.text))} />
          {!chat.runner.revoked && !confirm && <button type="button" className="friends-text" disabled={busy} data-testid="runner-ask-revoke" onClick={() => setConfirm(true)}>{t("runner.revoke")}</button>}
          {confirm && <div className="friends-actions">
            <button type="button" className="friends-button" disabled={busy} data-testid="runner-revoke"
              onClick={() => void apply(async () => {
                await pairedRunnerAction(accountScope, "revoke", { runnerId: chat.runner.id });
                selectPending(null);
                setDraft("");
                saveDraft(chat.runner.id, "", null);
                setConfirm(false);
                await refresh(chat.runner.id);
              })}>{t("sharing.revoke.confirm")}</button>
            <button type="button" className="friends-text" disabled={busy} onClick={() => setConfirm(false)}>{t("common.cancel")}</button>
          </div>}
        </div>
        {note && <p className="runner-status-note" role="status" data-testid="runner-status-note" data-status={chat.runner.status}>{note}</p>}
        {taskCopied && <small role="status" data-testid="runner-task-copied">{t("runner.task.copied")}</small>}
        {recoveredJob && !chat.turns.some(turn => turn.id === recoveredJob) &&
          <a className="friends-text" href={runnerTaskHref(chat.runner.id, recoveredJob)} data-testid="runner-recovered-task">{t("runner.task.confirmed")}</a>}
        {chat.nextBefore && <button type="button" className="friends-text" disabled={busy} data-testid="runner-load-older" onClick={loadOlder}>{t("runner.loadOlder")}</button>}
        <div className="friends-messages runner-timeline" aria-live="polite" data-testid="runner-messages" ref={messages}>
          {chat.turns.map(turn => <div key={turn.id} className="friends-chat runner-turn">
            <div className="friends-message mine" data-message-id={turn.id + "/question"} tabIndex={-1}>{question(turn)}
              <TurnTools turn={turn} part="question" save={accountScope && !chat.runner.revoked ? saveReaction : undefined}
                reply={replyAction(turn.id + "/question", quotes.get(turn.id + "/question")?.body ?? turn.text)}>
                {copyTask(turn, "question")}
                <CopyMessageButton messageId={turn.id + "/question"} text={turn.text} onError={setError} />
              </TurnTools>
            </div>
            {turn.reply && <div className="friends-message" data-message-id={turn.id + "/reply"} tabIndex={-1} data-testid={`runner-reply-${turn.id}`}><RichText text={turn.reply} />
              <TurnTools turn={turn} part="reply" save={accountScope && !chat.runner.revoked ? saveReaction : undefined}
                reply={replyAction(turn.id + "/reply", turn.reply)}>
                {copyTask(turn, "reply")}
                <CopyMessageButton messageId={turn.id + "/reply"} text={turn.reply} onError={setError} />
              </TurnTools>
            </div>}
            <TurnStatus turn={turn} />
          </div>)}
          {outgoing && !chat.runner.revoked && <div className="friends-message mine" data-testid="runner-pending-message">
            <span>{outgoing.text}</span>
            {!busy && !outgoing.jobId && <small role="status">{t("card.pending.unconfirmed")}</small>}
            {!busy && !outgoing.jobId && <button className="friends-text" type="button" data-testid="runner-pending-discard" onClick={() => {
              // The runner may already have received this message, so its client id stays stored for an identical retry.
              saveDraft(chat.runner.id, draft, { ...outgoing, abandoned: true });
              selectPending({ ...outgoing, abandoned: true });
            }}>{t("card.pending.discard")}</button>}
          </div>}
          {pendingSend?.abandoned && !committed && <div className="friends-message mine runner-abandoned-message" data-testid="runner-abandoned-message">
            <span>{pendingSend.text}</span>
            <small role="status">{t("card.pending.abandonedNotice")}</small>
          </div>}
        </div>
        {pendingSend?.abandoned && <p className="runner-status-note" role="status" data-testid="runner-abandoned-note">
          {t("card.pending.abandonedNote")}</p>}
        {pendingSend?.abandoned && !committed && draft.trim() && quotedText(draft, reply) !== pendingSend.text && <p className="runner-status-note" role="status" data-testid="runner-abandoned-changed">
          {t("card.pending.abandonedChanged")}</p>}
        {!chat.runner.revoked && <form onSubmit={event => { event.preventDefault(); send(); }}>
          <ForwardDraft destination={"runner/" + chat.runner.id} draft={draft} limit={4000} locked={busy || !!pendingRetry || !!committed}
            change={value => { setDraft(value); saveDraft(chat.runner.id, value, awaiting.current); }} />
          {reply && <ReplyPreview editor={composer} {...reply} cancel={() => setReply(undefined)} />}
          <ChatComposer send={pendingRetry && !pendingRetry.jobId
            ? <button type="submit" className="im-send" tabIndex={0} data-testid="runner-send" disabled={busy || Boolean(committed)}>{t("card.pending.retry")}</button>
            : <ChatSendButton testId="runner-send" label={t("runner.send")} sending={busy}
              disabled={!verified || busy || Boolean(pendingRetry?.jobId) || Boolean(committed) || (!waiting && !chat.runner.ready) || !draft.trim()} />}>
            <textarea ref={composer} rows={1} maxLength={4000} data-testid="runner-message" value={draft}
              aria-label={t("runner.composerTarget", { name: chat.runner.name })} placeholder={t("runner.composerTarget", { name: chat.runner.name })}
              onKeyDown={submitComposerOnEnter}
              onChange={event => { setDraft(event.target.value); saveDraft(chat.runner.id, event.target.value, awaiting.current); }} />
          </ChatComposer>
        </form>}
      </section></MessageActions>}
    </>}
  </div>;
  if (conversationId || deviceSetup) return <div className="runner-panel" data-testid="runner-panel">{content}</div>;
  return <details open={expanded} className="friends-card" data-testid="runner-panel" onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary><Laptop size={16} aria-hidden="true" /> {t("runner.title")}</summary>
    {content}
  </details>;
}
