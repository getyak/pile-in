import { BotTemplate } from "./BotTemplate";
import { ReplyPreview, type ReplyTarget } from "./MessageReply";
import { quotedText, resolveQuotes } from "./agent-quote";
import { useConversationPages } from "./FriendsAccount";
import { agentPageKey } from "./friends-account-state";
import type { TurnReactionCommand, TurnReactions } from "./MessageReactions";
import { MessageActions, ForwardDraft, turnRows } from "./MessageActions";
import { CopyMessageButton } from "./ChatMessage";
import { useEffect, useLayoutEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { ArrowDown, BookOpen, Bot, Download, Paperclip, Trash2, X } from "lucide-react";
import guidePortrait from "@agentstudio/brand/assets/pile-in-bot.svg?no-inline";
import { key, RequestError } from "./api";
import { AgentConversation, AgentTurn, AgentComposer, AgentMessageList } from "./AgentConversation";
import { ChatSendButton } from "./ChatMessage";
import { composerPasteNotice } from "./composer-emoji";
import { useComposerPaste } from "./composer-paste";
import { controlCharactersNotice, hasControlCharacters, stripControlCharacters } from "./composer-text";
import { activeLocale, dateTimeFormat, t } from "@agentstudio/i18n";
import { peerMessageDay, peerMessageTime, startsPeerMessageDay } from "./peer-message-time";
import { useI18n } from "./use-i18n";
import { usePendingRefresh, useRetryFocus } from "./use-pending-action";
import { webAgentAction, webSessionChanged, type HostedWebAgent, type WebAgent } from "./web-agent-api";

type Attachment = { name: string; text: string };
type AttachedFile = { name: string; bytes: number };
type TurnStatus = "queued" | "running" | "completed" | "failed" | "cancelled" | "unknown";
type Turn = TurnReactions & {
  id: string; text: string; outgoingClientId?: string; reply?: string | null; partial?: string | null; status: TurnStatus; createdAt: string;
  error?: string; needsReview?: boolean; canRecheck?: boolean; files?: AttachedFile[]; readVersion?: number; truncated?: boolean;
};
type History = { turns: Turn[]; hasMore: boolean; epoch?: number; revision?: string; hosted?: HostedWebAgent };
type SearchPage = { turns: Turn[]; nextBefore: string | null; epoch: number };
type SearchError = { query: string; message: string; canRetry: boolean };
type ReadReceipt = { id: string; version: number };
type ExportHistory = { turns: (Omit<Turn, "files"> & {files?: Attachment[]})[]; hasMore: boolean; epoch?: number };
type QueuedSend = { clientId: string; text: string; files?: Attachment[]; processorVersion?: string };
type SendAttempt = QueuedSend & { jobId?: string; abandoned?: boolean; cleared?: boolean };
type Outbox = { attempt: SendAttempt | null; queued: QueuedSend[] };
const queueLimit = 10;
type JobAction = "recheck" | "acknowledge" | "retry";

const statusLabel = (status: Exclude<TurnStatus, "completed">) => ({
  queued: t("webchat.status.queued"),
  running: t("friends.chat.jobRunning"),
  failed: t("webchat.status.failed"),
  cancelled: t("runs.status.cancelled"),
  unknown: t("webchat.status.unknown"),
})[status];

const active = ({ status }: Turn) => status === "queued" || status === "running";
const requestError = (error: unknown) => error instanceof RequestError ? error.message : t("webchat.error.connection");
const searchRequestError = (query: string, error: unknown): SearchError => ({
  query,
  message: requestError(error),
  canRetry: !(error instanceof RequestError && error.code === "web_agent_search_query"),
});
const hostedRejected = new Set(["pile_in_ai_processor_changed", "pile_in_ai_quota", "pile_in_ai_unavailable",
  "pile_in_ai_message_too_long", "web_agent_input", "web_agent_result_unresolved"]);
const suggestions = () => [t("webchat.suggestion.topic"), t("webchat.suggestion.invite")];

function readStored(name: string) {
  try { return sessionStorage.getItem(name); } catch { return null; }
}

function writeStored(name: string, value: string) {
  try {
    if (value) sessionStorage.setItem(name, value);
    else sessionStorage.removeItem(name);
    return true;
  } catch { return false; }
}

function parseSend(value: unknown): QueuedSend | null {
  if (!value || typeof value !== "object") return null;
  const { clientId, text, files, processorVersion } = value as Partial<QueuedSend>;
  if (typeof clientId !== "string" || typeof text !== "string" || text.length > 4000 ||
      (files !== undefined && !(Array.isArray(files) &&
        files.every(file => typeof file?.name === "string" && typeof file.text === "string")))) return null;
  return { clientId, text, ...(files?.length && { files }),
    ...(typeof processorVersion === "string" && { processorVersion }) };
}

function parseAttempt(value: unknown): SendAttempt | null {
  const send = parseSend(value);
  if (!send) return null;
  const { jobId, abandoned, cleared } = value as Partial<SendAttempt>;
  return { ...send, ...(typeof jobId === "string" && { jobId }),
    ...(abandoned === true && { abandoned }), ...(cleared === true && { cleared }) };
}

function readJSON(name: string): unknown {
  try { return JSON.parse(readStored(name) ?? "null"); } catch { return null; }
}

function readOutbox(draftKey: string): Outbox {
  const stored = readJSON(`${draftKey}.outbox`) as Partial<Outbox> | null;
  const attempt = parseAttempt(stored ? stored.attempt : readJSON(`${draftKey}.attempt`));
  const queue = stored ? stored.queued : readJSON(`${draftKey}.queue`);
  // Older builds could leave the same message in both keys during promotion.
  const queued = Array.isArray(queue) ? queue.flatMap(item => {
    const send = parseSend(item);
    return send && send.clientId !== attempt?.clientId ? [send] : [];
  }) : [];
  return { attempt, queued };
}

// A conversation left while its send was in flight owns a new copy of the outbox, so the receipt is merged into
// the stored attempt by client id instead of overwriting what that copy wrote.
function mergeStoredReceipt(draftKey: string, clientId: string, receipt: { jobId?: string; cleared?: boolean }) {
  const key = `${draftKey}.outbox`;
  const stored = readJSON(key) as Partial<Outbox> | null;
  // An older build keeps its attempt and queue under separate keys, so that layout is promoted by this write.
  const { attempt, queued } = stored ? { attempt: parseAttempt(stored.attempt), queued: stored.queued } : readOutbox(draftKey);
  // An abandoned attempt stays abandoned: the reader already chose to stop waiting for it.
  if (!attempt || attempt.clientId !== clientId || attempt.abandoned) return false;
  const merged: SendAttempt = receipt.cleared
    ? { ...attempt, jobId: undefined, cleared: true }
    : typeof receipt.jobId === "string" ? { ...attempt, jobId: receipt.jobId } : attempt;
  // A stored queue is written back untouched, so a receipt never drops an entry this build cannot parse.
  return writeStored(key, JSON.stringify(stored ? { ...stored, attempt: merged } : { attempt: merged, queued }));
}

function mergeTurns(first: Turn[], second: Turn[]) {
  return [...new Map([...first, ...second].map(turn => [turn.id, turn])).values()];
}

// The server de-duplicates a send by its client id, so an abandoned attempt can only be retried safely while that id survives.
function sameAttachments(first: Attachment[] | undefined, second: Attachment[]) {
  return (first?.length ?? 0) === second.length && (first ?? []).every((file, index) => {
    const other = second[index];
    return other !== undefined && file.name === other.name && file.text === other.text;
  });
}

const sendPayload = (value: SendAttempt) => ({
  clientId: value.clientId, text: value.text, ...(value.files?.length && { files: value.files }),
  ...(value.processorVersion && { processorVersion: value.processorVersion }),
});

const textFile = /\.(?:txt|md|csv|tsv|json|log|yaml|yml)$/i;
const attachmentLimit = 8192;

function downloadText(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const timeLabel = {
  format: (value: Date | number) => dateTimeFormat(activeLocale(), { dateStyle: "short", timeStyle: "short" }).format(value),
};
const turnTime = {
  format: (value: Date | number) => dateTimeFormat(activeLocale(), { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(value),
};
// A turn from today shows its clock time and an older one keeps its date; the title always carries the full stamp.
const turnTimeLabel = (value: string) => {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return startsPeerMessageDay(date, new Date()) ? turnTime.format(date) : peerMessageTime.format(date);
};
const turnTimeTitle = (value: string) => {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? `${peerMessageDay.format(date)} ${peerMessageTime.format(date)}` : undefined;
};

function hostedStatus(hosted: HostedWebAgent) {
  switch (hosted.state) {
    case "ready": return t("webchat.hosted.remaining", { count: hosted.remaining });
    case "quota": return t("webchat.hosted.quota", { when: timeLabel.format(hosted.resetAt) });
    case "paused": return t("webchat.hosted.paused");
    case "busy": return t("webchat.hosted.busy");
  }
}

export function WebAgentChat({ desktopOrigin, toolbar, onFeedback, agent, actorCode, onClose, onSessionChanged, onRead, onConversationReady, onOpenGuide }: {
  desktopOrigin?: string;
  toolbar?: import("react").ReactNode;
  agent: WebAgent; actorCode: string; onClose: () => void; onSessionChanged: () => void; onRead: () => void;
  onConversationReady?: (key: string) => void;
  onOpenGuide?: () => void;
  onFeedback?: () => void;
}) {
  useI18n();
  const [showTemplate, setShowTemplate] = useState(false);
  const draftKey = `agentroom.web.draft.${JSON.stringify(desktopOrigin ? [desktopOrigin, actorCode, agent.id, "hosted"] : agent.hosted ? [actorCode, agent.id, "hosted"] : [actorCode, agent.id])}`;
  const outboxKey = `${draftKey}.outbox`;
  const [draft, setDraft] = useState(() => readStored(draftKey) ?? "");
  const [outbox, setOutbox] = useState(() => readOutbox(draftKey));
  const liveOutbox = useRef(outbox);
  const { attempt, queued } = outbox;
  const [files, setFiles] = useState<Attachment[]>([]);
  const [readingFiles, setReadingFiles] = useState(false);
  const [historyRevision, setHistoryRevision] = useState<string>();
  const [reviewRevision, setReviewRevision] = useState<string>();
  const clearConfirm = Boolean(reviewRevision);
  const clearButton = useRef<HTMLButtonElement>(null);
  const reviewPanel = useRef<HTMLDivElement>(null);
  const [historyAction, setHistoryAction] = useState<"export" | "clear">();
  const chatPages = useConversationPages(actorCode);
  const pageKey = agentPageKey(agent.id, agent.hosted?.version);
  const [cached] = useState(() => chatPages?.peek<History>(pageKey));
  const [reply, setReply] = useState<ReplyTarget>();
  const [turns, setTurns] = useState<Turn[]>(() => cached?.turns ?? []);
  const quotes = resolveQuotes(turns);
  const [hasMore, setHasMore] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [readingOlder, setReadingOlder] = useState(false);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState(false);
  const [searchPage, setSearchPage] = useState<(SearchPage & { query: string })>();
  const [searchError, setSearchError] = useState<SearchError>();
  const [searchVersion, setSearchVersion] = useState(0);
  const [searchingOlder, setSearchingOlder] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [historyError, setHistoryError] = useState("");
  const { pending: retryingHistory, refresh: retryHistory, request: historyRequest } = usePendingRefresh();
  const { pending: retryingSearch, refresh: retrySearch, request: searchRequest } = usePendingRefresh();
  const [actionError, setActionError] = useState("");
  const [historyHosted, setHistoryHosted] = useState<HostedWebAgent>();
  const [checkingHosted, setCheckingHosted] = useState(false);
  const [sending, setSending] = useState(false);
  const [routing, setRouting] = useState(false);
  const [confirmedJob, setConfirmedJob] = useState(attempt?.jobId);
  const [jobAction, setJobAction] = useState<{ id: string; action: JobAction }>();
  const [atBottom, setAtBottom] = useState(true);
  const list = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const attach = useRef(true);
  const firstPage = useRef(true);
  const newestTurn = useRef<string | undefined>(undefined);
  const historyEpoch = useRef(cached?.epoch ?? 0);
  const historyActionInFlight = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const composerInput = useRef<HTMLTextAreaElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const historyRetryFocus = useRetryFocus(composerInput);
  const searchRetryFocus = useRetryFocus(searchInput);
  const searchRead = useRef<AbortController>(null);
  const accessVersion = useRef(0);
  const exportRequest = useRef<AbortController>(null);
  const [readDenied, setReadDenied] = useState(false);
  const olderRequest = useRef<AbortController>(null);
  const olderAnchor = useRef<{ element: HTMLElement; top: number }>(null);
  const requestInFlight = useRef(false);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      exportRequest.current?.abort();
    };
  }, [actorCode, pageKey]);
  const jobActionInFlight = useRef(false);
  const searchOlder = useRef<AbortController>(null);
  const reading = useRef(new Set<string>());
  const readReceipts = useRef(new Set<string>());
  const searchActive = !readDenied && search && Boolean(query.trim() || hasControlCharacters(query));
  const hosted = historyHosted ?? agent.hosted;
  const hostedUnavailable = Boolean(agent.hosted && (!historyHosted || checkingHosted || hosted?.state !== "ready"));
  const matched = attempt && turns.some(turn => turn.outgoingClientId === attempt.clientId || turn.id === confirmedJob);
  const preview = matched || attempt?.abandoned ? null : attempt;
  // Only an identical text and attachment set can reuse the stored client id, so anything else becomes a new message.
  const diverged = Boolean(attempt?.abandoned && !matched && (draft.trim() || files.length) &&
    (attempt.text !== quotedText(draft, reply) || !sameAttachments(attempt.files, files)));

  // A receipt can arrive after this conversation was left, so a write keeps the one the stored attempt already
  // carries instead of replacing it with this copy's older snapshot. Callers that drop a receipt on purpose pass false.
  const saveOutbox = (value: Outbox, keepStoredReceipt = true) => {
    const current = value.attempt;
    const stored = keepStoredReceipt && current && !current.abandoned
      ? parseAttempt((readJSON(outboxKey) as Partial<Outbox> | null)?.attempt) : null;
    const attempt = !stored || stored.clientId !== current?.clientId || stored.abandoned ? current
      : stored.cleared && !current?.cleared ? { ...current, jobId: undefined, cleared: true }
      : !current?.jobId && !current?.cleared && stored.jobId ? { ...current, jobId: stored.jobId }
      : current;
    const next = attempt === current ? value : { ...value, attempt };
    if (!writeStored(outboxKey, JSON.stringify(next))) return false;
    liveOutbox.current = next;
    setOutbox(next);
    return true;
  };
  const updateAttempt = (value: SendAttempt | null, keepStoredReceipt = true) =>
    saveOutbox({ ...liveOutbox.current, attempt: value }, keepStoredReceipt);
  const storageError = t("webchat.error.storage");

  useEffect(() => {
    if (matched && !sending && updateAttempt(null)) setConfirmedJob(undefined);
  }, [matched, sending]);

  // A receipt that arrived while this conversation was closed is already stored, so it is adopted instead of
  // leaving an unconfirmed message that holds the queue. Nothing in this copy changes when that receipt lands,
  // and one of its own writes can carry the stored receipt into this attempt, so both places are read while a
  // send is still unconfirmed.
  const adoptStoredReceipt = () => {
    const current = liveOutbox.current.attempt;
    if (!current || current.abandoned || sending || confirmedJob) return;
    const stored = parseAttempt((readJSON(outboxKey) as Partial<Outbox> | null)?.attempt);
    const same = stored && stored.clientId === current.clientId && !stored.abandoned;
    if (same && stored.cleared && !current.cleared) {
      if (updateAttempt({ ...current, jobId: undefined, cleared: true }))
        setActionError(t("webchat.error.cleared"));
      return;
    }
    // A receipt this copy dropped on purpose stays dropped, even when the write that dropped it could not land.
    const jobId = current.jobId ?? (same && !current.cleared ? stored.jobId : undefined);
    if (!jobId || jobId === droppedJob.current) return;
    setConfirmedJob(jobId);
    if (jobId === current.jobId || updateAttempt({ ...current, jobId })) setRefresh(value => value + 1);
    else setActionError(storageError);
  };

  useEffect(() => {
    if (!attempt || attempt.abandoned || attempt.cleared || confirmedJob || sending) return;
    adoptStoredReceipt();
    const timer = window.setInterval(adoptStoredReceipt, 500);
    window.addEventListener("online", adoptStoredReceipt);
    document.addEventListener("visibilitychange", adoptStoredReceipt);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", adoptStoredReceipt);
      document.removeEventListener("visibilitychange", adoptStoredReceipt);
    };
  }, [attempt, confirmedJob, outboxKey, sending]);

  const missingTurn = useRef(0);
  const droppedJob = useRef<string | undefined>(undefined);
  const readTurns = useRef<Turn[] | undefined>(undefined);
  useEffect(() => {
    if (turns === readTurns.current) return;
    readTurns.current = turns;
    if (!loaded || sending || historyError || !attempt || !(confirmedJob || attempt.jobId) || matched) {
      missingTurn.current = 0;
      return;
    }
    missingTurn.current += 1;
    // A confirmed job that two successful reads never show was cleared or lost elsewhere, so keep the client id
    // but let the reader retry or discard it instead of leaving the composer locked.
    if (missingTurn.current < 2) return;
    // The next retry starts its own two reads, otherwise a single read would unlock it again.
    missingTurn.current = 0;
    setConfirmedJob(undefined);
    // This drops the receipt on purpose, so the stored one is neither kept back nor adopted again.
    droppedJob.current = attempt.jobId ?? confirmedJob;
    updateAttempt({ ...attempt, jobId: undefined }, false);
  }, [attempt, confirmedJob, historyError, loaded, matched, sending, turns]);

  // Without a cursor a 403/404 concerns the conversation itself. Fence all
  // reads, including a still-running same-epoch search or older history page.
  const denyRead = (error: unknown) => {
    accessVersion.current++;
    setReviewRevision(undefined);
    setHistoryRevision(undefined);
    if (exportRequest.current) {
      exportRequest.current.abort();
      exportRequest.current = null;
      historyActionInFlight.current = false;
      setHistoryAction(undefined);
    }
    chatPages?.forget(pageKey);
    searchRead.current?.abort();
    searchOlder.current?.abort();
    searchOlder.current = null;
    olderRequest.current?.abort();
    olderRequest.current = null;
    setReadingOlder(false);
    setSearchingOlder(false);
    setReply(undefined);
    setTurns([]);
    setSearchPage(undefined);
    setSearchError(undefined);
    setHasMore(false);
    setLoaded(false);
    setReadDenied(true);
    setHistoryError(requestError(error));
    firstPage.current = true;
    if (webSessionChanged(error)) onSessionChanged();
  };

  const resetSearch = () => {
    searchOlder.current?.abort();
    setSearchPage(undefined);
    setSearchVersion(current => current + 1);
  };

  const liveDraft = useRef(draft);
  const updateDraft = (value: string) => {
    liveDraft.current = value;
    const saved = writeStored(draftKey, value);
    setDraft(value);
    return saved;
  };

  const paste = useComposerPaste(composerInput, draft, updateDraft);
  const controlDraft = hasControlCharacters(draft);

  const scrollToEnd = () => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
    attach.current = true;
    setAtBottom(true);
  };

  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    let inFlight = false;
    let interval = 12000;
    let lastPartial: string | undefined;
    const poll = async (initial = false) => {
      if (inFlight || (!initial && document.visibilityState === "hidden")) return;
      window.clearTimeout(timer);
      inFlight = true;
      const access = accessVersion.current;
      try {
        const fetchPage = () => webAgentAction<History>(actorCode, "chat", { agentId: agent.id });
        const page = chatPages ? await chatPages.read(pageKey, fetchPage)
          : await webAgentAction<History>(actorCode, "chat", { agentId: agent.id }, controller.signal);
        if (controller.signal.aborted || access !== accessVersion.current) return;
        const epoch = page.epoch ?? 0;
        if (epoch < historyEpoch.current) return;
        const cleared = epoch !== historyEpoch.current;
        historyEpoch.current = epoch;
        setHistoryRevision(page.revision);
        setReadDenied(false);
        setHistoryHosted(page.hosted);
        setCheckingHosted(false);
        // A long background interval can skip more than a page. In that case
        // the new page's cursor is the only way to reach the missing turns.
        const gap = page.hasMore && !page.turns.some(turn => turn.id === newestTurn.current);
        newestTurn.current = page.turns.at(-1)?.id;
        if (cleared || gap) {
          olderRequest.current?.abort();
          olderRequest.current = null;
          olderAnchor.current = null;
          setReadingOlder(false);
        }
        if (cleared) {
          setReply(undefined);
          readReceipts.current.clear();
          resetSearch();
        }
        const replacePage = cleared || firstPage.current || gap;
        setTurns(current => replacePage ? page.turns : mergeTurns(current, page.turns));
        if (replacePage) { setHasMore(page.hasMore); firstPage.current = false; }
        setLoaded(true);
        onConversationReady?.(`agent/${agent.id}`);
        setHistoryError("");
        // Short reads while the visible reply is actually changing. Ease
        // back to the normal cadence when a tool runs or the source stalls.
        const writing = page.turns.find(turn => turn.status === "running" && turn.partial && !turn.reply);
        const partial = writing ? writing.id + "/" + writing.partial : undefined;
        interval = !page.turns.some(active) ? 12000 : !partial ? 1800
          : partial !== lastPartial ? 450 : Math.min(1800, interval * 2);
        lastPartial = partial;
      } catch (error) {
        if (controller.signal.aborted || access !== accessVersion.current || error instanceof DOMException && error.name === "AbortError") return;
        setCheckingHosted(true);
        if (webSessionChanged(error) || error instanceof RequestError && [403, 404].includes(error.status)) {
          denyRead(error);
        } else setHistoryError(requestError(error));
        interval = 5000;
      } finally {
        inFlight = false;
        if (!controller.signal.aborted) {
          historyRequest?.complete();
          timer = window.setTimeout(() => void poll(), interval);
        }
      }
    };
    const wake = () => { void poll(); };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    void poll(true);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
    };
  }, [actorCode, agent.id, chatPages, pageKey, onConversationReady, onSessionChanged, refresh, historyRequest]);

  useEffect(() => () => olderRequest.current?.abort(), []);

  useEffect(() => {
    if (!searchActive) { searchRequest?.complete(); return; }
    const controller = new AbortController();
    searchRead.current = controller;
    setSearchPage(undefined);
    // A retry keeps its own failure mounted while the read runs, so the button stays put and reports progress.
    setSearchError(current => retryingSearch && current?.query === query ? current : undefined);
    setSearchingOlder(false);
    const timer = window.setTimeout(() => {
      void webAgentAction<SearchPage>(actorCode, "search", { agentId: agent.id, query }, controller.signal).then(page => {
        if (!controller.signal.aborted && page.epoch >= historyEpoch.current) {
          setSearchPage({ ...page, query });
          setSearchError(undefined);
        }
      }).catch(error => {
        if (controller.signal.aborted) return;
        if (webSessionChanged(error) || error instanceof RequestError && [403, 404].includes(error.status)) {
          denyRead(error);
          return;
        }
        setSearchError(searchRequestError(query, error));
      }).finally(() => { if (!controller.signal.aborted) searchRequest?.complete(); });
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
      searchOlder.current?.abort();
    };
  }, [actorCode, agent.id, onSessionChanged, query, searchActive, searchVersion, searchRequest]);

  useEffect(() => {
    const node = list.current;
    if (!loaded || searchActive || clearConfirm || !node || !turns.some(turn => turn.readVersion !== undefined)) return;
    let frame = 0;
    let disposed = false;
    const check = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (disposed || document.hidden || !document.hasFocus() || document.querySelector("dialog[open]") || !node.clientHeight || !node.getClientRects().length) return;
        const viewport = node.getBoundingClientRect();
        const epoch = historyEpoch.current;
        const receipts: ReadReceipt[] = [];
        const marked: string[] = [];
        for (const element of node.querySelectorAll<HTMLElement>("[data-read-id][data-read-version]")) {
          const { readId: id, readVersion } = element.dataset;
          const bounds = element.getBoundingClientRect();
          const version = Number(readVersion);
          const receipt = `${epoch}:${id}:${version}`;
          if (!id || reading.current.has(receipt) || readReceipts.current.has(receipt) ||
              bounds.bottom <= Math.max(viewport.top, 0) || bounds.top >= Math.min(viewport.bottom, window.innerHeight)) continue;
          receipts.push({ id, version });
          marked.push(receipt);
          if (receipts.length === 35) break;
        }
        if (!receipts.length) return;
        for (const receipt of marked) reading.current.add(receipt);
        void webAgentAction<{ epoch: number; unreadCount: number }>(actorCode, "read", { agentId: agent.id, epoch, receipts }).then(result => {
          if (result.epoch === epoch && result.epoch === historyEpoch.current) {
            for (const receipt of marked) readReceipts.current.add(receipt);
            onRead();
            if (!disposed) check();
          } else if (!disposed) setRefresh(current => current + 1);
        }).catch(error => {
          if (!disposed && webSessionChanged(error)) onSessionChanged();
        }).finally(() => { for (const receipt of marked) reading.current.delete(receipt); });
      });
    };
    check();
    node.addEventListener("scroll", check, { passive: true });
    window.addEventListener("focus", check);
    window.addEventListener("resize", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      node.removeEventListener("scroll", check);
      window.removeEventListener("focus", check);
      window.removeEventListener("resize", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [actorCode, agent.id, clearConfirm, loaded, onRead, onSessionChanged, searchActive, turns]);

  useLayoutEffect(() => {
    if (!list.current || searchActive) return;
    if (olderAnchor.current) {
      const { element, top } = olderAnchor.current;
      list.current.scrollTop += element.getBoundingClientRect().top - top;
      olderAnchor.current = null;
    } else if (attach.current) scrollToEnd();
  }, [turns, searchActive, loaded, preview?.clientId, queued]);

  async function loadOlder() {
    const oldest = turns[0];
    if (!oldest || olderRequest.current) return;
    const controller = new AbortController();
    olderRequest.current = controller;
    setReadingOlder(true);
    setActionError("");
    try {
      const page = await webAgentAction<History>(actorCode, "chat", { agentId: agent.id, before: oldest.id }, controller.signal);
      if (controller.signal.aborted || (page.epoch ?? 0) !== historyEpoch.current) return;
      const element = list.current?.hidden ? null : content.current?.querySelector<HTMLElement>(".web-turn");
      olderAnchor.current = element ? { element, top: element.getBoundingClientRect().top } : null;
      setTurns(current => mergeTurns(page.turns, current));
      setHasMore(page.hasMore);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (webSessionChanged(error) || error instanceof RequestError && error.status === 403) return denyRead(error);
      // A missing cursor may be stale. Recheck the conversation itself.
      if (error instanceof RequestError && error.status === 404) setRefresh(current => current + 1);
      setActionError(requestError(error));
    } finally {
      if (olderRequest.current === controller) olderRequest.current = null;
      if (!controller.signal.aborted) setReadingOlder(false);
    }
  }

  async function loadOlderResults() {
    if (!searchPage?.nextBefore || searchPage.query !== query || searchOlder.current) return;
    const controller = new AbortController();
    searchOlder.current = controller;
    setSearchingOlder(true);
    try {
      const older = await webAgentAction<SearchPage>(actorCode, "search", {
        agentId: agent.id, query, before: searchPage.nextBefore, epoch: searchPage.epoch,
      }, controller.signal);
      if (controller.signal.aborted || older.epoch < historyEpoch.current) return;
      setSearchError(undefined);
      setSearchPage(current => current === searchPage ? { ...older, turns: mergeTurns(older.turns, current.turns), query } : current);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (webSessionChanged(error) || error instanceof RequestError && error.status === 403) return denyRead(error);
      if (error instanceof RequestError && [404, 409].includes(error.status)) { resetSearch(); setRefresh(current => current + 1); }
      else setSearchError(searchRequestError(query, error));
    } finally {
      if (searchOlder.current === controller) searchOlder.current = null;
      if (!controller.signal.aborted) setSearchingOlder(false);
    }
  }

  async function send(event: FormEvent) {
    event.preventDefault();
    if (readingFiles || historyActionInFlight.current || clearConfirm) return;
    const text = quotedText(liveDraft.current, reply);
    if (text.length > 4000) { setActionError(t("message.selection.tooLong")); return; }
    const current = liveOutbox.current;
    const pending = current.attempt && !current.attempt.abandoned ? current.attempt : null;
    if (!text) {
      if (pending && !pending.cleared && !requestInFlight.current && !confirmedJob && !matched &&
          !hostedUnavailable && !pendingProcessorChanged) await dispatch(pending);
      return;
    }
    if (!loaded || hasControlCharacters(liveDraft.current) || hostedUnavailable) return;
    const reused = current.attempt?.abandoned && current.attempt.text === text &&
      sameAttachments(current.attempt.files, files) ? current.attempt : undefined;
    const input: QueuedSend = { clientId: reused?.clientId ?? key(), text,
      ...(hosted ? { processorVersion: reused?.processorVersion ?? hosted.version } : files.length && { files }) };
    // Let the runtime consume a follow-up immediately or leave it in the ordinary outbox.
    const currentJob = turns.find(active)?.id ?? confirmedJob;
    if (currentJob && text.startsWith("/") && !input.files?.length && !needsReview && !reused && !jobActionInFlight.current) {
      if (requestInFlight.current) return;
      requestInFlight.current = true;
      setSending(true);
      setRouting(true);
      try {
        const result = await webAgentAction<{ accepted: boolean }>(actorCode, "follow-up",
          { agentId: agent.id, jobId: currentJob, ...sendPayload(input) });
        if (!mounted.current) return;
        if (result.accepted) {
          chatPages?.supersede(pageKey);
          if (liveDraft.current.trim() === text) updateDraft("");
          setActionError("");
          setRefresh(value => value + 1);
          return;
        }
        if (liveDraft.current.trim() !== text) return;
      } catch (error) {
        if (webSessionChanged(error)) onSessionChanged();
        if (mounted.current) setActionError(requestError(error));
        return;
      } finally {
        requestInFlight.current = false;
        if (mounted.current) { setRouting(false); setSending(false); }
      }
    }
    const latest = liveOutbox.current;
    const mustQueue = turnBusy || pending || latest.queued.length || requestInFlight.current || jobActionInFlight.current;
    if (mustQueue && latest.queued.length >= queueLimit) {
      setActionError(t("webchat.error.queueLimit", { count: queueLimit }));
      return;
    }
    const next = mustQueue
      ? { attempt: reused ? null : latest.attempt, queued: [...latest.queued, input] }
      : { ...latest, attempt: input };
    if (!saveOutbox(next)) {
      setActionError(t("friends.group.draftSaveFailed"));
      return;
    }
    setReply(undefined);
    resetSearch();
    updateDraft("");
    setFiles([]);
    setActionError("");
    if (!mustQueue) await dispatch(input, Boolean(hosted));
  }

  async function dispatch(input: SendAttempt, restoreHostedDraft = false) {
    requestInFlight.current = true;
    setSending(true);
    setActionError("");
    setQuery("");
    attach.current = true;
    try {
      const result = await webAgentAction<{ jobId: string; cleared?: boolean }>(actorCode, "send", { agentId: agent.id, ...sendPayload(input) });
      chatPages?.supersede(pageKey);
      // A reopened conversation owns a new copy of the outbox, so an unmounted send merges its receipt by client id.
      // Nothing is mounted to report a failed write, so the next copy that opens has to read the receipt itself.
      if (!mounted.current) { mergeStoredReceipt(draftKey, input.clientId, result); return; }
      if (result.cleared) {
        setConfirmedJob(undefined);
        if (!updateAttempt({ ...input, jobId: undefined, cleared: true })) setActionError(storageError);
        else setActionError(t("webchat.error.cleared"));
      } else {
        setConfirmedJob(result.jobId);
        if (!updateAttempt({ ...input, jobId: result.jobId })) setActionError(storageError);
      }
      setRefresh(current => current + 1);
    } catch (error) {
      if (!mounted.current) return;
      if (hosted && error instanceof RequestError && hostedRejected.has(error.code)) {
        if (restoreHostedDraft && !liveDraft.current.trim() && !liveOutbox.current.queued.length &&
            updateDraft(input.text)) updateAttempt(null);
        setCheckingHosted(true);
        setRefresh(current => current + 1);
        setActionError(requestError(error));
        return;
      }
      if (webSessionChanged(error)) onSessionChanged();
      if (error instanceof RequestError && error.status === 409) setRefresh(current => current + 1);
      setActionError(requestError(error));
    } finally {
      requestInFlight.current = false;
      if (mounted.current) setSending(false);
    }
  }

  async function attachFiles(event: ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    if (!selected.length) return;
    setActionError("");
    const existing = files.reduce((sum, file) => sum + new TextEncoder().encode(file.text).byteLength, 0);
    if (files.length + selected.length > 3 || selected.some(file => !textFile.test(file.name) || file.name.length > 100 ||
        file.size === 0 || file.size > attachmentLimit) || existing + selected.reduce((sum, file) => sum + file.size, 0) > 16384) {
      setActionError(t("webchat.error.files"));
      return;
    }
    setReadingFiles(true);
    try {
      const loaded = await Promise.all(selected.map(async file => ({ name: file.name, text: await file.text() })));
      setFiles(current => [...current, ...loaded]);
    } catch {
      setActionError(t("webchat.error.fileRead"));
    } finally { setReadingFiles(false); }
  }

  function applyClear(epoch: number) {
    if (epoch <= historyEpoch.current || readDenied) return;
    historyEpoch.current = epoch;
    firstPage.current = true;
    setHistoryRevision(undefined);
    olderRequest.current?.abort();
    olderRequest.current = null;
    olderAnchor.current = null;
    readReceipts.current.clear();
    resetSearch();
    onRead();
    setReply(undefined);
    setTurns([]);
    setHasMore(false);
    setReadingOlder(false);
    setRefresh(current => current + 1);
  }

  useLayoutEffect(() => chatPages?.onAgentClear((id, epoch) => {
    if (id === agent.id) applyClear(epoch);
  }), [chatPages, agent.id, readDenied, onRead]);

  useLayoutEffect(() => {
    if (!reviewRevision || historyAction === "clear" || reviewRevision === historyRevision) return;
    if (reviewPanel.current?.contains(document.activeElement)) {
      if (clearButton.current && !clearButton.current.disabled) clearButton.current.focus();
      else composerInput.current?.focus();
    }
    setReviewRevision(undefined);
    setActionError(t("webchat.error.historyChanged"));
  }, [historyAction, historyRevision, reviewRevision]);

  function cancelClear() {
    if (historyActionInFlight.current) return;
    setReviewRevision(undefined);
    clearButton.current?.focus();
  }

  async function manageHistory(action: "export" | "clear") {
    if (historyActionInFlight.current || (action === "clear" && (clearBlocked || !reviewRevision || reviewRevision !== historyRevision ||
        requestInFlight.current || liveOutbox.current.queued.length || jobActionInFlight.current))) return;
    historyActionInFlight.current = true;
    const access = accessVersion.current;
    const exporting = action === "export" ? new AbortController() : undefined;
    if (exporting) exportRequest.current = exporting;
    setHistoryAction(action);
    setActionError("");
    try {
      if (action === "clear") {
        chatPages?.forget(pageKey);
        const { epoch } = await webAgentAction<{ epoch: number }>(actorCode, "clear-history", { agentId: agent.id, revision: reviewRevision });
        chatPages?.agentCleared(agent.id, epoch);
        if (!mounted.current || access !== accessVersion.current) return;
        setReviewRevision(undefined);
        if (document.activeElement === document.body) composerInput.current?.focus();
        if (!chatPages) applyClear(epoch);
        return;
      }
      const pages: ExportHistory["turns"][] = [];
      let before: string | undefined;
      const epoch = historyEpoch.current;
      for (;;) {
        const page: ExportHistory = await webAgentAction<ExportHistory>(actorCode, "export",
          { agentId: agent.id, ...(before && { before }) }, exporting?.signal);
        // A desktop transport can deliver its last page even after cancellation.
        if (!mounted.current || exporting?.signal.aborted || access !== accessVersion.current) return;
        if (epoch !== historyEpoch.current || epoch !== (page.epoch ?? 0)) throw new Error("history changed");
        pages.push(page.turns);
        const first = page.turns[0];
        if (!page.hasMore || !first) break;
        before = first.id;
      }
      downloadText(`agentroom-${agent.id}.json`, JSON.stringify({ agent: agent.name, turns: pages.reverse().flat() }, null, 2), "application/json");
    } catch (error) {
      if (!mounted.current || exporting?.signal.aborted || access !== accessVersion.current) return;
      if (webSessionChanged(error) || error instanceof RequestError && error.status === 403) return denyRead(error);
      if (action === "clear" && error instanceof RequestError && error.status === 404) return denyRead(error);
      if (action === "clear" && error instanceof RequestError && error.status === 409) {
        setReviewRevision(undefined);
        if (document.activeElement === document.body) composerInput.current?.focus();
        setHistoryRevision(undefined);
        chatPages?.forget(pageKey);
        setRefresh(current => current + 1);
      } else if (error instanceof RequestError && error.status === 404) setRefresh(current => current + 1);
      setActionError(error instanceof RequestError ? error.message : t("webchat.error.history"));
    } finally {
      if (!exporting || exportRequest.current === exporting) {
        exportRequest.current = null;
        historyActionInFlight.current = false;
        if (mounted.current) setHistoryAction(undefined);
      }
    }
  }

  const [retryReused, setRetryReused] = useState(false);
  const jobReady = loaded && !historyError && !checkingHosted && (!agent.hosted || !!historyHosted);
  async function updateJob(action: JobAction, id: string) {
    if (jobActionInFlight.current || !jobReady || (action === "retry" && hostedUnavailable)) return;
    jobActionInFlight.current = true;
    setJobAction({ id, action });
    setActionError("");
    setRetryReused(false);
    try {
      const result = await webAgentAction<{ jobId?: string; reused?: boolean }>(actorCode, action, {
        agentId: agent.id, jobId: id, ...(action === "retry" && historyHosted && { processorVersion: historyHosted.version }),
      });
      chatPages?.supersede(pageKey);
      setRetryReused(action === "retry" && result?.reused === true);
      setRefresh(current => current + 1);
    } catch (error) {
      if (webSessionChanged(error)) onSessionChanged();
      setActionError(requestError(error));
    } finally {
      jobActionInFlight.current = false;
      setJobAction(undefined);
    }
  }

  const searchResults = searchPage?.query === query && searchPage.epoch >= historyEpoch.current ? searchPage : undefined;
  const searchFailure = searchError?.query === query ? searchError : undefined;
  const needsReview = turns.some(turn => turn.needsReview);
  const waitForReply = !loaded || Boolean(confirmedJob) || needsReview || turns.some(active);
  // A turn is busy while the Agent is still working or a result still needs a review; that is when a new message queues.
  const turnBusy = loaded && (Boolean(confirmedJob) || needsReview || turns.some(active));
  // The composer says what a new message will do, so pressing Enter is never a silent no-op.
  const blockedReason = sending || !loaded ? ""
    : confirmedJob || turns.some(active) ? t("webchat.blocked.processing")
    : needsReview ? (hosted ? t("webchat.blocked.needsReviewHosted") : t("webchat.blocked.needsReview"))
    : "";

  const pendingProcessorChanged = Boolean(hosted && preview && preview.processorVersion !== hosted.version);
  const queueProcessorChanged = Boolean(hosted && queued[0] && queued[0].processorVersion !== hosted.version);
  const clearBlocked = Boolean(historyAction || !historyRevision || !turns.length || waitForReply || queued.length ||
    (attempt && !attempt.abandoned) || sending || jobAction);

  function approveProcessor(input: QueuedSend, source: "pending" | "queue") {
    if (!hosted || hostedUnavailable || requestInFlight.current) return;
    const current = liveOutbox.current;
    if (source === "queue") {
      if (current.queued[0]?.clientId !== input.clientId) return;
      const queued = [{ ...input, processorVersion: hosted.version }, ...current.queued.slice(1)];
      if (!saveOutbox({ ...current, queued })) setActionError(storageError);
    } else if (current.attempt?.clientId === input.clientId) {
      const attempt = { ...current.attempt, processorVersion: hosted.version };
      if (updateAttempt(attempt)) void dispatch(attempt);
      else setActionError(storageError);
    }
  }

  useEffect(() => {
    const next = queued[0];
    if (!next || !loaded || sending || requestInFlight.current || (attempt && !attempt.abandoned) ||
        turnBusy || hostedUnavailable || queueProcessorChanged || historyAction || clearConfirm || jobAction ||
        liveOutbox.current.queued[0]?.clientId !== next.clientId) return;
    // Move the head and its request id together before making the network request.
    if (saveOutbox({ attempt: next, queued: queued.slice(1) })) void dispatch(next);
    else setActionError(storageError);
  }, [attempt, clearConfirm, historyAction, hostedUnavailable, jobAction, loaded, queued, queueProcessorChanged, sending, turnBusy]);

  const saveReaction = async (command: TurnReactionCommand) => {
    const update = (turn: Turn) => turn.id === command.jobId
      ? { ...turn, [command.part + "Reaction"]: command.emoji ?? undefined } : turn;
    try {
      await webAgentAction(actorCode, "react", { agentId: agent.id, ...command });
      const cached = chatPages?.peek<History>(pageKey);
      if (cached) chatPages?.put(pageKey, { ...cached, turns: cached.turns.map(update) });
      else chatPages?.supersede(pageKey);
      setTurns(previous => previous.map(update));
      return true;
    } catch (error) {
      if (webSessionChanged(error)) onSessionChanged();
      else setActionError(requestError(error));
      return false;
    }
  };

  const renderTurn = (turn: Turn, interactive: boolean) => <div className="web-turn" key={turn.id} data-testid={interactive ? "web-agent-turn" : "web-agent-search-turn"}>
    <AgentTurn turn={turn} writing={interactive && turn.status === "running" && !turn.error} name={agent.name} quote={interactive ? quotes.get(turn.id + "/question") : undefined}
      onReply={target => { setReply(target); composerInput.current?.focus(); }} interactive={interactive} disableLinks={Boolean(hosted)}
      saveReaction={saveReaction} questionActions={<CopyMessageButton messageId={turn.id + "/question"} text={turn.text} onError={setActionError} />}
      attachments={<>{Boolean(turn.files?.length) && <ul className="web-file-list">{turn.files?.map((file, index) => <li key={`${file.name}-${index}`}><Paperclip size={14} aria-hidden="true" />{file.name}</li>)}</ul>}</>}
      time={<time dateTime={turn.createdAt} title={turnTimeTitle(turn.createdAt)} aria-label={turnTimeTitle(turn.createdAt)}>{turnTimeLabel(turn.createdAt)}</time>}
      replyActions={<><CopyMessageButton messageId={turn.id + "/reply"} text={turn.reply || turn.partial || ""} onError={setActionError} />
        {interactive && turn.status === "completed" && turn.reply && <button type="button" className="web-icon-button" aria-label={t("webchat.turn.download")}
          title={t("webchat.turn.download")} data-testid="web-agent-download-reply"
          onClick={() => downloadText(`agentroom-${turn.id}.md`, turn.reply!, "text/markdown;charset=utf-8")}><Download size={15} aria-hidden="true" /></button>}</>}
      readId={interactive && turn.status === "completed" && turn.readVersion !== undefined ? turn.id : undefined}
      readVersion={interactive && turn.status === "completed" ? turn.readVersion : undefined}
      note={<>{turn.truncated && <p className="web-turn-note" data-testid={interactive ? "web-agent-truncated" : undefined}>{t("webchat.turn.truncated")}</p>}</>} />
    {turn.status !== "completed" && <div className="web-turn-status" role={interactive ? "status" : undefined} data-testid={interactive ? "web-agent-status" : undefined} data-status={turn.status}
      data-read-id={interactive && turn.readVersion !== undefined ? turn.id : undefined}
      data-read-version={interactive ? turn.readVersion : undefined}>
      <span>{turn.error ? (turn.status === "failed" || turn.status === "running" ? t("webchat.status.withError", { status: statusLabel(turn.status), error: turn.error }) : turn.error) : statusLabel(turn.status)}</span>
      {interactive && turn.status === "failed" && <button type="button" className="web-button" disabled={!jobReady || hostedUnavailable || Boolean(jobAction)} data-testid="web-agent-retry" onClick={() => void updateJob("retry", turn.id)}>
        {jobAction?.id === turn.id && jobAction.action === "retry" ? t("webchat.turn.retrying") : t("common.retry")}
      </button>}
      {interactive && turn.needsReview && <>
        {turn.canRecheck && <button type="button" className="web-button" disabled={!jobReady || Boolean(jobAction)} data-testid="web-agent-recheck" onClick={() => void updateJob("recheck", turn.id)}>
          {jobAction?.id === turn.id && jobAction.action === "recheck" ? t("webchat.turn.rechecking") : t("webchat.turn.recheck")}
        </button>}
        <button type="button" className="web-button" disabled={!jobReady || Boolean(jobAction)} data-testid="web-agent-acknowledge" onClick={() => void updateJob("acknowledge", turn.id)}>
          {hosted ? t("webchat.turn.acknowledgeHosted") : t("webchat.turn.acknowledge")}
        </button>
      </>}
    </div>}
  </div>;

  return <MessageActions scope={draftKey} rows={turnRows(turns)}><AgentConversation toolbar={toolbar} name={agent.name} onClose={onClose}
    portrait={hosted ? <img className="web-official-scout" src={guidePortrait} width={36} height={36} alt="" /> : <Bot size={21} aria-hidden="true" />}
    status={hosted ? t("webchat.hosted.label") : t("webchat.chat.remote")}
    searchInput={searchInput} search={search} setSearch={setSearch} query={query} setQuery={setQuery} actions={<>
      {hosted && <button type="button" className="web-icon-button" data-testid="web-bot-explore" aria-label={t("agentprofile.bot.explore")}
        title={t("agentprofile.bot.explore")} onClick={() => setShowTemplate(true)}><BookOpen size={19}/></button>}
      <button type="button" className="web-icon-button" aria-label={t("webchat.chat.export")} title={t("webchat.chat.export")} data-testid="web-agent-export" disabled={clearConfirm || Boolean(historyAction) || !turns.length} onClick={() => void manageHistory("export")}><Download size={19} aria-hidden="true" /></button>
      <button type="button" ref={clearButton} className="web-icon-button" aria-label={t("webchat.chat.clear")} data-testid="web-agent-clear"
        title={queued.length > 0 ? t("webchat.chat.clearBlocked") : t("webchat.chat.clear")} disabled={clearBlocked} aria-expanded={clearConfirm}
        onClick={() => { setActionError(""); setReviewRevision(clearConfirm ? undefined : historyRevision); }}><Trash2 size={18} aria-hidden="true" /></button>
    </>}>
    {hosted && showTemplate && <BotTemplate onClose={() => setShowTemplate(false)} onFeedback={onFeedback}/>}
    {clearConfirm && <div ref={reviewPanel} className="web-history-review" data-testid="web-agent-clear-review" role="group"
      aria-label={t("webchat.chat.clearConfirmLabel")} aria-busy={historyAction === "clear" || undefined}
      onKeyDown={event => {
        if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); cancelClear(); }
      }}>
      <span>{t("webchat.chat.clearConfirm")}</span>
      <div>
        <button type="button" className="web-button" data-testid="web-agent-clear-cancel" disabled={Boolean(historyAction)} autoFocus onClick={cancelClear}>{t("common.cancel")}</button>
        <button type="button" className="web-button web-history-clear" data-testid="web-agent-clear-confirm" disabled={clearBlocked}
          onClick={() => void manageHistory("clear")}>{historyAction === "clear" ? t("webchat.chat.clearing") : t("webchat.chat.clearConfirmButton")}</button>
      </div>
    </div>}
    {searchActive && <section className="web-chat-scroll" aria-label={t("assistants.group.searchResults")} data-testid="web-agent-search-results">
      <div className="web-chat-content">
        {searchFailure && <div className="web-inline-status" role="alert" data-testid="web-agent-search-error">{searchFailure.message}
          {searchFailure.canRetry && <button type="button" className="web-button" ref={searchRetryFocus} data-testid="web-agent-search-retry"
            aria-busy={retryingSearch || searchingOlder || undefined} aria-disabled={retryingSearch || searchingOlder || undefined}
            onClick={searchResults?.nextBefore ? () => void loadOlderResults() : retrySearch}>{t("common.retry")}</button>}</div>}
        {!searchResults && !searchFailure && <p className="web-empty-line" role="status">{t("webchat.search.loading")}</p>}
        {searchResults && !searchResults.turns.length && <p className="web-empty-line">{t("webchat.search.empty")}</p>}
        {searchResults && [...searchResults.turns].reverse().map(turn => renderTurn(turn, false))}
        {searchResults?.nextBefore && !searchFailure?.canRetry && <button type="button" className="web-button web-older" data-testid="web-agent-search-more"
          disabled={searchingOlder} onClick={() => void loadOlderResults()}>{searchingOlder ? t("webchat.search.loadingOlder") : t("webchat.search.loadOlder")}</button>}
      </div>
    </section>}
    <AgentMessageList list={list} content={content} hidden={searchActive} onScroll={event => {
      if (searchActive) return;
      const node = event.currentTarget;
      attach.current = node.scrollHeight - node.scrollTop - node.clientHeight < 72;
      setAtBottom(attach.current);
    }}>
        {hasMore && <button type="button" className="web-button web-older" disabled={readingOlder} data-testid="web-agent-older" onClick={() => void loadOlder()}>{readingOlder ? t("webchat.search.loadingOlder") : t("runner.loadOlder")}</button>}
        {historyError && <div className="web-inline-status" role="alert" data-testid="web-agent-history-error">{historyError}<button type="button" className="web-button"
          ref={historyRetryFocus} data-testid="web-agent-history-retry" aria-busy={retryingHistory || undefined} aria-disabled={retryingHistory || undefined}
          onClick={retryHistory}>{t("common.retry")}</button></div>}
        {loaded && turns.length === 0 && !preview && !queued.length && (hosted ? <div className="web-hosted-intro">
          <p>{t("webchat.empty.intro", { name: agent.name })}</p>
          {hosted.state === "ready" && <div className="web-hosted-suggestions">
            {suggestions().map(suggestion => <button key={suggestion} type="button" className="web-button"
              data-testid="web-pile-in-ai-suggestion" disabled={Boolean(draft.trim())}
              onClick={() => { updateDraft(suggestion); composerInput.current?.focus(); }}>{suggestion}</button>)}
          </div>}
        </div> : <p className="web-empty-line">{t("webchat.empty.start")}</p>)}
        {turns.map(turn => renderTurn(turn, true))}
        {preview && <div className="web-message web-user-message" data-testid="web-agent-pending-message">
          <p>{preview.text}</p>
          {Boolean(preview.files?.length) && <ul className="web-file-list">{preview.files?.map((file, index) => <li key={`${file.name}-${index}`}><Paperclip size={14} aria-hidden="true" />{file.name}</li>)}</ul>}
          {!sending && !confirmedJob && <small role="status">{preview.cleared ? t("webchat.pending.cleared")
            : pendingProcessorChanged ? t("webchat.pending.processorChanged") : t("card.pending.unconfirmed")}</small>}
          {!sending && !confirmedJob && !preview.cleared && pendingProcessorChanged &&
            <button className="web-button" type="button" data-testid="web-agent-pending-approve"
              disabled={hostedUnavailable || clearConfirm || Boolean(historyAction || jobAction)}
              onClick={() => approveProcessor(preview, "pending")}>{t("webchat.pending.approve")}</button>}
          {preview.cleared && <button className="web-button" type="button" data-testid="web-agent-pending-restore"
            disabled={Boolean(draft || files.length || readingFiles)}
            onClick={() => {
              if (!updateDraft(preview.text) || !updateAttempt(null)) { setActionError(storageError); return; }
              setFiles(preview.files ?? []);
              setActionError("");
            }}>{t("webchat.pending.restore")}</button>}
          {!sending && !confirmedJob && <button className="web-button" type="button" data-testid="web-agent-pending-discard" onClick={() => {
            // The message may already have been dispatched, so its client id stays stored for an identical retry.
            const saved = updateAttempt(preview.cleared ? null : { ...preview, abandoned: true });
            setActionError(saved ? "" : storageError);
          }}>{t("card.pending.discard")}</button>}
        </div>}
        {attempt?.abandoned && !matched && <div className="web-message web-user-message web-abandoned-message" data-testid="web-agent-abandoned-message">
          <p>{attempt.text}</p>
          {Boolean(attempt.files?.length) && <ul className="web-file-list">{attempt.files?.map((file, index) => <li key={`${file.name}-${index}`}><Paperclip size={14} aria-hidden="true" />{file.name}</li>)}</ul>}
          <small role="status">{t("card.pending.abandonedNotice")}</small>
        </div>}
        {queued.map((item, index) => <div className="web-message web-user-message" key={item.clientId} data-testid="web-agent-queued-message" data-author="user">
          <p dir="auto">{item.text}</p>
          {Boolean(item.files?.length) && <ul className="web-file-list">{item.files?.map((file, index) => <li key={`${file.name}-${index}`}><Paperclip size={14} aria-hidden="true" />{file.name}</li>)}</ul>}
          <small role="status">{index === 0 && queueProcessorChanged ? t("webchat.pending.processorChanged")
            : preview ? t("webchat.queued.blocked") : t("webchat.queued.waiting")}</small>
          {index === 0 && queueProcessorChanged && <button className="web-button" type="button"
            data-testid="web-agent-queued-approve" disabled={hostedUnavailable}
            onClick={() => approveProcessor(item, "queue")}>{t("webchat.pending.approve")}</button>}
          <button className="web-button" type="button" data-testid="web-agent-queued-discard" aria-label={t("webchat.queued.discardLabel", { text: item.text.slice(0, 20) })}
            onClick={() => {
              const current = liveOutbox.current;
              if (!saveOutbox({ ...current, queued: current.queued.filter(entry => entry.clientId !== item.clientId) })) {
                setActionError(storageError);
              }
            }}>{t("webchat.turn.cancelQueue")}</button>
        </div>)}
    </AgentMessageList>
    {!atBottom && !searchActive && <button type="button" className="web-button web-jump" data-testid="web-agent-jump-latest" onClick={scrollToEnd}><ArrowDown size={15} aria-hidden="true" /> {t("webchat.jump.latest")}</button>}
    <form className="web-composer" onSubmit={send}>
      {hosted && <div className="web-hosted-details">
        <p data-testid="web-pile-in-ai-provider">{t("webchat.hosted.provider", { provider: hosted.providerLabel })}{" "}
          <a href={desktopOrigin ? new URL("/privacy#pile-in-ai", desktopOrigin).href : "/privacy#pile-in-ai"} target="_blank" rel="noopener noreferrer" data-testid="web-pile-in-ai-privacy">{t("webchat.hosted.privacy")}</a>
        </p>
        <p data-testid="web-pile-in-ai-status" role="status">
          {checkingHosted || !historyHosted ? null : hostedStatus(hosted)}
        </p>
        {onOpenGuide && <button type="button" className="web-button" onClick={onOpenGuide} data-testid="web-pile-in-ai-guide">{t("webchat.hosted.guide")}</button>}
      </div>}
      {actionError && <p className="web-action-error" role="alert" data-testid="web-agent-error">{actionError}</p>}
      {blockedReason && <p className="web-attempt-hint" role="status" data-testid="web-agent-send-blocked">{blockedReason}</p>}
      {retryReused && <p className="web-attempt-hint" role="status" data-testid="web-agent-retry-reused">{t("webchat.hint.retryReused")}</p>}
      {paste.dropped > 0 && <p className="web-attempt-hint" role="status" data-testid="web-agent-paste-notice">{composerPasteNotice(paste.dropped, paste.limit)}</p>}
      {controlDraft && <p className="web-attempt-hint" role="status" data-testid="web-agent-control-notice">{controlCharactersNotice()}
        <button type="button" className="web-button" data-testid="web-agent-control-cleanup" onClick={() => {
          updateDraft(stripControlCharacters(draft));
          composerInput.current?.focus();
        }}>{t("friends.chat.cleanControl")}</button></p>}
      {preview && !preview.cleared && !pendingProcessorChanged && !sending && !confirmedJob && <p className="web-attempt-hint" role="status">{t("webchat.hint.unconfirmed")}</p>}
      {attempt?.abandoned && <p className="web-attempt-hint" role="status" data-testid="web-agent-abandoned-note">
        {t("webchat.hint.abandonedNote")}</p>}
      {diverged && <p className="web-attempt-hint" role="status" data-testid="web-agent-abandoned-changed">
        {t("card.pending.abandonedChanged")}</p>}
      {Boolean(files.length) && <ul className="web-file-list">
        {files.map((file, index) => <li key={`${file.name}-${index}`}>
          <Paperclip size={14} aria-hidden="true" />{file.name}
          <button type="button" className="web-icon-button" aria-label={t("webchat.file.remove", { name: file.name })} title={t("webchat.file.remove", { name: file.name })} onClick={() => setFiles(current => current.filter((_, i) => i !== index))}><X size={14} aria-hidden="true" /></button>
        </li>)}
      </ul>}
      <ForwardDraft destination={"agent/" + agent.id} draft={draft} limit={4000} change={updateDraft} locked={!!routing || !!attempt} />
      {reply && <ReplyPreview editor={composerInput} {...reply} cancel={() => setReply(undefined)} />}
      <AgentComposer name={agent.name} input={composerInput} draft={draft} change={updateDraft} routing={routing}
        onPaste={routing ? undefined : paste.onPaste} tools={<>
        {!hosted && <><input ref={fileInput} type="file" accept=".txt,.md,.csv,.tsv,.json,.log,.yaml,.yml" multiple hidden
          data-testid="web-agent-file-input" disabled={routing} onChange={event => void attachFiles(event)} />
        <button type="button" className="im-icon" aria-label={t("webchat.file.attach")} title={t("webchat.file.attachTitle")}
          data-testid="web-agent-attach" disabled={routing || readingFiles} onClick={() => fileInput.current?.click()}>
          <Paperclip size={18} aria-hidden="true" />
        </button></>}
      </>} send={preview && !preview.cleared && !pendingProcessorChanged && !sending && !confirmedJob && !draft.trim()
        ? <button type="submit" className="im-send" disabled={readingFiles || clearConfirm || hostedUnavailable || Boolean(historyAction)} data-testid="web-agent-send">{t("card.pending.retry")}</button>
        : <ChatSendButton testId="web-agent-send" label={t("runner.send")} disabled={routing || readingFiles || clearConfirm || Boolean(historyAction) || !draft.trim() || controlDraft || !loaded || hostedUnavailable}
            sending={sending && !draft.trim()} />} />
    </form>
  </AgentConversation></MessageActions>;
}
