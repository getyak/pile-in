import { noticeText } from "./workspace-feedback";
import { ConnectionRemoval } from "./ConnectionRemoval";
import { AccountConnections } from "./DesktopDirectory";
import { useFriendsAccount } from "./FriendsAccount";
import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { activeLocale, dateTimeFormat, intlTag, t, type MessageId } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { ArrowUpRight, Bot, Check, ChevronRight, FileText, KeyRound, Pencil, Laptop, LibraryBig, Link2, Loader2, Plus, RefreshCw, Search, Terminal, Unplug, X } from "lucide-react";
import openclawIcon from "@agentstudio/brand/assets/openclaw.png";
import hermesIcon from "@agentstudio/brand/assets/hermes.png";
import grokIcon from "@agentstudio/brand/assets/grokbot.png";
import museIcon from "@agentstudio/brand/assets/muse-mark.png";
import chatgptIcon from "@agentstudio/brand/assets/chatgpt.png";
import cueIcon from "@agentstudio/brand/assets/cue.png";
import { api, key, RequestError } from "./api";
import { desktopBridge } from "./native";
import { Avatar } from "./ContactAvatar";
import { antigravityId, isGeminiCli } from "./google-agents";
import { localIntegrationGroup } from "./local-agent-choices.mjs";
import { DeviceSharing } from "./DeviceSharing";
import { RemoteNodes } from "./RemoteNodes";
import type { ToolPreview } from "./Discovery";
import { PluginDirectory } from "./PluginDirectory";
import { ToolIcon } from "./ToolDirectory";
import { MCPAccess, type Catalog } from "./MCPAccess";
import { NangoConnect, NangoSession } from "./NangoConnect";
import { CcSwitchInventory } from "./CcSwitchInventory";
import { containsConnectionSecret } from "./quick-discovery";
import { webLink } from "./web-links";
import { offersBrowserAuthorization } from "./integration-errors";
import type { NativeIntegrationReply, NativeIntegrationRequest, PersonalServiceId, GatewayServiceId } from "./desktop-contract";
import type { AgentPickerTarget } from "./LocalAgentPicker";
import type { Bootstrap, Contact, Connection, Integrations, LocalAgent, Run } from "./types";

declare const __PILE_IN_CORE__: boolean;
const showNativeProviders = typeof __PILE_IN_CORE__ === "undefined" || !__PILE_IN_CORE__;

const PROVIDERS: { id: PersonalServiceId; name: string; descriptionId: MessageId; icon: string }[] = [
  { id: "grokbot", name: "Grok Bot", descriptionId: "connections.provider.grokbot", icon: grokIcon },
  { id: "muse", name: "Muse", descriptionId: "connections.provider.muse", icon: museIcon },
  { id: "dots", name: "ChatGPT Dots", descriptionId: "connections.provider.dots", icon: chatgptIcon },
  { id: "cue", name: "Cue", descriptionId: "connections.provider.cue", icon: cueIcon },
  { id: "openclaw", name: "OpenClaw", descriptionId: "connections.provider.openclaw", icon: openclawIcon },
  { id: "hermes", name: "Hermes Agent", descriptionId: "connections.provider.hermes", icon: hermesIcon },
];
function GatewayForm({ service, busy, cancel, connect }: {
  service: GatewayServiceId; busy: boolean; cancel: () => void; connect: (endpoint: string, value: string) => void;
}) {
  const [endpoint, setEndpoint] = useState(service === "openclaw" ? "http://127.0.0.1:18789" : "http://127.0.0.1:8642");
  const [value, setValue] = useState("");
  return <form className="integration-url-form gateway-form" onSubmit={event => {
    event.preventDefault();
    connect(endpoint.trim(), value.trim());
    setValue("");
  }}>
    <label>{t("connections.gateway.endpoint")}
      <input type="url" autoComplete="off" spellCheck={false} required maxLength={2048} value={endpoint} disabled={busy}
        data-testid="personal-gateway-address" onChange={event => { setEndpoint(event.target.value); setValue(""); }} /></label>
    <label>{service === "openclaw" ? t("connections.gateway.token") : "API_SERVER_KEY"}
      <input type="password" autoComplete="new-password" spellCheck={false} required maxLength={8000} value={value} disabled={busy}
        data-testid="personal-gateway-key" onChange={event => setValue(event.target.value)} /></label>
    <p className="field-help">{service === "openclaw" && t("connections.gateway.operator")}{t("connections.gateway.help")}</p>
    <div className="form-actions">
      <button className="text-button" type="button" disabled={busy} onClick={cancel} data-testid="personal-gateway-cancel">{t("common.cancel")}</button>
      <button type="submit" className="integration-button" disabled={busy || !endpoint.trim() || !value.trim()} data-testid="personal-gateway-submit">{t("connections.connect")}</button>
    </div>
  </form>;
}
const platformLabel: Partial<Record<string, string>> = { darwin: "macOS", linux: "Linux", win32: "Windows" };
const FLOW_KEY = "agentstudio.personal.native-connection-flow";
const terminal = (state: string) => ["ready", "failed", "cancelled"].includes(state);
type Flow = { flowId: string; scope: "local" | "service"; title: string; progress: NativeIntegrationReply };
type OAuthProgress = { id: string; state: string; expiresAt?: string; authorizationUrl?: string; connectionId?: string; message?: string; errorCode?: string; retryable?: boolean };
type OAuthFlow = { flowId: string; title: string; progress: OAuthProgress };
const oauthActive = (state: string) => state === "waiting" || state === "exchanging";
// A settled attempt that is not ready must not wear the ready styling: a
// refusal in the browser, a failure, an unconfirmed outcome and a timeout all
// need to read as such. Only a cancellation the owner chose stays neutral, and
// a state this app does not know is never shown as calm.
const oauthTone = (state: string) => oauthActive(state) ? "waiting" : state === "ready" ? "ready" : state === "cancelled" ? "cancelled" : "failed";
// A request this app built wrongly is refused the same way every time, so
// offering to start it again would only repeat the refusal. The server owns
// that list and says so here; this side keeps no copy of it.
const oauthRetryable = (progress: OAuthProgress) => progress.retryable !== false;
type AddressMode = Connection["type"] | "advanced";
const RUN_STATES: Record<Run["status"], MessageId> = {
  queued: "runs.delivery.queued.label", running: "task.work.group.running", needs_input: "connections.run.needsInput", blocked: "connections.run.blocked", verifying: "connections.run.verifying",
  completed: "timeline.run.completed", failed: "connections.run.failed", cancelled: "runs.status.cancelled", unknown: "connections.run.unknown",
};
const runTime = () => dateTimeFormat(activeLocale(), { month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" });

function ToolActivity({ catalog, query }: { catalog: Catalog; query: string }) {
  useI18n();
  const entries = (catalog.activity || []).map(item => {
    const name = catalog.connections.find(connection => connection.id === item.connectionId)?.name;
    const thread = catalog.threads.find(thread => thread.id === item.threadId)?.title;
    const agent = catalog.contacts.find(contact => contact.id === item.contactId)?.name;
    return { ...item, name, context: [thread, agent].filter(Boolean).join(" · ") };
  }).filter(item => [item.name, item.context, t(RUN_STATES[item.status])].join(" ").toLowerCase().includes(query));
  return <section data-testid="im-tool-activity">
    <h2>{t("catalog.recent")}</h2>
    {!entries.length && <p className="plugin-empty" role="status">{query ? t("chatlist.empty.search") : t("catalog.noHistory")}</p>}
    {entries.map(item => <div key={item.id} className="tool-history-row">
      <div><strong>{item.name}</strong><p>{item.context}</p></div>
      <span>{t(RUN_STATES[item.status])}</span>
      {Number.isFinite(Date.parse(item.at)) && <time dateTime={item.at}>{runTime().format(new Date(item.at))}</time>}
    </div>)}
  </section>;
}

function RunFact({ run }: { run?: Run }) {
  useI18n();
  if (!run) return null;
  const at = run.finishedAt || run.startedAt || run.createdAt;
  const timestamp = Date.parse(at);
  return <small className="integration-run-fact" data-testid="personal-connection-run-fact">{t("connections.run.recent")}{t(RUN_STATES[run.status])}{Number.isFinite(timestamp) && <>{t("connections.run.separator")}<time dateTime={at}>{runTime().format(timestamp)}</time></>}</small>;
}

function jumpOffset(panel: HTMLElement, navigation: HTMLElement | null) {
  return (navigation?.getBoundingClientRect().height ?? 0) + parseFloat(getComputedStyle(panel).paddingTop) + 12;
}

// Keep keyboard and programmatic scrolling clear of the sticky rows as labels wrap.
function observeJumps(nav: HTMLElement | null) {
  const panel = nav?.closest<HTMLElement>(".preferences-content");
  if (!nav || !panel) return;
  const measure = () => panel.style.setProperty("--jump-offset", `${jumpOffset(panel, nav)}px`);
  const observer = new ResizeObserver(measure);
  observer.observe(nav);
  observer.observe(panel);
  measure();
  return () => {
    observer.disconnect();
    panel.style.removeProperty("--jump-offset");
  };
}

// The section a jump lands on keeps an arrival flash for a moment. One panel only
// ever has one flash, so a second jump replaces the first.
const jumpHighlights = new WeakMap<HTMLElement, { target: HTMLElement; timer: number }>();
const message = (error: unknown) => noticeText(error, t("connections.error.generic"));
function restoreFlow(): Flow | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(FLOW_KEY) || "null");
    if (saved && typeof saved.flowId === "string" && saved.flowId.length <= 200 && ["local", "service"].includes(saved.scope))
      return { flowId: saved.flowId, scope: saved.scope, title: typeof saved.title === "string" ? saved.title.slice(0, 100) : t("connections.flow.title"), progress: { state: "waiting", message: t("connections.flow.restoring") } };
  } catch { /* A stale session entry must not prevent opening preferences. */ }
  return null;
}
function rememberFlow(flow: Flow | null) {
  try {
    if (flow && !terminal(flow.progress.state)) sessionStorage.setItem(FLOW_KEY, JSON.stringify({ flowId: flow.flowId, scope: flow.scope, title: flow.title }));
    else sessionStorage.removeItem(FLOW_KEY);
  } catch { /* No credentials or input values are persisted here. */ }
}
function Row({ icon, name, description, action, children, testId }: {
  icon: ReactNode; name: ReactNode; description?: ReactNode; action?: ReactNode; children?: ReactNode; testId?: string;
}) {
  return <div className="integration-row" data-testid={testId}>
    <div className="integration-symbol" aria-hidden="true">{icon}</div>
    <div className="integration-copy"><strong>{name}</strong>{description && <p>{description}</p>}{children}</div>
    {action && <div className="integration-actions">{action}</div>}
  </div>;
}

export function Connections({ data, runs, onRefresh, onOpenAgentPicker, pendingAddress, onPendingAddressUsed, directory, assistants }: {
  data: Bootstrap; runs?: readonly Run[]; onRefresh: () => Promise<void>; onOpenAgentPicker: (tab: AgentPickerTarget) => void;
  // An address pasted in a chat's tool panel, carried here so it is not typed twice.
  directory?: { search: RefObject<HTMLInputElement | null>; contacts: Contact[]; onDiscover: () => void };
  assistants?: { query: string; showEmpty: boolean; open: (id: string) => void };
  pendingAddress?: string | ToolPreview; onPendingAddressUsed?: () => void;
}) {
  useI18n();
  const desktop = desktopBridge();
  const pluginSearch = directory?.search;
  const personalOnly = Boolean(assistants);
  const nativeAvailable = !directory && Boolean(desktop?.nativeIntegration);
  const [integrations, setIntegrations] = useState<Integrations | null>(null);
  const [gateway, setGateway] = useState<GatewayServiceId | null>(null);
  const [editingAccount, setEditingAccount] = useState<{ id: string; label: string } | null>(null);
  const [catalog, setCatalog] = useState<NativeIntegrationReply | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [errorCode, setErrorCode] = useState("");
  const [errorHint, setErrorHint] = useState("");
  const [browserNote, setBrowserNote] = useState("");
  const [flowError, setFlowError] = useState("");
  const [notice, setNotice] = useState("");
  const [removalWarnings, setRemovalWarnings] = useState<{ id: string; name: string }[]>([]);
  const [flow, setFlow] = useState<Flow | null>(() => directory ? null : restoreFlow());
  const [oauth, setOAuth] = useState<OAuthFlow | null>(null);
  const [tokenForm, setTokenForm] = useState("");
  const [presetTokens, setPresetTokens] = useState<Record<string, string>>({});
  const [inputValue, setInputValue] = useState("");
  const [ownOpen, setOwnOpen] = useState(false);
  const [ownUrl, setOwnUrl] = useState("");
  const [ownToken, setOwnToken] = useState("");
  const [manual, setManual] = useState<AddressMode | null>(null);
  const [name, setName] = useState("");
  const [type, setType] = useState<"a2a" | "mcp">("a2a");
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");
  const mounted = useRef(true), busyRef = useRef(false), loadVersion = useRef(0), flowRef = useRef(flow);
  flowRef.current = flow;
  const requestBodies = useRef(new Map<string, { signature: string; body: Record<string, unknown> }>());
  const loginInput = useRef<HTMLInputElement>(null);
  const manualTrigger = useRef<HTMLElement>(null);
  const lastAddressMode = useRef<AddressMode>(null);
  const oauthSource = useRef<{ flowId: string; url: string; name: string } | null>(null);
  // The input an authorization was started from, so a settled attempt can be
  // started again without the owner finding the same entry a second time.
  const oauthInput = useRef<{ input: { presetId?: string; url?: string; name?: string; connectionId?: string }; title: string } | null>(null);
  const oauthPanel = useRef<HTMLDivElement>(null);
  const usedAddress = useRef("");
  const [review, setReview] = useState<ToolPreview>();
  // The section the jump navigation last took the owner to. It stays current until
  // another jump, so pressing the same jump again reads as "already there" instead
  // of a click that changes nothing.
  const [currentJump, setCurrentJump] = useState<string | null>(null);
  const jumpTo = (source: HTMLElement, headingId: string) => {
    const panel = source.closest<HTMLElement>(".preferences-content");
    const heading = panel?.querySelector<HTMLElement>(`#${headingId}`);
    if (!panel || !heading) return;
    const offset = jumpOffset(panel, panel.querySelector(".integration-jumps"));
    // Keep the source group together when it fits above a nearby destination.
    // On smaller panels keep just the shortcuts, then prioritize the heading.
    const destination = heading.getBoundingClientRect();
    const shortcuts = source.closest(".integration-shortcuts");
    const available = panel.clientHeight - offset;
    const top = [shortcuts?.closest(".integration-section"), shortcuts]
      .map(element => element?.getBoundingClientRect().top)
      .find(start => start != null && destination.bottom - start <= available / 2) ?? destination.top;
    panel.scrollTop += top - panel.getBoundingClientRect().top - offset;
    heading.focus({ preventScroll: true });
    setCurrentJump(headingId);
    // The target is often already in view, which makes the jump read as a dead click.
    const target = heading.closest<HTMLElement>(".integration-section") ?? heading;
    const previous = jumpHighlights.get(panel);
    if (previous) {
      window.clearTimeout(previous.timer);
      previous.target.classList.remove("integration-jump-target");
    }
    target.classList.add("integration-jump-target");
    const timer = window.setTimeout(() => {
      target.classList.remove("integration-jump-target");
      jumpHighlights.delete(panel);
    }, 1200);
    jumpHighlights.set(panel, { target, timer });
  };
  // The address form is hidden while a grant is in flight. A refused, expired or
  // cancelled attempt must not cost the user the address they pasted.
  const restoreSource = (flowId: string) => {
    const source = oauthSource.current;
    if (!source || source.flowId !== flowId) return;
    oauthSource.current = null;
    lastAddressMode.current = "mcp";
    setManual("mcp"); setUrl(source.url); setName(source.name); setToken(""); setError(""); setErrorCode(""); setErrorHint("");
  };
  useEffect(() => {
    const preview = typeof pendingAddress === "object" ? pendingAddress : undefined;
    const value = (typeof pendingAddress === "string" ? pendingAddress : preview?.url)?.trim();
    if (!value || value === usedAddress.current) return;
    usedAddress.current = value;
    lastAddressMode.current = "mcp";
    setReview(preview); setManual("mcp"); setUrl(value); setName(preview?.name ?? ""); setToken(""); setError(""); setErrorCode(""); setErrorHint("");
    onPendingAddressUsed?.();
  }, [pendingAddress, onPendingAddressUsed]);
  useEffect(() => {
    if (manual || busy) return;
    manualTrigger.current?.focus();
    manualTrigger.current = null;
  }, [manual, busy]);
  const native = useCallback((request: NativeIntegrationRequest) => {
    if (!desktop?.nativeIntegration) return Promise.reject(new Error(t("connections.error.macOnly")));
    return desktop.nativeIntegration(request);
  }, [desktop]);
  const nativeAction = async (request: NativeIntegrationRequest) => {
    const reply = await native(request);
    if (reply.state === "failed") throw new Error(reply.message || t("connections.error.serviceFailed"));
    return reply;
  };
  const reload = useCallback(async (force = false) => {
    const version = ++loadVersion.current;
    const current = () => mounted.current && version === loadVersion.current;
    // Native service enumeration can wait on an unrelated provider. It must
    // not hold local discovery, server nodes or a completed enrollment hostage.
    if (nativeAvailable) void native({ kind: "services" }).then(value => {
      if (current()) setCatalog(value);
    }).catch(error => { if (current()) { setError(message(error)); setErrorCode(""); setErrorHint(""); } });
    if (personalOnly) return;
    try {
      const value = await api<Integrations>(force ? "/integrations/refresh" : "/integrations", force ? {} : undefined);
      if (current()) setIntegrations(value);
    } catch (error) { if (current()) { setError(message(error)); setErrorCode(""); setErrorHint(""); } }
    finally { if (current()) setLoading(false); }
  }, [native, nativeAvailable, personalOnly]);
  // Other surfaces (notably Settings over Plugins) can change preset bindings.
  // Bootstrap also refreshes during chats, so compare identities, not array references.
  const bindings = JSON.stringify(data.connections.map(({ id, authorization }) => [id, authorization]));
  useEffect(() => {
    mounted.current = true; void reload();
    return () => { mounted.current = false; loadVersion.current++; };
  }, [reload, bindings]);
  useEffect(() => {
    if (!nativeAvailable) return;
    let stopped = false; let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      if (stopped) return;
      if (!busyRef.current) {
        const version = loadVersion.current;
        try {
          const latest = await native({ kind: "services" });
          if (!stopped && mounted.current && !busyRef.current && version === loadVersion.current) setCatalog(latest);
        } catch { /* Keep the last known catalog; explicit refresh reports failures. */ }
      }
      if (!stopped) timer = setTimeout(poll, 2000);
    };
    timer = setTimeout(poll, 2000);
    return () => { stopped = true; clearTimeout(timer); };
  }, [native, nativeAvailable]);
  const refresh = useCallback(async (force = false) => { await onRefresh(); await reload(force); }, [onRefresh, reload]);
  const beginOAuth = (input: { presetId?: string; url?: string; name?: string; connectionId?: string }, title: string) => perform("oauth", async () => {
    // Every authorization needs its own callback listener, so this request is
    // deliberately not replayed by client identifier.
    const started = await api<OAuthProgress>("/integrations/oauth/start", input);
    if (!mounted.current) return;
    oauthSource.current = input.url ? { flowId: started.id, url: input.url, name: input.name || "" } : null;
    oauthInput.current = { input, title };
    setOAuth({ flowId: started.id, title, progress: started });
    // The authorization panel replaces the address form it was started from.
    setName(""); setUrl(""); closeAddress();
    const link = webLink(started.authorizationUrl, { allowLoopback: true });
    // A missing desktop bridge, or one that could not open the browser, leaves
    // the copyable link below as the only route, so it is shown in the open.
    setBrowserNote("");
    if (link && desktop?.openExternal) {
      const opened = await desktop.openExternal(link).then(() => true, () => false);
      if (mounted.current && !opened) setBrowserNote(t("connections.oauth.browserFailed"));
    } else if (link && mounted.current) setBrowserNote(t("connections.oauth.browserHint"));
  }, false);
  const cancelOAuth = () => perform("oauth-cancel", async () => {
    if (!oauth) return;
    await api(`/integrations/oauth/flows/${encodeURIComponent(oauth.flowId)}/cancel`, {});
    if (mounted.current) { oauthInput.current = null; setOAuth(null); restoreSource(oauth.flowId); }
  }, false);
  useEffect(() => {
    if (!oauth || !oauthActive(oauth.progress.state)) return;
    // A browser authorization takes longer than one interval, so the poll
    // renews itself until the flow settles.
    let stopped = false; let timer: ReturnType<typeof setTimeout>;
    const flowId = oauth.flowId, title = oauth.title;
    const poll = async () => {
      if (stopped) return;
      try {
        const latest = await api<OAuthProgress>(`/integrations/oauth/flows/${encodeURIComponent(flowId)}`);
        if (stopped || !mounted.current) return;
        setOAuth(current => current && current.flowId === latest.id ? { ...current, progress: latest } : current);
        if (latest.state === "ready") { oauthSource.current = null; oauthInput.current = null; setNotice(t("connections.oauth.authorized", { name: title })); await refresh(); }
        else if (!oauthActive(latest.state)) restoreSource(latest.id);
      } catch { /* the next poll reports a settled flow */ }
      if (!stopped) timer = setTimeout(poll, 1500);
    };
    timer = setTimeout(poll, 1500);
    return () => { stopped = true; clearTimeout(timer); };
  }, [oauth?.flowId, oauth?.progress.state, oauth?.title, refresh]);
  // The address form comes back above the catalog when an attempt settles, so
  // the panel that says why it did not finish has to come into view itself.
  useEffect(() => {
    if (!oauth || oauthActive(oauth.progress.state) || oauth.progress.state === "ready") return;
    oauthPanel.current?.scrollIntoView({ block: "nearest" });
  }, [oauth?.progress.state]);
  // A service may run its own authorization server on this machine, so the
  // loopback link is offered the same way the server already accepts it.
  const authorizationLink = oauth ? webLink(oauth.progress.authorizationUrl, { allowLoopback: true }) : null;
  const applyProgress = useCallback(async (reply: NativeIntegrationReply, context: Pick<Flow, "scope" | "title"> & { flowId?: string }) => {
    if (reply.state === "catalog") { if (mounted.current) setCatalog(reply); return; }
    const flowId = reply.flowId || context.flowId;
    if (!flowId) throw new Error(reply.message || t("connections.error.noProgress"));
    const current = flowRef.current;
    if (context.flowId && current && current.flowId !== context.flowId) return;
    if (current?.flowId === flowId && terminal(current.progress.state) && !terminal(reply.state)) return;
    const next: Flow = { flowId, scope: context.scope, title: context.title, progress: reply };
    rememberFlow(next); flowRef.current = next;
    if (!mounted.current) return;
    setFlow(next); setFlowError("");
    if (reply.state === "ready") {
      setNotice(context.scope === "local" ? t("connections.notice.localUpdated") : t("connections.notice.serviceConnected"));
      await refresh(context.scope === "local");
    }
  }, [refresh]);
  useEffect(() => {
    if (!flow || terminal(flow.progress.state) || !nativeAvailable) return;
    let stopped = false; let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      if (stopped) return;
      if (!busyRef.current) {
        try {
          const reply = await native({ kind: flow.scope === "local" ? "local-login-status" : "progress", flowId: flow.flowId });
          if (!stopped) await applyProgress(reply, flow);
        } catch (e) { if (!stopped) setFlowError(message(e)); }
      }
      if (!stopped) timer = setTimeout(poll, 1500);
    };
    void poll();
    return () => { stopped = true; clearTimeout(timer); };
  }, [flow?.flowId, flow?.scope, flow?.progress.state, nativeAvailable, native, applyProgress]);
  useEffect(() => { if (flow?.progress.state === "input") loginInput.current?.focus(); }, [flow?.flowId, flow?.progress.state]);
  const perform = async (id: string, work: () => Promise<unknown>, reloadAfter = true) => {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(id); setError(""); setErrorCode(""); setErrorHint(""); setNotice("");
    try { await work(); if (reloadAfter && mounted.current) await refresh(); }
    catch (e) { if (mounted.current) { setError(message(e)); setErrorCode(e instanceof RequestError ? e.code : ""); setErrorHint(e instanceof RequestError ? e.hint ?? "" : ""); } }
    finally { busyRef.current = false; if (mounted.current) setBusy(""); }
  };
  const removal = (id: string, work: () => Promise<unknown>) => async () => {
    let failure: string | undefined;
    await perform(id, async () => {
      try { await work(); }
      catch (error) { failure = message(error); throw error; }
    });
    return failure;
  };
  const removeConnection = async (connection: { id: string; name: string }) => {
    const receipt = await api<{ remoteRevocation?: string }>(`/connections/${encodeURIComponent(connection.id)}`, undefined, "DELETE");
    // Only a confirmed revocation is silent. A service that refused the
    // request, or that has no revocation endpoint at all, may still hold a
    // live grant. A connection neither module owns reports "not_configured",
    // which says nothing about a remote grant and stays quiet.
    if (receipt.remoteRevocation === "unconfirmed" || receipt.remoteRevocation === "not_supported") {
      setRemovalWarnings(previous => [...previous.filter(item => item.id !== connection.id), { id: connection.id, name: connection.name }]);
    }
  };
  const bodyFor = (id: string, input: Record<string, unknown>) => {
    const signature = JSON.stringify(input), previous = requestBodies.current.get(id);
    if (previous?.signature === signature) return previous.body;
    const body = { ...input, clientId: key() }; requestBodies.current.set(id, { signature, body }); return body;
  };
  const beginService = (id: PersonalServiceId, title: string) => {
    if (id === "openclaw" || id === "hermes") {
      setGateway(gateway === id ? null : id);
      return;
    }
    setGateway(null);
    return perform(`service-${id}`, async () => {
      setInputValue(""); await applyProgress(await native({ kind: "connect", serviceId: id }), { scope: "service", title });
    }, false);
  };
  const beginLogin = (agent: LocalAgent) => {
    if (agent.id !== "codex" && agent.id !== "claude") return;
    const agentId = agent.id;
    return perform(`login-${agentId}`, async () => {
      setInputValue(""); await applyProgress(await native({ kind: "local-login", agentId }), { scope: "local", title: t("connections.login.title", { name: agent.name }) });
    }, false);
  };
  const closeAddress = () => {
    if (review) { setReview(undefined); setName(""); setUrl(""); }
    setToken(""); setError(""); setErrorCode(""); setErrorHint(""); setManual(null);
  };
  const toggleAddress = (mode: AddressMode, trigger: HTMLElement) => {
    if (busyRef.current) return;
    if (manual === mode) { closeAddress(); return; }
    if (lastAddressMode.current !== mode) { setName(""); setUrl(""); }
    lastAddressMode.current = mode;
    manualTrigger.current = trigger;
    setToken(""); setError(""); setErrorCode(""); setErrorHint(""); setManual(mode);
  };
  const addressType = manual === "advanced" ? type : manual;
  const offerAuthorization = !review && addressType === "mcp" && ["integration_auth_required", "integration_auth_rejected"].includes(errorCode) && Boolean(url.trim());
  const detectAgent = manual === "a2a";
  const addressForm = addressType && <form id="personal-address-form" className="connection-form integration-address-form" onSubmit={event => {
    event.preventDefault();
    const request = `manual-${manual}`;
    void perform("manual", async () => {
      if (review) {
        await api("/integrations/connect", bodyFor(request, { url: review.url, previewKey: review.previewKey }));
      } else await api(detectAgent ? "/integrations/connect" : "/connections", bodyFor(request, {
        ...((!detectAgent || name.trim()) ? { name: name.trim() } : {}), ...(detectAgent ? { expectedType: "a2a" } : { type: addressType }), url, ...(token ? { token } : {}),
      }));
      requestBodies.current.delete(request);
      if (mounted.current) { setName(""); setUrl(""); closeAddress(); }
    });
  }}>
    <label>{detectAgent ? t("connections.form.nameOptional") : t("connections.form.name")}<input readOnly={!!review} required={!detectAgent} autoFocus={!detectAgent} disabled={Boolean(busy)} value={name} onChange={event => setName(event.target.value)} placeholder={detectAgent ? t("connections.form.namePlaceholderAgent") : addressType === "a2a" ? t("connections.form.namePlaceholderA2a") : t("connections.form.namePlaceholderMcp")} data-testid="personal-connection-name" /></label>
    {manual === "advanced" && <label>{t("connections.form.type")}<select disabled={Boolean(busy)} value={type} onChange={event => setType(event.target.value as Connection["type"])} data-testid="personal-connection-type"><option value="a2a">{t("connections.form.typeA2a")}</option><option value="mcp">{t("connections.form.typeMcp")}</option></select></label>}
    <label>{manual === "advanced" ? t("connections.form.serviceUrl") : addressType === "a2a" ? t("nodes.connect.url") : t("connections.form.mcpUrl")}<input readOnly={!!review} required autoFocus={detectAgent} type="url" disabled={Boolean(busy)} value={url} onChange={event => { setUrl(event.target.value); setError(""); setErrorCode(""); setErrorHint(""); }} placeholder="https://…" data-testid="personal-connection-url" /></label>
    {!review && <details className="credential-details"><summary data-testid="personal-connection-auth-toggle">{t("connections.form.credentials")}</summary><label>{t("nodes.connect.token")}{t("nodes.connect.tokenOptional")}<input type="password" autoComplete="new-password" spellCheck={false} maxLength={8000} disabled={Boolean(busy)} value={token} onChange={event => { setToken(event.target.value); setError(""); setErrorCode(""); setErrorHint(""); }} data-testid="personal-connection-token" /></label><p className="field-help">{t("connections.form.credentialHelp")}</p></details>}
    {error && <p className="error-text" role="alert" data-testid="personal-integrations-error">{error}</p>}
    {/* A refused handshake is the moment the browser route stops being a hint. */}
    {offerAuthorization && <button type="button" className="secondary-button" data-testid="personal-mcp-authorize-error" disabled={Boolean(busy) || oauthActive(oauth?.progress.state ?? "")}
      onClick={() => void beginOAuth({ url: url.trim(), ...(name.trim() ? { name: name.trim() } : {}) }, name.trim() || t("connections.form.thisMcpService"))}>{t("connections.form.authorizeInstead")}</button>}
    <div className="form-actions"><button className="text-button" type="button" data-testid="personal-connection-cancel" disabled={Boolean(busy)} onClick={closeAddress}>{t("common.cancel")}</button><button type="submit" className="primary-button" disabled={Boolean(busy)} data-testid="personal-connection-save">{busy === "manual" ? t("connections.form.adding") : manual === "advanced" ? t("connections.form.addAddress") : addressType === "a2a" ? t("connections.form.addAgent") : t("connections.form.addMcpTool")}</button></div>
  </form>;
  const activeFlow = Boolean(flow && !terminal(flow.progress.state));
  const runtimePlatform = platformLabel[integrations?.hostPlatform ?? ""];
  const runnerSetupUrl = webLink(integrations?.runnerSetupUrl, { allowLoopback: true });
  const selected = integrations?.selectedLocalAgentId || data.settings.localAgentId || "codex";
  const inventoryRank = { configured: 0, setup: 1, install: 2, unsupported: 3 };
  const inventory = [...(integrations?.agents || [])].sort((a, b) =>
    inventoryRank[localIntegrationGroup(a)] - inventoryRank[localIntegrationGroup(b)] ||
    a.name.localeCompare(b.name, "zh-CN") || a.id.localeCompare(b.id));
  const visible = inventory.filter(agent => agent.id === selected || agent.installed && localIntegrationGroup(agent) !== "unsupported");
  const other = inventory.filter(agent => !visible.includes(agent));
  const localRow = (agent: LocalAgent) => <Row key={agent.id} testId={`personal-local-agent-${agent.id}`} icon={<Avatar contact={{ name: agent.name, color: "blue", kind: "agent", avatarAgent: agent.id }} size="small" />} name={agent.name}
    description={<>{({ configured: t("connections.local.configured"), setup: agent.auth.status === "required" ? t("connections.local.loginRequired") : t("connections.local.loginUnconfirmed"), install: t("connections.local.notInstalled"), unsupported: t("connections.local.unsupported") })[localIntegrationGroup(agent)]}{agent.version && <span className="integration-version"> · {agent.version}</span>}</>}
    action={(isGeminiCli(agent.id) && agent.auth.status !== "configured") || agent.id === antigravityId
      ? <button type="button" className="integration-button" data-testid={`personal-local-antigravity-${agent.id}`} onClick={() => onOpenAgentPicker("antigravity")}>{t("localagents.antigravity.open")}</button>
      : !agent.installed ? (webLink(agent.setupUrl) && <a className="integration-button" data-testid={`personal-local-install-${agent.id}`} href={webLink(agent.setupUrl)!} target="_blank" rel="noreferrer noopener">{t("connections.local.install")}<ArrowUpRight size={13} /></a>)
      : !agent.execution.supported ? <span className="integration-state">{t("connections.local.notSupported")}</span>
      : agent.execution.protocol === "acp" || isGeminiCli(agent.id)
        ? <button type="button" className="integration-button" data-testid={`personal-local-view-${agent.id}`} onClick={() => onOpenAgentPicker(isGeminiCli(agent.id) ? "gemini" : "local")}>{t("assistants.action.viewAssistant")}</button>
      : agent.auth.status === "configured" ? <button type="button" className={`integration-button${selected === agent.id ? " is-selected" : ""}`} data-testid={`personal-local-use-${agent.id}`} disabled={Boolean(busy) || selected === agent.id} onClick={() => void perform(`use-${agent.id}`, () => api(`/integrations/local/${agent.id}`, {}))}>{selected === agent.id ? <><Check size={14} />{t("connections.local.currentDefault")}</> : busy === `use-${agent.id}` ? t("connections.local.switching") : t("connections.local.setDefault")}</button>
      : agent.auth.status === "required" && nativeAvailable && ["codex", "claude"].includes(agent.id) ? <button type="button" className="integration-button" data-testid={`personal-local-login-${agent.id}`} disabled={Boolean(busy) || activeFlow} onClick={() => void beginLogin(agent)}>{t("connections.local.login")}</button>
      : <button type="button" className="integration-button" disabled={Boolean(busy)} onClick={() => void perform("refresh", () => reload(true), false)}>{t("connections.local.checkLogin")}</button>}>
    <RunFact run={runs?.findLast(run => run.mode === "codex" && (run.executionSnapshot?.agentId ?? run.localAgentId) === agent.id)} />
  </Row>;
  const nativeIds = new Set((catalog?.instances || []).map(item => item.connectionId).filter(Boolean));
  const { state: account } = useFriendsAccount();
  const accountConnections = account?.auth?.signedIn && <AccountConnections actor={account.profile?.code} sources={account.desktopDirectory ?? []} />;
  const presetIds = new Set((integrations?.presets || []).map(item => item.connectionId).filter(Boolean));
  const custom = data.connections.filter(item => !item.node && !nativeIds.has(item.id) && !presetIds.has(item.id));
  const connectionRunFact = (id: string) => <RunFact run={runs?.findLast(run => run.connectionId === id)} />;
  const customRow = (connection: Connection, manage?: () => void) => <Row key={connection.id} icon={pluginSearch ? <Link2 size={20} /> : <Unplug size={18} />} name={connection.name} description={<>{connection.error || t("connections.custom.saved")}{connection.authorization && <span className="integration-account" data-testid={`personal-connection-stale-${connection.id}`}>{t("connections.staleAuthorization")}</span>}</>} action={<>
    {manage && <button type="button" className="text-button" data-testid={`personal-connection-access-${connection.id}`} onClick={manage}>{t("catalog.changeScope")}</button>}
    {/* A hand-added connection has no catalog row, so this is where its grant is renewed. */}
    {(connection.oauth || connection.authorization) && <button type="button" className="integration-button" data-testid={`personal-connection-reauthorize-${connection.id}`} disabled={Boolean(busy) || oauthActive(oauth?.progress.state ?? "")} onClick={() => void beginOAuth({ connectionId: connection.id, name: connection.name }, connection.name)}>{busy === "oauth" ? t("connections.oauth.preparing") : t("connections.oauth.reauthorize")}</button>}
    <ConnectionRemoval key={connection.id} target={connection.type} name={connection.name} busy={Boolean(busy)}
      testId={`personal-connection-remove-${connection.id}`} remove={removal(`delete-${connection.id}`, () => removeConnection(connection))} /></>}>
    {connectionRunFact(connection.id)}
    {connection.nango && <NangoSession connection={connection} onRenewed={() => refresh()} />}
    <details className="integration-details"><summary data-testid={`personal-connection-details-${connection.id}`}>{t("connections.custom.details")}</summary><dl><dt>{t("connections.form.serviceUrl")}</dt><dd>{connection.url}</dd><dt>{t("connections.form.type")}</dt><dd>{connection.type.toUpperCase()}</dd>{connection.auth?.configured && <><dt>{t("connections.custom.auth")}</dt><dd>{t("connections.custom.authDetail")}</dd></>}</dl></details>
  </Row>;
  const customRows = (type: Connection["type"]) => custom.filter(item => item.type === type).map(item => customRow(item));
  const current = flow?.progress;
  const loginPanel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (current && current.state !== "ready") loginPanel.current?.scrollIntoView({ block: "nearest" });
  }, [flow?.flowId, current?.state]);

  const providers = (showNativeProviders ? PROVIDERS : []).map(provider => {
    const selfHosted = provider.id === "openclaw" || provider.id === "hermes";
    const allInstances = (catalog?.instances || []).filter(item => item.service === provider.id);
    const accountText = (item: typeof allInstances[number]) => {
      const account = item.account;
      if (!account) return "";
      return [t("connections.instance.account", { number: account.number }), account.shared && t("connections.instance.shared"), account.label, account.name, account.email].filter(Boolean).join(" · ");
    };
    const query = assistants?.query ?? "";
    const names = (item: typeof allInstances[number]) => [item.name, item.account?.persona || "", accountText(item)];
    const instances = provider.name.toLowerCase().includes(query) ? allInstances :
      allInstances.filter(item => names(item).some(value => value.toLowerCase().includes(query)));
    const InstanceGroup = instances.length > 2 ? "details" : "div";
    const needsAttention = instances.filter(item => item.status !== "ready" || !item.connectionId || item.gatewayReview).length;
    const row = <div key={provider.id} className="integration-provider">
      <Row icon={<img src={provider.icon} alt="" />} name={provider.name} description={t(provider.descriptionId)}
        action={<button type="button" className="integration-button" data-testid={`personal-service-connect-${provider.id}`} disabled={!nativeAvailable || Boolean(busy) || activeFlow} onClick={() => void beginService(provider.id, provider.name)}>
          {busy === `service-${provider.id}` ? t("connections.services.opening") : instances.length ? <><Plus size={14} />{t("connections.services.addAccount")}</> : t("connections.connect")}
        </button>} />
      {gateway && gateway === provider.id && <GatewayForm key={gateway} service={gateway} busy={Boolean(busy) || activeFlow}
        cancel={() => setGateway(null)} connect={(endpoint, value) => void perform(`service-${gateway}`, async () => {
          const reply = await native({ kind: "connect-gateway", serviceId: gateway, endpoint, value });
          setGateway(null);
          await applyProgress(reply, { scope: "service", title: provider.name });
        }, false)} />}
      <InstanceGroup key={assistants?.query ? "search" : "all"} {...(instances.length > 2 && assistants?.query ? { open: true } : {})} className={instances.length > 2 ? "integration-instances" : undefined} data-testid={`personal-service-instances-${provider.id}`}>
      {instances.length > 2 && <summary data-testid={`personal-service-instances-toggle-${provider.id}`}>{t("connections.services.instances", { count: instances.length })}{needsAttention > 0 && <small>{t("connections.services.needsAttention", { count: needsAttention })}</small>}</summary>}
      {instances.map(instance => {
        const instanceId = instance.id || instance.instanceId;
        const identity = accountText(instance);
        const name = instance.account?.persona && instance.account.persona !== instance.name ? instance.account.persona : instance.name;
        const accessibleName = [name, identity].filter(Boolean).join(" · ");
        return <div key={instanceId || instance.name} className="integration-instance" data-testid="personal-service-instance"><Avatar contact={{ name: instance.name, kind: "agent", color: "teal", avatarService: instance.service, avatarDataUrl: instance.avatarDataUrl }} size="small" /><div className="pa-info">
          <div className="pa-title"><strong title={name}>{name}</strong>
            {instanceId && instance.account && <button type="button" className="pa-edit" data-testid={`personal-service-edit-${instanceId}`}
              aria-label={`${t("connections.instance.label")} · ${accessibleName}`} title={t("connections.instance.label")}
              disabled={Boolean(busy)} onClick={() => setEditingAccount({ id: instanceId, label: instance.account?.label ?? "" })}><Pencil size={13} /></button>}
          </div>
          {instanceId && instance.gatewayReview && <div className="gateway-review">
            <p>{t("connections.gateway.check", { time: runTime().format(new Date(instance.gatewayReview.createdAt)) })}</p>
            <button type="button" className="integration-button" data-testid="personal-gateway-reviewed" disabled={Boolean(busy)}
              onClick={() => void perform(`review-${instanceId}`, () => nativeAction({ kind: "review-gateway", instanceId, taskId: instance.gatewayReview!.taskId }))}>
              {t("connections.gateway.resume")}
            </button>
          </div>}
          {identity && <p className="pa-identity" data-testid={`personal-service-account-${instanceId}`}>{identity}</p>}
          {instanceId && editingAccount?.id === instanceId && <form className="pa-label-form" onSubmit={event => {
            event.preventDefault();
            void perform(`label-${instanceId}`, async () => {
              await nativeAction({ kind: "account-label", instanceId, label: editingAccount.label.trim() });
              setEditingAccount(null);
              await reload();
            }, false);
          }}>
            <input autoFocus autoComplete="off" maxLength={48} disabled={Boolean(busy)} data-testid="personal-service-label"
              aria-label={t("connections.instance.label")} placeholder={t("connections.instance.label")} value={editingAccount.label}
              onChange={event => setEditingAccount({ id: instanceId, label: event.target.value })}
              onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); setEditingAccount(null); } }} />
            <button type="submit" className="integration-button" data-testid="personal-service-label-save" disabled={Boolean(busy)}>{t("common.save")}</button>
            <button type="button" className="text-button" disabled={Boolean(busy)} onClick={() => setEditingAccount(null)}>{t("common.cancel")}</button>
          </form>}
          <p>{instance.status === "ready" ? (instance.connectionId ? t("contacts.availability.ready") : t("connections.instance.savedNotLinked")) : instance.hasCredentials === false ? t("connections.instance.credentialsLost") : instance.status === "needs_login" ? t("connections.instance.needsLogin") : ["starting", "reconnecting"].includes(instance.status || "") ? t("connections.instance.connecting") : t("connections.instance.needsCheck")}{!selfHosted && !instance.canOpen && t("connections.instance.confirmInApp")}</p>{instance.connectionId && connectionRunFact(instance.connectionId)}</div><div className="integration-actions">
          {instance.status === "ready" && !instance.connectionId && instanceId && <button type="button" className="integration-button" data-testid="personal-service-reconnect" disabled={Boolean(busy)} onClick={() => void perform(`reconnect-${instanceId}`, () => nativeAction({ kind: "reconnect", instanceId }))}>{t("connections.instance.continue")}</button>}
          {assistants && instance.status === "ready" && instance.connectionId && <button type="button" className="integration-button"
            data-testid={`discovery-service-chat-${instance.connectionId}`} onClick={() => assistants.open(instance.connectionId!)}>{t("approvals.decision.openChat")}</button>}
          {instance.canOpen && instanceId && <button type="button" className="integration-button" disabled={Boolean(busy)} onClick={() => void perform(`open-${instanceId}`, () => nativeAction({ kind: "open", instanceId }), false)}>{t("connections.instance.open")}<ArrowUpRight size={13} /></button>}
          {instanceId && instance.hasCredentials !== false && <ConnectionRemoval key={JSON.stringify([instanceId, instance.connectionId])}
            target="service" name={accessibleName} busy={Boolean(busy)} testId={`personal-service-remove-${instanceId}`}
            remove={removal(`remove-${instanceId}`, () => nativeAction({ kind: "remove", instanceId }))} />}
        </div></div>;
      })}
      </InstanceGroup>
    </div>;
    return { id: provider.id, name: provider.name, selfHosted, names: instances.flatMap(names), saved: instances.length > 0, row };
  });
  const presets = (integrations?.presets || []).map(preset => {
    const authorized = preset.auth === "oauth";
    const tokenPreset = preset.auth === "token";
    const stale = Boolean(preset.authorization);
    const connectionName = data.connections.find(item => item.id === preset.connectionId)?.name;
    const removalName = connectionName || preset.name;
    const connected = Boolean(preset.connectionId) && !stale;
    const website = webLink(preset.website);
    const linkLabel = tokenPreset ? t("connections.preset.howToGetToken") : t("connections.preset.learnMore");
    const title = pluginSearch && website ? <a className="plugin-site" href={website} target="_blank" rel="noreferrer noopener"
      data-testid={`personal-preset-website-${preset.id}`} title={linkLabel} aria-label={`${preset.name} · ${linkLabel}`}>
      {preset.name}<ArrowUpRight size={14} aria-hidden="true" />
    </a> : preset.name;
    const row = (manage?: () => void) => <Row key={preset.id} icon={pluginSearch ? <ToolIcon id={preset.id} /> : authorized || tokenPreset ? <KeyRound size={19} /> : <Search size={19} />} name={title}
      description={<>{connectionName && connectionName !== preset.name && <small className="tool-origin">{connectionName}</small>}{preset.description}{(!directory || preset.id === "gitlab") && <span className="integration-account">{preset.account}</span>}{preset.registry && <small className="tool-origin">{preset.registry.name} · {preset.registry.version}</small>}{stale && <span className="integration-account" data-testid={`personal-preset-stale-${preset.id}`}>{t("connections.staleAuthorization")}</span>}</>}
      action={<>{connected ? manage ? <button type="button" className="integration-state tool-permission" data-testid={`personal-preset-connected-${preset.id}`}
          title={t("catalog.changeScope")} aria-label={t("catalog.changeScope") + " · " + preset.name} onClick={manage}>
          {tokenPreset ? <KeyRound size={14} /> : <Check size={14} />}{tokenPreset ? t("catalog.savedToken") : t("contacts.availability.ready")}
        </button> : <span className="integration-state" data-testid={`personal-preset-connected-${preset.id}`}>{tokenPreset ? t("catalog.savedToken") : t("contacts.availability.ready")}</span>
        : authorized ? <button type="button" className="integration-button" data-testid={`personal-preset-authorize-${preset.id}`} disabled={Boolean(busy) || oauthActive(oauth?.progress.state ?? "")} onClick={() => void beginOAuth(preset.connectionId ? { connectionId: preset.connectionId, name: preset.name } : { presetId: preset.id }, preset.name)}>{stale ? t("connections.oauth.reauthorize") : busy === "oauth" ? t("connections.oauth.preparing") : t(directory ? "catalog.authorizeHere" : "connections.preset.authorize")}</button>
        : tokenPreset ? pluginSearch && <button type="button" className="integration-button" data-testid={`personal-preset-token-toggle-${preset.id}`}
          disabled={Boolean(busy)} aria-expanded={tokenForm === preset.id} onClick={() => {
            setTokenForm(tokenForm === preset.id ? "" : preset.id);
            setPresetTokens({});
          }}>{tokenForm === preset.id ? t("common.cancel") : t("catalog.byToken")}</button>
        : <button type="button" className="integration-button" data-testid={`personal-preset-connect-${preset.id}`} disabled={Boolean(busy)} onClick={() => void perform(`preset-${preset.id}`, async () => { await api("/integrations/connect", bodyFor(`preset-${preset.id}`, { presetId: preset.id })); requestBodies.current.delete(`preset-${preset.id}`); })}>{busy === `preset-${preset.id}` ? t("connections.preset.checking") : t("connections.connect")}</button>}
        {preset.connectionId && <ConnectionRemoval key={preset.connectionId} target="preset" name={removalName} busy={Boolean(busy)}
          testId={`personal-preset-disconnect-${preset.id}`}
          remove={removal(`disconnect-${preset.id}`, () => removeConnection({ id: preset.connectionId!, name: removalName }))} />}</>}>
      {tokenPreset && !preset.connectionId && (!pluginSearch || tokenForm === preset.id) && <form className="connection-form integration-address-form" onSubmit={event => {
        event.preventDefault();
        void perform(`preset-${preset.id}`, async () => {
          await api("/integrations/connect", bodyFor(`preset-${preset.id}`, { presetId: preset.id, token: presetTokens[preset.id] || "" }));
          requestBodies.current.delete(`preset-${preset.id}`);
          if (mounted.current) { setTokenForm(""); setPresetTokens(current => ({ ...current, [preset.id]: "" })); }
        });
      }}>
        {directory && <p className="field-help">{preset.account} {website && <a className="plugin-site" href={website} target="_blank" rel="noreferrer noopener">{t("catalog.setup")}<ArrowUpRight size={12} /></a>}</p>}
        <label>{t("nodes.connect.token")}<input type="password" required autoComplete="new-password" spellCheck={false} maxLength={8000} disabled={Boolean(busy)} value={presetTokens[preset.id] || ""} onChange={event => setPresetTokens(current => ({ ...current, [preset.id]: event.target.value }))} data-testid={`personal-preset-token-${preset.id}`} /></label>
        <p className="field-help">{t("connections.preset.tokenHelp")}</p>
        <div className="form-actions"><button type="submit" className="integration-button" data-testid={`personal-preset-token-save-${preset.id}`} disabled={Boolean(busy)}>{busy === `preset-${preset.id}` ? t("connections.preset.checking") : t("connections.connect")}</button></div>
      </form>}
      {!pluginSearch && website && <a className="text-button integration-entry-link" href={website} target="_blank" rel="noreferrer noopener" data-testid={`personal-preset-website-${preset.id}`}>{linkLabel}<ArrowUpRight size={13} /></a>}
      {preset.connectionId && connectionRunFact(preset.connectionId)}
    </Row>;
    return { ...preset, connectionName, saved: Boolean(preset.connectionId), row };
  });
  const missing = (catalog?.instances || []).filter(instance => !instance.service).map(instance => <div className="integration-instance" data-testid="personal-service-missing" key={instance.id}>
    <div><strong>{instance.name}</strong><p>{t("connections.instance.missing")}</p></div>
  </div>);
  const login = flow && current && !(flow.scope === "service" && current.state === "ready") && <div className={`integration-flow flow-${current.state}`} ref={loginPanel} data-testid="personal-integration-flow" aria-label={flow.title}>
    <div className="integration-flow-heading"><strong>{flow.title}</strong>{terminal(current.state) && <button type="button" className="icon-button" aria-label={t("connections.flow.close")} title={t("connections.flow.close")} onClick={() => { rememberFlow(null); flowRef.current = null; setFlow(null); setInputValue(""); }}><X size={16} /></button>}</div>
    <p role="status" aria-live="polite">{current.message || (current.state === "ready" ? t("connections.flow.ready") : current.state === "cancelled" ? t("connections.flow.cancelled") : current.state === "failed" ? t("connections.flow.failed") : t("connections.flow.waiting"))}</p>
    {current.state === "waiting" && <div className="integration-flow-actions"><Loader2 className="working" size={15} /><span>{t("connections.flow.waitingLocal")}</span></div>}
    {current.state === "waiting" && webLink(current.link?.url) && <details className="integration-details integration-login-link"><summary>{t("connections.flow.useBrowser")}</summary>
      <div className="integration-flow-input">
      <label>{current.link!.label}<input readOnly value={webLink(current.link?.url)!} aria-label={t("connections.flow.grokLoginLink")} data-testid="personal-integration-login-url" onFocus={event => event.currentTarget.select()} /></label>
      <button type="button" className="integration-button" data-testid="personal-integration-copy-login" disabled={Boolean(busy)} onClick={() => void perform("copy-login", async () => { await applyProgress(await native({ kind: "choose", flowId: flow.flowId, choiceId: "copy-login" }), flow); setNotice(t("connections.flow.loginLinkCopied")); }, false)}>{t("connections.flow.copyLoginLink")}</button>
      {current.expiresAt && <p className="field-help">{t("connections.flow.waitUntilBefore")}{new Date(current.expiresAt).toLocaleTimeString(intlTag(activeLocale()), { hour: "2-digit", minute: "2-digit" })}{t("connections.flow.waitUntilAfter")}</p>}
      </div></details>}
    {(current.state === "choose" ? current.choices : current.state === "waiting" ? current.actions : [])?.map(choice => <button type="button" key={choice.id} className="integration-button" data-testid="personal-integration-choice" disabled={Boolean(busy)} onClick={() => void perform(`choose-${choice.id}`, async () => applyProgress(await native({ kind: "choose", flowId: flow.flowId, choiceId: choice.id }), flow), false)}>{choice.label}</button>)}
    {current.state === "input" && <form className="integration-flow-input" onSubmit={event => { event.preventDefault(); void perform("submit-login", async () => { await applyProgress(await native({ kind: "submit", flowId: flow.flowId, value: inputValue }), flow); if (mounted.current) setInputValue(""); }, false); }}><label>{current.label || t("connections.flow.inputLabel")}<input ref={loginInput} data-testid="personal-integration-input" type={current.secret ? "password" : "text"} autoComplete={current.secret ? "new-password" : "off"} spellCheck={!current.secret} required maxLength={8000} disabled={Boolean(busy)} value={inputValue} onChange={event => setInputValue(event.target.value)} /></label>
      {current.link && webLink(current.link.url) && <a className="text-button" href={webLink(current.link.url)!} target="_blank" rel="noreferrer noopener">{current.link.label}<ArrowUpRight size={13} /></a>}
      {current.error && <p className="error-text" role="alert">{current.error}</p>}<button type="submit" className="integration-button" data-testid="personal-integration-submit" disabled={Boolean(busy) || !inputValue.trim()}>{t("connections.flow.continue")}</button></form>}
    {flowError && <p className="error-text" role="alert">{flowError}{t("connections.flow.errorKept")}</p>}
    {!terminal(current.state) && <button type="button" className="text-button" data-testid="personal-integration-cancel" disabled={Boolean(busy)} onClick={() => void perform("cancel-login", async () => { await applyProgress(await native({ kind: flow.scope === "local" ? "local-login-cancel" : "cancel", flowId: flow.flowId }), flow); setInputValue(""); }, false)}>{t("connections.flow.cancel")}</button>}
  </div>;
  const authorization = oauth && <div ref={oauthPanel} className={`integration-flow flow-${oauthTone(oauth.progress.state)}`} data-testid="personal-oauth-flow" aria-label={t("connections.oauth.panelLabel", { name: oauth.title })}>
    <div className="integration-flow-heading"><strong>{t("connections.oauth.heading", { name: oauth.title })}</strong><button type="button" className="icon-button" aria-label={t("connections.oauth.close")} title={t("connections.oauth.close")} onClick={() => { oauthInput.current = null; setOAuth(null); }}><X size={16} /></button></div>
    <p role="status" aria-live="polite">{oauth.progress.message || (oauth.progress.state === "ready" ? t("connections.oauth.ready") : oauth.progress.state === "exchanging" ? t("connections.oauth.exchanging") : oauthActive(oauth.progress.state) ? t("connections.oauth.waiting") : t("connections.oauth.failed"))}</p>
    {!oauthActive(oauth.progress.state) && oauth.progress.errorCode && <p className="field-help" data-testid="personal-oauth-error-code">{t("connections.oauth.errorCode", { code: oauth.progress.errorCode })}</p>}
    {oauthActive(oauth.progress.state) && authorizationLink && (browserNote
      ? <div className="integration-flow-input"><p className="field-help" role="status" data-testid="personal-oauth-browser-note">{browserNote}</p><label>{t("connections.oauth.link")}<input readOnly value={authorizationLink} aria-label={t("connections.oauth.link")} data-testid="personal-oauth-link" onFocus={event => event.currentTarget.select()} /></label></div>
      : <details className="integration-details integration-login-link"><summary>{t("connections.oauth.otherBrowser")}</summary>
        <div className="integration-flow-input"><label>{t("connections.oauth.link")}<input readOnly value={authorizationLink} aria-label={t("connections.oauth.link")} data-testid="personal-oauth-link" onFocus={event => event.currentTarget.select()} /></label></div>
      </details>)}
    {oauthActive(oauth.progress.state) && <button type="button" className="text-button" data-testid="personal-oauth-cancel" disabled={Boolean(busy)} onClick={() => void cancelOAuth()}>{t("connections.oauth.cancel")}</button>}
    {!oauthActive(oauth.progress.state) && oauth.progress.state !== "ready" && oauthInput.current && oauthRetryable(oauth.progress) && <button type="button" className="text-button" data-testid="personal-oauth-retry" disabled={Boolean(busy)} onClick={() => { const saved = oauthInput.current; if (saved) void beginOAuth(saved.input, saved.title); }}>{t("connections.oauth.retry")}</button>}
  </div>;
  const warnings = removalWarnings.map(connection => <p className="nango-receipt-warning" role="status" key={connection.id} data-testid={`personal-nango-removal-receipt-${connection.id}`}>
    {t("connections.removalWarning", { name: connection.name })}
  </p>);
  const authorizeAddress = !review && manual === "mcp" && !offerAuthorization && <button type="button" className="text-button integration-own-toggle" data-testid="personal-mcp-authorize" disabled={Boolean(busy) || oauthActive(oauth?.progress.state ?? "") || !url.trim()} onClick={() => void beginOAuth({ url: url.trim(), ...(name.trim() ? { name: name.trim() } : {}) }, name.trim() || t("connections.form.thisMcpService"))}>{t("connections.tools.authorizeInstead")}</button>;
  const feedback = <>
    {notice && <p className="integration-notice" role="status">{notice}</p>}
    {error && !manual && <p className="error-text" role="alert" data-testid="personal-integrations-error">{error}</p>}
  </>;

  const gatewayGroup = (items: typeof providers) => {
    const rows = items.filter(item => item.selfHosted);
    if (!rows.length) return null;
    return <div className="gateway-group" data-testid="personal-gateways">
      <h3>{t("connections.gateway.heading")}</h3>
      <p className={assistants ? "plugin-hint" : "integration-intro"}>{t("connections.gateway.intro")}</p>
      {assistants ? <div className="plugin-grid plugin-services">{rows.map(item => <div className="plugin-entry" key={item.id}>{item.row}</div>)}</div>
        : rows.map(item => item.row)}
    </div>;
  };

  if (assistants) {
    const matches = providers.filter(item => [item.name, ...item.names].some(name => name.toLowerCase().includes(assistants.query)));
    if (!matches.length && !login && !missing.length && !notice && !error) {
      return assistants.showEmpty ? <p className="plugin-empty" role="status">{t("chatlist.empty.search")}</p> : null;
    }
    return <section className="discovery-services connections" data-testid="discovery-services">
      {matches.length > 0 && <>
        <h2>{t("nav.pluginServices")}</h2>
        <p className="plugin-hint">{t(nativeAvailable ? "connections.services.intro" : "connections.services.macNote")}</p>
      </>}
      {feedback}{login}{missing}
      <div className="plugin-grid plugin-services">
        {matches.filter(item => !item.selfHosted).map(item => <div className="plugin-entry" key={item.id}>{item.row}</div>)}
      </div>
      {gatewayGroup(matches)}
    </section>;
  }

  if (directory) return <PluginDirectory inputRef={directory.search} presets={presets} contacts={directory.contacts}
    onDiscover={directory.onDiscover}
    custom={custom.filter(item => item.type === "mcp" && !item.nativeService).map(item => ({ id: item.id, name: item.name, saved: true, connectionId: item.id, row: manage => customRow(item, manage) }))}
    loading={loading} busy={Boolean(busy)} refreshing={busy === "refresh"} adding={manual === "mcp"} onAdd={button => toggleAddress("mcp", button)}
    form={manual === "mcp" && <>{addressForm}{authorizeAddress}</>}
    nango={showAdd => <NangoConnect showAdd={showAdd} onConnected={() => refresh()} refreshToken={data.connections} />}
    access={(query, history, targetId) => <MCPAccess targetId={targetId} refreshToken={data.connections} query={query}
      history={history ? catalog => <ToolActivity catalog={catalog} query={query} /> : undefined} />}
    onRefresh={() => void perform("refresh", () => refresh(true), false)}
    feedbackKey={JSON.stringify([notice, error, flow?.progress.state, oauth?.progress.state, removalWarnings.length])}
    feedback={<>{feedback}{warnings}{authorization}{accountConnections}</>} />;

  return <div className="connections" data-testid="personal-connections">
    {accountConnections}
    <nav ref={observeJumps} className="integration-jumps" data-testid="personal-connections-jumps" aria-label={t("connections.nav.label")}>
      <button type="button" data-testid="personal-jump-agents" aria-current={currentJump === "connections-add-agent-title" ? "location" : undefined} onClick={event => jumpTo(event.currentTarget, "connections-add-agent-title")}><Bot size={16} aria-hidden="true" />{t("connections.form.addAgent")}</button>
      <button type="button" data-testid="personal-jump-tools" aria-current={currentJump === "connections-tools-title" ? "location" : undefined} onClick={event => jumpTo(event.currentTarget, "connections-tools-title")}><Unplug size={16} aria-hidden="true" />{t("connections.nav.addTools")}</button>
    </nav>
    <section className="integration-section" data-testid="personal-connections-section-add-agent" aria-labelledby="connections-add-agent-title">
      <div className="integration-section-heading"><h3 id="connections-add-agent-title" tabIndex={-1} data-testid="personal-connections-heading-add-agent">{t("connections.section.sources")}</h3></div>
      <div className="integration-entry-options">
        <button type="button" data-testid="personal-add-agent-local" onClick={() => onOpenAgentPicker("local")}><Laptop size={17} aria-hidden="true" />{t("connections.entry.local")}<ChevronRight size={14} aria-hidden="true" /></button>
        <button type="button" data-testid="personal-add-agent-directory" onClick={() => onOpenAgentPicker("discover")}><LibraryBig size={17} aria-hidden="true" />{t("connections.entry.directory")}<ChevronRight size={14} aria-hidden="true" /></button>
        <button type="button" data-testid="personal-jump-servers" aria-current={currentJump === "connections-servers-title" ? "location" : undefined} onClick={event => jumpTo(event.currentTarget, "connections-servers-title")}><Link2 size={17} aria-hidden="true" />{t("connections.entry.address")}<ChevronRight size={14} aria-hidden="true" /></button>
      </div>
      <div className="integration-shortcuts">
        <button type="button" className="text-button integration-entry-link" data-testid="personal-jump-mac" aria-current={currentJump === "connections-mac-title" ? "location" : undefined} onClick={event => jumpTo(event.currentTarget, "connections-mac-title")}>{t("connections.entry.manageLocal")}</button>
        {showNativeProviders && <button type="button" className="text-button integration-entry-link" data-testid="personal-jump-services" aria-current={currentJump === "connections-agents-title" ? "location" : undefined} onClick={event => jumpTo(event.currentTarget, "connections-agents-title")}>{t("connections.entry.connectServices")}</button>}
      </div>
    </section>
    <section className="integration-section" aria-labelledby="connections-mac-title">
      <div className="integration-section-heading"><h3 id="connections-mac-title" tabIndex={-1} data-testid="personal-local-runtime-heading">{t("runs.details.assistantName")}</h3><button type="button" className="text-button" data-testid="personal-integrations-refresh" disabled={Boolean(busy)} onClick={() => void perform("refresh", () => reload(true), false)}><RefreshCw size={14} className={busy === "refresh" ? "working" : ""} />{t("sharing.connection.retry")}</button></div>
      <p className="integration-intro">{t("connections.local.intro")}{runtimePlatform && <>{t("connections.local.platformBefore")}<span data-testid="personal-local-runtime-platform">{runtimePlatform}</span>{t("connections.local.platformAfter")}</>}</p>
      {loading && <p className="integration-loading" role="status"><Loader2 size={15} className="working" />{t("connections.local.checking")}</p>}
      {visible.map(localRow)}
      {other.length > 0 && <details className="integration-details" open={visible.length ? undefined : true}><summary>{t("connections.local.others", { count: other.length })}</summary>{other.map(localRow)}</details>}
      <Row icon={<FileText size={19} />} name={t("connections.local.libraryName")} description={t("connections.local.libraryDescription")} action={<span className="integration-state">{t("connections.local.alwaysAvailable")}</span>} />
      <p className="integration-note">{t("connections.local.note")}</p>
      <CcSwitchInventory inventory={integrations?.ccSwitch} />
      {runnerSetupUrl && <a className="text-button integration-entry-link" href={runnerSetupUrl} target="_blank" rel="noreferrer"
        data-testid="personal-connect-runner">{t("connections.local.runnerSetup")}<ArrowUpRight size={14} aria-hidden="true" /></a>}
    </section>

    {showNativeProviders && <section className="integration-section" aria-labelledby="connections-agents-title">
      <div className="integration-section-heading"><h3 id="connections-agents-title" tabIndex={-1} data-testid="personal-connections-heading-services">{t("connections.section.personalAgents")}</h3></div>
      <p className="integration-intro">{t("connections.services.intro")}</p>
      {!nativeAvailable && <p className="integration-note">{t("connections.services.macNote")}</p>}
      {providers.filter(item => !item.selfHosted).map(item => item.row)}
      {gatewayGroup(providers)}
      {missing}
      {login}
    </section>}
    {!showNativeProviders && login}

    <section className="integration-section" aria-labelledby="connections-servers-title">
      <div className="integration-section-heading"><h3 id="connections-servers-title" tabIndex={-1} data-testid="personal-connections-heading-remote">{t("connections.entry.address")}</h3></div>
      <button type="button" className="text-button integration-own-toggle" data-testid="personal-add-a2a" aria-expanded={manual === "a2a"} disabled={Boolean(busy)} onClick={event => toggleAddress("a2a", event.currentTarget)}><Plus size={15} aria-hidden="true" />{t("connections.add.a2a")}</button>
      {manual === "a2a" && addressForm}
      <RemoteNodes nodes={integrations?.nodes || []} onRefresh={() => refresh()} runFact={connectionRunFact} />
      {customRows("a2a")}
    </section>

    <section className="integration-section" data-testid="personal-connections-section-tools" aria-labelledby="connections-tools-title">
      <div className="integration-section-heading"><h3 id="connections-tools-title" tabIndex={-1} data-testid="personal-connections-heading-tools">{t("connections.section.tools")}</h3></div>
      <p className="integration-intro">{t("connections.tools.intro")}</p>
      <button type="button" className="text-button integration-own-toggle" data-testid="personal-add-mcp" aria-expanded={manual === "mcp"} disabled={Boolean(busy)} onClick={event => toggleAddress("mcp", event.currentTarget)}><Plus size={15} aria-hidden="true" />{t("connections.add.mcp")}</button>
      {manual === "mcp" && addressForm}
      {authorizeAddress}
      <NangoConnect onConnected={() => refresh()} refreshToken={data.connections} />
      {presets.map(item => item.row())}
      {authorization}
      {customRows("mcp")}
      {warnings}
    </section>

    <MCPAccess refreshToken={data.connections} />

    <DeviceSharing onRefresh={() => refresh()} />
    <section className="integration-section" aria-labelledby="connections-address-title">
      <div className="integration-section-heading"><h3 id="connections-address-title">{t("connections.section.other")}</h3></div>
      <button type="button" className="text-button integration-own-toggle" data-testid="personal-own-service" aria-expanded={ownOpen} onClick={() => { setOwnOpen(!ownOpen); setOwnToken(""); }}><Plus size={15} aria-hidden="true" />{t("connections.own.toggle")}</button>
      {ownOpen && <form className="integration-url-form" onSubmit={event => { event.preventDefault(); void perform("own-service", async () => { if (containsConnectionSecret(ownUrl)) throw new Error(t("connections.own.secretInUrl")); await api("/integrations/connect", bodyFor("own-service", { url: ownUrl, ...(ownToken ? { token: ownToken } : {}) })); requestBodies.current.delete("own-service"); if (mounted.current) { setOwnUrl(""); setOwnToken(""); setOwnOpen(false); } }); }}>
        <label>{t("connections.form.serviceUrl")}<input type="url" required placeholder={t("connections.own.urlPlaceholder")} data-testid="personal-own-service-url" disabled={Boolean(busy)} value={ownUrl} onChange={event => setOwnUrl(event.target.value)} /></label>
        <details className="credential-details"><summary>{t("connections.own.credentials")}</summary><label>{t("nodes.connect.token")}{t("nodes.connect.tokenOptional")}<input type="password" autoComplete="new-password" spellCheck={false} maxLength={8000} disabled={Boolean(busy)} value={ownToken} onChange={event => setOwnToken(event.target.value)} data-testid="personal-own-service-token" /></label><p className="field-help">{t("connections.own.credentialHelp")}</p></details>
        {offersBrowserAuthorization(errorHint, errorCode) && ownUrl.trim() && <button type="button" className="secondary-button" data-testid="personal-own-service-authorize" disabled={Boolean(busy)} onClick={() => {
          // Only the typed MCP form can authorize in a browser, so the address
          // moves there instead of being typed a second time. The address was
          // checked when it was submitted, and an edited one is checked again.
          if (containsConnectionSecret(ownUrl)) { setError(t("connections.own.secretInUrlShort")); setErrorCode(""); setErrorHint(""); return; }
          lastAddressMode.current = "mcp"; setManual("mcp"); setUrl(ownUrl); setName(""); setToken(""); setError(""); setErrorCode(""); setErrorHint(""); setOwnToken(""); setOwnOpen(false);
        }}>{t("connections.own.useMcpForm")}</button>}
        <div className="form-actions"><button className="text-button" type="button" disabled={Boolean(busy)} onClick={() => { setOwnToken(""); setOwnOpen(false); }}>{t("common.cancel")}</button><button type="submit" className="integration-button" disabled={Boolean(busy)} data-testid="personal-own-service-save">{busy === "own-service" ? t("connections.own.detecting") : t("connections.connect")}</button></div>
      </form>}
      <details className="integration-advanced" open={manual === "advanced"}>
        <summary data-testid="personal-add-connection" onClick={event => { event.preventDefault(); toggleAddress("advanced", event.currentTarget); }}>{t("connections.advanced")}</summary>
        {manual === "advanced" && addressForm}
      </details>
    </section>
    {feedback}
  </div>;
}
