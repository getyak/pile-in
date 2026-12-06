import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { AppWindow, Laptop, Terminal } from "lucide-react";
import { ShareField } from "./FriendShare";
import { RichText } from "./Markdown";
import { ChatComposer } from "./ChatComposer";
import { ChatSendButton } from "./ChatMessage";
import { submitComposerOnEnter } from "./ComposerEmojiButton";
import { RequestError } from "./api";
import { webSessionChanged } from "./web-agent-api";
import { pairedRunnerAction, pairedRunnerSummary, readPairedRunnerCatalog, type PairedRunner } from "./paired-runner-api";

type Turn = {
  id: string;
  outgoingClientId?: string;
  text: string;
  reply: string | null;
  status: "queued" | "running" | "cancelling" | "completed" | "failed" | "cancelled";
  reason: string | null;
};
type Chat = { runner: PairedRunner; turns: Turn[]; nextBefore: string | null; historyLoaded?: boolean };
type Pair = { code: string; expiresAt: string };
type PendingSend = { clientId: string; text: string; jobId?: string; detached?: true; abandoned?: true };
type Draft = { text: string; pending: PendingSend | null };

const failureReason: Record<string, string> = {
  execution_timeout: "本机 Agent 等待超时。", runner_stopped: "运行器停止，本次回复未完成。",
  queue_timeout: "运行器未在时限内领取消息。", lease_expired: "与运行器失去联系，本次回复未完成。",
  stop_unconfirmed: "无法确认本机进程已经停止。", runner_revoked: "配对已撤销。",
};
const turnStatus = { queued: "正在等待本机领取。", running: "本机 Agent 正在回复。", cancelling: "正在等待本机确认停止。", cancelled: "已取消。" };
const statusNotes: Partial<Record<PairedRunner["status"], string>> = {
  waiting: "这台设备还没有启动运行器。在设备上运行 node runner.mjs run 之后即可发送。",
  offline: "设备已离线。恢复连接后可以继续发送，已提交的消息不会重复执行。",
  stopped: "运行器已停止。在设备上重新启动后可以继续发送。",
  configuration_changed: "设备上的助手配置有变化。请在设备上运行 node runner.mjs doctor 检查后再发送。",
  stop_unconfirmed: "上一次停止没有确认。请在设备上检查残留进程，再重新启动运行器。",
  revoked: "配对已撤销，这台设备不能再接收消息。",
};
const statusNote = (runner: PairedRunner) => runner.ready ? undefined : statusNotes[runner.status];
const archivePath = "/downloads/pile-in-runner";
const platforms = [
  { id: "darwin", label: "macOS", detail: "", Icon: Laptop },
  { id: "wsl2", label: "Windows", detail: "需要 WSL 2", Icon: AppWindow },
  { id: "linux", label: "Linux", detail: "", Icon: Terminal },
] as const;
const message = (error: unknown) => error instanceof RequestError ? error.message : "暂时无法连接本机运行器。";
const shellArgument = (value: string) => "'" + value.replace(/'/g, "'\\''") + "'";
const readChat = (actorCode: string | undefined, runnerId: string, signal?: AbortSignal, before?: string) =>
  pairedRunnerAction<Chat>(actorCode, "chat", { runnerId, limit: 30, ...(before ? { before } : {}) }, signal);
const draftKey = (account: string, runnerId: string) => `agentroom.runner-draft.${account}.${runnerId}`;
const defaultDraft: Draft = { text: "", pending: null };

function storedDraft(account: string | undefined, runnerId: string): Draft {
  if (!account) return defaultDraft;
  try {
    const value = JSON.parse(sessionStorage.getItem(draftKey(account, runnerId)) || "null");
    if (typeof value?.text !== "string" || value.text.length > 4000) return defaultDraft;
    const pending = value.pending;
    if (!pending || typeof pending.clientId !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(pending.clientId) ||
        typeof pending.text !== "string" || !pending.text.trim() || pending.text.length > 4000) {
      return { text: value.text, pending: null };
    }
    return { text: pending.detached !== true && value.text.trim() === pending.text ? "" : value.text,
      pending: { clientId: pending.clientId, text: pending.text, jobId: typeof pending.jobId === "string" ? pending.jobId : undefined, detached: true,
        ...(pending.abandoned === true ? { abandoned: true as const } : {}) } };

  } catch { return defaultDraft; }
}

function latestChat(previous: Chat | undefined, next: Chat | undefined) {
  if (!previous?.historyLoaded || previous.runner.id !== next?.runner.id) return next;
  const turns = new Map(previous.turns.map(turn => [turn.id, turn]));
  for (const turn of next.turns) turns.set(turn.id, turn);
  return { ...next, turns: [...turns.values()], nextBefore: previous.nextBefore, historyLoaded: true };
}

type PairedRunnerPanelProps = {
  heading?: ReactNode;
  initiallySetupOpen?: boolean;
  accountScope?: string;
  conversationId?: string;
  onOpenConversation?: (runnerId: string) => void;
  onSessionChanged?: () => void;
};

export function PairedRunnerPanel(props: PairedRunnerPanelProps) {
  return <RunnerPanel key={JSON.stringify([props.accountScope, props.conversationId])} {...props} />;
}

function RunnerPanel({ heading, initiallySetupOpen = false, accountScope, conversationId, onOpenConversation, onSessionChanged }: PairedRunnerPanelProps) {
  const [expanded, setExpanded] = useState(false);
  const unfolded = Boolean(conversationId || heading) || expanded;
  const [runners, setRunners] = useState<PairedRunner[]>([]);
  const [catalogRead, setCatalogRead] = useState(false);
  const [selected, setSelected] = useState(conversationId || "");
  const [chat, setChat] = useState<Chat>();
  const [setupOpen, setSetupOpen] = useState(initiallySetupOpen);
  const setupId = useId();
  const [platform, setPlatform] = useState<PairedRunner["platform"] | "">("");
  const [pair, setPair] = useState<Pair>();
  const [harness, setHarness] = useState<PairedRunner["harness"]>("codex");
  const [initialDraft] = useState(() => conversationId ? storedDraft(accountScope, conversationId) : defaultDraft);
  const [draft, setDraft] = useState(initialDraft.text);
  const [pendingSend, setPendingSend] = useState(initialDraft.pending);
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
  const loadingScroll = useRef<{ height: number; top: number } | null>(null);
  const headId = chat?.turns[0]?.id;
  const tailId = chat?.turns.at(-1)?.id;
  const tailStatus = chat?.turns.at(-1)?.status;
  const committed = pendingSend && chat?.turns.some(turn =>
    turn.id === pendingSend.jobId || turn.outgoingClientId === pendingSend.clientId);
  const outgoing = committed || pendingSend?.abandoned ? null : pendingSend;
  const pendingRetry = pendingSend && !pendingSend.abandoned ? pendingSend : null;
  const pairExpired = pair !== undefined && Date.parse(pair.expiresAt) <= Date.now();

  useLayoutEffect(() => {
    if (messages.current && loadingScroll.current) {
      const { height, top } = loadingScroll.current;
      messages.current.scrollTop = top + messages.current.scrollHeight - height;
      loadingScroll.current = null;
      return;
    }
    if (messages.current) messages.current.scrollTop = messages.current.scrollHeight;
  }, [headId, tailId, tailStatus, outgoing?.clientId]);

  const sessionFailed = useCallback((error: unknown) => {
    if (!webSessionChanged(error)) return;
    latest.current++;
    setSessionInvalid(true);
    setChat(undefined);
    setRunners([]);
    setPair(undefined);
    onSessionChanged?.();
  }, [onSessionChanged]);

  useEffect(() => {
    if (!unfolded || sessionInvalid) return;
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
          selected ? readChat(accountScope, selected, controller.signal) : undefined,
        ]);
        if (controller.signal.aborted || request !== latest.current) return;
        if (state) { setRunners(state); setCatalogRead(true); }
        setChat(previous => latestChat(previous, current));
        setConnectionError("");
      } catch (error) {
        if (!controller.signal.aborted && request === latest.current) {
          setConnectionError(message(error));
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
    void poll();
    return () => { controller.abort(); window.clearTimeout(timeout); document.removeEventListener("visibilitychange", wake); };
  }, [accountScope, conversationId, selected, sessionFailed, sessionInvalid, unfolded]);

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
    loadingScroll.current = null;
    setSelected(runnerId);
    setChat(undefined);
    setDraft(saved.text);
    setConfirm(false);
    setError("");
  }

  async function refresh(runnerId: string) {
    const request = ++latest.current;
    const next = await readChat(accountScope, runnerId);
    if (request !== latest.current) return;
    setRunners(previous => previous.map(runner => runner.id === next.runner.id ? next.runner : runner));
    setChat(previous => latestChat(previous, next));
  }

  function loadOlder() {
    if (!chat?.nextBefore) return;
    const { runner, nextBefore } = chat;
    void apply(async () => {
      setChat(previous => previous && { ...previous, historyLoaded: true });
      const page = await readChat(accountScope, runner.id, undefined, nextBefore);
      const box = messages.current;
      if (box && page.turns.length) loadingScroll.current = { height: box.scrollHeight, top: box.scrollTop };
      setChat(previous => previous?.runner.id === runner.id ? {
        ...previous, turns: [...page.turns, ...previous.turns], nextBefore: page.nextBefore,
      } : previous);
    });
  }

  function send() {
    if (!chat || applying.current || sessionInvalid || committed || awaiting.current?.jobId) return;
    const runnerId = chat.runner.id;
    const retry = awaiting.current && !awaiting.current.abandoned ? awaiting.current : null;
    const text = draft.trim();
    // An abandoned send keeps its client id, so retyping the same text cannot run the request twice.
    const reused = pendingSend?.abandoned && pendingSend.text === text
      ? { clientId: pendingSend.clientId, text, detached: true as const } : null;
    const input: PendingSend | null = retry ?? reused ?? (text ? {
      clientId: crypto.randomUUID(), text, detached: true,
    } : null);
    if (!input) return;
    if (!retry) {
      if (!saveDraft(runnerId, "", input, true)) {
        setError("无法在此设备保存待发消息，草稿已保留。");
        return;
      }
      selectPending(input);
      setDraft("");
    }
    void apply(async () => {
      const { jobId } = await pairedRunnerAction<{ jobId: string }>(accountScope, "send",
        { runnerId, clientId: input.clientId, text: input.text });
      const saved = accountScope ? storedDraft(accountScope, runnerId) : drafts.current.get(runnerId);
      if (awaiting.current?.clientId === input.clientId && saved?.pending?.clientId === input.clientId) {
        const confirmed = { ...input, jobId };
        saveDraft(runnerId, saved.text, confirmed);
        selectPending(confirmed);
      }
      await refresh(runnerId);
    });
  }

  const waiting = chat?.turns.some(turn => ["queued", "running", "cancelling"].includes(turn.status));
  const downloads = <>
    <a className="friends-text" href={archivePath} download data-testid="runner-download">下载运行器</a>
    <a className="friends-text" href="/downloads/pile-in-runner-checksum" download>SHA-256</a>
  </>;
  const management = !sessionInvalid && !conversationId && <>
      <div className="runner-management-bar">
        {heading}
        <div className="friends-actions">
          <button className={`friends-button${setupOpen ? "" : " primary"}`} type="button" disabled={busy}
            data-testid="runner-setup-open" aria-expanded={setupOpen} aria-controls={setupOpen ? setupId : undefined} onClick={() => {
              setSetupOpen(!setupOpen);
              setPair(undefined);
              setNotice("");
              setError("");
            }}>
            <Laptop size={15} aria-hidden="true" /> {setupOpen ? "收起接入步骤" : "添加设备"}
          </button>
          {!heading && !setupOpen && downloads}
        </div>
      </div>
      {setupOpen && <div className="runner-setup" id={setupId} data-testid="runner-setup">
        <fieldset className="runner-platforms" disabled={busy} data-testid="runner-platform">
          <legend>选择运行 Agent 的主机系统</legend>
          <div className="runner-platform-options">
            {platforms.map(({ id, label, detail, Icon }) => <label className="runner-platform-option" key={id}>
              <Icon size={19} aria-hidden="true" />
              <span><strong>{label}</strong>{detail && <small>{detail}</small>}</span>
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
            <h3>准备运行环境</h3>
            {platform === "wsl2" && <div className="runner-wsl-help" data-testid="runner-wsl-help">
              <p>在 PowerShell 运行 <code>wsl --list --verbose</code>，确认发行版为版本 2。用 <code>wsl --distribution &lt;发行版名称&gt;</code> 进入该发行版，再运行 <code>cd ~</code>。</p>
              <p>请在同一个 WSL 2 发行版内安装 Node.js、配置助手并执行下面的命令。</p>
              <p>原生 Windows 入口尚未开放，目前只提供已验收的 WSL 2 路径。</p>
              <a className="friends-text" href="https://learn.microsoft.com/windows/wsl/install" target="_blank" rel="noreferrer">安装 WSL 2</a>
            </div>}
            <label className="friends-field">主机上已配置的助手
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
            <ShareField label={platform === "wsl2" ? "在 WSL 终端下载并解压" : "在主机终端下载并解压"}
              value={`curl -fSLo pile-in-runner.tar.gz ${shellArgument(location.origin + archivePath)} && tar -xzf pile-in-runner.tar.gz && cd agentroom-runner`}
              testId="runner-install-command" onCopied={setNotice} />
            <div className="friends-actions">{downloads}</div>
            <p className="friends-muted">需要 Node.js 22.13+。在解压目录运行 <code>node runner.mjs doctor --harness {harness}</code> 检查配置。</p>
          </section>
          <section className="runner-setup-step">
            <h3>配对并启动</h3>
            {!pair && <p className="friends-muted">配置检查通过后，生成五分钟内有效的配对码。</p>}
            <button className={`friends-button${pair ? "" : " primary"}`} type="button" disabled={busy} data-testid="runner-pair-start"
              onClick={() => void apply(async () => setPair(await pairedRunnerAction<Pair>(accountScope, "start-pair", { platform, harness })))}>
              {pair ? "重新生成配对码" : "生成配对码"}
            </button>
            {pair && <>
              <ShareField label="在解压目录运行配对命令" value={`node runner.mjs pair --origin ${shellArgument(location.origin)} --harness ${harness}`}
                testId="runner-pair-command" onCopied={setNotice} />
              {!pairExpired && <ShareField label="一次性配对码" value={pair.code} testId="runner-pair-code" onCopied={setNotice} />}
              <p className="friends-muted">将配对码粘贴到终端提示中。配对后运行 <code>node runner.mjs run</code>，等主机显示「在线 · 就绪」。</p>
              {pairExpired
                ? <small role="status" data-testid="runner-pair-expired">配对码已过期，请重新生成。</small>
                : <small>配对码有效至 <time dateTime={pair.expiresAt}>{new Date(pair.expiresAt).toLocaleTimeString()}</time>。</small>}
            </>}
          </section>
          {notice && <small role="status">{notice}</small>}
        </>}
      </div>}
      {catalogRead && runners.length === 0 && <p className="friends-muted" role="status" data-testid="runner-empty">
        还没有连接设备。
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
      {selected && !chat && !connectionError && <small role="status">正在读取本机对话…</small>}
      {chat && <section className="friends-chat runner-conversation" data-testid="runner-chat">
        <div className="friends-row">
          <span><strong>{chat.runner.name}</strong><small>{pairedRunnerSummary(chat.runner)}</small>
            {chat.runner.lastSeenAt && <small>上次连接 <time dateTime={chat.runner.lastSeenAt}>{new Date(chat.runner.lastSeenAt).toLocaleString()}</time></small>}
          </span>
          {!chat.runner.revoked && !confirm && <button type="button" className="friends-text" disabled={busy} data-testid="runner-ask-revoke" onClick={() => setConfirm(true)}>撤销配对</button>}
          {confirm && <div className="friends-actions">
            <button type="button" className="friends-button" disabled={busy} data-testid="runner-revoke"
              onClick={() => void apply(async () => {
                await pairedRunnerAction(accountScope, "revoke", { runnerId: chat.runner.id });
                selectPending(null);
                setDraft("");
                saveDraft(chat.runner.id, "", null);
                setConfirm(false);
                await refresh(chat.runner.id);
              })}>确认撤销</button>
            <button type="button" className="friends-text" disabled={busy} onClick={() => setConfirm(false)}>取消</button>
          </div>}
        </div>
        {statusNote(chat.runner) && <p className="runner-status-note" role="status" data-testid="runner-status-note" data-status={chat.runner.status}>{statusNote(chat.runner)}</p>}
        {chat.nextBefore && <button type="button" className="friends-text" disabled={busy} data-testid="runner-load-older" onClick={loadOlder}>加载更早的消息</button>}
        <div className="friends-messages runner-timeline" aria-live="polite" data-testid="runner-messages" ref={messages}>
          {chat.turns.map(turn => <div key={turn.id} className="friends-chat runner-turn">
            <div className="friends-message mine"><span>{turn.text}</span></div>
            {turn.reply && <div className="friends-message" data-testid={`runner-reply-${turn.id}`}><RichText text={turn.reply} /></div>}
            {turn.status === "failed" && <small>{failureReason[turn.reason || ""] || "本次运行未完成。"}</small>}
            {turn.status !== "failed" && turn.status !== "completed" && <small>{turnStatus[turn.status]}</small>}
            {!chat.runner.revoked && (turn.status === "queued" || turn.status === "running") && <button type="button" className="friends-text"
              disabled={busy} data-testid={`runner-cancel-${turn.id}`} onClick={() => void apply(async () => {
                await pairedRunnerAction(accountScope, "cancel", { runnerId: chat.runner.id, jobId: turn.id });
                await refresh(chat.runner.id);
              })}>取消运行</button>}
          </div>)}
          {outgoing && !chat.runner.revoked && <div className="friends-message mine" data-testid="runner-pending-message">
            <span>{outgoing.text}</span>
            <small role="status">{busy ? "发送中…" : outgoing.jobId ? "已发送，正在同步…" : "发送尚未确认"}</small>
            {!busy && !outgoing.jobId && <button className="friends-text" type="button" data-testid="runner-pending-discard" onClick={() => {
              // The runner may already have received this message, so its client id stays stored for an identical retry.
              saveDraft(chat.runner.id, draft, { ...outgoing, abandoned: true });
              selectPending({ ...outgoing, abandoned: true });
            }}>放弃这条消息</button>}
          </div>}
          {pendingSend?.abandoned && !committed && <div className="friends-message mine runner-abandoned-message" data-testid="runner-abandoned-message">
            <span>{pendingSend.text}</span>
            <small role="status">已放弃，可能已经发出。</small>
          </div>}
        </div>
        {pendingSend?.abandoned && <p className="runner-status-note" role="status" data-testid="runner-abandoned-note">
          已放弃一条可能已经发出的消息。重新发送相同内容不会重复执行。</p>}
        {pendingSend?.abandoned && !committed && draft.trim() && draft.trim() !== pendingSend.text && <p className="runner-status-note" role="status" data-testid="runner-abandoned-changed">
          内容与上次不同，这次会作为新消息发送，可能重复执行。</p>}
        {!chat.runner.revoked && <form onSubmit={event => { event.preventDefault(); send(); }}>
          <ChatComposer send={pendingRetry && !pendingRetry.jobId
            ? <button type="submit" className="im-send" data-testid="runner-send" disabled={busy || Boolean(committed)}>重试发送</button>
            : <ChatSendButton testId="runner-send" label="发送" sending={busy}
              disabled={busy || Boolean(pendingRetry?.jobId) || Boolean(committed) || waiting || !chat.runner.ready || !draft.trim()} />}>
            <textarea rows={1} maxLength={4000} data-testid="runner-message" value={draft}
              aria-label={`发给 ${chat.runner.name}`} placeholder={`发给 ${chat.runner.name}`}
              onKeyDown={submitComposerOnEnter}
              onChange={event => { setDraft(event.target.value); saveDraft(chat.runner.id, event.target.value, awaiting.current); }} />
          </ChatComposer>
        </form>}
      </section>}
    </>}
  </div>;
  if (conversationId || heading) return <div className="runner-panel" data-testid="runner-panel">{content}</div>;
  return <details open={expanded} className="friends-card" data-testid="runner-panel" onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary><Laptop size={16} aria-hidden="true" /> 本机 Agent</summary>
    {content}
  </details>;
}
