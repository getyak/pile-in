import { useCallback, useEffect, useRef, useState } from "react";
import { RefreshCw, Search } from "lucide-react";
import { api } from "./api";
import { Modal } from "./ConversationPanels";
import { useI18n } from "./use-i18n";
import { usePendingAction } from "./use-pending-action";
import type { Contact } from "./types";
import type { AgentControl } from "./agent-control-types";
import { PlanRow, cadence, planName } from "./PlanUI";

const filters = {
  all: "agentprofile.plan.all", draft: "agentprofile.schedule.draft", active: "agentprofile.plan.enabled",
  blocked: "agentprofile.plan.attention", idle: "agentprofile.state.notScheduled", paused: "agentprofile.state.paused", completed: "timeline.run.completed",
} as const;
const group = (plan: AgentControl) => plan.draft ? "draft" :
  ["running", "queued", "scheduled"].includes(plan.state) ? "active" : plan.state;

export function PlanCenter({ contacts, onOpen, onClose }: {
  contacts: Contact[]; onOpen: (id: string, planId: string) => void; onClose: () => void;
}) {
  const { t } = useI18n();
  const [plans, setPlans] = useState<AgentControl[]>();
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<keyof typeof filters>("all");
  const [query, setQuery] = useState("");
  const invalidated = useRef(false);
  const [refreshing, startRefresh] = usePendingAction();
  const mounted = useRef(true);
  const pending = useRef<Promise<void> | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  // One read at a time: a refresh joins the read the panel already started
  // instead of racing it, and the button can report until that read settles.
  const read = useCallback(() => pending.current ??= (async () => {
    // A change notification can arrive while a pre-change snapshot is in flight.
    // Discard that result and coalesce all such notifications into one follow-up.
    do {
      invalidated.current = false;
      try {
        const result = await api<{ plans: AgentControl[] }>("/agent-plans");
        if (mounted.current && !invalidated.current) { setPlans(result.plans); setError(""); }
      } catch (e) {
        if (mounted.current && !invalidated.current) setError(e instanceof Error ? e.message : t("agentprofile.error.connection"));
      }
    } while (mounted.current && invalidated.current);
  })().finally(() => { pending.current = null; }), [t]);
  useEffect(() => {
    void read();
    const timer = setInterval(() => { if (!document.hidden) void read(); }, 30000);
    const changed = () => { invalidated.current = true; void read(); };
    window.addEventListener("pile-plan-change", changed);
    return () => { clearInterval(timer); window.removeEventListener("pile-plan-change", changed); };
  }, [read]);
  const agents = new Map(contacts.map(c => [c.id, c.name]));
  const matches = (plans ?? []).filter(p => agents.has(p.contactId) &&
    [agents.get(p.contactId), planName(p.goal), p.goal.text, cadence(p.scheduler)].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  const visible = matches.filter(p => filter === "all" || group(p) === filter)
    .sort((a, b) => Number(!!b.draft) - Number(!!a.draft) || (Date.parse(a.nextRunAt ?? a.firstRunAt ?? "") || Infinity) - (Date.parse(b.nextRunAt ?? b.firstRunAt ?? "") || Infinity));
  return <Modal title={t("agentprofile.plan.center")} onClose={onClose} className="im-dialog plan-center">
    <section data-testid="im-plan-center">
      <div className="plan-search"><Search size={17} />
        <input type="search" data-testid="im-plan-search" value={query} onChange={event => setQuery(event.target.value)}
          aria-label={t("agentprofile.plan.search")} placeholder={t("agentprofile.plan.search")} />
        <button type="button" className="im-icon" data-testid="im-plan-refresh" aria-label={t("agentprofile.plan.refresh")} title={t("agentprofile.plan.refresh")}
          aria-busy={refreshing || undefined} aria-disabled={refreshing || undefined}
          onClick={() => startRefresh(read)}><RefreshCw size={16} className={refreshing ? "working" : undefined} /></button>
      </div>
      <div className="plan-filters">{(Object.keys(filters) as (keyof typeof filters)[]).map(id =>
        <button key={id} data-testid={`im-plan-filter-${id}`} type="button" aria-pressed={id === filter} onClick={() => setFilter(id)}>
          {t(filters[id])} {id === "all" ? matches.length : matches.filter(p => group(p) === id).length}
        </button>)}</div>
      {error && <p role="alert">{error}</p>}
      {plans && !visible.length && !error && <p className="im-field-hint">{t("agentprofile.plan.empty")}</p>}
      {!plans && !error && <progress />}
      {visible.map(p => <button key={p.contactId + ":" + p.planId} type="button" className="im-plan-row" data-testid={`im-plan-open-${p.contactId}-${p.planId ?? "default"}`}
        onClick={() => onOpen(p.contactId, p.planId ?? "default")}><PlanRow plan={p} agent={agents.get(p.contactId)} /></button>)}
      <p className="im-field-hint">{t("agentprofile.schedule.hint")}</p>
    </section>
  </Modal>;
}
