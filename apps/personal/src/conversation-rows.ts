import type { ArtifactLink, CapabilityRequest, Collaboration, CreationProposal, Decision, Message, Run, Thread } from "./types";
import { isLiveRunStatus } from "../server/run-phase.mjs";

export type PendingConversationMessage = { clientId: string; at?: string; afterSequence?: number };

type RowContent =
  | { type: "message"; message: Message; run?: Run; lastInRun?: boolean }
  | { type: "reply"; run: Run }
  | { type: "decision"; decision: Decision }
  | { type: "proposal"; proposal: CreationProposal }
  | { type: "permission"; request: CapabilityRequest }
  | { type: "work"; work: Collaboration }
  | { type: "link"; link: ArtifactLink }
  | { type: "pending" };

export type ConversationRow = RowContent & {
  id: string;
  key: string;
  at?: string;
  sequence?: number;
  legacyOffset: number;
  sourceMessageId?: string;
};

export type CreationRow = Extract<ConversationRow, { type: "proposal" | "permission" | "work" | "link" }>;

const timestamp = (at?: string) => (at ? Date.parse(at) : NaN);
const validTime = (at?: string): at is string => Number.isFinite(timestamp(at));

export function compareConversationRows(a: ConversationRow, b: ConversationRow): number {
  // Newly stamped rows follow the existing transcript, even across clock changes.
  const aSequence = a.sequence ?? -1;
  const bSequence = b.sequence ?? -1;
  return aSequence - bSequence || (timestamp(a.at) || 0) - (timestamp(b.at) || 0) ||
    a.legacyOffset - b.legacyOffset || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
}

export function latestConversationPublication(rows: readonly ConversationRow[]) {
  return rows.findLast(row => row.type !== "pending" && row.type !== "reply" &&
    (row.type !== "work" || row.work.status === "completed"));
}

export function newestTimelineSequence(order: Thread["timelineOrder"]) {
  return order ? Object.values(order).reduce((max, stamp) => Math.max(max, stamp.sequence), 0) : undefined;
}

export function conversationRows(thread: Thread, pending?: PendingConversationMessage): ConversationRow[] {
  const source = new Map(thread.messages.map((message, index) => [message.id, { at: message.createdAt, index }]));
  const runs = new Map(thread.runs.map(run => [run.id, run]));
  const lastReply = new Map<string, string>();
  const latestInput = new Map<string, string>();
  const liveAnchor = new Map<string, string>();
  for (const message of thread.messages) {
    if (message.agentUpdate && message.runId) liveAnchor.set(message.runId, message.id);
    if (message.steering?.state === "accepted") liveAnchor.set(message.steering.runId, message.id);
    if (message.role === "assistant" && message.runId && !message.agentUpdate) lastReply.set(message.runId, message.id);
  }
  const rows: ConversationRow[] = [];
  const add = (key: string, id: string, content: RowContent, at?: string, sourceMessageId?: string, legacyOffset?: number) => {
    const origin = sourceMessageId ? source.get(sourceMessageId) : undefined;
    const anchor = content.type === "reply" ? liveAnchor.get(id) : undefined;
    const stamp = thread.timelineOrder?.[anchor ? `message:${anchor}` : key];
    rows.push({
      key, id, ...content,
      at: [stamp?.at, at, origin?.at, thread.createdAt].find(validTime),
      sequence: stamp && Number.isSafeInteger(stamp.sequence) && stamp.sequence > 0 ? stamp.sequence + (anchor ? 0.25 : 0) : undefined,
      legacyOffset: anchor ? source.get(anchor)!.index * 2 + 1 : legacyOffset ?? (origin ? origin.index * 2 + 1 : thread.messages.length * 2),
      sourceMessageId: origin ? sourceMessageId : undefined,
    });
  };

  thread.messages.forEach((message, index) => {
    if (message.steering?.state === "accepted") latestInput.set(message.steering.runId, message.id);
    const run = message.role === "assistant" && message.runId ? runs.get(message.runId) : undefined;
    add(`message:${message.id}`, message.id, { type: "message", message, run, lastInRun: run && lastReply.get(run.id) === message.id },
      message.createdAt, message.replyTo || (run && latestInput.get(run.id)) || run?.messageId, index * 2);
  });
  for (const run of thread.runs) {
    if (run.collaboration || !source.has(run.messageId) || lastReply.has(run.id) || run.status === "completed" && !run.groupTask) continue;
    if (thread.kind === "group" && !run.groupTask && !run.progress?.text && !run.recheckingReply && !run.remoteReconnecting &&
        !run.cancelPending && !run.requiresReconciliation && !run.stopUnconfirmed && isLiveRunStatus(run.status)) continue;
    add(`run:${run.id}`, run.id, { type: "reply", run }, run.createdAt, run.messageId);
  }
  for (const decision of thread.decisions) {
    const run = decision.runId ? runs.get(decision.runId) : undefined;
    add(`decision:${decision.id}`, decision.id, { type: "decision", decision }, decision.createdAt, run?.messageId);
  }
  if (thread.creation) {
    const { proposals, collaborations, permissionRequests, links } = thread.creation;
    const byWorkId = new Map(collaborations.map(work => [work.id, work]));
    const legacyDeliveries = new Set(collaborations.filter(work => work.status === "completed" && work.artifactId && work.finalRevisionId)
      .map(work => JSON.stringify([work.artifactId, work.finalRevisionId])));
    for (const proposal of proposals) {
      if (proposal.state === "draft") continue;
      add(`proposal:${proposal.id}`, proposal.id, { type: "proposal", proposal }, proposal.publishedAt || proposal.createdAt, proposal.messageId);
    }
    for (const work of collaborations) {
      const delivered = work.status === "completed";
      add(`${delivered ? "delivery" : "work"}:${work.id}`, work.id, { type: "work", work },
        delivered ? work.finishedAt || work.createdAt : work.createdAt, work.messageId);
    }
    for (const request of permissionRequests) {
      add(`permission:${request.id}`, request.id, { type: "permission", request }, request.createdAt,
        request.messageId || (request.workId ? byWorkId.get(request.workId)?.messageId : undefined));
    }
    for (const link of links) {
      const delivery = link.sourceWorkId ? byWorkId.get(link.sourceWorkId) : undefined;
      const reportedByDelivery = delivery?.artifactId === link.artifactId && delivery?.finalRevisionId === link.revisionId;
      const inferredDelivery = link.publicationVersion === undefined && legacyDeliveries.has(JSON.stringify([link.artifactId, link.revisionId]));
      if (reportedByDelivery || inferredDelivery) continue;
      add(`link:${link.id}:${link.publicationVersion ?? link.version ?? 1}`, link.id, { type: "link", link }, link.createdAt);
    }
  }
  if (pending) {
    const latest = rows.reduce<ConversationRow | undefined>((last, row) => !last || compareConversationRows(row, last) > 0 ? row : last, undefined);
    const at = validTime(pending.at) ? pending.at : latest?.at;
    const sequence = pending.afterSequence ?? (pending.at ? undefined : latest?.sequence);
    rows.push({
      id: pending.clientId, key: `pending:${pending.clientId}`, type: "pending",
      at,
      sequence: typeof sequence === "number" && Number.isSafeInteger(sequence) && sequence >= 0 ? sequence + 0.5 : undefined,
      legacyOffset: Number.MAX_SAFE_INTEGER,
    });
  }
  return rows.sort(compareConversationRows);
}
