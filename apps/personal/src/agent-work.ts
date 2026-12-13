import { t, type MessageId } from "@agentstudio/i18n";
import { taskCardState, type TaskCardDelivery, type TaskCardProposal, type TaskCardTeam } from "./task-card";
import type { Contact } from "./types";

export type AgentWorkOrigin = { threadId: string; decisionId?: string; decisionPending?: boolean; receiptMessageId?: string; supersededProposalId?: string };
export type AgentWorkTask = { team: TaskCardTeam | null; decision?: TaskCardProposal; origin: AgentWorkOrigin };
export type AgentWorkGroup = "needs-you" | "running" | "new-delivery";

export type AgentWorkRow = {
  teamId: string;
  title: string;
  group: AgentWorkGroup;
  handler: string;
  detail: string;
  action: { kind: "answer" | "open" | "read"; label: string; artifactId?: string };
  target: { threadId: string; decisionId?: string; messageId?: string };
  unseen: TaskCardDelivery[];
  updatedAt: string;
};

export type AgentWorkLookup = { status: "found"; row: AgentWorkRow } | { status: "missing" } | { status: "unavailable" };

/** Each group with the id of its label, so a reader renders the label in the active language. */
export const agentWorkGroups: [AgentWorkGroup, MessageId][] = [["needs-you", "task.work.group.needsYou"], ["running", "task.work.group.running"], ["new-delivery", "task.work.group.newDelivery"]];

const clip = (text: string, max = 24) => (text.length > max ? `${text.slice(0, max)}…` : text);
const order = new Map(agentWorkGroups.map(([group], index) => [group, index]));
// The same task may be followed from more than one chat; the row that points at a real card wins.
const rank = (row: AgentWorkRow) => (order.get(row.group) ?? 0) * 2 + (row.target.decisionId || row.target.messageId ? 0 : 1);

function workRow(task: AgentWorkTask, contacts: readonly Contact[], seenIds: Set<string>): AgentWorkRow | null {
  const state = taskCardState({ team: task.team ?? undefined, decision: task.decision, contacts });
  const pending = task.team?.decisions.find(decision => decision.state === "pending");
  const needsInput = task.team?.runs.find(run => run.status === "needs_input");
  const superseded = task.origin.supersededProposalId;
  const unseen = state.deliveries.filter(delivery => !seenIds.has(delivery.artifactId));
  const group: AgentWorkGroup | null = task.origin.decisionPending || pending || needsInput || superseded || state.phase === "needs-check" ? "needs-you"
    : state.phase === "running" ? "running"
    : unseen.length ? "new-delivery" : null;
  if (!group) return null;
  const current = state.steps.find(step => step.state === "active") ?? state.steps.findLast(step => step.state === "waiting") ?? state.steps.at(-1);
  const teamId = task.team?.id || `proposal:${task.origin.decisionId}`;
  const originTarget = { threadId: task.origin.threadId, ...(task.origin.decisionId ? { decisionId: task.origin.decisionId } : {}),
    ...(task.origin.receiptMessageId ? { messageId: task.origin.receiptMessageId } : {}) };
  const teamTarget = { threadId: task.team?.id || task.origin.threadId, ...(pending ? { decisionId: pending.id } : {}) };
  const proposalTarget = superseded ? { threadId: task.origin.threadId, decisionId: superseded } : null;
  // A task the owner built by hand has no card in the chat it came from until it finishes.
  const hasOriginCard = Boolean(task.origin.decisionId || task.origin.receiptMessageId);
  const updatedAt = task.team?.updatedAt || task.decision?.createdAt || "";
  if (group === "needs-you") {
    const proposal = task.origin.decisionPending || !task.team;
    const detail = proposal ? t("task.work.detail.confirmSplit")
      : pending ? t("task.work.detail.decide", { title: clip(pending.title) })
      : needsInput ? t("task.work.detail.answer")
      : superseded ? t("task.work.detail.superseded")
      : t("task.work.detail.needsCheck");
    // Only a question the owner answers reads as an answer; the others point at the record that has to be checked.
    const action = proposal ? { kind: "answer" as const, label: t("task.work.action.confirmSplit") }
      : pending ? { kind: "answer" as const, label: t("task.work.action.decide") }
      : needsInput ? { kind: "answer" as const, label: t("task.work.action.answer") }
      : superseded ? { kind: "open" as const, label: t("task.work.action.viewProposal") }
      : { kind: "open" as const, label: hasOriginCard ? t("task.work.action.viewCard") : t("task.work.action.openTeam") };
    return { teamId, title: state.title, group, handler: t("timeline.sender.you"), detail, action,
      target: task.team && (pending || needsInput) ? teamTarget : proposalTarget || (hasOriginCard ? originTarget : teamTarget), unseen, updatedAt };
  }
  if (group === "running") {
    const working = current && (current.state === "active" || current.state === "waiting");
    return { teamId, title: state.title, group, handler: current?.name || t("timeline.run.assistant"), detail: working ? current.text : state.status,
      action: { kind: "open", label: hasOriginCard ? t("task.work.action.viewCard") : t("task.work.action.openTeam") }, target: hasOriginCard ? originTarget : teamTarget, unseen, updatedAt };
  }
  const first = unseen[0];
  if (!first) return null;
  return { teamId, title: state.title, group, handler: current?.name || t("timeline.run.assistant"), detail: t("task.work.detail.newDelivery", { title: clip(first.title) }),
    action: { kind: "read", label: t("task.delivery.read"), artifactId: first.artifactId }, target: hasOriginCard ? originTarget : teamTarget, unseen, updatedAt };
}

// One task is one row, whichever chat it is followed from. The card and this list read the same state.
export function agentWorkRows(tasks: readonly AgentWorkTask[], contacts: readonly Contact[], seen: readonly string[]): AgentWorkRow[] {
  const seenIds = new Set(seen);
  const rows = new Map<string, AgentWorkRow>();
  for (const task of tasks) {
    const row = workRow(task, contacts, seenIds);
    if (!row) continue;
    const previous = rows.get(row.teamId);
    if (!previous || rank(row) < rank(previous)) rows.set(row.teamId, row);
  }
  return [...rows.values()].sort((left, right) => (order.get(left.group) ?? 0) - (order.get(right.group) ?? 0) ||
    right.updatedAt.localeCompare(left.updatedAt) || left.teamId.localeCompare(right.teamId));
}

export function filterAgentWorkRows(rows: readonly AgentWorkRow[], search: string) {
  const query = search.trim().toLocaleLowerCase();
  if (!query) return rows;
  return rows.filter(row => [row.title, row.handler, row.detail, ...row.unseen.map(delivery => delivery.title)]
    .some(text => text.toLocaleLowerCase().includes(query)));
}

// Following a stale row re-reads the list first: a read that failed is not the same as a task that is gone.
export function lookupAgentWorkRow(fresh: { tasks: readonly AgentWorkTask[]; seen: readonly string[] } | null, contacts: readonly Contact[], teamId: string): AgentWorkLookup {
  if (!fresh) return { status: "unavailable" };
  const row = agentWorkRows(fresh.tasks, contacts, fresh.seen).find(item => item.teamId === teamId);
  return row ? { status: "found", row } : { status: "missing" };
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
