import { useEffect, useState } from "react";
import { ChevronRight } from "lucide-react";
import { t } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { api, RequestError } from "./api";
import type { AgentUsage } from "./types";

const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
const exact = new Intl.NumberFormat("zh-CN");

function AgentUsageHistory({ contactId }: { contactId: string }) {
  useI18n();
  const [usage, setUsage] = useState<AgentUsage | null>(null);
  const [failed, setFailed] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    api<AgentUsage>(`/contacts/${contactId}/usage`).then(
      result => { if (active) setUsage(result); },
      error => { if (active) setFailed(error instanceof RequestError ? error.message : t("agentprofile.usage.error")); },
    );
    return () => { active = false; };
  }, [contactId, attempt]);

  if (failed) return <p className="im-agent-card-history-state" role="status">{t("agentprofile.usage.failed", { message: failed })}<button type="button" data-testid="im-agent-card-history-retry" onClick={() => { setFailed(""); setAttempt(value => value + 1); }}>{t("common.retry")}</button></p>;
  if (!usage) return <p className="im-agent-card-history-state" role="status">{t("agentprofile.usage.loading")}</p>;
  if (!usage.days.length) return <p className="im-agent-card-history-state" role="status">{t("agentprofile.usage.empty")}</p>;

  const highest = Math.max(1, ...usage.days.map(day => day.tokens));
  return <div className="im-agent-card-history-data" data-testid="im-agent-card-history-data">
    <ul aria-label={t("agentprofile.usage.chartLabel")}>
      {usage.days.map(day => {
        const label = day.date.slice(5).replace("-", "/");
        return <li key={day.date} aria-label={t("agentprofile.usage.dayLabel", { date: label, tokens: exact.format(day.tokens) })} title={`${exact.format(day.tokens)} tokens`}>
          <time dateTime={day.date}>{label}</time>
          <span className="im-agent-card-history-track" aria-hidden="true"><span style={{ width: `${100 * day.tokens / highest}%` }} /></span>
          <span>{compact.format(day.tokens)}</span>
        </li>;
      })}
    </ul>
    <small>{t("agentprofile.usage.note")}</small>
  </div>;
}

export function AgentUsageDetails({ contactId, quotaReadAt }: { contactId: string; quotaReadAt?: string | null }) {
  useI18n();
  const [open, setOpen] = useState(false);
  return <details className="im-agent-card-details im-agent-card-history" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary data-testid="im-agent-card-history-toggle"><ChevronRight size={13} aria-hidden="true" />{t("agentprofile.usage.last7Days")}</summary>
    {open && <AgentUsageHistory key={JSON.stringify([contactId, quotaReadAt])} contactId={contactId} />}
  </details>;
}
