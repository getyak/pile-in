import { t } from "@agentstudio/i18n";
import type { AgentExecutionState } from "./conversation-status";
import { api, RequestError } from "./api";
import { retryFriendsRead } from "./friends-diagnostics";
import { desktopBridge } from "./native";
import type { SyncedAgentAppearance } from "./ContactAvatar";
import type { OwnedSendReceipt } from "./owned-workspace-send-history";
import type { OwnedWorkspaceSend, OwnedWorkspaceSendResult, OwnedWorkspaceSendTransport } from "./owned-workspace-outbox";

export const PILE_IN_AI_ID = "pile-in-ai";
export type HostedWebAgent = {
  state: "ready" | "paused" | "quota" | "busy";
  providerLabel: string;
  version: string;
  remaining: number;
  resetAt: number;
  firstVisit?: true;
};
export type WebAgent = { builtIn?: true; id: string; name: string; description?: string; unreadCount?: number; readSequence?: number;
  hosted?: HostedWebAgent; lastTurn?: { at: number; status: string; mine: boolean; text: string } };
export type OwnedAgentSource = {
  id: string;
  name: string;
  agents: { id: string; name: string; description: string; status: string; appearance?: SyncedAgentAppearance }[];
  updatedAt: string;
  webChat?: { online: boolean };
  webApprovalPreview?: { online: boolean };
  webApprovalDecisions?: { online: boolean };
};

type WorkspaceCommand =
  | { operation: "open"; clientId: string }
  | { operation: "read"; clientId: string; threadId: string }
  | { operation: "retry-delivered"; clientId: string; threadId: string; messageId: string; runId: string };

export type OwnedWorkspaceThread = {
  id: string;
  title: string;
  readRequestId?: string;
  historyVersion?: string;
  historyCursor?: string;
  directories?: { name: string; key: string; tag: string }[];
  truncated?: boolean;
  readSequence?: number;
  readBaseline?: number;
  messages: { id: string; role: "user" | "assistant"; text: string; createdAt: string;
    groupAuthor?: { id: string; name: string; kind: "agent" | "human" };
    queued?: boolean; executionState?: AgentExecutionState; failureCode?: string; localRetry?: boolean; replyRetryRunId?: string; outgoingClientId?: string }[];
};

export type OwnedThreadIndexEntry = {
  preview?: import("./inbox-preview").InboxPreview | null;
  accountKind?: "scout" | "agent" | "group" | "pair" | "human";
  avatarMembers?: string[];
  groupMembers?: { id: string; name: string; kind: "human" | "agent" }[];
  historyVersion?: string;
  id: string;
  agentId: string;
  sourceId: string;
  sourceName: string;
  title: string;
  updatedAt: number;
  online: boolean;
  appearance?: SyncedAgentAppearance;
  readSequence?: number;
  readBaseline?: number;
};
export type OwnedThreadCursor = { updatedAt: number; sourceId: string; threadId: string };
export type OwnedThreadPage = { snapshot: string; threads: OwnedThreadIndexEntry[]; nextCursor?: OwnedThreadCursor };

export function readOwnedThreadPage(actorCode: string, before: OwnedThreadCursor, signal: AbortSignal) {
  return ownedFriendsAction<OwnedThreadPage>(actorCode, { action: "owned-agent-thread-index", before }, signal);
}

export type OwnedApprovalPreview = {
  id: string;
  threadId: string;
  agentId: string;
  category: "tool" | "agent" | "provider" | "permission" | "action";
  originalAppOnly: boolean;
  createdAt?: string;
  canReview?: true;
};

export type OwnedApprovalDetail = {
  id: string;
  agentId: string;
  threadId: string;
  version: number;
  kind: "create-local-group";
  title: string;
  members: { id: string; name: string }[];
};
export type OwnedApprovalChoice = "approve" | "reject";
export type OwnedApprovalAnswer = { reviewRequestId: string; version: number; choice: OwnedApprovalChoice; clientId: string };
export type OwnedApprovalReceipt =
  | { state: "recorded"; choice: OwnedApprovalChoice; version: number; decidedAt: string }
  | { state: "changed" | "unavailable" };
type OwnedWorkspaceCommand = (WorkspaceCommand & { agentId: string }) |
  { operation: "directory-list"; agentId: string; clientId: string } |
  { operation: "approval-preview"; clientId: string } |
  { operation: "approval-detail"; agentId: string; threadId: string; decisionId: string; clientId: string } |
  ({ operation: "approval-answer" } & OwnedApprovalAnswer);

export async function readOwnedAgentSources(actorCode: string, signal: AbortSignal) {
  const { sources } = await ownedFriendsAction<{ sources: OwnedAgentSource[] }>(actorCode, { action: "owned-agent-sources" }, signal);
  return sources;
}

export async function readOwnedDirectories(actorCode: string, source: OwnedAgentSource, signal: AbortSignal) {
  const agent = source.agents[0];
  if (!agent) throw ownedWorkspaceRejected();
  const { directories, eligible } = await ownedWorkspaceRequest(actorCode, source.id, {
    operation: "directory-list", agentId: agent.id, clientId: crypto.randomUUID(),
  }, signal);
  if (!directories || !eligible) throw ownedWorkspaceRejected();
  return { directories, agents: source.agents.filter(item => eligible.includes(item.id)) };
}

export function removeOwnedAgentSource(actorCode: string, sourceId: string, signal: AbortSignal) {
  return api<{ ok: true }>("/friends", { action: "owned-agent-source-remove", actorCode, sourceId }, "POST", signal);
}

export async function readOwnedHistory(actorCode: string, sourceId: string, agentId: string, threadId: string,
  signal: AbortSignal, previous?: OwnedWorkspaceThread, beforeMessageId?: string) {
  const afterHash = previous?.id === threadId ? previous.historyVersion : undefined;
  const page = await ownedFriendsAction<{ pending?: boolean; version: string; online: boolean; delta?: true;
    thread: OwnedWorkspaceThread & { agentId: string } }>(actorCode, {
    action: "owned-history-read", sourceId, agentId, threadId, ...(afterHash && { afterHash }),
    ...(beforeMessageId && { beforeMessageId }),
  }, signal);
  if (page.pending) return undefined;
  if (!page.version || page.thread?.id !== threadId || page.thread.agentId !== agentId ||
      (page.delta && !afterHash)) throw ownedWorkspaceRejected();
  const thread: OwnedWorkspaceThread = { ...page.thread, historyVersion: page.version };
  if (page.delta && previous) {
    thread.messages = [...previous.messages, ...thread.messages];
    thread.historyCursor = previous.historyCursor;
    thread.truncated = previous.truncated;
    if (previous.historyVersion === page.version) thread.readRequestId = previous.readRequestId;
    if (page.online) thread.directories = previous.directories;
  }
  return { thread, online: page.online };
}

export async function retryLocalScout(actorCode: string, outgoingClientId: string, runId: string, clientId: string, signal: AbortSignal) {
  return ownedFriendsAction(actorCode, { action: "local-scout-retry", outgoingClientId, runId, clientId }, signal);
}

export async function openOwnedWorkspaceThread(
  actorCode: string, sourceId: string, agentId: string, command: WorkspaceCommand, signal: AbortSignal,
) {
  const result = await ownedWorkspaceRequest(actorCode, sourceId, { agentId, ...command }, signal);
  if (!result.thread) throw ownedWorkspaceRejected();
  return command.operation === "read" ? { ...result.thread, readRequestId: result.requestId } : result.thread;
}

async function ownedWorkspaceSendAction(operation: keyof OwnedWorkspaceSendTransport,
  send: OwnedWorkspaceSend, signal: AbortSignal): Promise<OwnedWorkspaceSendResult> {
  const { actorCode, sourceId, agentId, threadId, clientId, text } = send;
  const result = await ownedFriendsAction<OwnedWorkspaceSendResult>(actorCode, {
    action: `owned-workspace-send-${operation}`, sourceId, agentId, threadId, clientId,
    ...(operation === "enqueue" && { text, ...(send.directoryKey && { directoryKey: send.directoryKey }) }),
  }, signal);
  if ((result?.state === "queued" || result?.state === "delivering") && typeof result.sourceOnline === "boolean" ||
      result?.state === "delivered" && typeof result.messageId === "string" && result.messageId.length > 0 ||
      result?.state === "canceled" || result?.state === "unavailable" || result?.state === "unknown") return result;
  throw new RequestError(t("webworkspace.owned.error.noReceipt"), "owned_workspace_receipt_invalid", 502);
}

export const ownedWorkspaceSendTransport: OwnedWorkspaceSendTransport = {
  enqueue: (send, signal) => ownedWorkspaceSendAction("enqueue", send, signal),
  status: (send, signal) => ownedWorkspaceSendAction("status", send, signal),
  cancel: (send, signal) => ownedWorkspaceSendAction("cancel", send, signal),
};

export async function readOwnedWorkspaceSendReceipt(
  { actorCode, sourceId, agentId, threadId, clientId }: Pick<OwnedSendReceipt,
    "actorCode" | "sourceId" | "agentId" | "threadId" | "clientId">,
  signal: AbortSignal,
) {
  const result = await ownedFriendsAction<{ state?: string }>(actorCode, {
    action: "owned-workspace-result", sourceId, agentId, threadId, clientId,
  }, signal);
  if (result.state !== "waiting" && result.state !== "complete") throw ownedWorkspaceRejected();
  return result.state;
}

export async function readOwnedApprovalPreview(actorCode: string, sourceId: string, signal: AbortSignal) {
  const result = await ownedWorkspaceRequest(actorCode, sourceId,
    { operation: "approval-preview", clientId: crypto.randomUUID() }, signal);
  if (!result.approvals) throw ownedWorkspaceRejected();
  return result.approvals;
}

export async function readOwnedApprovalDetail(actorCode: string, sourceId: string, approval: OwnedApprovalPreview,
  clientId: string, signal: AbortSignal) {
  const result = await ownedWorkspaceRequest(actorCode, sourceId, {
    operation: "approval-detail", agentId: approval.agentId, threadId: approval.threadId, decisionId: approval.id, clientId,
  }, signal);
  const detail = result.approvalDetail;
  if (!detail || detail.kind !== "create-local-group" || detail.id !== approval.id ||
      detail.agentId !== approval.agentId || detail.threadId !== approval.threadId ||
      !Number.isSafeInteger(detail.version) || detail.version < 1 || typeof detail.title !== "string" || !detail.title.trim() ||
      !Array.isArray(detail.members) || !detail.members.length ||
      detail.members.some(member => !member || typeof member.name !== "string" || !member.name.trim() ||
        typeof member.id !== "string" || !member.id.trim())) throw ownedWorkspaceRejected();
  return { detail, reviewRequestId: result.requestId };
}

export async function answerOwnedApproval(actorCode: string, sourceId: string, command: OwnedApprovalAnswer, signal: AbortSignal) {
  const result = await ownedWorkspaceRequest(actorCode, sourceId, { operation: "approval-answer", ...command }, signal);
  const receipt = result.approvalReceipt;
  if (!receipt || !["recorded", "changed", "unavailable"].includes(receipt.state) || receipt.state === "recorded" && (receipt.choice !== command.choice ||
      !Number.isSafeInteger(receipt.version) || receipt.version < command.version || !Number.isFinite(Date.parse(receipt.decidedAt)))) {
    throw new RequestError(t("webworkspace.owned.error.noApprovalResult"), "owned_workspace_timeout", 503);
  }
  return receipt;
}

const ownedWorkspaceRejected = () => new RequestError(t("webworkspace.owned.error.notExecuted"), "owned_workspace_command_rejected", 404);

async function ownedFriendsAction<T>(actorCode: string, body: Record<string, unknown>, signal: AbortSignal) {
  signal.throwIfAborted();
  const result = await api<T>("/friends", { ...body, actorCode,
    ...(desktopBridge() && { expectedProfileCode: actorCode }),
  }, "POST", signal);
  // Native IPC cannot abort an in-flight request, but the closed view must ignore its result.
  signal.throwIfAborted();
  return result;
}

async function ownedWorkspaceRequest(actorCode: string, sourceId: string,
  command: OwnedWorkspaceCommand, signal: AbortSignal) {
  const retryableReadFailure = (failure: unknown) => failure instanceof RequestError &&
    ["friends_timeout", "friends_network", "friends_invalid_response", "friends_service_unavailable"].includes(failure.code);
  const recoverRead = <T>(attempt: () => Promise<T>, active: () => boolean) => command.operation === "read"
    ? retryFriendsRead(attempt, active, retryableReadFailure) : attempt();
  const active = () => !signal.aborted;
  // A replay uses the original client ID when the relay admitted the read but its response was lost.
  const { requestId } = await recoverRead(() => ownedFriendsAction<{ requestId: string }>(actorCode, {
    action: "owned-workspace-submit", sourceId, ...command,
  }, signal), active);
  const deadline = Date.now() + 18_000;
  const withinDeadline = () => active() && Date.now() < deadline;
  let pollDelay = 500;
  do {
    signal.throwIfAborted();
    const result = await recoverRead(() => ownedFriendsAction<{ state: "waiting" | "complete"; thread?: OwnedWorkspaceThread; approvals?: OwnedApprovalPreview[];
      approvalDetail?: OwnedApprovalDetail; approvalReceipt?: OwnedApprovalReceipt; directories?: { name: string; tag: string }[]; eligible?: string[] }>(actorCode, {
      action: "owned-workspace-result", sourceId, requestId,
    }, signal), withinDeadline);
    if (result.state === "complete") return { ...result, requestId };
    const delay = Math.min(pollDelay, Math.max(0, deadline - Date.now()));
    await new Promise<void>(resolve => window.setTimeout(resolve, delay));
    if (command.operation === "approval-preview") pollDelay = Math.min(3_000, pollDelay * 2);
  } while (Date.now() < deadline);
  throw new RequestError(t("webworkspace.owned.error.notConfirmed"), "owned_workspace_timeout", 503);
}

export function webAgentAction<T>(actorCode: string, action: string, fields: Record<string, unknown> = {}, signal?: AbortSignal) {
  if (desktopBridge()) {
    return api<T>("/friends", { action: "cloud-bot", actorCode, request: { ...fields, action } }, "POST", signal);
  }
  return api<T>("/web-agents", { ...fields, action, actorCode }, "POST", signal);
}

export const webSessionChanged = (error: unknown) => error instanceof RequestError &&
  (error.status === 401 || error.code === "friend_login_changed");
