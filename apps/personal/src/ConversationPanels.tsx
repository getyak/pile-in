import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Download, FileText, Loader2, ShieldCheck, Trash2, X } from "lucide-react";
import { api, key } from "./api";
import { desktopBridge } from "./native";
import { RichText } from "./Markdown";
import { WorkingDirectories } from "./WorkingDirectories";
import { Connections } from "./Connections";
import { WorkspaceTools } from "./WorkspaceTools";
import { Friends } from "./Friends";
import { t as translate } from "@agentstudio/i18n";
import { LanguageSettings } from "./LanguageSettings";
import { useI18n } from "./use-i18n";
import type { AgentPickerTab } from "./LocalAgentPicker";
import type { Artifact, Attachment, Bootstrap, Decision, Run } from "./types";
import "./preferences.css";

type PreferenceTab = "directories" | "connections" | "account" | "im" | "language" | "notifications" | "memory" | "about" | "testing";

const errorText = (error: unknown) => error instanceof Error ? error.message : translate("preferences.connectionError");
const storage = {
  get<T>(name: string, fallback: T): T {
    try { return JSON.parse(localStorage.getItem(`agentstudio.personal.${name}`) || "null") ?? fallback; } catch { return fallback; }
  },
  set(name: string, value: unknown) {
    try { localStorage.setItem(`agentstudio.personal.${name}`, JSON.stringify(value)); } catch { /* Reading remains available when preferences cannot be saved. */ }
  },
};

export function Modal({
  title,
  children,
  onClose,
  className = "",
  anchor,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  className?: string;
  anchor?: HTMLElement;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const previous = anchor ?? (document.activeElement as HTMLElement | null);
    dialog.showModal();

    const place = () => {
      if (!anchor) return;
      const viewportInset = 12;
      const gap = 8;
      const trigger = anchor.getBoundingClientRect();
      const { width, height } = dialog.getBoundingClientRect();
      const below = trigger.bottom + gap;
      const above = trigger.top - height - gap;
      const bottom = window.innerHeight - height - viewportInset;
      const top = below <= bottom || above < viewportInset ? below : above;
      dialog.style.left = `${Math.max(viewportInset, Math.min(trigger.left, window.innerWidth - width - viewportInset))}px`;
      dialog.style.top = `${Math.max(viewportInset, Math.min(top, bottom))}px`;
    };

    let observer: ResizeObserver | undefined;
    if (anchor) {
      place();
      observer = new ResizeObserver(place);
      observer.observe(anchor);
      observer.observe(dialog);
      window.addEventListener("resize", place);
    }
    return () => {
      observer?.disconnect();
      if (anchor) window.removeEventListener("resize", place);
      dialog.close();
      previous?.focus({ preventScroll: true });
    };
  }, [anchor]);
  return (
    <dialog
      ref={ref}
      data-testid="personal-modal"
      className={`modal ${className}`}
      data-anchored={anchor ? "" : undefined}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        closeRef.current();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) closeRef.current();
      }}
    >
      <div className="modal-inner">
        <header className="modal-header">
          <h2>{title}</h2>
          <button
            className="icon-button"
            type="button"
            data-testid="personal-modal-close"
            aria-label="关闭"
            onClick={onClose}
          >
            <X size={20} />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}

export function Reader({
  artifact,
  sources,
  onClose,
}: {
  artifact: Artifact;
  sources: Attachment[];
  onClose: () => void;
}) {
  const [body, setBody] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [sourceError, setSourceError] = useState("");
  const [large, setLarge] = useState(storage.get("large-type", false));
  const [source, setSource] = useState<Attachment | null>(null);
  const [downloadNote, setDownloadNote] = useState("");
  const [saving, setSaving] = useState(false);
  const desktop = desktopBridge();
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let current = true;
    api<Artifact>(`/artifacts/${artifact.id}`)
      .then((result) => {
        if (current) setBody(result.body ?? "");
      })
      .catch((e) => {
        if (current) setError(errorText(e));
      });
    return () => {
      current = false;
    };
  }, [artifact.id]);
  useEffect(() => {
    if (body !== null && scroll.current)
      scroll.current.scrollTop = storage.get(`reader.${artifact.id}`, 0);
  }, [body, artifact.id]);
  return (
    <Modal
      title={artifact.title}
      onClose={onClose}
      className={`reader-modal${large ? " large-type" : ""}`}
    >
      <div className="reader-toolbar">
        <span>
          <FileText size={14} /> Markdown
        </span>
        <div>
          <button
            className="text-button"
            data-testid="personal-reader-font"
            aria-pressed={large}
            onClick={() => {
              setLarge(!large);
              storage.set("large-type", !large);
            }}
          >
            字号 {large ? "大" : "标准"}
          </button>
          {desktop ? <button
            className="text-button"
            data-testid="personal-reader-download"
            disabled={saving}
            onClick={async () => {
              setSaving(true);
              setDownloadNote("");
              try {
                const result = await desktop.saveArtifact(artifact.id);
                if (!result.cancelled) setDownloadNote(`已保存 ${result.fileName ?? "报告"}`);
              } catch (error) {
                setDownloadNote(errorText(error));
              } finally {
                setSaving(false);
              }
            }}
          >
            <Download size={15} />
            {saving ? "正在保存…" : "存储原文…"}
          </button> : <a
            className="text-button"
            data-testid="personal-reader-download"
            href={`/api/artifacts/${artifact.id}/download`}
            download
          >
            <Download size={15} />
            下载原文
          </a>}
        </div>
      </div>
      {downloadNote && <p className="native-save-note" role="status" data-testid="personal-save-receipt">{downloadNote}</p>}
      <div
        className="reader-scroll"
        ref={scroll}
        data-testid="personal-reader"
        onScroll={(event) =>
          storage.set(`reader.${artifact.id}`, event.currentTarget.scrollTop)
        }
      >
        {error ? (
          <p role="alert" className="error-text">
            {error}
          </p>
        ) : body === null ? (
          <p className="muted">
            <Loader2 size={16} className="working" /> 正在打开原文…
          </p>
        ) : (
          <RichText
            text={body}
            reading
            onSource={(id) => {
              const found = sources.find((item) => item.id === id);
              if (found) setSource(found);
              else
                setSourceError(
                  "这处引用没有对应的已保存资料，报告仍可继续阅读。",
                );
            }}
          />
        )}
        {sourceError && (
          <p className="error-text" role="alert">
            {sourceError}
          </p>
        )}
        <footer className="verification">
          <ShieldCheck size={16} />
          <div>
            <strong>
              {artifact.verifiedAt ? "文件已读回校验" : "尚无文件校验证据"}
            </strong>
            <p>校验说明保存的文件字节一致；内容判断仍可在对话中继续修订。</p>
            <details>
              <summary>查看文件指纹</summary>
              <code>{artifact.sha256}</code>
              <p>
                {artifact.size.toLocaleString()} 字节
                {artifact.verifiedAt
                  ? `，校验于 ${new Date(artifact.verifiedAt).toLocaleString("zh-CN")}`
                  : ""}
              </p>
            </details>
          </div>
        </footer>
      </div>
      {source && (
        <Modal
          title={source.name}
          onClose={() => setSource(null)}
          className="reader-modal"
        >
          <div className="reader-scroll">
            <p className="section-intro">
              这份原文随当前事情保存。关闭后继续阅读报告。
            </p>
            <RichText text={source.text} reading />
          </div>
        </Modal>
      )}
    </Modal>
  );
}

export function Preferences({
  data,
  onRefresh,
  onClose,
  initialTab = "connections",
  onWelcome,
  onOpenAgentPicker,
  runs,
  matrixSettings,
  notificationSettings,
  pendingAddress,
  onPendingAddressUsed,
}: {
  data: Bootstrap;
  onRefresh: () => Promise<void>;
  onClose: () => void;
  initialTab?: PreferenceTab;
  onWelcome?: () => void;
  onOpenAgentPicker: (tab: AgentPickerTab) => void;
  runs?: readonly Run[];
  matrixSettings?: ReactNode;
  notificationSettings?: ReactNode;
  pendingAddress?: string;
  onPendingAddressUsed?: () => void;
}) {
  const { t } = useI18n();
  const [tab, setTab] = useState<PreferenceTab>(initialTab);
  const [memory, setMemory] = useState("");
  const [allowSilence, setAllowSilence] = useState(data.settings.im?.allowSilence ?? true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [verticalTabs, setVerticalTabs] = useState(() => window.matchMedia("(min-width: 641px)").matches);
  useEffect(() => {
    const media = window.matchMedia("(min-width: 641px)");
    const update = () => setVerticalTabs(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  const mutate = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await work();
      await onRefresh();
      setMemory("");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title={t("preferences.title")} onClose={onClose} className="preferences-modal">
      <div className="preferences-layout">
      <div className="preference-tabs" role="tablist" aria-label={t("preferences.tablist")} aria-orientation={verticalTabs ? "vertical" : "horizontal"} onKeyDown={event => {
        if (!["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : (index + (["ArrowDown", "ArrowRight"].includes(event.key) ? 1 : -1) + buttons.length) % buttons.length;
        buttons[next]?.focus();
        buttons[next]?.click();
      }}>
        {(
          [
            ["connections", t("preferences.tabs.connections")],
            ["language", t("settings.language")],
            ...(desktopBridge()?.chooseExecutionProject ? [["directories", t("preferences.tabs.directories")]] as const : []),
            ["account", t("preferences.tabs.account")],
            ["im", t("preferences.tabs.im")],
            ...(notificationSettings ? [["notifications", t("preferences.tabs.notifications")]] as const : []),
            ["memory", t("preferences.tabs.memory")],
            ["about", t("preferences.tabs.about")],
            ["testing", t("preferences.tabs.testing")],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            data-testid={`personal-tab-${id}`}
            role="tab"
            id={`preference-tab-${id}`}
            aria-controls="preference-panel"
            aria-selected={tab === id}
            tabIndex={tab === id ? 0 : -1}
            onClick={() => {
              setTab(id);
              setError("");
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="preferences-content" key={tab} id="preference-panel" role="tabpanel" aria-labelledby={`preference-tab-${tab}`} tabIndex={0} data-testid="personal-preference-panel">
        {tab === "im" && <section className="im-preferences" data-testid="im-preferences"><h3>{t("preferences.tabs.im")}</h3><label className="im-silence-toggle"><input type="checkbox" data-testid="im-allow-silence" checked={allowSilence} disabled={busy} onChange={event => { const next = event.target.checked; setAllowSilence(next); void mutate(async () => { try { return await api("/im/settings", { version: data.settings.im?.version ?? 0, allowSilence: next, clientId: key() }); } catch (error) { setAllowSilence(data.settings.im?.allowSilence ?? true); throw error; } }); }} /><span>{t("preferences.allowSilence")}</span></label><p className="section-intro">{t("preferences.silenceIntro")}</p><p className="im-field-hint">{t("preferences.silenceHint")}</p></section>}
        {tab === "directories" && <WorkingDirectories />}
        {tab === "notifications" && notificationSettings}
        {tab === "language" && <LanguageSettings />}
        {tab === "account" && <><Friends accountOnly />{matrixSettings}</>}
        {tab === "testing" && <WorkspaceTools onRefresh={onRefresh} onWelcome={onWelcome} />}
        {tab === "connections" && (
          <Connections data={data} runs={runs} onRefresh={onRefresh} onOpenAgentPicker={onOpenAgentPicker} pendingAddress={pendingAddress} onPendingAddressUsed={onPendingAddressUsed} />
        )}
        {tab === "memory" && (
          <>
            <p className="section-intro">{t("preferences.memoryIntro")}</p>
            {data.memories.length === 0 && (
              <p className="quiet-empty">{t("preferences.memoryEmpty")}</p>
            )}
            {data.memories.map((item) => (
              <div key={item.id} className="memory-row">
                <p>{item.text}</p>
                <button
                  className="icon-button"
                  aria-label={t("preferences.memoryRemove")}
                  disabled={busy}
                  onClick={() =>
                    void mutate(() =>
                      api(`/memories/${item.id}`, undefined, "DELETE"),
                    )
                  }
                >
                  <Trash2 size={16} />
                </button>
              </div>
            ))}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void mutate(() =>
                  api("/memories", { text: memory, clientId: key() }),
                );
              }}
            >
              <label className="sr-only" htmlFor="memory-input">{t("preferences.memoryInputLabel")}</label>
              <textarea
                id="memory-input"
                data-testid="personal-memory-input"
                value={memory}
                onChange={(e) => setMemory(e.target.value)}
                placeholder={t("preferences.memoryPlaceholder")}
                rows={3}
                required
                maxLength={4000}
              />
              <div className="form-actions">
                <button
                  className="primary-button"
                  data-testid="personal-memory-save"
                  disabled={busy || !memory.trim()}
                >
                  {t("preferences.memorySave")}
                </button>
              </div>
            </form>
          </>
        )}
        {tab === "about" && (
          <div className="about-copy">
            <h3>Pile In</h3>
            <h3>{t("preferences.aboutTagline")}</h3>
            <p>{t("preferences.aboutLocalService")}</p>
            <h3>{t("preferences.aboutAccountTitle")}</h3>
            <p>{t("preferences.aboutAccountData", { agent: data.settings.localAgentId === "claude" ? "Claude Code" : "Codex" })}</p>
            <p>{t("preferences.aboutAccountScope")}</p>
            <h3>{t("preferences.aboutDecisionTitle")}</h3>
            <p>{t("preferences.aboutDecisionBody")}</p>
            <h3>{t("preferences.aboutResultTitle")}</h3>
            <p>{t("preferences.aboutResultBody")}</p>
          </div>
        )}
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
      </div>
      </div>
    </Modal>
  );
}

// A long argument used to fill a scroll box that looked finished. The card
// now shows where the value stops and how much is hidden behind the toggle.
const longValueLimit = 240;
function DecisionValue({ value }: { value: unknown }) {
  const [open, setOpen] = useState(false);
  const text = typeof value === "string" ? value : JSON.stringify(value) ?? "";
  if (text.length <= longValueLimit) return <dd>{text}</dd>;
  const head = text.slice(0, longValueLimit).replace(/[\uD800-\uDBFF]$/, "");
  const toggle = (
    <button
      type="button"
      className="decision-value-toggle"
      aria-expanded={open}
      data-testid={`personal-decision-value-${open ? "collapse" : "expand"}`}
      onClick={() => setOpen(current => !current)}
    >
      {open ? "收起" : "展开全部"}
    </button>
  );
  // A collapsed value never scrolls, so its count and toggle cannot hide
  // below a fold. Once open, the toggle sticks to the top of the scroll box
  // while the owner reads the rest of the value.
  return (
    <dd className={open ? "decision-value-open" : "decision-value-collapsed"}>
      {open && toggle}
      {open ? text : `${head}…（共 ${text.length.toLocaleString("en-US")} 个字符）`}
      {!open && toggle}
    </dd>
  );
}

export function DecisionView({
  decision,
  onDecide,
  busy,
  onOpenOriginal,
  onOpenChat,
  onEditTaskTeam,
}: {
  decision: Decision;
  onDecide: (choice: string) => void;
  busy: boolean;
  onOpenOriginal?: () => void;
  onOpenChat?: (threadId: string) => void;
  onEditTaskTeam?: () => void;
}) {
  const pending = decision.state === "pending";
  const provider = decision.kind === "provider_approval";
  const localPermission = decision.kind === "acp_permission";
  const originalOnly = decision.authority === "original_app_only" || decision.capabilities?.response === "original_app";
  const responseState = decision.facts?.response || decision.deliveryState || "not_sent";
  const heading = pending ? originalOnly ? "需要在原应用处理" : provider ? "需要你选择" : "需要你授权这项操作"
    : decision.state === "sending" ? "正在同步你的选择" : decision.state === "unknown" ? "回传结果待核查"
    : decision.state === "cancelled" ? "这项请求已失效" : provider ? responseState === "delivered" ? "选择已送达" : "原卡已处理" : "决定已记录";
  const preview =
    typeof decision.preview === "string"
      ? decision.preview
      : JSON.stringify(decision.preview, null, 2);
  let readable: {
    endpoint?: string;
    params?: { name?: string; arguments?: Record<string, unknown> };
    readback?: { toolName?: string; arguments?: Record<string, unknown>; expected?: { path?: string; equals?: unknown } };
    content?: { request?: string; sources?: { name: string }[] };
  } | null = null;
  try {
    if (!localPermission) readable = JSON.parse(preview);
  } catch {
    /* Protocol-specific previews remain available below. */
  }
  const labels: Record<string, string> = {
    repoName: "仓库",
    question: "问题",
    path: "文件路径",
    url: "网址",
    content: "内容",
    text: "内容",
    title: "标题",
    to: "接收人",
    key: "记录",
    value: "值",
  };
  const receipt: Record<string, string> = {
    not_sent: "未发送",
    sending: "发送中",
    queued: "等待送达",
    delivered: "已送达",
    not_started: "尚未开始",
    running: "进行中",
    completed: "已返回结果",
    failed: "未成功",
    unknown: "待核查",
    verified: "已记录核验范围",
    not_provided: "未提供独立核验",
    cancelled: "已停止本机等待",
    not_observed: "尚未收到操作结果",
    not_required: "未从本机回传",
    stale: "未发送，原请求已变化",
  };
  const localService = (() => {
    try {
      const endpoint = new URL(readable?.endpoint || "");
      return ["127.0.0.1", "localhost", "[::1]"].includes(endpoint.hostname) && /^\/a2a\/[A-Za-z0-9_-]+$/.test(endpoint.pathname);
    } catch { return false; }
  })();
  return (
    <section
      className={`decision${pending ? " decision-pending" : ""}`}
      data-testid="personal-decision"
      data-decision-id={decision.id}
    >
      <div className="decision-heading">
        <span className="decision-dot" />
        <strong>{heading}</strong>
      </div>
      <h3>{decision.title}</h3>
      <p>{decision.summary}</p>
      {decision.kind === "chat_action" && decision.result && <p data-testid="personal-chat-action-result">已完成：{decision.result.title}。{onOpenChat && <button className="im-text-button" data-testid="personal-chat-action-open" onClick={() => onOpenChat(decision.result!.threadId)}>打开聊天</button>}</p>}
      {decision.kind === "provider_approval" && decision.providerSource && <p>{decision.providerSource === "original" ? "已在 Grok Bot 处理，状态已同步" : "从 Pile In 回传给 Grok Bot"}</p>}
      {readable && (
        <dl className="decision-scope" data-testid="personal-decision-scope">
          {decision.identity && (
            <div>
              <dt>使用身份</dt>
              <dd>
                {decision.identity.label}，
                {localService ? "沿用连接时的服务登录；账号归属尚未独立核验" : decision.identity.authentication === "bearer"
                  ? "使用该连接保存的凭据，由服务端验证账号"
                  : "公开访问，不使用账号凭据"}
              </dd>
            </div>
          )}
          {readable.endpoint && (
            <div>
              <dt>发送到</dt>
              <dd>{localService ? `${decision.identity?.label || "个人 Agent"} · 通过这台 Mac 连接` : readable.endpoint}</dd>
            </div>
          )}
          {readable.params?.name && (
            <div data-testid="personal-decision-tool">
              <dt>调用工具</dt>
              <dd>{readable.params.name}</dd>
            </div>
          )}
          {Object.entries(readable.params?.arguments ?? {}).map(
            ([name, value]) => (
              <div key={name}>
                <dt>{labels[name] ?? name}</dt>
                <DecisionValue value={value} />
              </div>
            ),
          )}
          {readable.readback && (
            <>
              <div data-testid="personal-decision-readback">
                <dt>读回核验</dt>
                <dd>
                  {readable.readback.toolName || "未指定读回工具"}；
                  {readable.readback.expected?.path === undefined
                    ? "未提供预期对照，执行后只保存读回回执"
                    : `核对 ${readable.readback.expected.path} 等于 ${JSON.stringify(readable.readback.expected.equals)}`}
                </dd>
              </div>
              {Object.entries(readable.readback.arguments ?? {}).map(
                ([name, value]) => (
                  <div key={`readback-${name}`}>
                    <dt>{`读回 ${labels[name] ?? name}`}</dt>
                    <DecisionValue value={value} />
                  </div>
                ),
              )}
            </>
          )}
          {readable.content?.request && (
            <div>
              <dt>这次要求</dt>
              <DecisionValue value={readable.content.request} />
            </div>
          )}
          {readable.content?.sources && readable.content.sources.length > 0 && (
            <div>
              <dt>所附资料</dt>
              <dd>
                {readable.content.sources
                  .map((source) => source.name)
                  .join("、")}
              </dd>
            </div>
          )}
        </dl>
      )}
      <details open={localPermission || undefined}>
        <summary data-testid="personal-decision-preview-open">{localPermission ? '本次操作的参数与目标' : '查看完整发送内容与技术信息'}</summary>
        <pre className="decision-preview" data-testid="personal-decision-preview" tabIndex={0}>
          {preview}
        </pre>
      </details>
      {pending && originalOnly ? <div className="decision-original" data-testid="personal-decision-original"><p>请在原应用中处理这项权限，状态会同步到这里。</p>{onOpenOriginal && <button className="secondary-button" data-testid="personal-decision-open-original" onClick={onOpenOriginal}>打开原应用</button>}</div> : pending ? (
        <>
        <div className="decision-actions">
          {decision.choices.map((choice) => (
            <button
              key={choice.key}
              className={
                (choice.key === "approve" || localPermission && choice.key !== "reject") ? "primary-button" : "secondary-button"
              }
              disabled={busy}
              data-testid={`personal-decision-${choice.key}`}
              onClick={() => onDecide(choice.key)}
            >
              {busy ? "正在记录…" : choice.label}
            </button>
          ))}
        </div>
        {decision.taskTeamDraft && onEditTaskTeam && <button type="button" className="im-text-button" disabled={busy}
          data-testid="im-task-team-edit" onClick={onEditTaskTeam}>调整分工</button>}
        {!provider && decision.capabilities?.canRepeat && <details className="decision-grant-option"><summary>在本次对话内复用这项授权</summary><p>仅允许相同工具、相同参数和所列读回。有效期 1 小时，最多 10 次相同操作，可以随时撤销。</p><button className="secondary-button" disabled={busy} data-testid="personal-decision-approve-conversation" onClick={() => onDecide("approve_conversation")}>对话内允许相同操作</button></details>}
        </>
      ) : (
        <div className="decision-receipt">
          <span>
            选择：
            {provider ? decision.choiceLabel || "请在原应用核查" : localPermission && decision.decision?.choice ? decision.choices.find(option => option.key === decision.decision?.choice)?.label : decision.decision?.choice === "approve"
              ? "同意"
              : decision.state === "cancelled"
                ? "预览已失效"
                : "未同意"}
          </span>
          {!localPermission && <span>
            送达：
            {receipt[responseState] ?? responseState}
          </span>}
          {!provider && !localPermission && <span>
            执行：
            {receipt[decision.facts?.execution || decision.actionState || "not_started"] ??
              decision.actionState}
          </span>}
          {!provider && !localPermission && <span>
            核验：
            {(decision.facts?.verification || decision.verificationState) === "failed" ? decision.facts?.verificationScope === "mcp_explicit_readback" ? "读回核验未通过" : "核验未通过" : decision.facts?.verificationScope === "local_artifact_readback" ? "本机保存的结果已校验" : decision.facts?.verificationScope === "mcp_explicit_readback" && decision.verificationState === "verified" ? "指定读回符合预期" : receipt[decision.facts?.verification || decision.verificationState || "not_provided"] ??
              decision.verificationState}
          </span>}
          {!provider && (decision.facts?.verificationScope !== "local_artifact_readback" && decision.facts?.localArtifactVerification === "verified" || decision.facts?.verificationScope === "local_artifact_readback" && decision.verificationState === "failed") && <span>本机保存的结果已校验</span>}
          {provider && <span>后续操作结果请查看原聊天或原应用。</span>}
        </div>
      )}
      {!provider && decision.authorization && <div className="decision-grant" data-testid="personal-decision-grant"><p>{decision.authorization.state === "active" ? `相同操作授权 · 剩余 ${decision.authorization.remaining}/${decision.authorization.maxUses} 次 · ${new Date(decision.authorization.expiresAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })} 到期` : decision.authorization.state === "revoked" ? "后续授权已撤销" : decision.authorization.state === "exhausted" ? "授权次数已用完" : "持续授权已到期"}</p>{decision.authorization.state === "active" && <button className="im-text-button" disabled={busy} data-testid="personal-decision-revoke" onClick={() => onDecide("revoke")}>撤销后续授权</button>}</div>}
    </section>
  );
}

