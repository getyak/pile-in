import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { t } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { RefreshCw } from "lucide-react";
import { api, key, RequestError } from "./api";
import { ACCESS_CHANGED, announceAccessChanged } from "./access-events";
import { desktopBridge } from "./native";
import { webLink } from "./web-links";
import type { Integrations, Run } from "./types";
import { isSharedAgentHarness } from "../server/local-harness.mjs";

export type Access = {
  id: string;
  version: number;
  enabled: boolean;
  contactIds: string[];
  threadContactIds?: Record<string, string[]>;
  threadIds: string[];
  toolNames: string[];
  federatedContactIds?: string[];
};
export type AccessConnection = { id: string; name: string; quickAddress: string; quickBinding: string; access: Access; authorization?: string };
export type Catalog = {
  activity?: { id: string; connectionId: string; threadId: string; contactId?: string; status: Run["status"]; at: string }[];
  connections: AccessConnection[];
  presets: Integrations["presets"];
  contacts: { id: string; name: string; localAgentId: string }[];
  threads: { id: string; title: string; kind: string; memberIds: string[]; quickAttach: boolean }[];
};
type Draft = Omit<Access, "threadContactIds"> & { tools: string; threadContactIds: Record<string, string[]> };
const draftFor = (access: Access): Draft => ({ ...access, threadContactIds: access.threadContactIds || {}, tools: access.toolNames.join("\n") });
const errorText = (error: unknown) => error instanceof Error ? error.message : t("mcp.error.save");
const toggle = (values: string[], id: string) => values.includes(id) ? values.filter(value => value !== id) : [...values, id];

function AccessEditor({ connection, catalog, threadId, onSaved, targeted }: {
  targeted?: boolean;
  connection: AccessConnection;
  catalog: Catalog;
  threadId?: string;
  onSaved: () => Promise<void>;
}) {
  useI18n();
  const [draft, setDraft] = useState(() => draftFor(connection.access));
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [conflict, setConflict] = useState(false);
  // A save that widened the scope was refused while the grant is lapsed.
  const [refused, setRefused] = useState(false);
  const [grant, setGrant] = useState<{ active: boolean; flowId: string | null; url: string | null; message: string } | null>(null);
  const grantTimer = useRef<number | undefined>(undefined);
  const grantFlow = useRef<string | null>(null);
  const mounted = useRef(true);
  // A development build mounts, cleans up and mounts again, so the flag is set
  // in the effect itself.
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; if (grantTimer.current) window.clearTimeout(grantTimer.current); }; }, []);
  const [starting, setStarting] = useState(false);
  const startingRef = useRef(false);
  const pending = useRef<{ signature: string; clientId: string } | null>(null);
  const savingRef = useRef(false);
  const [serviceTools, setServiceTools] = useState<{ name: string; description: string }[] | null>(null);
  const [toolFilter, setToolFilter] = useState("");
  const [toolsBusy, setToolsBusy] = useState(false);
  const [toolsError, setToolsError] = useState("");
  // Unchecking the last tool leaves an empty list, and an empty list allows
  // every tool the service offers, so the editor says so when it happens.
  const [emptied, setEmptied] = useState(false);
  const currentThread = catalog.threads.find(thread => thread.id === threadId);
  const contacts = catalog.contacts.filter(contact => !threadId || currentThread?.memberIds.includes(contact.id));
  const id = connection.id;
  const prefix = `personal-mcp-access-${id}`;
  const versionChanged = dirty && connection.access.version !== draft.version;
  const selectedContacts = threadId
    ? (draft.threadContactIds[threadId] ?? draft.contactIds).filter(id => contacts.some(contact => contact.id === id))
    : draft.contactIds;
  useEffect(() => {
    if (!dirty && !saving && connection.access.version > draft.version) {
      setDraft(draftFor(connection.access)); pending.current = null; setConflict(false);
    }
  }, [connection.access, dirty, saving, draft.version]);
  const update = (patch: Partial<Draft>) => { setDraft(value => ({ ...value, ...patch })); setDirty(true); setNotice(""); setRefused(false); };
  const reload = async () => {
    if (savingRef.current) return;
    savingRef.current = true; setSaving(true); setError("");
    try {
      const latest = await api<Catalog>("/mcp/access");
      const value = latest.connections.find(item => item.id === id);
      if (!value) throw new Error(t("mcp.error.removed"));
      setDraft(draftFor(value.access)); setDirty(false); setConflict(false); pending.current = null;
      setNotice(t("mcp.notice.reloaded"));
      await onSaved();
    } catch (error) { setError(errorText(error)); }
    finally { savingRef.current = false; setSaving(false); }
  };
  const save = async () => {
    if (savingRef.current) return;
    savingRef.current = true; setSaving(true); setError(""); setNotice("");
    const input = {
      version: draft.version, enabled: draft.enabled,
      contactIds: draft.contactIds, threadContactIds: draft.threadContactIds, threadIds: draft.threadIds,
      toolNames: [...new Set(draft.tools.split(/[\n,，]/).map(value => value.trim()).filter(Boolean))],
      ...(!threadId ? { federatedContactIds: draft.federatedContactIds ?? [] } : {}),
    };
    const signature = JSON.stringify(input);
    if (pending.current?.signature !== signature) pending.current = { signature, clientId: key() };
    try {
      const saved = await api<Access>(`/mcp/access/${encodeURIComponent(id)}`, { ...input, clientId: pending.current.clientId });
      setDraft(draftFor(saved)); setDirty(false); pending.current = null; setConflict(false);
      setNotice(t("mcp.notice.saved"));
      await onSaved();
      announceAccessChanged();
    } catch (error) {
      setError(errorText(error));
      if (error instanceof RequestError && error.status === 409) setConflict(true);
      if (error instanceof RequestError && error.status === 401 && error.code === "mcp_authorization_required") setRefused(true);
    } finally { savingRef.current = false; setSaving(false); }
  };
  // The editor is where a lapsed grant is noticed, so it is also where a new
  // one can be started. Nothing runs until the owner clicks.
  const reauthorize = async () => {
    // The start request has not returned yet, so the button alone cannot keep a
    // second click from opening a second flow.
    if (grant?.active || startingRef.current) return;
    startingRef.current = true; setStarting(true);
    setError(""); setNotice("");
    try {
      const started = await api<{ id: string; state: string; authorizationUrl?: string }>("/integrations/oauth/start", { connectionId: id });
      if (!mounted.current) return;
      const link = webLink(started.authorizationUrl, { allowLoopback: true });
      const desktop = desktopBridge();
      const opened = link && desktop?.openExternal ? await desktop.openExternal(link).then(() => true, () => false) : false;
      if (!mounted.current) return;
      grantFlow.current = started.id;
      setGrant({ active: true, flowId: started.id, url: opened ? null : link, message: "" });
      const poll = async () => {
        if (!mounted.current || grantFlow.current !== started.id) return;
        try {
          const latest = await api<{ id: string; state: string; message?: string }>(`/integrations/oauth/flows/${encodeURIComponent(started.id)}`);
          if (!mounted.current || grantFlow.current !== started.id) return;
          if (latest.state === "ready") {
            grantFlow.current = null;
            setGrant(null); setRefused(false); setNotice(t("mcp.notice.reauthorized"));
            await onSaved();
            // Another panel may be showing the same lapsed grant.
            announceAccessChanged();
            return;
          }
          if (!["waiting", "exchanging"].includes(latest.state)) {
            grantFlow.current = null;
            setGrant({ active: false, flowId: null, url: null, message: latest.message || t("mcp.grant.failed") });
            return;
          }
        } catch { /* the next poll reports a settled flow */ }
        if (mounted.current && grantFlow.current === started.id) grantTimer.current = window.setTimeout(poll, 1500);
      };
      grantTimer.current = window.setTimeout(poll, 1500);
    } catch (error) { if (mounted.current) setError(errorText(error)); }
    finally { startingRef.current = false; if (mounted.current) setStarting(false); }
  };
  // A flow started here keeps its loopback listener open until it settles, so
  // the owner can end it without leaving the editor.
  const cancelGrant = async () => {
    const flowId = grant?.flowId;
    if (!grant?.active || !flowId) return;
    grantFlow.current = null;
    if (grantTimer.current) window.clearTimeout(grantTimer.current);
    setGrant(null); setNotice(t("mcp.notice.grantCancelled"));
    try { await api(`/integrations/oauth/flows/${encodeURIComponent(flowId)}/cancel`, {}); }
    catch { /* A flow that already settled needs no cancellation. */ }
    // The flow may have completed while the owner was deciding.
    await onSaved();
  };
  const selectedHere = !threadId || draft.threadIds.includes(threadId);
  // Typing tool names blind is impractical for services with dozens of tools,
  // so the editor can read the catalog the service actually offers. Names are
  // untrusted data and are only ever rendered as text.
  const toolNames = () => [...new Set(draft.tools.split(/[\n,，]/).map(value => value.trim()).filter(Boolean))];
  const toggleTool = (name: string) => {
    const names = toolNames();
    const next = names.includes(name) ? names.filter(value => value !== name) : [...names, name];
    update({ tools: next.join("\n") });
    setEmptied(next.length === 0);
  };
  const loadTools = async () => {
    if (toolsBusy) return;
    setToolsBusy(true); setToolsError("");
    try {
      const found = await api<{ tools: { name?: string; description?: string }[] }>(`/connections/${encodeURIComponent(id)}/tools`);
      setServiceTools((found.tools || []).filter(tool => typeof tool.name === "string" && tool.name).map(tool => ({ name: tool.name!, description: String(tool.description || "") })));
    } catch (error) { setToolsError(errorText(error)); }
    finally { setToolsBusy(false); }
  };
  // A service can offer dozens of tools, and the list is untrusted data that
  // is only ever rendered as text.
  const trimmedFilter = toolFilter.trim().toLowerCase();
  const matchingTools = useMemo(() => (serviceTools ?? []).filter(tool => !trimmedFilter || `${tool.name} ${tool.description}`.toLowerCase().includes(trimmedFilter)), [serviceTools, trimmedFilter]);
  const listedTools = matchingTools.slice(0, 200);
  // A name the service does not offer never matches a tool, so it looks
  // ticked nowhere and silently permits nothing.
  const offeredNames = new Set((serviceTools ?? []).map(tool => tool.name));
  const unlistedNames = serviceTools ? toolNames().filter(name => !offeredNames.has(name)) : [];
  // An empty list allows every tool the service offers, so removing the only
  // names in it would widen the scope with a single click.
  const removalWidens = unlistedNames.length > 0 && !toolNames().some(name => offeredNames.has(name));
  const details = useRef<HTMLDetailsElement>(null);
  useEffect(() => { if (targeted && details.current) details.current.open = true; }, [targeted]);
  return <details ref={details} className="mcp-access-item" data-testid={prefix}>
    <summary data-testid={`${prefix}-toggle`}>
      <strong>{connection.name}{connection.quickAddress && <small className="tool-origin">{connection.quickAddress}</small>}</strong>
      <span>{dirty ? t("mcp.state.unsaved") : connection.access.enabled && (!threadId || connection.access.threadIds.includes(threadId)) ? t("mcp.state.enabled") : t("mcp.state.disabled")}{connection.authorization && t("mcp.state.needsReauthorization")}</span>
    </summary>
    <form className="mcp-access-form" data-testid={`${prefix}-form`} onSubmit={event => { event.preventDefault(); void save(); }}>
      {connection.authorization && <div className="field-help" data-testid={`${prefix}-stale`}>
        <p role="status">{t("mcp.stale")}</p>
        <button type="button" className="secondary-button" data-testid={`${prefix}-reauthorize`} disabled={saving || Boolean(grant?.active) || starting} onClick={() => void reauthorize()}>{grant?.active ? t("mcp.reauthorizeWaiting") : t("connections.oauth.reauthorize")}</button>
        {grant?.active && grant.url && <label>{t("connections.oauth.link")}<input readOnly value={grant.url} data-testid={`${prefix}-authorize-link`} onFocus={event => event.currentTarget.select()} /></label>}
        {grant && !grant.active && grant.message && <p className="error-text" role="alert" data-testid={`${prefix}-reauthorize-error`}>{grant.message}</p>}
        {grant?.active && <button type="button" className="text-button" data-testid={`${prefix}-reauthorize-cancel`} onClick={() => void cancelGrant()}>{t("connections.oauth.cancel")}</button>}
      </div>}
      <label className="mcp-access-check">
        <input type="checkbox" data-testid={`${prefix}-enabled`} checked={draft.enabled} disabled={saving} onChange={event => update({ enabled: event.target.checked })} />
        <span>{t("mcp.enable")}{threadId && <small>{t("mcp.enableThreadHint")}</small>}</span>
      </label>
      {threadId && <label className="mcp-access-check">
        <input type="checkbox" data-testid={`${prefix}-thread-${threadId}`} checked={selectedHere} disabled={saving || !currentThread} onChange={() => update({ threadIds: toggle(draft.threadIds, threadId) })} />
        <span>{t("mcp.allowInThread")}</span>
      </label>}
      <fieldset disabled={saving}>
        <legend>{threadId ? t("mcp.contactsLegend") : t("mcp.contactsLegendDefault")}</legend>
        {contacts.map(contact => <label className="mcp-access-check" key={contact.id}>
          <input type="checkbox" data-testid={`${prefix}-contact-${contact.id}`} checked={selectedContacts.includes(contact.id)} onChange={() => {
            if (threadId) update({ threadContactIds: { ...draft.threadContactIds, [threadId]: toggle(selectedContacts, contact.id) } });
            else update({ contactIds: toggle(draft.contactIds, contact.id) });
          }} />
          <span>{contact.name}<small>{contact.localAgentId}</small></span>
        </label>)}
        {!contacts.length && <p className="field-help">{threadId ? t("mcp.contactsEmpty") : t("mcp.contactsEmptyDefault")}</p>}
      </fieldset>
      {threadId && <div>
        <p className="field-help">{draft.threadContactIds[threadId] ? t("mcp.threadScopeOwn") : t("mcp.threadScopeDefault")}</p>
        <button type="button" className="text-button" data-testid={`${prefix}-use-default-contacts`} disabled={saving || !draft.threadContactIds[threadId]} onClick={() => {
          const overrides = { ...draft.threadContactIds };
          delete overrides[threadId]; update({ threadContactIds: overrides });
        }}>{t("mcp.useDefaultContacts")}</button>
      </div>}
      {!threadId && <fieldset disabled={saving}>
        <legend>{t("mcp.threadsLegend")}</legend>
        {catalog.threads.map(thread => <label className="mcp-access-check" key={thread.id}>
          <input type="checkbox" data-testid={`${prefix}-thread-${thread.id}`} checked={draft.threadIds.includes(thread.id)} onChange={() => update({ threadIds: toggle(draft.threadIds, thread.id) })} />
          <span>{thread.title || t("mcp.threadUntitled")}<small>{thread.kind === "group" ? t("approvals.thread.group") : thread.kind === "direct" ? t("approvals.thread.direct") : t("mcp.thread.task")}</small></span>
        </label>)}
        {!catalog.threads.length && <p className="field-help">{t("mcp.threadsEmpty")}</p>}
      </fieldset>}
      {!threadId && <fieldset disabled={saving}>
        <legend>{t("mcp.matrixLegend")}</legend>
        {contacts.filter(contact => isSharedAgentHarness(contact.localAgentId)).map(contact => <label className="mcp-access-check" key={contact.id}>
          <input type="checkbox" data-testid={`${prefix}-matrix-${contact.id}`} checked={draft.federatedContactIds?.includes(contact.id) ?? false}
            onChange={() => update({ federatedContactIds: toggle(draft.federatedContactIds ?? [], contact.id) })} />
          <span>{contact.name}<small>{contact.localAgentId}</small></span>
        </label>)}
        <p className="field-help">{t("mcp.matrixHint")}</p>
      </fieldset>}
      <p className="field-help">{t("mcp.scopeHint")}{!threadId && t("mcp.scopeHintThreads")}</p>
      <details className="credential-details">
        <summary data-testid={`${prefix}-tools-toggle`}>{t("mcp.toolsToggle")}</summary>
        <div className="mcp-access-tool-catalog">
          <button type="button" className="secondary-button" data-testid={`${prefix}-tools-load`} disabled={saving || toolsBusy} onClick={() => void loadTools()}>
            {toolsBusy ? t("mcp.toolsReading") : serviceTools ? t("mcp.toolsReload") : t("mcp.toolsLoad")}
          </button>
          {toolsError && <p className="error-text" role="alert" data-testid={`${prefix}-tools-error`}>{toolsError}</p>}
          {serviceTools && serviceTools.length > 3 && <label>{t("mcp.toolsFilter")}<input type="search" value={toolFilter} onChange={event => setToolFilter(event.target.value)} placeholder={t("mcp.toolsFilterPlaceholder")} data-testid={`${prefix}-tools-filter`} /></label>}
          {serviceTools && !serviceTools.length && <p className="field-help">{t("mcp.toolsNone")}</p>}
          {serviceTools && serviceTools.length > 0 && !matchingTools.length && <p className="field-help">{t("mcp.toolsNoMatch")}</p>}
          {listedTools.map(tool => <label className="mcp-access-check" key={tool.name}>
            <input type="checkbox" data-testid={`${prefix}-tool-${tool.name}`} checked={toolNames().includes(tool.name)} disabled={saving} onChange={() => toggleTool(tool.name)} />
            <span>{tool.name}{tool.description && <small>{tool.description.slice(0, 160)}</small>}</span>
          </label>)}
          {matchingTools.length > listedTools.length && <p className="field-help">{t("mcp.toolsListed", { count: listedTools.length })}</p>}
          {unlistedNames.length > 0 && <p className="field-help" data-testid={`${prefix}-tools-unlisted`}>
            {t("mcp.toolsUnlisted", { names: unlistedNames.join("、") })}
            {removalWidens
              ? <span data-testid={`${prefix}-tools-unlisted-all`}>{t("mcp.toolsUnlistedAll")}</span>
              : <button type="button" className="text-button" data-testid={`${prefix}-tools-unlisted-remove`} disabled={saving} onClick={() => update({ tools: toolNames().filter(name => offeredNames.has(name)).join("\n") })}>{t("mcp.toolsUnlistedRemove")}</button>}
          </p>}
          {serviceTools && <p className="field-help">{t("mcp.toolsUntrusted")}</p>}
        </div>
        <label>{t("mcp.toolsLabel")}
          <textarea rows={3} maxLength={16000} data-testid={`${prefix}-tools`} disabled={saving} value={draft.tools} onChange={event => { setEmptied(false); update({ tools: event.target.value }); }} />
        </label>
        {emptied && toolNames().length === 0 && <p className="field-help" role="status" data-testid={`${prefix}-tools-emptied`}>{t("mcp.toolsEmptied")}</p>}
        {threadId && <p className="field-help">{t("mcp.toolsThreadHint")}</p>}
      </details>
      {versionChanged && <p className="field-help" role="status" data-testid={`${prefix}-version-changed`}>{t("mcp.versionChanged")}</p>}
      {error && <p className="error-text" role="alert" data-testid={`${prefix}-error`}>{error}</p>}
      {notice && <p className="integration-notice" role="status" data-testid={`${prefix}-notice`}>{notice}</p>}
      <div className="form-actions">
        <button type="button" className="text-button" data-testid={`${prefix}-reload`} disabled={saving} onClick={() => void reload()}>{conflict || versionChanged ? t("mcp.reloadReplace") : t("mcp.reload")}</button>
        <button type="submit" className="integration-button" data-testid={`${prefix}-save`} disabled={saving || conflict || versionChanged || !dirty || refused}>{saving ? t("mcp.saving") : t("mcp.save")}</button>
      </div>
      {conflict && <p className="field-help">{t("mcp.conflict")}</p>}
      {refused && <p className="field-help" role="status" data-testid={`${prefix}-refused`}>{t("mcp.refused")}</p>}
    </form>
  </details>;
}

export function MCPAccess({ threadId, refreshToken, query, history, targetId }: { targetId?: string; history?: (catalog: Catalog) => ReactNode; query?: string; threadId?: string; refreshToken?: unknown }) {
  useI18n();
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const epoch = useRef(0);
  const refresh = useCallback(async () => {
    const version = ++epoch.current;
    setLoading(true); setError("");
    try {
      const value = await api<Catalog>("/mcp/access");
      if (epoch.current === version) setCatalog(value);
    } catch (error) { if (epoch.current === version) setError(errorText(error)); }
    finally { if (epoch.current === version) setLoading(false); }
  }, []);
  useEffect(() => {
    void refresh();
    return () => { epoch.current++; };
  }, [refresh, refreshToken, Boolean(history)]);
  // Another editor or the chat tool panel saved a scope while this one was open.
  useEffect(() => {
    const reload = () => { void refresh(); };
    window.addEventListener(ACCESS_CHANGED, reload);
    return () => window.removeEventListener(ACCESS_CHANGED, reload);
  }, [refresh]);
  const matches = (connection: AccessConnection) => targetId ? connection.id === targetId :
    [connection.name, connection.quickAddress].some(value => value?.toLowerCase().includes(query || ""));
  return <section className="integration-section mcp-access" data-testid={threadId ? "personal-chat-mcp-access" : "personal-mcp-access"}>
    {history && catalog && history(catalog)}
    <div hidden={Boolean(history)}>
    <div className="integration-section-heading">
      <h3>{t("mcp.title")}</h3>
      <button className="text-button" type="button" data-testid="personal-mcp-access-refresh" disabled={loading} aria-busy={loading || undefined} onClick={() => void refresh()}><RefreshCw size={14} className={loading ? "working" : undefined} />{t("mcp.refresh")}</button>
    </div>
    <p className="integration-intro">{t("mcp.intro")}</p>
    </div>
    {loading && <p role="status" className="integration-loading">{t("mcp.loading")}</p>}
    {error && <p role="alert" className="error-text" data-testid="personal-mcp-access-error">{error}</p>}
    <div hidden={Boolean(history)}>
    {catalog?.connections.map(connection => {
      const editor = <AccessEditor targeted={connection.id === targetId} key={`${threadId || "all"}:${connection.id}`} connection={connection} catalog={catalog} threadId={threadId} onSaved={refresh} />;
      return query !== undefined ? <div key={connection.id} hidden={!matches(connection)}>{editor}</div> : editor;
    })}
    {query && Boolean(catalog?.connections.length) && !catalog?.connections.some(matches) && <p role="status">{t("chatlist.empty.search")}</p>}
    {catalog && !catalog.connections.length && <p className="field-help">{t("mcp.empty")}</p>}
    {catalog && <p className="field-help">{t("mcp.refreshHint")}</p>}
    </div>
  </section>;
}
