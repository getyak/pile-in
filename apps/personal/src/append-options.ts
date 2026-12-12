import { t } from "@agentstudio/i18n";
import type { Message, Thread } from "./types";

export type AppendTarget = {
  threadId: string;
  title: string;
  runId: string | null;
  status: string | null;
  handler: { contactId: string; name: string; handle: string } | null;
};

export type AppendOptions = {
  target: AppendTarget | null;
  queue: { available: boolean; reason?: string };
  amend: { available: boolean; reason?: string };
  stopRedo: { available: boolean; runId?: string; waiting?: string };
  original: { available: boolean; runId?: string };
  withdraw: { messageId: string; text: string; at: string }[];
};

export type AppendAction = { kind: "queue" | "stop-redo" | "original" | "reply"; label: string; available: boolean; note?: string };

// Only what the task's own records allow is offered; amending a running round is never offered on a guess.
export function appendActions(options: AppendOptions | undefined): AppendAction[] {
  if (!options?.target) return [];
  return [
    { kind: "queue", label: t("append.action.queue.label"), available: options.queue.available,
      note: options.target.handler ? t("append.action.queue.note", { name: options.target.handler.name }) : options.queue.reason },
    { kind: "stop-redo", label: t("append.action.stopRedo.label"), available: options.stopRedo.available,
      note: options.stopRedo.waiting === "stop_receipt" ? t("append.action.stopRedo.note") : undefined },
    { kind: "original", label: t("append.action.original.label"), available: options.original.available,
      note: options.original.available ? t("append.action.original.note") : undefined },
    { kind: "reply", label: t("timeline.action.reply"), available: true },
  ];
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// The mention keeps dispatch on the chosen contact's stable handle; what was typed to search never decides who answers.
// A mention the owner already typed is read the way the server reads it, so the same handle is never written twice.
export function appendText(text: string, handle?: string) {
  if (!handle) return text;
  const mentioned = new RegExp(`(^|[^\\p{L}\\p{N}_@])@${escapeRegExp(handle)}(?![A-Za-z0-9_-])`, "iu");
  if (mentioned.test(text)) return text;
  return `@${handle} ${text}`;
}

export type SupplementState = { state: "withdrawn" | "applied-current" | "applied" | "running" | "queued"; label: string } | null;

// Where a supplement stands, read from the runs it created and the rounds that already read it.
export function supplementState(thread: Thread | undefined, message: Message): SupplementState {
  const planRunIds = thread?.taskTeam?.runIds || [];
  const own = thread?.runs.filter(run => run.messageId === message.id) || [];
  // Only a task conversation has a plan to tell apart from what the owner adds later; an ordinary chat has none.
  if (!thread?.taskTeam && !own.some(run => planRunIds.includes(run.id))) return null;
  // The message that opened the task carries the plan itself; only what the owner adds later is a supplement.
  if (own.length > 0 && own.every(run => planRunIds.includes(run.id))) return null;
  if (message.withdrawnAt) return { state: "withdrawn", label: t("append.state.withdrawn") };
  // A round that is still reading this message wins, so the label names the current round rather than an earlier one.
  const readers = thread?.runs.filter(run => run.inputReceipt?.messageIds.includes(message.id)) || [];
  const read = readers.find(run => run.status === "running" || run.status === "verifying") ?? readers.at(-1);
  if (read) {
    const active = read.status === "running" || read.status === "verifying";
    const step = read.groupTask?.step;
    return { state: active ? "applied-current" : "applied", label: active ? t("append.state.appliedCurrent") : step ? t("append.state.appliedStep", { step }) : t("append.state.applied") };
  }
  if (own.some(run => run.status === "running" || run.status === "verifying")) return { state: "running", label: t("append.state.running") };
  if (own.some(run => run.status === "queued")) return { state: "queued", label: t("append.state.queued") };
  return null;
}

// One append at a time: while a request is on the wire the same words must not reach an executor twice.
export type AppendClaim = { threadId: string; clientId: string };

// The claim is taken before the request leaves and given back when it settles, so a second click cannot dispatch twice.
export function claimAppend(current: AppendClaim | undefined, next: AppendClaim): AppendClaim | undefined {
  return current ? undefined : next;
}

export type AppendGuard = {
  appendInFlight: boolean;
  sending: boolean;
  connected: boolean;
  uploading: boolean;
  workingDirectoryPending: boolean;
  controlDraft: boolean;
};

// A supplement waits its turn: nothing else in the composer may push a second copy of the same words out.
export function appendBlocked(guard: AppendGuard): boolean {
  return guard.appendInFlight || guard.sending || !guard.connected || guard.uploading ||
    guard.workingDirectoryPending || guard.controlDraft;
}

export type AppendScope = {
  mediaAttachments: boolean;
  artifactHandoff: boolean;
  workspaceFiles: boolean;
  replyTo: boolean;
};

// What an append cannot carry: the draft's files, handoff and reply belong to the chat they were written in.
export function appendScopeLimits(scope: AppendScope, sameChat: boolean): string[] {
  const limits: string[] = [];
  if (scope.mediaAttachments && !sameChat) limits.push(t("webworkspace.preview.attachment"));
  if (scope.replyTo && !sameChat) limits.push(t("append.scope.replyQuote"));
  if (scope.artifactHandoff) limits.push(t("append.scope.artifactVersion"));
  if (scope.workspaceFiles) limits.push(t("matrixagents.approval.workspaceFiles"));
  return limits;
}

export function appendScopeNote(limits: string[]): string | null {
  if (!limits.length) return null;
  return t("append.scope.note", { limits: limits.join(t("approvals.decision.listSeparator")) });
}
