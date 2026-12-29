import type { FriendMediaRef } from './friend-media';

export type FriendSendReceipt = {
  version: 1;
  state: "committed";
  clientId: string;
  messageId: string;
};

export function matchesFriendReceipt(receipt: FriendSendReceipt | undefined, clientId: string, messageId: string) {
  return receipt?.version === 1 && receipt.state === "committed" &&
    receipt.clientId === clientId && receipt.messageId === messageId;
}

export type ChatSend = {
  clientId: string;
  text: string;
  createdAt: string;
  replyTo?: string;
  image?: string;
  media?: FriendMediaRef[];
  mediaExpired?: true;
  // The browser's File is session-local. A reload before staging must offer recovery, never send a partial message.
  localFiles?: { file: File; id: string }[];
  uploading?: true;
  target?: string;
  attempted?: true;
  attemptedAt?: number;
  retryAt?: number;
  lastError?: string;
  abandoned?: true;
  relationshipVersion?: number;
  expectedAudience?: string;
};

type SendStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export const chatSendPrefix = "agentroom.chat-send.";
export const chatQueueKey = (scope: string) => chatSendPrefix + scope;
const defaultStorage = (): SendStorage => typeof localStorage !== "undefined" ? localStorage : sessionStorage;

function isChatSend(value: unknown): value is ChatSend {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<ChatSend>;
  return item.localFiles === undefined && (item.uploading === undefined || item.uploading === true) && typeof item.clientId === "string" && typeof item.text === "string" &&
    typeof item.createdAt === "string" && Number.isFinite(Date.parse(item.createdAt)) &&
    (item.replyTo === undefined || typeof item.replyTo === "string") &&
    (item.target === undefined || typeof item.target === "string") &&
    (item.image === undefined || typeof item.image === "string") &&
    (item.attempted === undefined || item.attempted === true) &&
    (item.attemptedAt === undefined || Number.isFinite(item.attemptedAt)) &&
    (item.retryAt === undefined || Number.isSafeInteger(item.retryAt)) &&
    (item.lastError === undefined || typeof item.lastError === "string") &&
    (item.abandoned === undefined || item.abandoned === true) &&
    (item.expectedAudience === undefined || typeof item.expectedAudience === "string") &&
    (item.relationshipVersion === undefined || Number.isSafeInteger(item.relationshipVersion)) &&
    (item.mediaExpired === undefined || item.mediaExpired === true) &&
    (item.media === undefined || Array.isArray(item.media) && item.media.length <= 10 &&
      item.media.every(file => file && typeof file.id === "string" && typeof file.name === "string")) &&
    Boolean(item.text.trim() || item.image || item.media?.length);
}

export function readChatQueue(scope: string, storage?: SendStorage): ChatSend[] {
  try {
    const value: unknown = JSON.parse((storage ?? defaultStorage()).getItem(chatQueueKey(scope)) ?? "null");
    return (Array.isArray(value) ? value : [value]).filter(isChatSend).map(item => item.uploading ? { ...item, mediaExpired: true as const, attempted: true as const } : item);
  } catch { return []; }
}

export function readChatSend(scope: string, storage?: SendStorage) {
  return readChatQueue(scope, storage)[0];
}

export function saveChatQueue(scope: string, queue: ChatSend[], storage?: SendStorage): boolean {
  try {
    const tab = storage ?? defaultStorage();
    if (queue.length) tab.setItem(chatQueueKey(scope), JSON.stringify(queue, (field, value) => field === "localFiles" ? undefined : value));
    else tab.removeItem(chatQueueKey(scope));
    return true;
  } catch { return false; }
}

export function saveChatSend(scope: string, send: ChatSend | undefined, storage?: SendStorage) {
  return saveChatQueue(scope, send ? [send] : [], storage);
}

export function pendingChatRow(
  rows: readonly { id: string; from?: string; agentId?: string; outgoingClientId?: string; receipt?: FriendSendReceipt }[],
  send: ChatSend | undefined, author?: string, receiptRequired = false,
) {
  return send && !rows.some(row => {
    if (row.agentId || author !== undefined && row.from !== author) return false;
    if (row.receipt !== undefined || receiptRequired) return matchesFriendReceipt(row.receipt, send.clientId, row.id);
    return row.outgoingClientId === send.clientId || row.id === send.clientId;
  }) ? send : undefined;
}
