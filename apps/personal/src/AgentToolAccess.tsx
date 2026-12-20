import { useCallback, useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { t } from "@agentstudio/i18n";
import { api, key } from "./api";
import { useI18n } from "./use-i18n";
import { usePendingAction } from "./use-pending-action";
import type { Access, AccessConnection, Catalog } from "./MCPAccess";
import type { Contact } from "./types";

type Action = "default-allow" | "default-deny" | "revoke";
const explain = (error: unknown) => error instanceof Error ? error.message : t("toolaccess.error.save");

function ToolConnection({ connection, contact, catalog, onChange }: {
  connection: AccessConnection;
  contact: Contact;
  catalog: Catalog;
  onChange: (access: Access) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  useI18n();
  const pending = useRef<{ version: number; action: Action; clientId: string } | null>(null);
  const access = connection.access, agentId = contact.id;
  const isDefault = access.contactIds.includes(agentId);
  const override = access.threadContactIds ?? {};
  const hasAssignment = isDefault || Object.values(override).some(ids => ids.includes(agentId));
  const eligible = catalog.contacts.some(candidate => candidate.id === agentId);
  const chats = access.enabled && eligible ? catalog.threads.filter(chat =>
    chat.memberIds.includes(agentId) && access.threadIds.includes(chat.id) && (override[chat.id] ?? access.contactIds).includes(agentId)) : [];
  const prefix = `im-agent-tool-${connection.id}`;
  const save = async (action: Action) => {
    if (busy) return;
    setBusy(true); setError(""); setNotice("");
    if (pending.current?.version !== access.version || pending.current?.action !== action) {
      pending.current = { version: access.version, action, clientId: key() };
    }
    try {
      const result = await api<Access>(`/mcp/access/${encodeURIComponent(connection.id)}/agent/${encodeURIComponent(agentId)}`, pending.current);
      pending.current = null; onChange(result);
      setNotice(action === "revoke" ? t("toolaccess.notice.revoked") : t("toolaccess.notice.defaultSaved"));
    } catch (cause) { setError(explain(cause)); }
    finally { setBusy(false); }
  };
  return <details className="mcp-access-item" data-testid={prefix}>
    <summary data-testid={`${prefix}-toggle`}>
      <strong>{connection.name}</strong><span>{!access.enabled ? t("toolaccess.connection.closed") : chats.length ? t("toolaccess.connection.chatsAuthorized", { count: chats.length }) : t("toolaccess.connection.notAuthorized")}</span>
    </summary>
    <div className="mcp-access-form" aria-busy={busy}>
      <label className="mcp-access-check">
        <input type="checkbox" checked={isDefault} disabled={busy || !eligible} data-testid={`${prefix}-default`}
          onChange={event => void save(event.target.checked ? "default-allow" : "default-deny")} />
        <span>{t("toolaccess.default.allow")}</span>
      </label>
      {!eligible && <p className="field-help">{t("toolaccess.hint.ineligible")}</p>}
      {chats.length > 0 && <ul aria-label={t("toolaccess.chats.label")} data-testid={`${prefix}-chats`}>{chats.map(chat => <li key={chat.id}>
        {chat.title || t("mcp.threadUntitled")}{override[chat.id] && <small>{t("toolaccess.chat.separate")}</small>}
      </li>)}</ul>}
      {chats.length > 0 && access.toolNames.length > 0 && <p className="field-help" data-testid={`${prefix}-names`}>{t("toolaccess.tools.available", { tools: access.toolNames.join("、") })}</p>}
      {hasAssignment && <button className="text-button" type="button" disabled={busy} data-testid={`${prefix}-revoke`}
        onClick={() => void save("revoke")}>{t("toolaccess.action.revokeAll")}</button>}
      {busy && <p className="field-help" role="status">{t("toolaccess.status.saving")}</p>}
      {notice && <p className="integration-notice" role="status" data-testid={`${prefix}-notice`}>{notice}</p>}
      {error && <p className="error-text" role="alert" data-testid={`${prefix}-error`}>{error}</p>}
    </div>
  </details>;
}

export function AgentToolAccess({ contact }: { contact: Contact }) {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [error, setError] = useState("");
  const [refreshing, startRefresh] = usePendingAction();
  useI18n();
  const epoch = useRef(0);
  const pending = useRef<{ version: number; request: Promise<void> } | null>(null);
  const refresh = useCallback(() => {
    if (pending.current?.version === epoch.current) return pending.current.request;
    const version = ++epoch.current;
    setError("");
    const request = api<Catalog>("/mcp/access").then(next => {
      if (version === epoch.current) setCatalog(next);
    }).catch(cause => {
      if (version === epoch.current) setError(explain(cause));
    }).finally(() => {
      if (pending.current?.version === version) pending.current = null;
    });
    pending.current = { version, request };
    return request;
  }, []);
  useEffect(() => { void refresh(); return () => { epoch.current++; }; }, [refresh]);
  function update(access: Access) {
    ++epoch.current;
    setCatalog(current => current && ({
      ...current,
      connections: current.connections.map(item => item.id === access.id && item.access.version <= access.version ? { ...item, access } : item),
    }));
  }
  const eligible = catalog?.contacts.some(agent => agent.id === contact.id);
  const connections = catalog?.connections.filter(({ access }) => eligible || access.contactIds.includes(contact.id) ||
    Object.values(access.threadContactIds || {}).some(ids => ids.includes(contact.id)));
  return <section className="integration-section mcp-access im-agent-tool-access" data-testid="im-agent-tool-access">
    <div className="integration-section-heading">
      <h3>{t("agentprofile.action.toolAccess")}</h3>
      <button className="text-button" type="button" data-testid="im-agent-tools-refresh"
        aria-busy={refreshing || undefined} aria-disabled={refreshing || undefined}
        onClick={() => startRefresh(refresh)}><RefreshCw size={14} className={refreshing ? "working" : undefined} />{t("quicktools.action.refresh")}</button>
    </div>
    <p className="field-help">{t("toolaccess.hint.priority")}</p>
    {error && <p role="alert" className="error-text">{error}</p>}
    {!catalog && !error && <p role="status" className="field-help">{t("toolaccess.status.loading")}</p>}
    {catalog && !connections?.length && <p className="field-help">{eligible ? t("toolaccess.empty.noTools") : contact.binding?.type === "connection" ? t("toolaccess.empty.serviceManaged") : t("toolaccess.empty.localUnsupported")}</p>}
    {catalog && connections?.map(connection => <ToolConnection key={connection.id} connection={connection} contact={contact} catalog={catalog} onChange={update} />)}
  </section>;
}
