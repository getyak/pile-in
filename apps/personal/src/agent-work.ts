import { t, type MessageId } from "@agentstudio/i18n";
import { taskCardState, type TaskCardDelivery, type TaskCardState, type TaskCardProposal, type TaskCardTeam } from "./task-card";
import { isLiveRunStatus } from "../server/run-phase.mjs";
import type { Contact } from "./types";

export type AgentWorkOrigin = { threadId: string; decisionId?: string; decisionPending?: boolean; receiptMessageId?: string; supersededProposalId?: string };
export type AgentWorkTask = { team: TaskCardTeam | null; decision?: TaskCardProposal; origin: AgentWorkOrigin };
export type AgentWorkGroup = "needs-you" | "running" | "new-delivery" | "reviewed";

export type AgentWorkRow = {
  teamId: string;
  title: string;
  group: AgentWorkGroup;
  card: TaskCardState;
  handler: string;
  detail: string;
  recovery?: string;
  action: { kind: "answer" | "open" | "read"; label: string; artifactId?: string };
  target: { threadId: string; decisionId?: string; messageId?: string };
  unseen: TaskCardDelivery[];
  updatedAt: string;
};

export type AgentWorkLookup = { status: "found"; row: AgentWorkRow } | { status: "missing" } | { status: "unavailable" };

/** Each group with the id of its label, so a reader renders the label in the active language. */
export const agentWorkGroups: [AgentWorkGroup, MessageId][] = [["needs-you", "task.work.group.needsYou"], ["running", "task.work.group.running"], ["new-delivery", "task.work.group.newDelivery"], ["reviewed", "task.work.group.reviewed"]];

const clip = (text: string, max = 24) => (text.length > max ? `${text.slice(0, max)}…` : text);
const order = new Map(agentWorkGroups.map(([group], index) => [group, index]));
// The same task may be followed from more than one chat; the row that points at a real card wins.
const rank = (row: AgentWorkRow) => (order.get(row.group) ?? 0) * 2 + (row.target.decisionId || row.target.messageId ? 0 : 1);

const taskId = (task: AgentWorkTask) => task.team?.id || `proposal:${task.origin.decisionId}`;

function workRow(task: AgentWorkTask, contacts: readonly Contact[], seenIds: Set<string>): AgentWorkRow | null {
  const state = taskCardState({ team: task.team ?? undefined, decision: task.decision, contacts });
  const pending = state.phase === "pending" ? task.team?.decisions.find(decision => decision.state === "pending") : undefined;
  const needsInput = state.phase === "needs-input";
  const superseded = task.origin.supersededProposalId;
  const unseen = state.deliveries.filter(delivery => !seenIds.has(delivery.artifactId));
  const current = state.steps.find(step => step.runId === state.currentRunId);
  const teamId = taskId(task);
  const originTarget = { threadId: task.origin.threadId, ...(task.origin.decisionId ? { decisionId: task.origin.decisionId } : {}),
    ...(task.origin.receiptMessageId ? { messageId: task.origin.receiptMessageId } : {}) };
  const teamTarget = { threadId: task.team?.id || task.origin.threadId, ...(pending ? { decisionId: pending.id } : {}) };
  const proposalTarget = superseded ? { threadId: task.origin.threadId, decisionId: superseded } : null;
  // A task the owner built by hand has no card in the chat it came from until it finishes.
  const hasOriginCard = Boolean(task.origin.decisionId || task.origin.receiptMessageId);
  const updatedAt = task.team?.updatedAt || task.decision?.createdAt || "";
  const base = { teamId, title: state.title, card: state, unseen, updatedAt };
  const cardTarget = hasOriginCard ? originTarget : teamTarget;
  const view = hasOriginCard ? t("task.work.action.viewCard") : t("task.work.action.openTeam");
  const owner = { ...base, group: "needs-you" as const, handler: t("timeline.sender.you") };
  if (task.origin.decisionPending || !task.team) {
    return { ...owner, detail: t("task.work.detail.confirmSplit"), target: originTarget,
      action: { kind: "answer", label: t("task.work.action.confirmSplit") } };
  }
  if (pending || needsInput) {
    return { ...owner, target: teamTarget,
      detail: pending ? t("task.work.detail.decide", { title: clip(pending.title) }) : t("task.work.detail.answer"),
      action: { kind: "answer", label: pending ? t("task.work.action.decide") : t("task.work.action.answer") } };
  }
  if (proposalTarget) {
    return { ...owner, detail: t("task.work.detail.superseded"), target: proposalTarget,
      action: { kind: "open", label: t("task.work.action.viewProposal") } };
  }
  if (state.phase === "needs-check") {
    const run = task.team.runs.find(item => item.id === state.currentRunId);
    const checking = run?.requiresReconciliation && isLiveRunStatus(run.status) && !run.cancelPending;
    return { ...owner, detail: t("task.work.detail.needsCheck"), recovery: t(checking ? "task.work.help.checking" : "task.work.help.unknown"),
      target: cardTarget, action: { kind: "open", label: view } };
  }
  if (state.phase === "blocked" || state.phase === "ready") {
    // The retry and finish controls live on the team thread, never on the source proposal.
    const status = task.team.runs.find(item => item.id === state.currentRunId)?.status;
    const recovery = state.phase === "ready" ? undefined
      : status === "cancelled" ? t("task.work.help.cancelled")
      : status === "failed" ? t("task.work.help.failed") : t("task.work.help.blocked");
    return { ...owner, handler: current?.name || owner.handler, detail: state.status, recovery, target: teamTarget, action: { kind: "open",
      label: state.phase === "ready" ? t("task.work.action.review") : t("task.work.action.resolve") } };
  }
  if (state.phase === "running") {
    return { ...base, group: "running", handler: current?.name || t("timeline.run.assistant"), detail: current?.text || state.status,
      action: { kind: "open", label: view }, target: cardTarget };
  }
  const first = unseen[0];
  if (!first) {
    const last = state.deliveries.at(-1);
    if (!last) return null;
    return { ...base, group: "reviewed", handler: last.author, detail: clip(last.title),
      action: { kind: "open", label: view }, target: cardTarget };
  }
  return { ...base, group: "new-delivery", handler: first.author,
    detail: t("task.work.detail.newDelivery", { title: clip(first.title) }),
    action: { kind: "read", label: t("task.delivery.read"), artifactId: first.artifactId }, target: cardTarget };
}

// One task is one row, whichever chat it is followed from. The card and this list read the same state.
export function agentWorkRows(tasks: readonly AgentWorkTask[], contacts: readonly Contact[], seen: readonly string[], includeReviewed = false): AgentWorkRow[] {
  const seenIds = new Set(seen);
  const rows = new Map<string, AgentWorkRow>();
  for (const task of tasks) {
    const row = workRow(task, contacts, seenIds);
    if (!row || (!includeReviewed && row.group === "reviewed")) continue;
    const previous = rows.get(row.teamId);
    if (!previous || rank(row) < rank(previous)) rows.set(row.teamId, row);
  }
  return [...rows.values()].sort((left, right) => (order.get(left.group) ?? 0) - (order.get(right.group) ?? 0) ||
    right.updatedAt.localeCompare(left.updatedAt) || left.teamId.localeCompare(right.teamId));
}

export function filterAgentWorkRows(rows: readonly AgentWorkRow[], search: string) {
  const query = search.trim().toLocaleLowerCase();
  if (!query) return rows;
  return rows.filter(row => [row.title, row.handler, row.detail, row.card.status,
    ...row.card.steps.map(step => step.name), ...row.card.deliveries.flatMap(delivery => [delivery.title, delivery.author])]
    .some(text => text.toLocaleLowerCase().includes(query)));
}

// Following a stale row re-reads the list first: a read that failed is not the same as a task that is gone.
export function lookupAgentWorkRow(fresh: { tasks: readonly AgentWorkTask[]; seen: readonly string[] } | null, contacts: readonly Contact[], teamId: string): AgentWorkLookup {
  if (!fresh) return { status: "unavailable" };
  // Rank every origin of this task, without building and sorting unrelated cards.
  const matches = fresh.tasks.filter(task => taskId(task) === teamId);
  const [row] = agentWorkRows(matches, contacts, fresh.seen, true);
  return row ? { status: "found", row } : { status: "missing" };
}

// A refresh can change both the order and the unread subset. Never substitute the new first item.
export function lookupAgentWorkDelivery(fresh: AgentWorkLookup, artifactId: string) {
  if (fresh.status !== "found") return;
  return fresh.row.card.deliveries.find(item => item.artifactId === artifactId);
}

export function withSeen(seen: readonly string[], artifactId: string) {
  return [...new Set([...seen, artifactId])];
}

export function agentWorkCounts(rows: readonly AgentWorkRow[]) {
  return {
    needsYou: rows.filter(row => row.group === "needs-you").length,
    running: rows.filter(row => row.group === "running").length,
    newDelivery: rows.filter(row => row.group === "new-delivery").length,
  };
}
