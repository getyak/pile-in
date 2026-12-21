import { useCallback, useEffect, useRef, useState } from "react";
import { t } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { Check, Plug, RefreshCw, Search } from "lucide-react";
import { api, key, RequestError } from "./api";
import { Modal } from "./ConversationPanels";
import type { Access, AccessConnection, Catalog } from "./MCPAccess";
import { containsConnectionSecret, parseDiscoveryInput } from "./quick-discovery";
import { announceAccessChanged } from "./access-events";
import { offersBrowserAuthorization } from "./integration-errors";
import { desktopBridge } from "./native";
import { webLink } from "./web-links";
import { matchesService, SourcePicker, ToolIcon, type Preset, type Source } from "./ToolDirectory";
import type { Connection } from "./types";
import "./quick-chat-tools.css";

type Agent = Catalog["contacts"][number];
type AddressPreview = {
  type: "mcp" | "a2a";
  url: string;
  name: string;
  skills: { name: string }[];
  connectionId?: string;
  quickBinding?: string;
  paymentDeclared?: boolean;
  previewKey: string;
};
type Preview = AddressPreview | { type: "preset"; presetId: string; connectionId?: string; quickBinding?: string };

const describeError = (error: unknown) => error instanceof Error ? error.message : t("quicktools.error.unavailable");

function ChatToolRow({ connection, preset, agents, threadId, busy, saving, onAttach }: {
  connection: AccessConnection;
  preset?: Preset;
  agents: Agent[];
  threadId: string;
  busy: boolean;
  saving: boolean;
  onAttach: (contactIds: string[]) => void;
}) {
  useI18n();
  const [selected, setSelected] = useState<string[]>([]);
  const { id, name, access } = connection;
  const allowed = access.threadContactIds?.[threadId] ?? access.contactIds;
  const active = !connection.authorization && access.enabled && access.threadIds.includes(threadId) ? agents.filter(agent => allowed.includes(agent.id)) : [];
  const locked = !access.enabled && (access.threadIds.some(id => id !== threadId) || Boolean(access.federatedContactIds?.length));
  const contactIds = agents.filter(agent => agents.length === 1 || selected.includes(agent.id)).map(agent => agent.id);
  const activeNames = active.map(agent => agent.name).join(t("approvals.decision.listSeparator"));
  return <li className="im-quick-tool-row" data-testid={`im-quick-chat-tool-${id}`}>
    <div className="integration-row">
      <span className="integration-symbol" aria-hidden="true">{preset ? <ToolIcon id={preset.id} /> : <Plug size={17} />}</span>
      <div className="integration-copy">
        <strong>{name}</strong>
        {!preset && !!connection.quickAddress && <small className="field-help">{connection.quickAddress}</small>}
        {activeNames ? <p>{activeNames}</p> : connection.authorization ? <p>{t("quicktools.row.stale")}</p> : locked ? <p>{t("quicktools.row.locked")}</p> : agents.length === 1 && <p>{agents[0]?.name}</p>}
      </div>
      {active.length > 0
        ? <span className="im-quick-tool-enabled" data-testid={`im-quick-chat-tool-enabled-${id}`}><Check size={14} aria-hidden="true" />{t("quicktools.row.inUse")}</span>
        : connection.authorization ? <span className="field-help" data-testid={`im-quick-chat-tool-stale-${id}`}>{t("quicktools.row.needsReauthorization")}</span>
        : !locked && <button type="button" className="integration-button" data-testid={`im-quick-chat-tool-attach-${id}`}
          disabled={busy || !contactIds.length} onClick={() => onAttach(contactIds)}>{saving ? t("mcp.saving") : t("quicktools.row.attach")}</button>}
    </div>
    {!connection.authorization && !active.length && !locked && agents.length > 1 && <fieldset className="im-quick-tool-agents" disabled={busy}>
      <legend>{t("quicktools.row.agentsLegend")}</legend>
      {agents.map(agent => <label className="mcp-access-check" key={agent.id}>
        <input type="checkbox" checked={selected.includes(agent.id)} data-testid={`im-quick-chat-tool-agent-${id}-${agent.id}`}
          onChange={event => { const checked = event.target.checked; setSelected(current => checked ? [...current, agent.id] : current.filter(value => value !== agent.id)); }} />
        <span>{agent.name}</span>
      </label>)}
    </fieldset>}
  </li>;
}

export function QuickChatTools({ threadId, onClose, onSaved, onOpenConnections }: {
  threadId: string;
  onClose: () => void;
  onSaved?: () => void;
  // The address travels with the hand-off, so Settings does not ask for it twice.
  onOpenConnections?: (address?: string) => void;
}) {
  useI18n();
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [address, setAddress] = useState("");
  const [token, setToken] = useState("");
  const [query, setQuery] = useState("");
  const [source, setSource] = useState<Source>("all");
  const [presetToken, setPresetToken] = useState("");
  const [grant, setGrant] = useState<{ id: string; url: string | null } | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const confirmPanel = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewAgentIds, setPreviewAgentIds] = useState<string[]>([]);
  const [recent, setRecent] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [errorCode, setErrorCode] = useState("");
  const [errorHint, setErrorHint] = useState("");
  const [notice, setNotice] = useState("");
  const mounted = useRef(false);
  const busyRef = useRef(false);
  const connectClientId = useRef("");
  const pendingAttach = useRef<{ signature: string; clientId: string } | null>(null);
  const tokenTimer = useRef<number | undefined>(undefined);
  const addressRef = useRef("");
  addressRef.current = address;
  useEffect(() => () => { if (tokenTimer.current) window.clearTimeout(tokenTimer.current); }, []);

  const reload = useCallback(async (signal?: AbortSignal) => {
    const value = await api<Catalog>("/mcp/access", undefined, "GET", signal);
    if (mounted.current && !signal?.aborted) setCatalog(value);
  }, []);
  useEffect(() => {
    mounted.current = true;
    const controller = new AbortController();
    void reload(controller.signal).catch(cause => {
      if (!controller.signal.aborted) setError(describeError(cause));
    });
    return () => { mounted.current = false; controller.abort(); };
  }, [reload]);

  const thread = catalog?.threads.find(item => item.id === threadId);
  const agents = thread?.quickAttach ? catalog?.contacts.filter(agent => thread.memberIds.includes(agent.id)) ?? [] : [];
  const connections = catalog?.connections ?? [];
  const selectedPreset = preview?.type === "preset" ? preview.presetId : null;
  const all = catalog?.presets ?? [];
  useEffect(() => {
    if (selectedPreset) confirmPanel.current?.scrollIntoView({ block: "nearest" });
  }, [selectedPreset]);
  const selected = all.find(preset => preset.id === selectedPreset);
  const byConnection = (connection: AccessConnection) => all.find(item => item.connectionId === connection.id);
  const matchesSource = (preset?: Preset) => source === "all" || source === (!preset ? "custom" : preset.registry ? "community" : "official");
  const presets = all.filter(item => (!item.connectionId || item.id === selectedPreset) && matchesSource(item) && matchesService(item, query));
  const stale = connections.filter(connection => connection.authorization);
  const priority = (item: AccessConnection) => item.id === recent ? 2 : Number(!item.authorization && item.access.enabled && item.access.threadIds.includes(threadId));
  const orderedConnections = connections.filter(connection => {
    const preset = byConnection(connection);
    return matchesSource(preset) && (matchesService(preset || connection, query) || connection.name.toLowerCase().includes(query.trim().toLowerCase()));
  }).sort((a, b) => priority(b) - priority(a));
  const locked = Boolean(busy || grant);
  const filter = (value: string, group: Source) => {
    setQuery(value); setSource(group); setPresetToken("");
    setPreview(current => current?.type === "preset" ? null : current);
    list.current?.scrollTo(0, 0);
  };
  const requestedAgents = agents.filter(agent => agents.length === 1 || previewAgentIds.includes(agent.id)).map(agent => agent.id);

  async function perform(operation: string, task: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(operation);
    setError("");
    setErrorCode(""); setErrorHint("");
    setNotice("");
    try {
      await task();
    } catch (cause) {
      if (!mounted.current) return;
      setError(describeError(cause));
      setErrorCode(cause instanceof RequestError ? cause.code : "");
      setErrorHint(cause instanceof RequestError ? cause.hint ?? "" : "");
      if (cause instanceof RequestError && cause.code === "integration_preview_changed") setPreview(null);
      if (cause instanceof RequestError && ["version_conflict", "mcp_chat_already_enabled", "mcp_connection_changed", "not_found"].includes(cause.code)) {
        if (["mcp_connection_changed", "not_found"].includes(cause.code)) setPreview(null);
        await reload().catch(() => { if (mounted.current) setError(t("quicktools.error.scopeUpdated")); });
      }
    } finally {
      busyRef.current = false;
      if (mounted.current) setBusy("");
    }
  }

  function review(candidate: Preview) {
    setPreview(candidate);
    setPreviewAgentIds([]);
    connectClientId.current = key();
  }

  async function inspectAddress(value = address, credential = token) {
    const input = parseDiscoveryInput(value);
    if (input.kind !== "url") throw new Error(t("quicktools.error.addressRequired"));
    const result = await api<AddressPreview>("/integrations/preview", { url: input.url, ...(credential ? { token: credential } : {}) });
    if (mounted.current) review(result);
  }

  async function authorize(presetId: string) {
    const started = await api<{ id: string; authorizationUrl?: string }>("/integrations/oauth/start", { presetId });
    if (!mounted.current) {
      // No browser was opened. Release the server's per-endpoint pending flow.
      await api(`/integrations/oauth/flows/${encodeURIComponent(started.id)}/cancel`, {});
      return;
    }
    const url = webLink(started.authorizationUrl, { allowLoopback: true });
    setGrant({ id: started.id, url });
    if (url) await desktopBridge()?.openExternal?.(url).catch(() => false);
  }

  useEffect(() => {
    if (!grant) return;
    const controller = new AbortController();
    let timer: number;
    const poll = async () => {
      try {
        const state = await api<{ state: string; message?: string; connectionId?: string }>(
          `/integrations/oauth/flows/${encodeURIComponent(grant.id)}`, undefined, "GET", controller.signal);
        if (controller.signal.aborted) return;
        if (state.state === "ready") {
          await reload(controller.signal);
          if (controller.signal.aborted) return;
          setGrant(null); setError(""); setRecent(state.connectionId || "");
          setQuery(""); setSource("all"); setNotice(t("catalog.readyHere"));
          list.current?.scrollTo(0, 0);
          announceAccessChanged(); onSaved?.();
          return;
        }
        if (!["waiting", "exchanging"].includes(state.state)) {
          setGrant(null); setError(state.message || t("connections.oauth.failed"));
          return;
        }
      } catch (cause) {
        if (controller.signal.aborted) return;
        setError(describeError(cause));
      }
      timer = window.setTimeout(poll, 1500);
    };
    void poll();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [grant, reload, onSaved]);

  async function confirmConnection() {
    if (!preview || preview.type === "a2a" || !requestedAgents.length) return;
    let connectionId = preview.connectionId;
    let reviewedBinding = preview.quickBinding;
    if (!connectionId) {
      const input = preview.type === "mcp" ? parseDiscoveryInput(address) : null;
      if (input && input.kind !== "url") return;
      const connectInput = preview.type === "preset" ? { presetId: preview.presetId, ...(selected?.auth === "token" ? { token: presetToken.trim() } : {}) }
        : { url: input?.url, ...(token ? { token } : {}), previewKey: preview.previewKey };
      const saved = await api<Connection & { quickBinding: string }>("/integrations/connect", {
        ...connectInput, clientId: connectClientId.current,
      });
      connectionId = saved.id;
      reviewedBinding = saved.quickBinding;
      if (!mounted.current) return;
      setPreview({ ...preview, connectionId, quickBinding: reviewedBinding });
      setPresetToken("");
      if (preview.type === "mcp") setToken("");
      setNotice(t("quicktools.notice.connectedSaving", { name: saved.name }));
      onSaved?.();
      announceAccessChanged();
    }
    const latest = await api<Catalog>("/mcp/access");
    if (!mounted.current) return;
    setCatalog(latest);
    const connection = latest.connections.find(item => item.id === connectionId);
    if (!connection) throw new RequestError(t("quicktools.error.connectionRemoved"), "mcp_connection_changed", 409);
    if (!reviewedBinding || connection.quickBinding !== reviewedBinding) {
      throw new RequestError(t("quicktools.error.connectionChanged"), "mcp_connection_changed", 409);
    }
    setRecent(connection.id);
    const { access } = connection;
    const allowed = access.threadContactIds?.[threadId] ?? access.contactIds;
    if (!access.enabled || !access.threadIds.includes(threadId) || !requestedAgents.every(id => allowed.includes(id))) {
      await attach(connection, requestedAgents, reviewedBinding);
    } else setNotice(t("quicktools.notice.attached", { name: connection.name }));
    if (!mounted.current) return;
    if (preview.type === "mcp") {
      setAddress("");
      setToken("");
    }
    setPreview(null);
    filter("", "all");
  }

  async function attach(connection: AccessConnection, contactIds: string[], reviewedBinding = connection.quickBinding) {
    const input = { version: connection.access.version, contactIds, quickBinding: reviewedBinding };
    const signature = JSON.stringify([connection.id, threadId, input]);
    if (pendingAttach.current?.signature !== signature) pendingAttach.current = { signature, clientId: key() };
    const access = await api<Access>(`/mcp/access/${encodeURIComponent(connection.id)}/thread/${encodeURIComponent(threadId)}`, {
      ...input, clientId: pendingAttach.current.clientId,
    });
    if (!mounted.current) return;
    pendingAttach.current = null;
    setCatalog(current => current && ({
      ...current,
      connections: current.connections.map(item => item.id === connection.id && item.access.version <= access.version ? { ...item, access } : item),
    }));
    list.current?.scrollTo(0, 0);
    setRecent(connection.id);
    setNotice(t("quicktools.notice.attached", { name: connection.name }));
    onSaved?.();
    announceAccessChanged();
  }

  const updateAddress = (value: string) => {
    const sensitive = containsConnectionSecret(value);
    setPresetToken("");
    if (tokenTimer.current) window.clearTimeout(tokenTimer.current);
    if (address && address !== value) setToken("");
    setAddress(sensitive ? "" : value);
    setPreview(null);
    setErrorCode(""); setErrorHint("");
    setError(sensitive ? t("quicktools.error.secretInAddress") : "");
  };
  const previewPastedAddress = (value: string) => {
    const input = parseDiscoveryInput(value);
    if (input.kind === "search") return false;
    updateAddress(input.kind === "url" ? input.url : value);
    if (input.kind === "url") void perform("preview", () => inspectAddress(input.url, !address || address === input.url ? token : ""));
    return true;
  };
  // A preview is bound to the token it was made with, so it cannot be kept.
  // Re-inspecting after a pause keeps the address the user already pasted.
  const updateToken = (value: string) => {
    setPresetToken(""); setToken(value); setPreview(null); setError(""); setErrorCode(""); setErrorHint("");
    if (tokenTimer.current) window.clearTimeout(tokenTimer.current);
    if (!value.trim() || !address.trim()) return;
    tokenTimer.current = window.setTimeout(() => {
      if (mounted.current && !busyRef.current) void perform("preview", () => inspectAddress(addressRef.current));
    }, 600);
  };
  const pastedAddress = () => { const input = parseDiscoveryInput(address); return input.kind === "url" ? input.url : undefined; };
  const openSettings = onOpenConnections && <button type="button" className="secondary-button" data-testid="im-quick-chat-tool-open-connections" onClick={() => onOpenConnections()}>{t("quicktools.action.openSettings")}</button>;
  const confirmation = preview && preview.type !== "a2a" && <div ref={confirmPanel} className="im-quick-tool-preview" data-testid="im-quick-chat-tool-preview-result">
    {preview.type === "mcp" && <>
      <strong>{preview.name}</strong>
      <p className="field-help">MCP · {preview.url}</p>
      {preview.skills.length > 0 && <p className="field-help">{t("quicktools.preview.tools", { names: preview.skills.slice(0, 3).map(skill => skill.name).join(t("approvals.decision.listSeparator")) })}</p>}
      {preview.paymentDeclared && <p className="field-help">{t("quicktools.preview.payment")}</p>}
    </>}
    {selected?.auth === "token" && !preview.connectionId && <>
      <p className="field-help">{selected.account} {webLink(selected.website) && <a className="plugin-site" target="_blank" rel="noreferrer noopener" href={webLink(selected.website)!}>{t("catalog.setup")}</a>}</p>
      <label>{t("nodes.connect.token")}<input type="password" autoComplete="new-password" spellCheck={false} maxLength={8000}
        disabled={locked} value={presetToken} data-testid="im-quick-chat-tool-preset-token"
        onChange={event => { setPresetToken(event.target.value); connectClientId.current = key(); }} /></label>
    </>}
    {agents.length === 1 && <p className="field-help">{t("catalog.scope", { name: agents[0]!.name })}</p>}
    {agents.length > 1 && <fieldset className="im-quick-tool-agents" disabled={locked}>
      <legend>{t("quicktools.row.agentsLegend")}</legend>
      {agents.map(agent => <label className="mcp-access-check" key={agent.id}>
        <input type="checkbox" checked={previewAgentIds.includes(agent.id)} data-testid={`im-quick-chat-tool-preview-agent-${agent.id}`}
          onChange={() => setPreviewAgentIds(current => current.includes(agent.id) ? current.filter(id => id !== agent.id) : [...current, agent.id])} />
        <span>{agent.name}</span>
      </label>)}
    </fieldset>}
    <button type="button" className="integration-button" data-testid="im-quick-chat-tool-confirm" disabled={locked || !requestedAgents.length || (selected?.auth === "token" && !preview.connectionId && !presetToken.trim())}
      onClick={() => void perform("connect", confirmConnection)}>{busy === "connect" ? t("mcp.saving") : preview.connectionId ? t("quicktools.row.attach") : t("quicktools.action.connectAndUse")}</button>
  </div>;

  return <Modal title={t("quicktools.title")} className="im-dialog" onClose={onClose}>
    <section className="im-quick-chat-tools im-form" data-testid="im-quick-chat-tools" aria-busy={locked || (!catalog && !error)}>
      {error && <p role="alert" className="error-text" data-testid="im-quick-chat-tool-error">{error}</p>}
      {/* A pasted address that needs a grant has no other way out of this panel. */}
      {offersBrowserAuthorization(errorHint, errorCode) && onOpenConnections && <button type="button" className="secondary-button" data-testid="im-quick-chat-tool-authorize-settings" disabled={locked} onClick={() => onOpenConnections(pastedAddress())}>{t("quicktools.action.authorizeInSettings")}</button>}
      {notice && <p role="status" className="integration-notice" data-testid="im-quick-chat-tool-notice">{notice}</p>}
      {!catalog && !error && <p role="status" className="field-help">{t("quicktools.loading")}</p>}
      {!catalog && error && <button type="button" className="integration-button" disabled={locked}
        data-testid="im-quick-chat-tool-refresh" onClick={() => void perform("refresh", reload)}><RefreshCw size={14} />{t("common.reload")}</button>}
      {catalog && !agents.length && <p className="field-help" data-testid="im-quick-chat-tool-unavailable">{thread?.quickAttach
        ? t("quicktools.unavailable.noAgent")
        : t("quicktools.unavailable.chatKind")}</p>}
      {catalog && agents.length > 0 && <>
        <div className="tool-search-bar">
          <label><Search size={15} aria-hidden="true" />
            <input type="search" value={query} disabled={locked} placeholder={t("catalog.find")} aria-label={t("catalog.find")}
              data-testid="im-quick-chat-tool-search" onChange={event => filter(event.target.value, source)} />
          </label>
          <SourcePicker value={source} disabled={locked} onChange={value => filter(query, value)} testId="im-quick-chat-tool-source" />
          <button type="button" className="im-icon" disabled={locked} data-testid="im-quick-chat-tool-refresh"
            aria-label={t("quicktools.action.refresh")} title={t("quicktools.action.refresh")} onClick={() => void perform("refresh", reload)}><RefreshCw size={15} /></button>
        </div>
        {grant && <div className="im-quick-tool-preview" data-testid="im-quick-chat-tool-oauth">
          <p role="status">{t("connections.oauth.waiting")}</p>
          {grant.url && <label>{t("connections.oauth.link")}<input readOnly value={grant.url} onFocus={event => event.target.select()} /></label>}
          <button type="button" className="text-button" disabled={Boolean(busy)} data-testid="im-quick-chat-tool-oauth-cancel"
            onClick={() => void perform("cancel", async () => {
              await api(`/integrations/oauth/flows/${encodeURIComponent(grant.id)}/cancel`, {});
              setGrant(null); await reload();
            })}>{t("connections.oauth.cancel")}</button>
        </div>}
        {stale.length > 0 && <p className="field-help" data-testid="im-quick-chat-tool-stale-hint">{t("quicktools.hint.stale", { names: stale.map(item => item.name).join(t("approvals.decision.listSeparator")) })}</p>}
        <div ref={list} className="quick-tools-scroll" data-testid="im-quick-chat-tool-list">
          {!!orderedConnections.length && <>
            <h3>{t("quicktools.section.connected")}</h3>
            <ul className="im-quick-tool-list">{orderedConnections.map(connection =>
              <ChatToolRow connection={connection} preset={byConnection(connection)} agents={agents}
                threadId={threadId} key={connection.id} busy={locked} saving={busy === connection.id}
                onAttach={contactIds => void perform(connection.id, () => attach(connection, contactIds))} />)}</ul>
          </>}
          {(["official", "community"] as const).map(group => {
            const options = presets.filter(preset => Boolean(preset.registry) === (group === "community"));
            if (!options.length) return null;
            return <section key={group}>
              <h3>{t(group === "official" ? "catalog.official" : "catalog.community")}</h3>
              <ul className="im-quick-tool-list im-quick-tool-presets">{options.map(preset => {
                const open = preset.id === selectedPreset;
                return <li key={preset.id} className="im-quick-tool-row">
                  <div className="integration-row">
                    <span className="integration-symbol" aria-hidden="true"><ToolIcon id={preset.id} /></span>
                    <div className="integration-copy"><strong>{preset.name}</strong><p>{preset.description}</p>
                      {preset.registry && <small className="tool-origin">{preset.registry.name}</small>}
                    </div>
                    <button type="button" className="integration-button" data-testid={`im-quick-chat-tool-preset-${preset.id}`}
                      aria-expanded={open} disabled={locked} onClick={() => {
                        if (tokenTimer.current) window.clearTimeout(tokenTimer.current);
                        setError(""); setNotice(""); setErrorHint(""); setErrorCode(""); setPresetToken("");
                        if (open || preset.auth === "oauth") setPreview(null);
                        else review({ type: "preset", presetId: preset.id });
                        if (preset.auth === "oauth") void perform("authorize", () => authorize(preset.id));
                      }}>{open ? t("quicktools.preset.deselect") : preset.auth === "oauth" ? t("catalog.authorizeHere")
                        : preset.auth === "token" ? t("catalog.byToken") : t("quicktools.preset.select")}</button>
                  </div>
                  {open && confirmation}
                </li>;
              })}</ul>
            </section>;
          })}
          {!orderedConnections.length && !presets.length && source !== "custom" && <p className="field-help">{t("chatlist.empty.search")}</p>}
        </div>
        <div className="quick-tools-footer"><p className="field-help">{t("quicktools.scopeHint")}</p>{openSettings}</div>
        <form className="im-quick-tool-address integration-flow-input" onSubmit={event => {
          event.preventDefault();
          if (!preview || preview.type === "preset") void perform("preview", inspectAddress);
        }}>
          <label>{t("quicktools.address.label")}
            <input type="text" inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="off"
              placeholder={t("quicktools.address.placeholder")} data-testid="im-quick-chat-tool-address"
              maxLength={2048} value={address} disabled={locked} onChange={event => updateAddress(event.target.value)}
              onPaste={event => { if (previewPastedAddress(event.clipboardData.getData("text/plain"))) event.preventDefault(); }}
              onDrop={event => { if (previewPastedAddress(event.dataTransfer.getData("text/plain"))) event.preventDefault(); }} />
          </label>
          <details className="credential-details">
            <summary data-testid="im-quick-chat-tool-token-toggle">{t("quicktools.token.toggle")}</summary>
            <label>{t("quicktools.token.label")}
              <input type="password" autoComplete="off" data-testid="im-quick-chat-tool-token"
                maxLength={8000} value={token} disabled={locked} onChange={event => updateToken(event.target.value)} />
            </label>
          </details>
          {(!preview || preview.type === "preset") && <button type="submit" className="integration-button" data-testid="im-quick-chat-tool-preview" disabled={locked || !address.trim()}>
            {busy === "preview" ? t("connections.own.detecting") : t("quicktools.action.identify")}
          </button>}
          {preview?.type === "a2a" && <p className="field-help" role="status">{t("quicktools.hint.a2a")}</p>}
          {preview?.type === "mcp" && confirmation}
        </form>
      </>}
    </section>
  </Modal>;
}
