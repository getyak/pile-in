import { noticeText } from "./workspace-feedback";
import { Modal } from "./Modal";
export { Modal } from "./Modal";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Download, FileText, Loader2, ShieldCheck, Trash2 } from "lucide-react";
import { api, key, RequestError } from "./api";
import { desktopBridge } from "./native";
import { RichText } from "./Markdown";
import { WorkingDirectories } from "./WorkingDirectories";
import { PanelBoundary } from "./ErrorBoundary";
import { Connections } from "./Connections";
import { WorkspaceTools } from "./WorkspaceTools";
import { Friends } from "./Friends";
import { activeLocale, dateTimeFormat, numberFormat, t as translate } from "@agentstudio/i18n";
import { WebSettings } from "./WebSettings";
import { LanguageSettings } from "./LanguageSettings";
import { useI18n } from "./use-i18n";
import type { AgentPickerTarget } from "./LocalAgentPicker";
import type { Artifact, Attachment, Bootstrap, Decision, Run } from "./types";
import { PermissionHeader, PermissionPreview, type PermissionAccess } from "./PermissionHeader";
import { WebApprovalCard } from "./WebPermissions";
import { isLoopbackHost } from "./loopback.mjs";
import "./preferences.css";

type PreferenceTab = "web" | "directories" | "connections" | "account" | "im" | "language" | "notifications" | "memory" | "about" | "testing";

const errorText = (error: unknown) => noticeText(error, translate("preferences.connectionError"));
const storage = {
  get<T>(name: string, fallback: T): T {
    try { return JSON.parse(localStorage.getItem(`agentstudio.personal.${name}`) || "null") ?? fallback; } catch { return fallback; }
  },
  set(name: string, value: unknown) {
    try { localStorage.setItem(`agentstudio.personal.${name}`, JSON.stringify(value)); } catch { /* Reading remains available when preferences cannot be saved. */ }
  },
};

export function Reader({
  artifact,
  sources,
  onClose,
}: {
  artifact: Artifact;
  sources: Attachment[];
  onClose: () => void;
}) {
  useI18n();
  // An authorized material open already returned the pinned report. Avoid a second, unscoped read.
  const [fetched, setFetched] = useState<{ id: string; text: string }>();
  const body = artifact.body ?? (fetched?.id === artifact.id ? fetched.text : null);
  const [error, setError] = useState("");
  const [sourceError, setSourceError] = useState("");
  const [large, setLarge] = useState(storage.get("large-type", false));
  const [source, setSource] = useState<Attachment | null>(null);
  const [downloadNote, setDownloadNote] = useState("");
  const [saving, setSaving] = useState(false);
  const desktop = desktopBridge();
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (artifact.body !== undefined) return;
    let current = true;
    api<Artifact>(`/artifacts/${artifact.id}`)
      .then((result) => {
        if (current) setFetched({ id: artifact.id, text: result.body ?? "" });
      })
      .catch((e) => {
        if (current) setError(errorText(e));
      });
    return () => {
      current = false;
    };
  }, [artifact.id, artifact.body]);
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
          <button type="button"
            className="text-button"
            data-testid="personal-reader-font"
            aria-pressed={large}
            onClick={() => {
              setLarge(!large);
              storage.set("large-type", !large);
            }}
          >
            {translate("chatmedia.reader.fontSize", { size: translate(large ? "chatmedia.reader.fontSize.large" : "chatmedia.reader.fontSize.standard") })}
          </button>
          {desktop ? <button type="button"
            className="text-button"
            data-testid="personal-reader-download"
            disabled={saving}
            onClick={async () => {
              setSaving(true);
              setDownloadNote("");
              try {
                const result = await desktop.saveArtifact(artifact.id);
                if (!result.cancelled) setDownloadNote(translate("chatmedia.reader.saved", { file: result.fileName ?? translate("library.type.report") }));
              } catch (error) {
                setDownloadNote(errorText(error));
              } finally {
                setSaving(false);
              }
            }}
          >
            <Download size={15} />
            {saving ? translate("mcp.saving") : translate("chatmedia.reader.action.store")}
          </button> : <a
            className="text-button"
            data-testid="personal-reader-download"
            href={`/api/artifacts/${artifact.id}/download`}
            download
          >
            <Download size={15} />
            {translate("chatmedia.reader.action.download")}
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
            <Loader2 size={16} className="working" /> {translate("chatmedia.reader.status.opening")}
          </p>
        ) : (
          <RichText
            text={body}
            reading
            onSource={(id) => {
              const found = sources.find((item) => item.id === id);
              if (found) setSource(found);
              else
                setSourceError(translate("chatmedia.reader.source.missing"));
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
              {artifact.verifiedAt ? translate("chatmedia.reader.verify.verified") : translate("chatmedia.reader.verify.none")}
            </strong>
            <p>{translate("chatmedia.reader.verify.body")}</p>
            <details>
              <summary>{translate("chatmedia.reader.fingerprint.label")}</summary>
              <code>{artifact.sha256}</code>
              <p>
                {translate("chatmedia.reader.bytes", { size: artifact.size.toLocaleString() })}
                {artifact.verifiedAt
                  ? translate("chatmedia.reader.verifiedAt", { date: dateTimeFormat(activeLocale(), { year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(new Date(artifact.verifiedAt)) })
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
              {translate("chatmedia.reader.source.intro")}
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
  onOpenAgentPicker: (tab: AgentPickerTarget) => void;
  runs?: readonly Run[];
  matrixSettings?: ReactNode;
  notificationSettings?: ReactNode;
  pendingAddress?: string;
  onPendingAddressUsed?: () => void;
}) {
  const { t } = useI18n();
  const [tab, setTab] = useState<PreferenceTab>(initialTab);
  const [memory, setMemory] = useState<{ text: string; clientId?: string; error?: string }>({ text: "" });
  const [allowSilence, setAllowSilence] = useState(data.settings.im?.allowSilence ?? true);
  const [error, setError] = useState<{ tab: PreferenceTab; message: string }>();
  const [busy, setBusy] = useState(false);
  const [verticalTabs, setVerticalTabs] = useState(() => window.matchMedia("(min-width: 641px)").matches);
  useEffect(() => {
    const media = window.matchMedia("(min-width: 641px)");
    const update = () => setVerticalTabs(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  const mutate = async (work: () => Promise<unknown>, save?: { draft: typeof memory; clientId: string }) => {
    setBusy(true);
    setError(undefined);
    try {
      await work();
      await onRefresh();
      // Compare the draft object, not its text. Retyping identical input
      // starts a new draft while an earlier request can still be in flight.
      if (save) setMemory(current => current === save.draft ? { text: "" } : current);
    } catch (e) {
      if (save) {
        const removed = e instanceof RequestError && e.code === "memory_removed";
        const message = errorText(e);
        setMemory(current => current === save.draft
          ? { text: current.text, error: message, clientId: removed ? undefined : save.clientId }
          : current);
      } else setError({ tab, message: errorText(e) });
    } finally {
      setBusy(false);
    }
  };
  const saveMemory = () => {
    if (busy || !memory.text.trim()) return;
    const clientId = memory.clientId ?? key();
    void mutate(() => api("/memories", { text: memory.text, clientId }), { draft: memory, clientId });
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
            ...(data.webSettings ? [["web", t("preferences.tabs.web")]] as const : []),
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
          <button type="button"
            key={id}
            data-testid={`personal-tab-${id}`}
            role="tab"
            id={`preference-tab-${id}`}
            aria-controls="preference-panel"
            aria-selected={tab === id}
            tabIndex={tab === id ? 0 : -1}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="preferences-content" key={tab} id="preference-panel" role="tabpanel" aria-labelledby={`preference-tab-${tab}`} tabIndex={0} data-testid="personal-preference-panel">
        <PanelBoundary testId="im-preference-error" resetKey={tab}>{() => <>
        {tab === "im" && <section className="im-preferences" data-testid="im-preferences"><h3>{t("preferences.tabs.im")}</h3><label className="im-silence-toggle"><input type="checkbox" data-testid="im-allow-silence" checked={allowSilence} disabled={busy} onChange={event => { const next = event.target.checked; setAllowSilence(next); void mutate(async () => { try { return await api("/im/settings", { version: data.settings.im?.version ?? 0, allowSilence: next, clientId: key() }); } catch (error) { setAllowSilence(data.settings.im?.allowSilence ?? true); throw error; } }); }} /><span>{t("preferences.allowSilence")}</span></label><p className="section-intro">{t("preferences.silenceIntro")}</p><p className="im-field-hint">{t("preferences.silenceHint")}</p></section>}
        {tab === "directories" && <WorkingDirectories />}
        {tab === "notifications" && notificationSettings}
        {tab === "web" && <WebSettings />}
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
                <p id={`memory-${item.id}`} dir="auto">{item.text}</p>
                <button type="button"
                  className="icon-button"
                  aria-describedby={`memory-${item.id}`}
                  data-testid={`personal-memory-remove-${item.id}`}
                  aria-label={t("preferences.memoryRemove")}
                  title={t("preferences.memoryRemove")}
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
            <form onSubmit={event => {
              event.preventDefault();
              saveMemory();
            }}>
              <label className="sr-only" htmlFor="memory-input">{t("preferences.memoryInputLabel")}</label>
              <textarea
                id="memory-input"
                data-testid="personal-memory-input"
                value={memory.text}
                onChange={event => setMemory({ text: event.target.value })}
                placeholder={t("preferences.memoryPlaceholder")}
                rows={3}
                required
                maxLength={4000}
              />
              <div className="form-actions">
                <button
                  type="submit"
                  className="primary-button"
                  data-testid="personal-memory-save"
                  disabled={busy || !memory.text.trim()}
                >
                  {memory.clientId ? t("common.retry") : t("preferences.memorySave")}
                </button>
              </div>
              {memory.error && <p className="error-text" role="alert" data-testid="personal-memory-error">{memory.error}</p>}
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
        {error?.tab === tab && (
          <p className="error-text" role="alert">
            {error.message}
          </p>
        )}
        </>}</PanelBoundary>
      </div>
      </div>
    </Modal>
  );
}

// A long argument used to fill a scroll box that looked finished. The card
// now shows where the value stops and how much is hidden behind the toggle.
const longValueLimit = 240;
function DecisionValue({ value }: { value: unknown }) {
  useI18n();
  const text = typeof value === "string" ? value : JSON.stringify(value) ?? "";
  return text.length <= longValueLimit ? <dd>{text}</dd> : <LongDecisionValue text={text} />;
}

function LongDecisionValue({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const valueId = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const button = toggle.current;
    if (button?.matches(":focus-visible")) {
      button.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    }
  }, [open]);
  const head = text.slice(0, longValueLimit).replace(/[\uD800-\uDBFF]$/, "");
  // Keep one button mounted across both states so keyboard focus survives.
  // The preview precedes the button visually until the full value is open.
  return (
    <dd className={open ? "decision-value-open" : "decision-value-collapsed"}>
      <button
        type="button"
        ref={toggle}
        className="decision-value-toggle"
        aria-expanded={open}
        aria-controls={valueId}
        data-testid={`personal-decision-value-${open ? "collapse" : "expand"}`}
        onClick={() => setOpen(current => !current)}
      >
        {open ? translate("approvals.value.collapse") : translate("approvals.value.expand")}
      </button>
      <span id={valueId}>
        {open ? text : translate("approvals.value.collapsed", { head, count: numberFormat(activeLocale()).format(text.length) })}
      </span>
    </dd>
  );
}

export function DecisionView({
  decision,
  actor,
  portrait,
  inHistory,
  onDecide,
  busy,
  onOpenOriginal,
  onOpenChat,
  onEditTaskTeam,
}: {
  decision: Decision;
  actor?: string;
  portrait?: ReactNode;
  inHistory?: boolean;
  onDecide: (choice: string) => void;
  busy: boolean;
  onOpenOriginal?: () => void;
  onOpenChat?: (threadId: string) => void;
  onEditTaskTeam?: () => void;
}) {
  useI18n();
  const requester = actor || decision.identity?.label || translate("approvals.sender.unknown");
  if (decision.webPermission) return <WebApprovalCard actor={requester} portrait={portrait} decision={decision} inHistory={inHistory} onDecide={onDecide} busy={busy} />;
  const pending = decision.state === "pending";
  const provider = decision.kind === "provider_approval";
  const localPermission = decision.kind === "acp_permission";
  const originalOnly = decision.authority === "original_app_only" || decision.capabilities?.response === "original_app";
  const responseState = decision.facts?.response || decision.deliveryState || "not_sent";
  const heading = pending ? originalOnly && translate("approvals.decision.heading.originalOnly")
    : decision.state === "sending" ? translate("approvals.decision.heading.sending") : decision.state === "unknown" ? translate("approvals.decision.heading.unknown")
    : decision.state === "cancelled" ? translate("approvals.decision.heading.cancelled") : provider ? responseState === "delivered" ? translate("approvals.decision.heading.delivered") : translate("approvals.decision.heading.handled") : translate("approvals.decision.heading.recorded");
  const preview =
    typeof decision.preview === "string"
      ? decision.preview
      : JSON.stringify(decision.preview, null, 2);
  let readable: {
    endpoint?: string;
    kind?: string;
    params?: { name?: string; arguments?: Record<string, unknown> };
    readback?: { toolName?: string; arguments?: Record<string, unknown>; expected?: { path?: string; equals?: unknown } };
    content?: { request?: string; sources?: { name: string }[] };
  } | null = null;
  try {
    readable = JSON.parse(preview);
  } catch {
    /* Protocol-specific previews remain available below. */
  }
  const labels: Record<string, string> = {
    repoName: translate("approvals.field.repoName"),
    question: translate("approvals.field.question"),
    path: translate("approvals.field.path"),
    url: translate("approvals.field.url"),
    content: translate("approvals.field.content"),
    text: translate("approvals.field.text"),
    title: translate("approvals.field.title"),
    to: translate("approvals.field.to"),
    key: translate("approvals.field.key"),
    value: translate("approvals.field.value"),
  };
  const receipt: Record<string, string> = {
    not_sent: translate("approvals.receipt.notSent"),
    sending: translate("approvals.receipt.sending"),
    queued: translate("approvals.receipt.queued"),
    delivered: translate("approvals.receipt.delivered"),
    not_started: translate("approvals.receipt.notStarted"),
    running: translate("approvals.receipt.running"),
    completed: translate("approvals.receipt.completed"),
    failed: translate("approvals.receipt.failed"),
    unknown: translate("approvals.receipt.unknown"),
    verified: translate("approvals.receipt.verified"),
    not_provided: translate("approvals.receipt.notProvided"),
    cancelled: translate("approvals.receipt.cancelled"),
    not_observed: translate("approvals.receipt.notObserved"),
    not_required: translate("approvals.receipt.notRequired"),
    stale: translate("approvals.receipt.stale"),
  };
  const args = readable?.params?.arguments;
  const steps = args?.steps;
  const chat = decision.kind === "chat_action" && args && typeof args.操作 === "string" &&
    args.发起人 === requester && decision.title === `${requester}申请${args.操作}`;
  const choices = provider ? decision.choices : decision.choices.toSorted((a, b) =>
    Number(b.key === "reject") - Number(a.key === "reject"));
  const localUI = decision.localUI && Array.isArray(steps);
  // MCP tool names and readOnlyHint are not authority. A click can submit a
  // form. Only known inspection steps count as reads on the local UI path.
  let access: PermissionAccess = "review";
  if (decision.kind === "chat_action" || decision.operationType === "a2a") access = "write";
  else if (localPermission) {
    access = readable?.kind === "read" ? "declaredRead"
      : ["edit", "delete", "move"].includes(readable?.kind ?? "") ? "write" : "mayWrite";
  } else if (decision.operationType === "mcp" || decision.localUI) {
    access = localUI && steps.every(step => step?.action === "read") ? "read"
      : localUI && steps.some(step => step?.action === "fill") ? "write" : "mayWrite";
  }
  const stepLabels: Record<string, string> = {
    fill: translate("approvals.ui.fill"),
    click: translate("approvals.ui.click"),
    read: translate("approvals.ui.read"),
  };
  const localService = (() => {
    try {
      const endpoint = new URL(readable?.endpoint || "");
      return isLoopbackHost(endpoint.hostname) && /^\/a2a\/[A-Za-z0-9_-]+$/.test(endpoint.pathname);
    } catch { return false; }
  })();
  return (
    <section
      className="permission-sheet decision"
      aria-busy={busy}
      data-testid="personal-decision"
      data-decision-id={decision.id}
      data-state={decision.state}
    >
      <PermissionHeader actor={requester} portrait={portrait} access={access} pending={pending} status={busy && pending ? translate("approvals.decision.recording") : heading}
        action={chat ? decision.title.slice(requester.length) : undefined} target={chat ? undefined : decision.title} />
      {decision.summary && <p>{decision.decision?.basis === "ui_smart" ? translate("approvals.ui.automatic") : decision.summary}</p>}
      {decision.verifyFill && <p>{translate("approvals.ui.verify")}</p>}
      {decision.kind === "chat_action" && decision.result && <p data-testid="personal-chat-action-result">{translate("approvals.decision.chatActionDone", { title: decision.result.title })}{onOpenChat && <button type="button" className="im-text-button" data-testid="personal-chat-action-open" onClick={() => onOpenChat(decision.result!.threadId)}>{translate("approvals.decision.openChat")}</button>}</p>}
      {decision.kind === "provider_approval" && decision.providerSource && (decision.providerSource !== "original" || decision.state === "decided") && <p>{decision.providerSource === "original" ? translate("approvals.decision.providerHandled") : translate("approvals.decision.providerFromPileIn")}</p>}
      {!localPermission && readable && (readable.endpoint || readable.params || readable.content || decision.identity) && (
        <dl className="decision-scope" data-testid="personal-decision-scope">
          {decision.identity && !localUI && (
            <div>
              <dt>{translate("approvals.decision.identity")}</dt>
              <dd>
                {decision.identity.label}{translate("common.separator")}
                {localService ? translate("approvals.decision.identityLocal") : decision.identity.authentication === "bearer"
                  ? translate("approvals.decision.identityBearer")
                  : translate("approvals.decision.identityPublic")}
              </dd>
            </div>
          )}
          {readable.endpoint && !localUI && (
            <div>
              <dt>{translate("approvals.decision.sendTo")}</dt>
              <dd>{localService ? translate("approvals.decision.viaThisMac", { agent: decision.identity?.label || translate("approvals.decision.personalAgent") }) : readable.endpoint}</dd>
            </div>
          )}
          {readable.params?.name && (
            <div data-testid="personal-decision-tool">
              <dt>{translate("approvals.decision.tool")}</dt>
              <dd>{readable.params.name}</dd>
            </div>
          )}
          {Object.entries(args ?? {}).map(([name, value]) => {
            if (chat && (name === "发起人" || name === "操作")) return null;
            if (localUI && name === "steps" && Array.isArray(value)) {
              if (!value.length) return <div key={name}><dt>{stepLabels.read}</dt><dd>{translate("approvals.ui.page")}</dd></div>;
              return value.map((step, index) => {
                if (!step || !stepLabels[step.action]) return <div key={index}><dt>{index + 1}.</dt><DecisionValue value={step} /></div>;
                const role = step.role === "AXTextArea" ? translate("approvals.ui.textArea") : step.role;
                const target = step.name ? JSON.stringify(step.name) + " · " + role : role;
                return (
                  <div key={index}>
                    <dt>{index + 1}. {stepLabels[step.action]}</dt>
                    <DecisionValue value={step.action === "fill" ? target + " → " + JSON.stringify(step.text) : target} />
                  </div>
                );
              });
            }
            const label = localUI && name === "bundleId" ? translate("approvals.ui.app")
              : localUI && name === "window" ? translate("approvals.ui.window") : labels[name] ?? name;
            return <div key={name}><dt>{label}</dt><DecisionValue value={value} /></div>;
          })}
          {readable.readback && (
            <>
              <div data-testid="personal-decision-readback">
                <dt>{translate("approvals.decision.readback")}</dt>
                <dd>
                  {readable.readback.toolName || translate("approvals.decision.readbackToolMissing")}{translate("approvals.decision.clauseSeparator")}
                  {readable.readback.expected?.path === undefined
                    ? translate("approvals.decision.readbackNoExpectation")
                    : translate("approvals.decision.readbackExpectation", { path: readable.readback.expected.path, value: JSON.stringify(readable.readback.expected.equals) })}
                </dd>
              </div>
              {Object.entries(readable.readback.arguments ?? {}).map(
                ([name, value]) => (
                  <div key={`readback-${name}`}>
                    <dt>{translate("approvals.decision.readbackField", { field: labels[name] ?? name })}</dt>
                    <DecisionValue value={value} />
                  </div>
                ),
              )}
            </>
          )}
          {readable.content?.request && (
            <div>
              <dt>{translate("approvals.decision.thisRequest")}</dt>
              <DecisionValue value={readable.content.request} />
            </div>
          )}
          {readable.content?.sources && readable.content.sources.length > 0 && (
            <div>
              <dt>{translate("approvals.decision.attachedSources")}</dt>
              <dd>
                {readable.content.sources
                  .map((source) => source.name)
                  .join(translate("approvals.decision.listSeparator"))}
              </dd>
            </div>
          )}
        </dl>
      )}
      <div className="permission-footer">
        <PermissionPreview preview={preview} local={localPermission} expanded={localPermission || (!provider && !readable)} />
        {pending && originalOnly ? <div className="decision-original" data-testid="personal-decision-original">
          <p>{translate("approvals.decision.originalHint")}</p>
          {onOpenOriginal && <button type="button" className="secondary-button" data-testid="personal-decision-open-original"
            onClick={onOpenOriginal}>{translate("approvals.decision.openOriginal")}</button>}
        </div> : pending ? <>
          {!provider && decision.capabilities?.canRepeat && <details className="decision-grant-option">
            <summary data-testid="personal-decision-reuse-summary">{translate("approvals.decision.reuseTitle")}</summary>
            <p>{translate("approvals.decision.reuseBody")}</p>
            <button type="button" className="secondary-button" disabled={busy} data-testid="personal-decision-approve-conversation"
              onClick={() => onDecide("approve_conversation")}>{translate("approvals.decision.reuseAction")}</button>
          </details>}
          <div className="permission-actions">
            {choices.map(choice => (
              <button type="button" key={choice.key}
                className={choice.key === "approve" || localPermission && choice.key !== "reject" ? "permission-primary" : undefined}
                disabled={busy}
                data-testid={`personal-decision-${choice.key}`}
                onClick={() => onDecide(choice.key)}
              >
                {provider || localPermission || decision.taskTeamDraft ? choice.label :
                  choice.key === "approve" ? translate("approvals.sheet.once") :
                  choice.key === "reject" ? translate("approvals.sheet.deny") : choice.label}
              </button>
            ))}
          </div>
          {decision.taskTeamDraft && onEditTaskTeam && <button type="button" className="im-text-button" disabled={busy}
            data-testid="im-task-team-edit" onClick={onEditTaskTeam}>{translate("approvals.decision.editTaskTeam")}</button>}
        </> : (
          <div className="decision-receipt" role="status">
            <span>
              {translate("approvals.receipt.choice")}
              {provider ? decision.choiceLabel || translate("approvals.receipt.checkInOriginal") : localPermission && decision.decision?.choice ? decision.choices.find(option => option.key === decision.decision?.choice)?.label : decision.decision?.choice === "approve"
                ? translate("approvals.receipt.agreed")
                : decision.state === "cancelled"
                  ? translate("approvals.receipt.previewExpired")
                  : translate("approvals.receipt.notAgreed")}
            </span>
            {!localPermission && <span>
              {translate("approvals.receipt.delivery")}
              {receipt[responseState] ?? responseState}
            </span>}
            {!provider && !localPermission && <span>
              {translate("approvals.receipt.execution")}
              {receipt[decision.facts?.execution || decision.actionState || "not_started"] ??
                decision.actionState}
            </span>}
            {!provider && !localPermission && <span>
              {translate("approvals.receipt.verification")}
              {(decision.facts?.verification || decision.verificationState) === "failed" ? decision.facts?.verificationScope === "mcp_explicit_readback" ? translate("approvals.receipt.readbackFailed") : translate("approvals.receipt.verificationFailed") : decision.facts?.verificationScope === "local_artifact_readback" ? translate("approvals.receipt.localArtifactVerified") : decision.facts?.verificationScope === "mcp_explicit_readback" && decision.verificationState === "verified" ? translate("approvals.receipt.readbackMatched") : receipt[decision.facts?.verification || decision.verificationState || "not_provided"] ??
                decision.verificationState}
            </span>}
            {!provider && (decision.facts?.verificationScope !== "local_artifact_readback" && decision.facts?.localArtifactVerification === "verified" || decision.facts?.verificationScope === "local_artifact_readback" && decision.verificationState === "failed") && <span>{translate("approvals.receipt.localArtifactVerified")}</span>}
            {provider && <span>{translate("approvals.receipt.providerFollowUp")}</span>}
          </div>
        )}
      </div>
      {!provider && decision.authorization && <div className="decision-grant permission-actions" data-testid="personal-decision-grant"><p>{decision.authorization.state === "active" ? translate("approvals.grant.active", { remaining: decision.authorization.remaining, max: decision.authorization.maxUses, time: dateTimeFormat(activeLocale(), { hour: "2-digit", minute: "2-digit" }).format(new Date(decision.authorization.expiresAt)) }) : decision.authorization.state === "revoked" ? translate("approvals.grant.revoked") : decision.authorization.state === "exhausted" ? translate("approvals.grant.exhausted") : translate("approvals.grant.expired")}</p>{decision.authorization.state === "active" && <button type="button" disabled={busy} data-testid="personal-decision-revoke" onClick={() => onDecide("revoke")}>{translate("approvals.grant.revoke")}</button>}</div>}
    </section>
  );
}

