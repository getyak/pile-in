import type { Contact } from "./types";
import { useEffect, useRef, useState } from "react";
import { Activity, BrainCircuit, ChevronRight, CircleHelp, Clock3, Cpu, Globe, Laptop, Link2, LockKeyhole, MessageCircle, MessagesSquare, Monitor, OctagonPause, RefreshCw, TriangleAlert, Wallet } from "lucide-react";
import { t, type MessageId } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { api } from "./api";
import { AgentUsageDetails } from "./AgentUsageHistory";
import { isBuiltInAgentId } from "../server/local-agent-ids.mjs";
import "./profile-cards.css";
import "./agent-card.css";

const date = (value: string) => new Date(value).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
const quotaReasonIds: Record<string, MessageId | undefined> = { not_supported: "agentprofile.card.quotaNotSupported", not_provided: "agentprofile.card.quotaNotProvided", read_failed: "agentprofile.card.quotaReadFailed", login_required: "agentprofile.card.quotaLoginRequired", provider_managed: "agentprofile.card.quotaProviderManaged" };
const quotaReason = (reason: string) => { const id = quotaReasonIds[reason]; return t(id ?? "agentprofile.card.quotaNotProvided"); };
const windowLabel = (minutes: number | null, index: number) => minutes ? minutes % 1440 === 0 ? t("agentprofile.card.windowDays", { count: minutes / 1440 }) : minutes % 60 === 0 ? t("agentprofile.card.windowHours", { count: minutes / 60 }) : t("agentprofile.card.windowMinutes", { count: minutes }) : t("agentprofile.card.windowIndex", { index: index + 1 });

/** Dated adapter facts, presented as a compact calling card. */
const readAgentInfo = (id: string) => api<Contact>(`/contacts/${id}/info`, {});

export function AgentCard({ contact, readInfo = readAgentInfo }: { contact: Contact; readInfo?: (id: string) => Promise<Contact> }) {
  useI18n();
  const [fresh, setFresh] = useState<Contact | null>(null), [reading, setReading] = useState(false), [error, setError] = useState("");
  const sequence = useRef(0);
  const signature = JSON.stringify([contact.id, contact.version, contact.binding, contact.chatBackend, contact.configuration, contact.configurationError, contact.presence?.state, contact.presence?.deviceAccess, contact.agentInfo, contact.a2aCard, contact.localCodexAccount]);
  const currentSignature = useRef(signature); currentSignature.current = signature;
  useEffect(() => { sequence.current++; setFresh(null); setReading(false); setError(""); return () => { sequence.current++; }; }, [signature]);
  const binding = contact.connectionType === "mcp" ? contact.chatBackend : contact.binding;
  const local = binding?.type === "local";
  const backend = binding?.type === "local" ? binding.localAgentId : null;
  const supported = backend !== null && isBuiltInAgentId(backend);
  const configuration = contact.execution;
  const info = fresh?.agentInfo || contact.agentInfo, quota = info?.quota;
  const profile = (fresh || contact).a2aCard;
  const stale = Boolean(info?.checkedAt && Date.now() - Date.parse(info.checkedAt) > 120_000) || ["offline", "reconnecting", "attention"].includes((fresh || contact).presence?.state || "");
  const model = info?.model || configuration?.model || (backend === "dsh" ? contact.providerName : undefined);
  const provider = info?.provider || configuration?.provider;
  const thinking = info?.thinking || configuration?.thinking;
  const account = (fresh || contact).localCodexAccount;
  const planLabel: Record<string, string> = { free: "Free", go: "Go", plus: "Plus", pro: "Pro", team: "Team", business: "Business", enterprise: "Enterprise", edu: "Edu" };
  const plan = account?.plan && planLabel[account.plan];
  const location = (fresh || contact).presence?.deviceName || (local ? t("assistants.filter.local") : binding ? t("agentprofile.card.locationService") : t("agentprofile.card.locationPending"));
  const LocationIcon = local ? Laptop : (fresh || contact).presence?.deviceName ? Monitor : Globe;
  const deviceAccess = (fresh || contact).presence?.deviceAccess;
  const deviceCapabilityId = deviceAccess ? ({ tools: "agentprofile.card.accessTools", chat: "agentprofile.card.accessChatOnly", source: "agentprofile.card.accessSourceDevice" } as const)[deviceAccess] : undefined;
  const deviceCapability = deviceCapabilityId ? t(deviceCapabilityId) : undefined;
  const refresh = async () => {
    if (reading) return;
    const current = ++sequence.current, accepted = signature; setReading(true); setError("");
    const active = () => current === sequence.current && accepted === currentSignature.current;
    try { const result = await readInfo(contact.id); if (active()) setFresh(result); }
    catch (error) { if (active()) setError(error instanceof Error ? error.message : t("agentprofile.card.errorRead")); }
    finally { if (active()) setReading(false); }
  };
  const capabilities = [
    ...(supported || contact.connectionType === "a2a" ? [{ Icon: MessageCircle, label: "card.profile.textChat" as const }] : []),
    ...(supported ? [{ Icon: MessagesSquare, label: "agentprofile.card.capabilityOwnThread" as const }, { Icon: OctagonPause, label: "agentprofile.card.capabilityStopLocal" as const }] : []),
    ...(backend === "codex" || backend === "pi" ? [{ Icon: Activity, label: "agentprofile.card.capabilityProgress" as const }] : []),
  ];
  return <section className="im-agent-card" data-testid="im-agent-card" aria-label={t("agentprofile.card.ariaLabel", { name: contact.name })}>
    <div className="im-agent-card-heading">
      <h3>{t("agentprofile.card.heading")}</h3>
      {reading && <span className="im-agent-card-refresh-status" role="status">{t("mcp.toolsReading")}</span>}
      <button type="button" className="im-agent-card-refresh" title={reading ? t("agentprofile.status.reading") : t("common.reload")} aria-label={reading ? t("agentprofile.status.reading") : t("common.reload")}
        data-testid="im-agent-card-refresh" onClick={() => void refresh()} disabled={reading}><RefreshCw size={14} aria-hidden="true" className={reading ? "working" : ""} /></button>
    </div>
    <div className="im-agent-card-facts" aria-busy={reading}>
      <div className="im-agent-card-configuration">
        <div className="im-agent-card-model"><span className="im-agent-card-label"><Cpu size={14} aria-hidden="true" />{t("agentprofile.model.label")}</span><strong data-testid="im-agent-card-model" className={!model ? "im-agent-card-unknown" : undefined}>{model || (local ? t("agentprofile.model.notConfirmed") : t("agentprofile.model.notProvided"))}</strong>
          {(provider || (local && contact.configuration)) && <span className="im-agent-card-provider">{[provider, local && contact.configuration && (contact.configuration.modelMode === "fixed" ? t("agentprofile.model.fixed") : t("agentprofile.model.followDevice"))].filter(Boolean).join(" · ")}</span>}
        </div>
        <div className="im-agent-card-thinking"><span className="im-agent-card-label"><BrainCircuit size={14} aria-hidden="true" />{t("card.profile.thinking")}</span><strong data-testid="im-agent-card-thinking">{thinking === "off" ? t("sharing.motion.off") : thinking || t("agentprofile.card.thinkingNotProvided")}</strong></div>
      </div>
      <div className="im-agent-card-usage" data-testid="im-agent-card-quota" data-available={quota?.status === "available"}>
        <div className="im-agent-card-usage-heading"><span><Wallet size={14} aria-hidden="true" />{t("agentprofile.card.quotaHeading")}{plan && <strong className="im-agent-card-plan">ChatGPT {plan}</strong>}</span>{quota?.checkedAt && <time dateTime={quota.checkedAt}>{quota.stale ? t("agentprofile.card.quotaLastRead") : t("agentprofile.card.quotaUpdatedAt")} {date(quota.checkedAt)}</time>}</div>
        {quota?.status === "available" ? <>
          {quota.windows.length > 0 && <div className="im-agent-card-windows">{quota.windows.map((window, index) => {
            const label = windowLabel(window.windowMinutes, index);
            const remaining = Math.round(window.remainingPercent * 10) / 10;
            return <div className="im-agent-card-window" key={index} data-low={remaining <= 20}>
              <div className="im-agent-card-balance"><span>{t("agentprofile.card.quotaRemaining", { label })}</span><strong>{remaining}<small>%</small></strong></div>
              <div className="im-agent-card-meter" role="meter" aria-label={t("agentprofile.card.quotaMeterLabel", { label })} aria-valuemin={0} aria-valuemax={100} aria-valuenow={remaining} data-testid="im-agent-card-meter"><span style={{ width: `${remaining}%` }} /></div>
              {window.resetsAt && <time dateTime={window.resetsAt}><Clock3 size={11} aria-hidden="true" />{t("agentprofile.card.quotaResets", { when: date(window.resetsAt) })}</time>}
            </div>;
          })}</div>}
          {quota.credits && <div className="im-agent-card-credits">{quota.credits.unlimited ? t("agentprofile.card.quotaUnlimited") : <>{t("agentprofile.card.quotaBalance")}<strong>{quota.credits.balance}</strong>{t("agentprofile.card.quotaCredits")}</>}</div>}
        </> : <p className="im-agent-card-no-quota"><CircleHelp size={17} strokeWidth={1.5} aria-hidden="true" />{quotaReason(quota?.reason || "not_provided")}</p>}
      </div>
    </div>
    {account?.historyAvailable && <AgentUsageDetails contactId={contact.id} quotaReadAt={quota?.checkedAt} />}
    <div className="im-agent-card-access-summary">
      <div className="im-agent-card-context">
        {!contact.agentOrigin && <span><LocationIcon size={14} aria-hidden="true" />{location}</span>}
        {contact.connectionType && <span><Link2 size={14} aria-hidden="true" />{contact.connectionType.toUpperCase()}</span>}
        {(deviceCapability || local) && <span data-testid="im-agent-card-access"><LockKeyhole size={13} aria-hidden="true" />{deviceCapability || t("agentprofile.card.accessLocal")}</span>}
      </div>
      {capabilities.length > 0 && <ul className="im-agent-card-capabilities" aria-label={t("agentprofile.card.capabilitiesLabel")} data-testid="im-agent-card-capabilities">
        {capabilities.map(({ Icon, label }) => <li key={label}><Icon size={13} aria-hidden="true" />{t(label)}</li>)}
      </ul>}
    </div>
    {profile && <div className="im-a2a-profile" data-testid="im-a2a-profile">
      {profile.name !== contact.name && <strong>{profile.name}</strong>}
      {profile.description && <p>{profile.description}</p>}
      {profile.skills.length > 0 && <>
        <h3>{t("matrixagentcard.skills.label")}</h3>
        <ul>{profile.skills.map((skill, index) => <li key={index} data-testid="im-a2a-skill">
          <strong>{skill.name}</strong>
          {skill.description && <p>{skill.description}</p>}
          {skill.examples.length > 0 && <ul aria-label={t("agentprofile.card.examplesLabel")}>{skill.examples.map((example, number) => <li key={number}>{example}</li>)}</ul>}
        </li>)}</ul>
      </>}
    </div>}
    <div className="im-agent-card-footer">
      <details className="im-agent-card-details" data-testid="im-agent-card-details">
        <summary data-testid="im-agent-card-details-toggle"><ChevronRight size={13} aria-hidden="true" />{t("agentprofile.card.detailsTitle")}</summary>
        <dl>
          <div><dt>{t("agentprofile.card.contactId")}</dt><dd>@{contact.handle}</dd></div>
          <div><dt>{contact.connectionType === "mcp" ? t("agentprofile.card.toolConnection") : t("agentprofile.card.agentConnection")}</dt><dd>{contact.providerName || t("agentprofile.card.notConfirmed")}</dd></div>
          {contact.connectionType === "mcp" && backend && <div><dt>{t("agentprofile.card.chatAssistant")}</dt><dd>{backend}</dd></div>}
          {local && <div><dt>{t("agentprofile.card.configurationMode")}</dt><dd>{contact.configuration?.modelMode === "fixed" ? t("agentprofile.model.fixed") : t("agentprofile.model.followDevice")}{contact.configuration?.thinking && contact.configuration.thinking !== "follow" ? t("agentprofile.card.ownThinking") : t("agentprofile.card.followThinking")}</dd></div>}
        </dl>
        {capabilities.length === 0 && <p data-testid="im-agent-card-capabilities">{t("agentprofile.card.capabilitiesUnconfirmed")}</p>}
        <p>{t("agentprofile.card.note")}</p>
        <p>{t("agentprofile.card.sharedQuota")}</p>
      </details>
      {info?.checkedAt && <p className="im-agent-card-source" data-testid="im-agent-card-source">
        {(stale || quota?.stale) && <span>{t("agentprofile.card.sourceLastRead")}</span>}{info.source} · <time dateTime={info.checkedAt}>{date(info.checkedAt)}</time>
      </p>}
    </div>
    {contact.configurationError && <p className="im-agent-card-warning"><TriangleAlert size={14} aria-hidden="true" />{contact.configurationError}</p>}
    {error && <p className="im-agent-card-warning" role="alert" data-testid="im-agent-card-error"><TriangleAlert size={14} aria-hidden="true" />{error}</p>}
  </section>;
}
