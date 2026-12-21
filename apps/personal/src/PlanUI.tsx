import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { CalendarClock, ChevronRight } from "lucide-react";
import { activeLocale, t, type MessageId } from "@agentstudio/i18n";
import { api, key, RequestError } from "./api";
import type { AgentControl, AgentSchedule } from "./agent-control-types";
import type { Thread } from "./types";
import "./plan-ui.css";

const stateIds: Record<AgentControl["state"], MessageId> = {
  idle: "agentprofile.state.notScheduled", scheduled: "agentprofile.plan.enabled", queued: "runs.delivery.queued.label",
  running: "agentprofile.state.makingProgress", blocked: "agentprofile.state.needsHandling",
  paused: "agentprofile.state.paused", completed: "agentprofile.state.goalCompleted",
};
export const planState = (p: AgentControl) => t(p.draft ? "agentprofile.schedule.draft" : stateIds[p.state]);
export function planSummary(plans: AgentControl[]) {
  const count = plans.filter(p => p.draft).length;
  return count ? t("agentprofile.plan.pending", { count }) : t("agentprofile.plan.total", { count: plans.length });
}
export const planName = (goal: { text: string; title?: string }) =>
  goal.title?.trim() || goal.text.trim().split(/[。！？!?\n]/u)[0] || t("agentprofile.section.goal");
export function planDate(value: string, timeZone?: string) {
  return new Date(value).toLocaleString(activeLocale(), { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone });
}
export function cadence(s: AgentSchedule) {
  switch (s.mode) {
    case "once": return s.at ? planDate(s.at, s.timeZone) : t("agentprofile.schedule.once");
    case "daily": return s.time + " · " + t("agentprofile.plan.daily");
    case "weekdays": return s.time + " · " + t("agentprofile.schedule.weekdays");
    case "interval":
      if (s.intervalMinutes % 1440 === 0) return t("agentprofile.plan.days", { count: s.intervalMinutes / 1440 });
      if (s.intervalMinutes % 60 === 0) return t("agentprofile.plan.hours", { count: s.intervalMinutes / 60 });
      return t("agentprofile.plan.every", { count: s.intervalMinutes });
    case "autonomous": return t("agentprofile.plan.auto");
  }
}
export const triggerName = (trigger: "manual" | "timer" | "preview") =>
  t(trigger === "timer" ? "agentprofile.plan.timer" : trigger === "preview" ? "agentprofile.plan.preview" : "agentprofile.plan.manual");

export function manualLabel(plan: AgentControl) {
  const { scheduler, nextRunAt } = plan;
  if (scheduler.mode === "once") return t("agentprofile.plan.onceNow");
  if (nextRunAt && ["daily", "weekdays"].includes(scheduler.mode)) {
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: scheduler.timeZone });
    if (day.format(new Date(nextRunAt)) === day.format(new Date())) return t("agentprofile.plan.advance");
  }
  return t("agentprofile.action.runNow");
}
export function PlanRow({ plan, agent }: { plan: AgentControl; agent?: string }) {
  const [time, frequency] = cadence(plan.scheduler).split(" · ");
  return <>
    <span className="plan-when">{time}{frequency && <small>{frequency}</small>}</span>
    <span className="plan-label"><strong>{planName(plan.goal)}</strong>
      <small>{[agent, plan.scheduler.timeZone, plan.nextRunAt && t("agentprofile.status.nextRun") + " " + planDate(plan.nextRunAt, plan.scheduler.timeZone)].filter(Boolean).join(" · ")}</small>
    </span>
    <small className="plan-state" data-state={plan.draft ? "draft" : plan.state}>{planState(plan)}</small>
  </>;
}

// One read per conversation, even when several turns edited the same plan.
export function useChatPlans(thread: Thread, owner: boolean, drafts: readonly AgentControl[] = []) {
  const proposals = new Map<string, string>();
  // A tool call may finish with just a reaction or silence. Anchor it to the owner's message then.
  const replies = new Map<string, string>();
  if (owner && thread.kind === "direct") for (const message of thread.messages) {
    if (message.role === "assistant" && message.runId && !message.agentUpdate) replies.set(message.runId, message.id);
  }
  // A preview can finish between two polls. Refresh its card with the timeline.
  const executions: [string, string][] = [];
  let contactId: string | undefined;
  if (owner && thread.kind === "direct") for (const run of thread.runs) {
    if (run.agentSchedule) executions.push([run.id, run.status]);
    const source = replies.get(run.id) ?? run.messageId;
    // A saved draft survives a later model failure or cancellation.
    if (!run.contactId || !source) continue;
    for (const id of run.scheduleDraftIds ?? (run.scheduleDraftId ? [run.scheduleDraftId] : [])) {
      proposals.set(id, source);
      contactId = run.contactId;
    }
  }
  const [catalog, setCatalog] = useState<AgentControl>();
  const [revision, refresh] = useState(0);
  const signature = JSON.stringify([[...proposals], executions]);
  useEffect(() => {
    if (!contactId) return;
    let disposed = false, loading = false;
    const load = async () => {
      if (loading) return;
      loading = true;
      try {
        const root = await api<AgentControl>(`/contacts/${contactId}/control`);
        if (!disposed) setCatalog(root);
      } catch { if (!disposed) setCatalog(undefined); }
      finally { loading = false; }
    };
    void load();
    const timer = setInterval(() => { if (!document.hidden) void load(); }, 15000);
    const changed = () => refresh(v => v + 1);
    window.addEventListener("pile-plan-change", changed);
    return () => { disposed = true; clearInterval(timer); window.removeEventListener("pile-plan-change", changed); };
  }, [contactId, signature, revision]);
  const plans = new Map((catalog && catalog.contactId === contactId ? [catalog, ...(catalog.plans ?? [])] : [])
    .map(plan => [plan.planId, plan]));
  // The approval snapshot may arrive before the catalog or while it is unavailable.
  for (const draft of drafts) {
    if (draft.contactId === contactId && draft.planId && draft.version > (plans.get(draft.planId)?.version ?? -1))
      plans.set(draft.planId, draft);
  }
  const bySource = new Map<string, string[]>();
  for (const [planId, source] of proposals) bySource.set(source, [...(bySource.get(source) ?? []), planId]);
  return (messageId: string, open: (id: string, planId?: string) => void) =>
    bySource.get(messageId)?.map(id =>
      <ChatPlan key={id} plan={plans.get(id)} onReview={() => open(contactId!, id)} />);
}

export function ChatPlan({ plan, onReview }: { plan?: AgentControl; onReview: () => void }) {
  const card = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const node = card.current;
    if (!node) return;
    const follow = () => node.dispatchEvent(new Event("pile-plan-layout", { bubbles: true }));
    follow();
    const observer = new ResizeObserver(follow);
    observer.observe(node);
    return () => observer.disconnect();
  }, [plan?.planId]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<{ version: number; enable: boolean; clientId: string } | null>(null);
  const commit = async (enable: boolean) => {
    if (saving || !plan?.draft) return;
    setSaving(true); setError("");
    if (request.current?.version !== plan.version || request.current.enable !== enable)
      request.current = { version: plan.version, enable, clientId: key() };
    try {
      await api(`/contacts/${plan.contactId}/control`, {
        planId: plan.planId, version: plan.version, clientId: request.current.clientId,
        goal: { ...plan.goal, status: enable ? "active" : "completed" },
        scheduler: { ...plan.scheduler, enabled: enable },
      });
      window.dispatchEvent(new Event("pile-plan-change"));
    } catch (e) {
      if (e instanceof RequestError && e.code === "version_conflict") {
        setError(t("agentprofile.plan.changed"));
        window.dispatchEvent(new Event("pile-plan-change"));
      } else setError(e instanceof Error ? e.message : t("agentprofile.error.connection"));
    } finally { setSaving(false); }
  };
  const review = <button type="button" className="im-text-button" data-testid="im-plan-review" onClick={onReview}>
    {t("agentprofile.schedule.review")}<ChevronRight size={14} /></button>;
  if (!plan) return <div className="plan-card"><CalendarClock size={16} /> {review}</div>;
  const next = plan.draft ? plan.firstRunAt : plan.nextRunAt;
  return <section ref={card} className="plan-card" data-testid="im-plan-card">
    <header><CalendarClock size={18} /><strong>{planName(plan.goal)}</strong>
      <small className="plan-state" data-state={plan.draft ? "draft" : plan.state}>{planState(plan)}</small></header>
    <b>{cadence(plan.scheduler)}</b> · {plan.scheduler.timeZone}
    {plan.draft && <p>{plan.goal.text}</p>}
    {next && <div>{t(plan.draft ? "agentprofile.plan.first" : "agentprofile.status.nextRun")} · {planDate(next, plan.scheduler.timeZone)}</div>}
    {plan.draft && <small>{t(plan.scheduler.allowTools ? "agentprofile.schedule.tools" : "agentprofile.plan.noTools")} · {t("agentprofile.plan.cost")}<br/>{t("agentprofile.schedule.hint")}</small>}
    <footer>
      {plan.draft && <button type="button" className="im-primary" data-testid="im-plan-chat-enable" disabled={saving || !plan.supported}
        onClick={() => void commit(true)}>{t(saving ? "contacts.saving" : "agentprofile.schedule.approve")}</button>}
      {review}
      {plan.draft && <button type="button" className="im-text-button" disabled={saving} data-testid="im-plan-chat-decline"
        onClick={() => void commit(false)}>{t("agentprofile.schedule.decline")}</button>}
    </footer>
    {error && <div role="alert">{error}</div>}
  </section>;
}
