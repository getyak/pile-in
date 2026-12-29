import { useEffect, useState } from "react";
import { t } from "@agentstudio/i18n";
import { api } from "./api";
import { taskCardState, type TaskCardDelivery } from "./task-card";
import { useI18n } from "./use-i18n";
import type { Contact, Decision, Message, Thread } from "./types";
import { isActiveRunStatus } from "../server/run-phase.mjs";

export function useTaskTeamThread(teamId: string | undefined, refreshToken?: unknown) {
  useI18n();
  const [team, setTeam] = useState<Thread>();
  const [error, setError] = useState("");
  const settled = Boolean(team?.taskTeam?.finishedAt);
  // A card whose steps all stand still only needs a slow re-read; a running step keeps the fast one.
  const moving = Boolean(team?.runs.some(run => isActiveRunStatus(run.status)));
  useEffect(() => {
    if (!teamId) { setTeam(undefined); setError(""); return; }
    let live = true;
    let loading = false;
    const load = async () => {
      if (loading) return;
      loading = true;
      try {
        const next = await api<Thread>(`/threads/${teamId}`);
        if (live) { setTeam(next); setError(""); }
      } catch (cause) {
        if (live) setError(cause instanceof Error ? cause.message : t("task.card.loadFailed"));
      } finally {
        loading = false;
      }
    };
    void load();
    if (settled) return () => { live = false; };
    const timer = window.setInterval(() => { if (!document.hidden) void load(); }, moving ? 5000 : 30000);
    return () => { live = false; window.clearInterval(timer); };
  }, [teamId, refreshToken, settled, moving]);
  return { team, error };
}

export function TaskCard({ decision, receipt, contacts, refreshToken, onOpenTask, onReadDelivery, onHandOffDelivery }: {
  decision?: Decision;
  receipt?: Message["taskTeamReceipt"];
  contacts: readonly Contact[];
  refreshToken?: unknown;
  onOpenTask?: (threadId: string) => void;
  onReadDelivery?: (delivery: TaskCardDelivery) => void;
  onHandOffDelivery?: (delivery: TaskCardDelivery) => void;
}) {
  useI18n();
  const teamId = decision?.result?.threadId || receipt?.threadId;
  const { team, error } = useTaskTeamThread(teamId, refreshToken);
  const state = taskCardState({ decision, receipt, team, contacts });
  const finished = state.phase === "finished";
  const primary = state.deliveries.find(delivery => delivery.artifactId === state.primaryDeliveryId);
  const others = state.deliveries.filter(delivery => delivery.artifactId !== state.primaryDeliveryId);
  const row = (delivery: TaskCardDelivery) => <div className="im-task-card-delivery" key={delivery.artifactId}
    data-testid="im-task-card-delivery" data-primary={delivery.artifactId === state.primaryDeliveryId || undefined}>
    <button type="button" className="im-task-card-title" data-testid="im-task-card-delivery-open" dir="auto"
      onClick={() => onReadDelivery?.(delivery)}>{delivery.title}</button>
    {delivery.step > 0 && <small className="im-muted" data-testid="im-task-card-delivery-step">{t("task.card.step", { step: delivery.step })}</small>}
    {!finished && delivery.summary && <p dir="auto">{delivery.summary}</p>}
    {!finished && delivery.files.length > 0 && <ul className="im-task-card-files">
      {delivery.files.map(file => <li key={file} dir="auto">{file}</li>)}
    </ul>}
    <div className="im-task-card-actions">
      <button type="button" className="im-text-button" data-testid="im-task-card-read" onClick={() => onReadDelivery?.(delivery)}>{t("task.delivery.read")}</button>
      <button type="button" className="im-text-button" data-testid="im-task-card-handoff" onClick={() => onHandOffDelivery?.(delivery)}>{t("task.card.handoff")}</button>
    </div>
  </div>;
  return <section className="im-task-card" data-testid="im-task-card" data-phase={state.phase} aria-label={t("task.card.label", { title: state.title })}>
    <header className="im-task-card-head">
      <strong dir="auto">{state.title}</strong>
      <span data-testid="im-task-card-status">{state.status}</span>
    </header>
    {error && <p className="im-message-notice" role="status" data-testid="im-task-card-error">{error}</p>}
    {!finished && state.steps.length > 0 && <ol className="im-task-card-steps">
      {state.steps.map(step => <li key={step.runId} data-testid="im-task-card-step" data-state={step.state}
        aria-current={state.currentRunId === step.runId ? "step" : undefined}>
        <span dir="auto">{step.name}</span><span dir="auto">{step.text}</span>
      </li>)}
    </ol>}
    {finished ? <>
      {primary && row(primary)}
      {others.length > 0 && <details className="im-task-card-more">
        <summary data-testid="im-task-card-more">{t("task.card.otherDeliveries", { count: others.length })}</summary>
        {others.map(row)}
      </details>}
    </> : state.deliveries.map(row)}
    {teamId && <footer className="im-task-card-foot">
      <button type="button" className="im-text-button" data-testid="im-task-card-open" onClick={() => onOpenTask?.(teamId)}>{t("task.card.openTask")}</button>
    </footer>}
  </section>;
}
