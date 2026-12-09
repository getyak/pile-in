import { taskCardState, type TaskCardDelivery, type TaskCardTeam } from "./task-card";
import type { Contact, Decision } from "./types";

export type AgentWorkOrigin = { threadId: string; decisionId?: string; decisionPending?: boolean; receiptMessageId?: string };
export type AgentWorkTask = { team: TaskCardTeam | null; decision?: Decision; origin: AgentWorkOrigin };
export type AgentWorkGroup = "needs-you" | "running" | "new-delivery";

export type AgentWorkRow = {
  teamId: string;
  title: string;
  group: AgentWorkGroup;
  handler: string;
  detail: string;
  action: { kind: "answer" | "open" | "read"; label: string; artifactId?: string };
  target: { threadId: string; decisionId?: string };
  unseen: TaskCardDelivery[];
  updatedAt: string;
};

export const agentWorkGroups: [AgentWorkGroup, string][] = [["needs-you", "待你处理"], ["running", "运行中"], ["new-delivery", "新交付"]];

const clip = (text: string, max = 24) => (text.length > max ? `${text.slice(0, max)}…` : text);

// One task is one row, whichever chat it is followed from. The card and this list read the same state.
export function agentWorkRows(tasks: readonly AgentWorkTask[], contacts: readonly Contact[], seen: readonly string[]): AgentWorkRow[] {
  const seenIds = new Set(seen);
  const rows: AgentWorkRow[] = [];
  for (const task of tasks) {
    const state = taskCardState({ team: task.team ?? undefined, decision: task.decision, contacts });
    const pending = task.team?.decisions.find(decision => decision.state === "pending");
    const needsInput = task.team?.runs.find(run => run.status === "needs_input");
    const unseen = state.deliveries.filter(delivery => !seenIds.has(delivery.artifactId));
    const group: AgentWorkGroup | null = task.origin.decisionPending || pending || needsInput || state.phase === "needs-check" ? "needs-you"
      : state.phase === "running" ? "running"
      : unseen.length ? "new-delivery" : null;
    if (!group) continue;
    const current = state.steps.find(step => step.state === "active") ?? state.steps.findLast(step => step.state === "waiting") ?? state.steps.at(-1);
    const teamId = task.team?.id || `proposal:${task.origin.decisionId}`;
    const originTarget = { threadId: task.origin.threadId, ...(task.origin.decisionId ? { decisionId: task.origin.decisionId } : {}) };
    const teamTarget = { threadId: task.team?.id || task.origin.threadId, ...(pending ? { decisionId: pending.id } : {}) };
    if (group === "needs-you") {
      const proposal = task.origin.decisionPending || !task.team;
      const detail = proposal ? "等你确认分工"
        : pending ? `等你决定：${clip(pending.title)}`
        : needsInput ? "等你回答"
        : "远端结果待核查";
      // Only a question the owner answers reads as 回答; the others point at the record that has to be checked.
      const action = proposal ? { kind: "answer" as const, label: "确认分工" }
        : pending ? { kind: "answer" as const, label: "去决定" }
        : needsInput ? { kind: "answer" as const, label: "回答" }
        : { kind: "open" as const, label: "查看原卡" };
      rows.push({ teamId, title: state.title, group, handler: "你", detail, action,
        target: task.team && (pending || needsInput) ? teamTarget : originTarget, unseen, updatedAt: task.team?.updatedAt || task.decision?.createdAt || "" });
    } else if (group === "running") {
      const working = current && (current.state === "active" || current.state === "waiting");
      rows.push({ teamId, title: state.title, group, handler: current?.name || "助手", detail: working ? current.text : state.status,
        action: { kind: "open", label: "查看原卡" }, target: task.origin.decisionId || task.origin.receiptMessageId ? originTarget : teamTarget,
        unseen, updatedAt: task.team?.updatedAt || "" });
    } else {
      const first = unseen[0];
      if (first) rows.push({ teamId, title: state.title, group, handler: current?.name || "助手", detail: `新交付：${clip(first.title)}`,
        action: { kind: "read", label: "读交付", artifactId: first.artifactId }, target: originTarget, unseen,
        updatedAt: task.team?.updatedAt || "" });
    }
  }
  const order = new Map(agentWorkGroups.map(([group], index) => [group, index]));
  return rows.sort((left, right) => (order.get(left.group) ?? 0) - (order.get(right.group) ?? 0) ||
    right.updatedAt.localeCompare(left.updatedAt) || left.teamId.localeCompare(right.teamId));
}

export function agentWorkCounts(rows: readonly AgentWorkRow[]) {
  return {
    needsYou: rows.filter(row => row.group === "needs-you").length,
    running: rows.filter(row => row.group === "running").length,
    newDelivery: rows.filter(row => row.group === "new-delivery").length,
  };
}
