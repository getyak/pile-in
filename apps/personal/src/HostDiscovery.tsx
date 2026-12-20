import { useEffect, useRef, useState } from "react";
import { activeLocale, intlTag, t } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { ArrowUpRight, ChevronRight, Laptop, Loader2, RefreshCw, Sparkles } from "lucide-react";
import { api } from "./api";
import { Avatar } from "./ContactAvatar";
import type { DiscoveredContact, HostDiscoveryResult } from "./discovery-types";
import "./host-discovery.css";

type Props = {
  onOpenContact: (contactId: string) => void | Promise<void>;
  onPrepareRoles: () => void;
  onConnect: () => void;
  refreshKey?: string | number;
};

const stateIds = { configuration_detected: "discovery.state.configurationDetected", login_required: "discovery.state.loginRequired", unsupported: "discovery.state.unsupported", unknown: "discovery.state.unknown" } as const;
const stateRank = { configuration_detected: 0, login_required: 1, unknown: 2, unsupported: 3 };
const sampledTime = (value: string) => new Date(value).toLocaleTimeString(intlTag(activeLocale()), { hour: "2-digit", minute: "2-digit" });

function ExistingContact({ contact, disabled, opening, onOpen, statusLabel }: { contact: DiscoveredContact; disabled: boolean; opening: boolean; onOpen: () => void; statusLabel?: string }) {
  return <article className="im-discovery-contact" data-testid="im-discovery-contact" data-contact-id={contact.contactId}>
    <Avatar size="small" contact={{ kind: "agent", name: contact.name, color: contact.color, icon: contact.icon, avatarAgent: contact.localAgentId }} />
    <div className="im-discovery-contact-copy"><strong>{contact.name}</strong><span>{contact.providerName} · {statusLabel || (contact.source === "existing_connection" ? t("discovery.source.existing") : t("discovery.source.local"))}</span></div>
    <button type="button" className="im-discovery-open" data-testid={`im-discovery-open-${contact.contactId}`} disabled={disabled} onClick={onOpen} aria-label={t("discovery.openChatWith", { name: contact.name })}>
      {opening ? <Loader2 size={15} className="working" /> : <>{t("approvals.decision.openChat")}<ChevronRight size={14} /></>}
    </button>
  </article>;
}

/** Discovery never starts a model. Role preparation opens the existing onboarding. */
export function HostDiscovery({ onOpenContact, onPrepareRoles, onConnect, refreshKey }: Props) {
  useI18n();
  const [data, setData] = useState<HostDiscoveryResult | null>(null);
  const [loading, setLoading] = useState(true), [error, setError] = useState("");
  const [actionError, setActionError] = useState(""), [opening, setOpening] = useState("");
  const [revision, setRevision] = useState(0), [expanded, setExpanded] = useState(false);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => {
    let cancelled = false;
    setLoading(true); setError("");
    void api<HostDiscoveryResult>("/host/discovery").then(result => { if (!cancelled) setData(result); })
      .catch(reason => { if (!cancelled) setError(reason instanceof Error ? reason.message : t("discovery.error.check")); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [refreshKey, revision]);

  const openContact = async (contactId: string) => {
    if (opening || loading || error) return;
    setOpening(contactId); setActionError("");
    try { await onOpenContact(contactId); }
    catch (reason) { if (live.current) setActionError(reason instanceof Error ? reason.message : t("discovery.error.open")); }
    finally { if (live.current) setOpening(""); }
  };
  const suggestedIds = new Set(data?.recommendations.filter(item => item.kind === "open_contact").map(item => item.contactId));
  const suggested = data?.readyContacts.filter(contact => suggestedIds.has(contact.contactId)) || [];
  const remaining = data?.readyContacts.filter(contact => !suggestedIds.has(contact.contactId)) || [];
  const configured = data?.configuredContacts || [];
  const suggestedConfigured = configured.filter(contact => suggestedIds.has(contact.contactId));
  const remainingConfigured = configured.filter(contact => !suggestedIds.has(contact.contactId));
  const remainingCount = remaining.length + remainingConfigured.length;
  const inventory = [...(data?.agents || [])].sort((a, b) => stateRank[a.state] - stateRank[b.state] ||
    a.name.localeCompare(b.name, "zh-CN") || a.id.localeCompare(b.id));
  const disabled = loading || Boolean(error) || Boolean(opening);
  const row = (contact: DiscoveredContact, statusLabel?: string) => <ExistingContact key={contact.contactId} contact={contact} statusLabel={statusLabel} disabled={disabled} opening={opening === contact.contactId} onOpen={() => void openContact(contact.contactId)} />;
  const memory = data?.host.totalMemoryGiB;

  return <section className="im-host-discovery" data-testid="im-host-discovery" aria-label={t("discovery.sectionLabel")}>
    <header className="im-discovery-heading"><div><Laptop size={16} /><h3>{t("runs.details.assistantName")}</h3></div><button type="button" className="im-icon" data-testid="im-discovery-refresh" disabled={loading} onClick={() => setRevision(value => value + 1)} aria-label={t("discovery.recheck")} title={t("discovery.recheck")}><RefreshCw size={15} className={loading ? "working" : ""} /></button></header>
    <p className="im-discovery-intro">{t("discovery.intro")}</p>
    {loading && !data && <p className="im-discovery-status" role="status"><Loader2 size={15} className="working" />{t("discovery.checking")}</p>}
    {error && <p className="im-discovery-error" role="alert">{error}<button type="button" className="im-text-button" data-testid="im-discovery-retry" onClick={() => setRevision(value => value + 1)}>{t("discovery.retry")}</button></p>}
    {data && <>
      <div className="im-discovery-contacts">{suggested.map(contact => row(contact))}{expanded && remaining.map(contact => row(contact))}</div>
      {(suggestedConfigured.length > 0 || (expanded && remainingConfigured.length > 0)) && <div className="im-discovery-configured" data-testid="im-discovery-configured"><h4>{t("discovery.savedConnections")}</h4>{suggestedConfigured.map(contact => row(contact, t("discovery.status.savedConnection")))}{expanded && remainingConfigured.map(contact => row(contact, t("discovery.status.savedConnection")))}</div>}
      {!data.readyContacts.length && !configured.length && <p className="im-discovery-empty" data-testid="im-discovery-empty">{data.agents.length ? t("discovery.empty.installed") : t("discovery.empty.none")}</p>}
      {remainingCount > 0 && <button type="button" className="im-text-button im-discovery-more" data-testid="im-discovery-more" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>{expanded ? t("approvals.value.collapse") : t("discovery.more", { count: remainingCount })}</button>}
      {data.canPrepareRoles && <div className="im-discovery-prepare"><div><Sparkles size={16} /><div><strong>{t("discovery.prepare.title")}</strong><p>{t("discovery.prepare.detail")}</p></div></div><button type="button" className="im-secondary" data-testid="im-discovery-prepare" onClick={onPrepareRoles} disabled={disabled}>{t("discovery.prepare.start")}<ChevronRight size={14} /></button></div>}
      <div className="im-discovery-footer"><span>{loading ? t("discovery.footer.checking") : error ? t("discovery.footer.lastCheck") : t("discovery.footer.checkedAt")} {sampledTime(data.sampledAt)}</span><button type="button" className="im-text-button" data-testid="im-discovery-connect" onClick={onConnect}>{t("discovery.manageConnections")}<ArrowUpRight size={12} /></button></div>
      <details className="im-discovery-details"><summary data-testid="im-discovery-details">{t("discovery.details")}</summary>
        {inventory.length > 0 && <ul>{inventory.map(agent => <li key={agent.id}><strong>{agent.name}</strong><span>{t(stateIds[agent.state])}{agent.version ? ` · ${agent.version}` : ""}</span></li>)}</ul>}
        <p>{t("discovery.basis.install")}</p>
        {(configured.length > 0 || data.readyContacts.some(contact => contact.source === "existing_connection")) && <p>{t("discovery.basis.saved")}</p>}
        {data.excludedToolsCount > 0 && <p>{t("discovery.basis.tools", { count: data.excludedToolsCount })}</p>}
        <dl><div><dt>{t("discovery.host.memory")}</dt><dd>{memory == null ? t("discovery.unknown") : `${memory} GiB`}</dd></div><div><dt>{t("discovery.host.memoryPressure")}</dt><dd>{t("discovery.unknown")}</dd></div><div><dt>{t("discovery.host.disk")}</dt><dd>{data.host.diskAvailableGiB == null ? t("discovery.unknown") : `${data.host.diskAvailableGiB} GiB`}</dd></div><div><dt>{t("discovery.host.queue")}</dt><dd>{data.host.queueDepth == null ? t("discovery.unknown") : t("runs.receipt.resourceCount", { count: data.host.queueDepth })}</dd></div></dl>
      </details>
    </>}
    {!loading && !data && <button type="button" className="im-text-button" data-testid="im-discovery-connect" onClick={onConnect}>{t("discovery.manageConnections")}<ArrowUpRight size={12} /></button>}
    {actionError && <p className="im-discovery-error" role="alert">{actionError}</p>}
  </section>;
}
