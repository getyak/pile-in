import { t } from "@agentstudio/i18n";
import { approvalContact, approvalSender } from "./approval-identity";
import type { VisitorRequest } from "./AgentShareControls";
import type { RelationshipApproval } from "./RelationshipApprovals";
import type { Approval, Contact } from "./types";

export type ApprovalMode = "pending" | "outgoing" | "history";
export type ApprovalScreenMode = ApprovalMode | "work";

const categoryIds = ["all", "people", "groups", "agents", "operations"] as const;

type Category = Exclude<(typeof categoryIds)[number], "all">;

/** The approval filters with their labels in the active language; the ids stay stable for test ids. */
export const approvalCategories = () => categoryIds.map(id => [id, t(`approvals.category.${id}`)] as const);
export type PlanDraft = import("./agent-control-types").AgentControl & { updatedAt: string };
type Origin =
  | { kind: "plan"; item: PlanDraft; contact?: Contact }
  | { kind: "operation"; item: Approval; contact?: Contact }
  | { kind: "relationship"; item: RelationshipApproval }
  | { kind: "visitor"; item: VisitorRequest };

export type ApprovalInboxItem = {
  key: string; testId: string; category: Category; mode: ApprovalMode; needsDecision: boolean;
  actor: string; title: string; context: string; status: string; agentId?: string; query: string; identity?: string;
  occurredAt?: string; timeLabel?: string;
} & Origin;

export const approvalOperationKey = (id: string) => `operation:${id}`;

export function isWorkspaceApproval(decision: Pick<Approval, "kind" | "authority" | "requestType" | "decision">) {
  return decision.kind !== "provider_approval" && decision.kind !== "acp_permission" &&
    (!decision.authority || decision.authority === "agentroom") &&
    (!decision.requestType || decision.requestType === "authorization") &&
    decision.decision?.basis !== "grant";
}

export const unresolvedApproval = (item: { state: string }) => ["pending", "sending", "unknown"].includes(item.state);

function timestamp(value?: string | number) {
  if (value === undefined || value === "") return undefined;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

function operationStatus(item: Approval) {
  if (item.state === "pending") return t("approvals.status.pending");
  if (item.state === "sending") return t("approvals.status.sending");
  if (item.state === "unknown") return t("approvals.status.unknown");
  if (item.state === "cancelled") return t("approvals.status.cancelled");
  if (item.decision?.choice === "approve") {
    // Workspace approval, dispatch and verification have separate receipts.
    const execution = item.facts?.execution || item.actionState;
    const verification = item.facts?.verification || item.verificationState;
    const response = item.facts?.response || item.deliveryState;
    if (execution === "failed") return t("approvals.status.executionFailed");
    if (execution === "unknown" || response === "unknown") return t("approvals.status.needsCheck");
    if (verification === "failed") return t("approvals.status.verificationFailed");
    if (response === "failed") return t("approvals.status.deliveryFailed");
    if (execution === "running") return t("approvals.status.running");
    if (execution === "not_started" && item.operationType === "mcp") return t("approvals.status.notStarted");
    return t("approvals.status.approved");
  }
  if (item.decision?.choice === "reject") return t("approvals.status.rejected");
  return item.choiceLabel || item.choices.find(choice => choice.key === item.decision?.choice)?.label || t("approvals.status.recorded");
}

function visitorApprovalStatus(item: VisitorRequest) {
  return { pending: t("approvals.status.pending"), allowed: item.decision ? t("approvals.status.approved") : t("approvals.visitor.allowed"), expired: t("approvals.visitor.expired"), denied: t("approvals.visitor.denied") }[item.status] ?? t("approvals.visitor.unknown");
}

export function approvalInboxItems(approvals: readonly Approval[], relationships: readonly RelationshipApproval[],
  visitors: readonly VisitorRequest[], contacts: Contact[], drafts: PlanDraft[] = []): ApprovalInboxItem[] {
  const plans = drafts.filter(item => item.draft).map((item): ApprovalInboxItem => {
    const contact = contacts.find(candidate => candidate.id === item.contactId);
    return {
      kind: "plan", key: `plan:${item.contactId}:${item.planId}`, testId: `im-approval-plan-${item.planId}`, item, contact,
      category: "operations", mode: "pending", needsDecision: true, agentId: item.contactId,
      actor: contact?.name || t("timeline.run.assistant"), title: item.goal.title || item.goal.text,
      context: t("agentprofile.schedule.draft"), status: t("approvals.status.pending"),
      query: item.goal.text, occurredAt: item.updatedAt,
    };
  });
  const operations = approvals.filter(isWorkspaceApproval).map((item): ApprovalInboxItem => {
    const contact = approvalContact(item, contacts);
    const { name } = approvalSender(item, contact);
    const source = item.source?.label;
    const threadKind = item.source?.threadKind === "group" ? t("approvals.thread.group") : item.source?.threadKind === "direct" ? t("approvals.thread.direct") : t("approvals.thread.task");
    const context = `${threadKind} · ${item.threadTitle}`;
    const identity = [source !== name && source, contact?.handle && `@${contact.handle}`, item.source?.botId].filter(Boolean).join(" · ");
    return {
      kind: "operation", key: approvalOperationKey(item.id), testId: `im-approval-${item.id}`, item, contact,
      category: "operations", mode: unresolvedApproval(item) ? "pending" : "history", needsDecision: item.state === "pending",
      actor: name, title: item.title, context, status: operationStatus(item), agentId: item.contact?.id, identity,
      query: [identity, item.contact?.name, item.source?.name, item.source?.requestText, item.source?.matrix?.requesterMxid].filter(Boolean).join(" "),
      occurredAt: timestamp(item.decision?.decidedAt ?? item.createdAt), timeLabel: item.decision?.decidedAt ? t("approvals.time.decided") : t("approvals.time.requested"),
    };
  });
  const relationshipItems = relationships.map((item): ApprovalInboxItem => ({
    kind: "relationship", key: `relationship:${item.id}`, testId: `im-approval-relationship-${item.category}`, item,
    category: item.category, mode: item.state === "incoming" ? "pending" : item.state, needsDecision: item.state === "incoming",
    actor: item.actor ?? item.label ?? approvalCategories().find(([id]) => id === item.category)?.[1] ?? "",
    title: item.title, context: item.description, status: item.status, agentId: item.agentId,
    query: [item.label, item.requestText, item.matrixId].filter(Boolean).join(" "),
    occurredAt: timestamp(item.occurredAt), timeLabel: item.timeLabel,
  }));
  const visitorItems = visitors.map((item): ApprovalInboxItem => ({
    kind: "visitor", key: `visitor:${item.id}:${item.requestId}`, testId: `im-agent-visitor-request-${item.id}`, item,
    category: "agents", mode: item.status === "pending" ? "pending" : "history", needsDecision: item.status === "pending",
    actor: item.nickname, title: t("approvals.visitor.title", { agent: item.agentName }), context: t("approvals.visitor.context"), status: visitorApprovalStatus(item),
    agentId: item.localAgentId, occurredAt: timestamp(item.requestedAt), timeLabel: t("approvals.time.requested"), query: item.text,
  }));
  return [...plans, ...operations, ...relationshipItems, ...visitorItems].sort((a, b) =>
    (b.occurredAt ?? "").localeCompare(a.occurredAt ?? "") || a.key.localeCompare(b.key));
}

export function filterApprovalInbox(items: readonly ApprovalInboxItem[], mode: ApprovalMode, category: string, search: string) {
  const query = search.trim().toLocaleLowerCase();
  return items.filter(item => item.mode === mode && (category === "all" || item.category === category) &&
    `${item.actor} ${item.title} ${item.context} ${item.status} ${item.query}`.toLocaleLowerCase().includes(query));
}
