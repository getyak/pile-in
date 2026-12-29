import { RequestError } from "./api";
import { chatSendPrefix, chatQueueKey, readChatQueue, saveChatQueue, type ChatSend } from "./chat-outbox";
import { friendAction } from "./friend-api";
import { confirmedFriendMessage, friendTextPayload } from "./friend-message-content";
import { desktopBridge } from "./native";
import type { FriendsState } from "./Friends";

export const friendOutboxEvent = "agentroom:friend-outbox-changed";
export type FriendOutboxScope = { origin: string; actorCode: string; kind: "direct" | "group"; conversationId: string; handoff?: string | null };

export function parseFriendOutboxScope(scope: string): FriendOutboxScope | undefined {
  try {
    const value: unknown = JSON.parse(scope);
    if (!Array.isArray(value) || value.length < 4) return;
    const [origin, actorCode, kind, conversationId, handoff] = value;
    if (typeof origin !== "string" || !/^https?:\/\//.test(origin) || typeof actorCode !== "string" || !actorCode ||
        (kind !== "direct" && kind !== "group") || typeof conversationId !== "string" || !conversationId ||
        (handoff !== undefined && handoff !== null && typeof handoff !== "string")) return;
    return { origin, actorCode, kind, conversationId, handoff: handoff ?? null };
  } catch { return; }
}

function emitChanged(scope: string) {
  window.dispatchEvent(new CustomEvent(friendOutboxEvent, { detail: { scope } }));
}

function updateHead(scope: string, clientId: string, patch: Partial<ChatSend>, storage?: Storage) {
  const latest = readChatQueue(scope, storage);
  if (latest[0]?.clientId !== clientId) return false;
  const next = [{ ...latest[0], ...patch }, ...latest.slice(1)];
  if (!saveChatQueue(scope, next, storage)) return false;
  emitChanged(scope);
  return true;
}

function removeHead(scope: string, clientId: string, storage?: Storage) {
  const latest = readChatQueue(scope, storage);
  if (latest[0]?.clientId !== clientId) return false;
  if (!saveChatQueue(scope, latest.slice(1), storage)) return false;
  emitChanged(scope);
  return true;
}

type WorkerState = Pick<FriendsState, "origin" | "relationships" | "socialContacts" | "devicePeers" | "rooms" |
  "messageReceiptVersion" | "messageReplies">;

function canSend(scope: FriendOutboxScope, state: WorkerState): boolean {
  if (scope.kind === "direct") {
    return Boolean(state.relationships?.some(item => item.state === "accepted" && item.person.code === scope.conversationId) ||
      state.socialContacts?.some(item => item.person.code === scope.conversationId && item.canMessage) ||
      state.devicePeers?.some(item => item.code === scope.conversationId));
  }
  return Boolean(state.rooms?.some(item => item.id === scope.conversationId && item.membership === "joined"));
}

function recoverable(head: ChatSend, state: WorkerState): boolean {
  if (head.retryAt && head.retryAt > Date.now()) return false;
  if (!head.text.trim() || head.mediaExpired || head.uploading || head.localFiles || head.image || head.media?.length ||
      head.abandoned || head.lastError) return false;
  if (head.replyTo && !state.messageReplies) return false;
  if (head.attemptedAt && Date.now() - head.attemptedAt >= 0 && Date.now() - head.attemptedAt < 3500) return false;
  return true;
}

const inflight = new Set<string>();

async function deliver(scope: FriendOutboxScope, head: ChatSend, state: WorkerState, signal: AbortSignal) {
  const receiptVersion = state.messageReceiptVersion === 1;
  const desktop = Boolean(desktopBridge());
  const content = friendTextPayload(head.text, receiptVersion ? 1 : undefined);
  const result = scope.kind === "direct"
    ? await friendAction<{ message: Parameters<typeof confirmedFriendMessage>[0] extends { message: infer T } ? T : never; receipt?: Parameters<typeof confirmedFriendMessage>[0] extends { receipt?: infer R } ? R : never }>("send", {
      code: scope.conversationId, clientId: head.clientId, ...content,
      ...(receiptVersion && { receiptVersion: 1 }),
      ...(head.replyTo && { replyTo: head.replyTo }),
      actorCode: scope.actorCode,
      ...(desktop && { expectedProfileCode: scope.actorCode }),
    })
    : await friendAction<{ message: any; receipt?: any }>("group-send", {
      groupId: scope.conversationId, clientId: head.clientId, ...content,
      ...(receiptVersion && { receiptVersion: 1 }),
      ...(head.target && { targetAgentId: head.target }),
      ...(head.replyTo && { replyTo: head.replyTo }),
      actorCode: scope.actorCode,
      ...(desktop && { expectedProfileCode: scope.actorCode }),
    });
  if (signal.aborted) return false;
  confirmedFriendMessage(result, head.clientId, scope.actorCode, receiptVersion);
  return true;
}

async function recoverScope(scope: FriendOutboxScope, state: WorkerState, signal: AbortSignal, storage?: Storage) {
  const key = scope.origin + "\n" + scope.actorCode + "\n" + scope.kind + "\n" + scope.conversationId;
  if (inflight.has(key) || !canSend(scope, state)) return;
  const queue = readChatQueue(scopeKey(scope), storage);
  const head = queue[0];
  if (!head || !recoverable(head, state)) return;
  inflight.add(key);
  try {
    const currentKey = scopeKey(scope);
    if (!updateHead(currentKey, head.clientId, { attempted: true, attemptedAt: Date.now(), retryAt: undefined, lastError: undefined }, storage)) return;
    if (signal.aborted) return;
    const sent = await deliver(scope, head, state, signal);
    if (signal.aborted) return;
    if (sent) { removeHead(currentKey, head.clientId, storage); return; }
  } catch (error) {
    if (signal.aborted) return;
    if (error instanceof RequestError && (error.status === 401 || error.code === "friend_login_changed")) return;
    if (error instanceof RequestError && error.retryAfter) {
      updateHead(scopeKey(scope), head.clientId, { retryAt: Date.now() + error.retryAfter * 1000 }, storage);
    }
    const terminal = error instanceof RequestError && [400, 403, 404, 409, 413].includes(error.status);
    if (terminal) {
      updateHead(scopeKey(scope), head.clientId, { lastError: error.message.slice(0, 300), attempted: true, attemptedAt: Date.now() }, storage);
    }
  } finally {
    inflight.delete(key);
  }
}

function scopeKey(scope: FriendOutboxScope) {
  return JSON.stringify([scope.origin, scope.actorCode, scope.kind, scope.conversationId, scope.handoff ?? null]);
}

export async function flushFriendOutbox({ origin, actorCode, state, signal, isMounted, storage }: {
  origin: string; actorCode: string; state: WorkerState; signal: AbortSignal;
  isMounted?: (scope: string) => boolean; storage?: Storage;
}) {
  const store = storage ?? (typeof localStorage !== "undefined" ? localStorage : undefined);
  if (!store) return;
  const scopes: string[] = [];
  try {
    for (let index = 0; index < store.length; index++) {
      const key = store.key(index);
      if (key?.startsWith(chatSendPrefix)) scopes.push(key.slice(chatSendPrefix.length));
    }
  } catch { return; }
  const tasks: Promise<void>[] = [];
  for (const key of scopes) {
    const scope = parseFriendOutboxScope(key);
    if (!scope || scope.origin !== origin || scope.actorCode !== actorCode) continue;
    if (isMounted?.(key)) continue;
    const run = () => recoverScope(scope, state, signal, storage);
    const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
    tasks.push(locks ? locks.request("friend-outbox:" + key, run).catch(() => {}) : run());
  }
  await Promise.allSettled(tasks);
}

export function pendingFriendPreviews(actorCode: string, origin: string, storage?: Storage) {
  const direct = new Map<string, { text: string; createdAt: string }>();
  const groups = new Map<string, { text: string; createdAt: string }>();
  const store = storage ?? (typeof localStorage !== "undefined" ? localStorage : undefined);
  if (!store) return { direct, groups };
  try {
    for (let index = 0; index < store.length; index++) {
      const key = store.key(index);
      if (!key?.startsWith(chatSendPrefix)) continue;
      const scope = parseFriendOutboxScope(key.slice(chatSendPrefix.length));
      if (!scope || scope.origin !== origin || scope.actorCode !== actorCode || scope.handoff) continue;
      const queue = readChatQueue(key.slice(chatSendPrefix.length), storage);
      const send = queue.findLast(item => !item.abandoned && item.text.trim());
      if (!send) continue;
      const map = scope.kind === "direct" ? direct : groups;
      const previous = map.get(scope.conversationId);
      if (!previous || Date.parse(send.createdAt) >= Date.parse(previous.createdAt)) {
        map.set(scope.conversationId, { text: send.text, createdAt: send.createdAt });
      }
    }
  } catch { /* Storage is optional. */ }
  return { direct, groups };
}

export function notifyFriendOutbox(scope: string) { emitChanged(scope); }
