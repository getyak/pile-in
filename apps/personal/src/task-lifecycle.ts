import type { MessageId } from "@agentstudio/i18n";
import { blocksTaskTeamFinish, isProcessingRunStatus } from "../server/run-phase.mjs";
import type { Run } from "./types";

type TaskRun = Pick<Run, "id" | "status" | "groupTask" | "requiresReconciliation" | "stopUnconfirmed" | "cancelPending">;
export type TaskPhase = "needs-check" | "pending" | "needs-input" | "running" | "blocked" | "ready" | "finished";

export const taskRunNeedsCheck = (run: TaskRun) => run.status === "unknown" || Boolean(run.requiresReconciliation || run.stopUnconfirmed);

// The full thread and the work list share this projection. Only the original plan
// advances the step count, but any unsettled follow-up can prevent finishing.
export function taskLifecycle<R extends TaskRun>({ taskTeam, runs, decisions }: {
  taskTeam?: { runIds?: readonly string[]; finishedAt?: string; outcome?: "completed" | "partial" };
  runs: readonly R[];
  decisions: readonly { state: string }[];
}) {
  const ids = taskTeam?.runIds && new Set(taskTeam.runIds);
  const plan = runs.filter(run => run.groupTask && (!ids || ids.has(run.id)))
    .sort((a, b) => (a.groupTask?.step ?? 0) - (b.groupTask?.step ?? 0));
  const total = ids?.size ?? plan.length;
  const completedIds = new Set(runs.filter(run => run.status === "completed").map(run => run.id));
  const completed = plan.filter(run => completedIds.has(run.id)).length;
  const hasPrerequisites = (run: R) => run.groupTask?.prerequisiteRunIds.every(id => completedIds.has(id)) ?? true;
  const pending = decisions.some(decision => decision.state === "pending");
  const canFinish = !taskTeam?.finishedAt && !pending && !runs.some(blocksTaskTeamFinish);
  const state = (phase: TaskPhase, label?: MessageId, current?: R) =>
    ({ phase, label, current, plan, completed, total, canFinish, hasPrerequisites });

  if (taskTeam?.finishedAt) return state("finished", taskTeam.outcome === "completed" ? "timeline.run.completed" : "task.status.ended");
  if (pending) return state("pending", "chatlist.attention.decision");
  const input = runs.find(run => run.status === "needs_input" && !run.cancelPending && !taskRunNeedsCheck(run));
  if (input) return state("needs-input", "task.work.detail.answer", input);
  const check = runs.find(taskRunNeedsCheck);
  if (check) return state("needs-check", "task.needsCheck", check);
  const stopping = runs.find(run => run.cancelPending);
  if (stopping) return state("running", "runs.status.confirmingStop", stopping);

  // A queued dependent is never the handler while its prerequisite is outstanding.
  const current = runs.find(run => isProcessingRunStatus(run.status))
    ?? runs.find(run => run.status === "queued" && hasPrerequisites(run));
  if (current) return state("running", plan.includes(current) ? undefined : "task.status.followUp", current);
  if (total > 0 && completed === total && canFinish) return state("ready", "task.status.ready");
  return state("blocked", "connections.run.blocked", plan.find(run => run.status !== "completed"));
}
