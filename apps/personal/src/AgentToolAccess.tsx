import { useCallback, useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { t } from "@agentstudio/i18n";
import { api, key, RequestError } from "./api";
import { useI18n } from "./use-i18n";
import { usePendingAction } from "./use-pending-action";
import type { Access, AccessConnection, Catalog } from "./MCPAccess";
import type { Contact } from "./types";

type Action = "default-allow" | "default-deny" | "revoke";
const explain = (error: unknown) => error instanceof Error ? error.message : t("toolaccess.error.save");

function hasAssignment(access: Access, id: string) {
  return access.contactIds.includes(id) || access.federatedContactIds?.includes(id) ||
    Object.values(access.threadContactIds || {}).some(ids => ids.includes(id));
}

// A refresh owns the list. For each surviving connection a save and a refresh
// can arrive in either order, so keep the latest policy version independently.
function mergeCatalog(current: Catalog | null, next: Catalog): Catalog {
  if (!current) return next;
  const saved = new Map(current.connections.map(item => [item.id, item.access]));
  return { ...next, connections: next.connections.map(item => {
    const access = saved.get(item.id);
    return access && access.version > item.access.version ? { ...item, access } : item;
  }) };
}

function ToolConnection({ connection, contact, catalog, onChange, reload }: {
  connection: AccessConnection;
  contact: Contact;
  catalog: Catalog;
  onChange: (access: Access, returnFocus: boolean) => void;
  reload: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ version: number; message: string }>();
  const [error, setError] = useState("");
  useI18n();
  const pending = useRef<{ version: number; action: Action; clientId: string } | null>(null);
  const summary = useRef<HTMLElement>(null);
  const revoke = useRef<HTMLButtonElement>(null);
  const access = connection.access, agentId = contact.id;
  const isDefault = access.contactIds.includes(agentId);
  const override = access.threadContactIds ?? {};
  const matrix = access.federatedContactIds?.includes(agentId);
  const eligible = catalog.contacts.some(candidate => candidate.id === agentId);
  const chats = access.enabled && eligible ? catalog.threads.filter(chat =>
    chat.memberIds.includes(agentId) && access.threadIds.includes(chat.id) && (override[chat.id] ?? access.contactIds).includes(agentId)) : [];
  const scopes = [
    !access.enabled && t("toolaccess.connection.closed"),
    chats.length > 0 && t("toolaccess.connection.chatsAuthorized", { count: chats.length }),
    matrix && t("toolaccess.connection.matrix"),
  ].filter(Boolean).join(" · ");
  const prefix = `im-agent-tool-${connection.id}`;
  const save = async (action: Action) => {
    if (busy) return;
    setBusy(true); setError(""); setNotice(undefined);
    if (pending.current?.version !== access.version || pending.current?.action !== action) {
      pending.current = { version: access.version, action, clientId: key() };
    }
    try {
      const result = await api<Access>(`/mcp/access/${encodeURIComponent(connection.id)}/agent/${encodeURIComponent(agentId)}`, pending.current);
      pending.current = null;
      const returnFocus = action === "revoke" && document.activeElement === revoke.current;
      if (returnFocus && eligible) summary.current?.focus();
      onChange(result, returnFocus && !eligible);
      setNotice({ version: result.version, message: action === "revoke" ? t("toolaccess.notice.revoked") : t("toolaccess.notice.defaultSaved") });
    } catch (cause) {
      if (cause instanceof RequestError && cause.code === "version_conflict") {
        pending.current = null;
        await reload();
        setError(t("toolaccess.error.changed"));
      } else setError(explain(cause));
    }
    finally { setBusy(false); }
  };
  return <details className="mcp-access-item" data-testid={prefix}>
    <summary ref={summary} data-testid={`${prefix}-toggle`}>
      <strong>{connection.name}</strong><span>{scopes || t("toolaccess.connection.notAuthorized")}</span>
    </summary>
    <div className="mcp-access-form" aria-busy={busy}>
      <label className="mcp-access-check">
        <input type="checkbox" checked={isDefault} disabled={!eligible} aria-disabled={busy || undefined} data-testid={`${prefix}-default`}
          onClick={event => { if (busy) event.preventDefault(); }}
          onChange={event => void save(event.target.checked ? "default-allow" : "default-deny")} />
        <span>{t("toolaccess.default.allow")}</span>
      </label>
      {!eligible && <p className="field-help">{t("toolaccess.hint.ineligible")}</p>}
      {chats.length > 0 && <ul aria-label={t("toolaccess.chats.label")} data-testid={`${prefix}-chats`}>{chats.map(chat => <li key={chat.id}>
        {chat.title || t("mcp.threadUntitled")}{override[chat.id] && <small>{t("toolaccess.chat.separate")}</small>}
      </li>)}</ul>}
      {matrix ? <p className="field-help" data-testid={`${prefix}-matrix`}>{access.toolNames.length
        ? t(chats.length ? "toolaccess.tools.shared" : "toolaccess.tools.matrix", { tools: access.toolNames.join("、") })
        : t("toolaccess.tools.matrixEmpty")}</p>
        : chats.length > 0 && access.toolNames.length > 0 && <p className="field-help" data-testid={`${prefix}-names`}>{t("toolaccess.tools.available", { tools: access.toolNames.join("、") })}</p>}
      {hasAssignment(access, agentId) && <button ref={revoke} className="text-button" type="button" aria-disabled={busy || undefined} data-testid={`${prefix}-revoke`}
        onClick={() => void save("revoke")}>{t("toolaccess.action.revokeAll")}</button>}
      {busy && <p className="field-help" role="status">{t("toolaccess.status.saving")}</p>}
      {notice?.version === access.version && <p className="integration-notice" role="status" data-testid={`${prefix}-notice`}>{notice.message}</p>}
      {error && <p className="error-text" role="alert" data-testid={`${prefix}-error`}>{error}</p>}
    </div>
  </details>;
}

export function AgentToolAccess({ contact }: { contact: Contact }) {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [removed, setRemoved] = useState<Pick<Access, "id" | "version">>();
  const refreshButton = useRef<HTMLButtonElement>(null);
  const [error, setError] = useState("");
  const [refreshing, startRefresh] = usePendingAction();
  useI18n();
  const epoch = useRef(0);
  const pending = useRef<{ version: number; request: Promise<void> } | null>(null);
  const refresh = useCallback((force = false) => {
    if (!force && pending.current?.version === epoch.current) return pending.current.request;
    const version = ++epoch.current;
    setError("");
    setRemoved(undefined);
    const request = api<Catalog>("/mcp/access").then(next => {
      if (version === epoch.current) setCatalog(current => mergeCatalog(current, next));
    }).catch(cause => {
      if (version === epoch.current) setError(explain(cause));
    }).finally(() => {
      if (pending.current?.version === version) pending.current = null;
    });
    pending.current = { version, request };
    return request;
  }, []);
  useEffect(() => { void refresh(); return () => { epoch.current++; }; }, [refresh]);
  const eligible = catalog?.contacts.some(agent => agent.id === contact.id);
  function update(access: Access, returnFocus: boolean) {
    if (!eligible && !hasAssignment(access, contact.id)) {
      setRemoved({ id: access.id, version: access.version });
      if (returnFocus) refreshButton.current?.focus();
    }
    setCatalog(current => current && ({
      ...current,
      connections: current.connections.map(item => item.id === access.id && item.access.version <= access.version ? { ...item, access } : item),
    }));
  }
  const connections = catalog?.connections.filter(({ access }) => eligible || hasAssignment(access, contact.id));
  const removedName = removed && catalog?.connections.find(item => item.id === removed.id && item.access.version === removed.version)?.name;
  return <section className="integration-section mcp-access im-agent-tool-access" data-testid="im-agent-tool-access">
    <div className="integration-section-heading">
      <h3>{t("agentprofile.action.toolAccess")}</h3>
      <button ref={refreshButton} className="text-button" type="button" data-testid="im-agent-tools-refresh"
        aria-busy={refreshing || undefined} aria-disabled={refreshing || undefined}
        onClick={() => startRefresh(refresh)}><RefreshCw size={14} className={refreshing ? "working" : undefined} />{t("quicktools.action.refresh")}</button>
    </div>
    <p className="field-help">{t("toolaccess.hint.priority")}</p>
    {removedName && <p role="status" className="integration-notice" data-testid="im-agent-tools-removed">{removedName} · {t("toolaccess.notice.revoked")}</p>}
    {error && <p role="alert" className="error-text">{error}</p>}
    {!catalog && !error && <p role="status" className="field-help">{t("toolaccess.status.loading")}</p>}
    {catalog && !connections?.length && <p className="field-help">{eligible ? t("toolaccess.empty.noTools") : contact.binding?.type === "connection" ? t("toolaccess.empty.serviceManaged") : t("toolaccess.empty.localUnsupported")}</p>}
    {catalog && connections?.map(connection => <ToolConnection key={connection.id} connection={connection} contact={contact} catalog={catalog}
      onChange={update} reload={() => refresh(true)} />)}
  </section>;
}
