import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { api, key, RequestError } from "./api";
import { ACCESS_CHANGED, announceAccessChanged } from "./access-events";
import { desktopBridge } from "./native";
import { webLink } from "./web-links";
import type { Integrations } from "./types";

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
  connections: AccessConnection[];
  presets: Integrations["presets"];
  contacts: { id: string; name: string; localAgentId: string }[];
  threads: { id: string; title: string; kind: string; memberIds: string[]; quickAttach: boolean }[];
};
type Draft = Omit<Access, "threadContactIds"> & { tools: string; threadContactIds: Record<string, string[]> };
const draftFor = (access: Access): Draft => ({ ...access, threadContactIds: access.threadContactIds || {}, tools: access.toolNames.join("\n") });
const errorText = (error: unknown) => error instanceof Error ? error.message : "暂时无法保存，选择已保留。";
const toggle = (values: string[], id: string) => values.includes(id) ? values.filter(value => value !== id) : [...values, id];

function AccessEditor({ connection, catalog, threadId, onSaved }: {
  connection: AccessConnection;
  catalog: Catalog;
  threadId?: string;
  onSaved: () => Promise<void>;
}) {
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
      if (!value) throw new Error("这个连接已被移除，请刷新连接列表。");
      setDraft(draftFor(value.access)); setDirty(false); setConflict(false); pending.current = null;
      setNotice("已载入最新设置，可以重新选择后保存。");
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
      setNotice("范围已保存；实际调用仍需逐次审批。");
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
            setGrant(null); setRefused(false); setNotice("已重新授权，可以保存范围了。");
            await onSaved();
            // Another panel may be showing the same lapsed grant.
            announceAccessChanged();
            return;
          }
          if (!["waiting", "exchanging"].includes(latest.state)) {
            grantFlow.current = null;
            setGrant({ active: false, flowId: null, url: null, message: latest.message || "这次授权没有完成，请重新发起。" });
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
    setGrant(null); setNotice("已停止等待这次授权；范围没有变化。");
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
  return <details className="mcp-access-item" data-testid={prefix}>
    <summary data-testid={`${prefix}-toggle`}>
      <strong>{connection.name}</strong>
      <span>{dirty ? "尚未保存" : connection.access.enabled && (!threadId || connection.access.threadIds.includes(threadId)) ? "已开启范围" : "未开启"}{connection.authorization && " · 需要重新授权"}</span>
    </summary>
    <form className="mcp-access-form" data-testid={`${prefix}-form`} onSubmit={event => { event.preventDefault(); void save(); }}>
      {connection.authorization && <div className="field-help" data-testid={`${prefix}-stale`}>
        <p role="status">这个连接的浏览器授权已失效。范围可以收窄或关闭；扩大范围需要先重新授权。</p>
        <button type="button" className="secondary-button" data-testid={`${prefix}-reauthorize`} disabled={saving || Boolean(grant?.active) || starting} onClick={() => void reauthorize()}>{grant?.active ? "正在等待浏览器授权…" : "重新授权"}</button>
        {grant?.active && grant.url && <label>本次授权链接<input readOnly value={grant.url} data-testid={`${prefix}-authorize-link`} onFocus={event => event.currentTarget.select()} /></label>}
        {grant && !grant.active && grant.message && <p className="error-text" role="alert" data-testid={`${prefix}-reauthorize-error`}>{grant.message}</p>}
        {grant?.active && <button type="button" className="text-button" data-testid={`${prefix}-reauthorize-cancel`} onClick={() => void cancelGrant()}>取消这次授权</button>}
      </div>}
      <label className="mcp-access-check">
        <input type="checkbox" data-testid={`${prefix}-enabled`} checked={draft.enabled} disabled={saving} onChange={event => update({ enabled: event.target.checked })} />
        <span>开启此连接的 Agent 访问{threadId && <small>适用于该连接已选中的所有聊天</small>}</span>
      </label>
      {threadId && <label className="mcp-access-check">
        <input type="checkbox" data-testid={`${prefix}-thread-${threadId}`} checked={selectedHere} disabled={saving || !currentThread} onChange={() => update({ threadIds: toggle(draft.threadIds, threadId) })} />
        <span>允许在此聊天使用</span>
      </label>}
      <fieldset disabled={saving}>
        <legend>{threadId ? "本聊天可使用工具的伙伴" : "默认可使用工具的本机 Agent"}</legend>
        {contacts.map(contact => <label className="mcp-access-check" key={contact.id}>
          <input type="checkbox" data-testid={`${prefix}-contact-${contact.id}`} checked={selectedContacts.includes(contact.id)} onChange={() => {
            if (threadId) update({ threadContactIds: { ...draft.threadContactIds, [threadId]: toggle(selectedContacts, contact.id) } });
            else update({ contactIds: toggle(draft.contactIds, contact.id) });
          }} />
          <span>{contact.name}<small>{contact.localAgentId}</small></span>
        </label>)}
        {!contacts.length && <p className="field-help">{threadId ? "此聊天还没有可使用本机 MCP 的 Agent。" : "先添加 Codex、Claude Code 或 Pi 伙伴，再选择访问范围。"}</p>}
      </fieldset>
      {threadId && <div>
        <p className="field-help">{draft.threadContactIds[threadId] ? "此聊天使用独立的伙伴范围，修改不会影响其他聊天。" : "当前沿用连接的默认伙伴；修改后仅应用于此聊天。"}</p>
        <button type="button" className="text-button" data-testid={`${prefix}-use-default-contacts`} disabled={saving || !draft.threadContactIds[threadId]} onClick={() => {
          const overrides = { ...draft.threadContactIds };
          delete overrides[threadId]; update({ threadContactIds: overrides });
        }}>使用连接默认伙伴</button>
      </div>}
      {!threadId && <fieldset disabled={saving}>
        <legend>可以在哪些聊天使用</legend>
        {catalog.threads.map(thread => <label className="mcp-access-check" key={thread.id}>
          <input type="checkbox" data-testid={`${prefix}-thread-${thread.id}`} checked={draft.threadIds.includes(thread.id)} onChange={() => update({ threadIds: toggle(draft.threadIds, thread.id) })} />
          <span>{thread.title || "未命名聊天"}<small>{thread.kind === "group" ? "群聊" : thread.kind === "direct" ? "私聊" : "任务"}</small></span>
        </label>)}
        {!catalog.threads.length && <p className="field-help">开始聊天后可在这里选择。</p>}
      </fieldset>}
      {!threadId && <fieldset disabled={saving}>
        <legend>允许在 Matrix 调用中申请工具</legend>
        {contacts.filter(contact => ["codex", "pi"].includes(contact.localAgentId)).map(contact => <label className="mcp-access-check" key={contact.id}>
          <input type="checkbox" data-testid={`${prefix}-matrix-${contact.id}`} checked={draft.federatedContactIds?.includes(contact.id) ?? false}
            onChange={() => update({ federatedContactIds: toggle(draft.federatedContactIds ?? [], contact.id) })} />
          <span>{contact.name}<small>{contact.localAgentId}</small></span>
        </label>)}
        <p className="field-help">Matrix 调用只能申请下方具名工具。每次操作需要所有者确认。</p>
      </fieldset>}
      <p className="field-help">只有同时选中的 Agent 和聊天可以发现工具。{!threadId && "聊天详情中单独设置的伙伴范围优先于这里的默认选择；修改默认伙伴会保留这些设置。"}</p>
      <details className="credential-details">
        <summary data-testid={`${prefix}-tools-toggle`}>限制可用工具</summary>
        <div className="mcp-access-tool-catalog">
          <button type="button" className="secondary-button" data-testid={`${prefix}-tools-load`} disabled={saving || toolsBusy} onClick={() => void loadTools()}>
            {toolsBusy ? "正在读取…" : serviceTools ? "重新读取服务提供的工具" : "读取这个服务提供的工具"}
          </button>
          {toolsError && <p className="error-text" role="alert" data-testid={`${prefix}-tools-error`}>{toolsError}</p>}
          {serviceTools && serviceTools.length > 3 && <label>筛选工具<input type="search" value={toolFilter} onChange={event => setToolFilter(event.target.value)} placeholder="按名称或说明筛选" data-testid={`${prefix}-tools-filter`} /></label>}
          {serviceTools && !serviceTools.length && <p className="field-help">这个服务没有返回任何工具。</p>}
          {serviceTools && serviceTools.length > 0 && !matchingTools.length && <p className="field-help">没有匹配这个筛选条件的工具。</p>}
          {listedTools.map(tool => <label className="mcp-access-check" key={tool.name}>
            <input type="checkbox" data-testid={`${prefix}-tool-${tool.name}`} checked={toolNames().includes(tool.name)} disabled={saving} onChange={() => toggleTool(tool.name)} />
            <span>{tool.name}{tool.description && <small>{tool.description.slice(0, 160)}</small>}</span>
          </label>)}
          {matchingTools.length > listedTools.length && <p className="field-help">这里只列出前 {listedTools.length} 个工具；其余名称可在下方填写。</p>}
          {unlistedNames.length > 0 && <p className="field-help" data-testid={`${prefix}-tools-unlisted`}>
            已填写但按这次读取到的目录匹配不到这些名称：{unlistedNames.join("、")}。按现在读到的目录，这些名字不会生效。
            {removalWidens
              ? <span data-testid={`${prefix}-tools-unlisted-all`}>这些名称按当前目录都不匹配（名称区分大小写），清空列表等于允许此连接的全部工具。请直接在下方文本框里改成服务提供的名称。</span>
              : <button type="button" className="text-button" data-testid={`${prefix}-tools-unlisted-remove`} disabled={saving} onClick={() => update({ tools: toolNames().filter(name => offeredNames.has(name)).join("\n") })}>移除这些名称</button>}
          </p>}
          {serviceTools && <p className="field-help">工具名称与说明来自服务，是不可信数据。勾选只会把名称填入下方文本框，保存后才会生效。</p>}
        </div>
        <label>工具名称（每行一个，留空允许此连接的全部工具）
          <textarea rows={3} maxLength={16000} data-testid={`${prefix}-tools`} disabled={saving} value={draft.tools} onChange={event => { setEmptied(false); update({ tools: event.target.value }); }} />
        </label>
        {emptied && toolNames().length === 0 && <p className="field-help" role="status" data-testid={`${prefix}-tools-emptied`}>工具名称已留空：留空等于允许此连接的全部工具。</p>}
        {threadId && <p className="field-help">工具限制适用于此连接的所有聊天。</p>}
      </details>
      {versionChanged && <p className="field-help" role="status" data-testid={`${prefix}-version-changed`}>设置已在别处更新，当前草稿已保留。请先载入最新设置后重新选择。</p>}
      {error && <p className="error-text" role="alert" data-testid={`${prefix}-error`}>{error}</p>}
      {notice && <p className="integration-notice" role="status" data-testid={`${prefix}-notice`}>{notice}</p>}
      <div className="form-actions">
        <button type="button" className="text-button" data-testid={`${prefix}-reload`} disabled={saving} onClick={() => void reload()}>{conflict || versionChanged ? "载入最新设置并替换草稿" : "重新载入此项"}</button>
        <button className="integration-button" data-testid={`${prefix}-save`} disabled={saving || conflict || versionChanged || !dirty || refused}>{saving ? "正在保存…" : "保存范围"}</button>
      </div>
      {conflict && <p className="field-help">设置已在别处更改，当前选择仍在。载入最新设置后再保存。</p>}
      {refused && <p className="field-help" role="status" data-testid={`${prefix}-refused`}>授权失效期间只接受收窄或关闭范围，这次保存被拒绝。可以先重新授权，或把范围改回不超过原来的范围后再保存。</p>}
    </form>
  </details>;
}

export function MCPAccess({ threadId, refreshToken }: { threadId?: string; refreshToken?: unknown }) {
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
  }, [refresh, refreshToken]);
  // Another editor or the chat tool panel saved a scope while this one was open.
  useEffect(() => {
    const reload = () => { void refresh(); };
    window.addEventListener(ACCESS_CHANGED, reload);
    return () => window.removeEventListener(ACCESS_CHANGED, reload);
  }, [refresh]);
  return <section className="integration-section mcp-access" data-testid={threadId ? "personal-chat-mcp-access" : "personal-mcp-access"}>
    <div className="integration-section-heading">
      <h3>MCP 访问范围</h3>
      <button className="text-button" type="button" data-testid="personal-mcp-access-refresh" disabled={loading} onClick={() => void refresh()}><RefreshCw size={14} />刷新列表</button>
    </div>
    <p className="integration-intro">为 Codex、Claude Code、Pi 选择工具范围。Grok、Muse、Dots、Cue 和远端 A2A Agent 继续使用原服务的工具。</p>
    {loading && <p role="status" className="integration-loading">正在读取范围…</p>}
    {error && <p role="alert" className="error-text" data-testid="personal-mcp-access-error">{error}</p>}
    {catalog?.connections.map(connection => <AccessEditor key={`${threadId || "all"}:${connection.id}`} connection={connection} catalog={catalog} threadId={threadId} onSaved={refresh} />)}
    {catalog && !catalog.connections.length && <p className="field-help">连接 MCP 服务后，在这里选择哪些伙伴可以在哪些聊天使用。新连接默认关闭访问。</p>}
    {catalog && <p className="field-help">刷新列表会更新已保存的范围并保留未保存的选择；“重新载入此项”会替换该项草稿。</p>}
  </section>;
}
