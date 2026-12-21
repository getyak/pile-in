import { RequestError } from "./api";
import type { AccountDraftReceipt } from "./account-draft-state";
import { emptyDraft, type ConversationDraft } from "./conversation-state";
import { saveLocalDraft } from "./local-first";

export const localThreadOutboxEvent = "agentroom:local-thread-outbox";
export const localDraftPrefix = "agentstudio.messenger.draft.";

export type LocalThreadPending = {
  threadId: string;
  draft: ConversationDraft;
  body: Record<string, unknown>;
  clientId: string;
  accountDraft?: AccountDraftReceipt;
  revision: number;
};

type DraftStorage = Pick<Storage, "length" | "key" | "getItem" | "setItem" | "removeItem">;
const store = (storage?: DraftStorage): DraftStorage | undefined =>
  storage ?? (typeof localStorage !== "undefined" ? localStorage : undefined);

export function readLocalThreadDraft(threadId: string, storage?: DraftStorage): ConversationDraft | undefined {
  return readDraft(threadId, storage);
}

const activeSends = new Set<string>();
export function markLocalThreadSend(threadId: string, clientId: string) {
  activeSends.add(threadId + "\u0000" + clientId);
}
export function unmarkLocalThreadSend(threadId: string, clientId: string) {
  activeSends.delete(threadId + "\u0000" + clientId);
}

function readDraft(threadId: string, storage?: DraftStorage): ConversationDraft | undefined {
  const tab = store(storage);
  if (!tab) return;
  try {
    const value: unknown = JSON.parse(tab.getItem(localDraftPrefix + threadId) ?? "null");
    if (!value || typeof value !== "object" || Array.isArray(value)) return;
    const draft = value as ConversationDraft;
    return typeof draft.text === "string" && Array.isArray(draft.attachments) && typeof draft.revision === "number" ? draft : undefined;
  } catch { return; }
}

function writeDraft(threadId: string, draft: ConversationDraft, storage?: DraftStorage) {
  try {
    store(storage)?.setItem(localDraftPrefix + threadId, JSON.stringify(draft));
    return true;
  } catch { return false; }
}

function emit(threadId: string, detail: Record<string, unknown>) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(localThreadOutboxEvent, { detail: { threadId, ...detail } }));
}

export function listLocalThreadSends(storage?: DraftStorage): LocalThreadPending[] {
  const tab = store(storage);
  if (!tab) return [];
  const pending: LocalThreadPending[] = [];
  try {
    for (let index = 0; index < tab.length; index++) {
      const key = tab.key(index);
      if (!key?.startsWith(localDraftPrefix)) continue;
      const threadId = key.slice(localDraftPrefix.length);
      if (!threadId || threadId === "new") continue;
      const draft = readDraft(threadId, tab);
      const request = draft?.pending;
      if (!draft || !request || request.outbox !== true || request.create || request.workingDirectoryRejected || request.revision < 0) continue;
      const body = request.body;
      if (!body || typeof body !== "object" || Array.isArray(body)) continue;
      const clientId = body.clientId;
      if (typeof clientId !== "string" || !clientId || typeof body.text !== "string" || !body.text.trim()) continue;
      const attachments = body.attachments;
      if (Array.isArray(attachments) && attachments.length) continue;
      if (body.workspaceFiles !== undefined || body.artifactHandoff !== undefined || body.steerRunId !== undefined) continue;
      pending.push({ threadId, draft, body, clientId, accountDraft: request.accountDraft, revision: request.revision });
    }
  } catch { /* Damaged storage cannot block safe recovery of other chats. */ }
  return pending.sort((a, b) => (a.draft.pending?.timeline?.at ?? "").localeCompare(b.draft.pending?.timeline?.at ?? "") ||
    a.threadId.localeCompare(b.threadId));
}

function rejectDraft(item: LocalThreadPending, message: string, storage?: DraftStorage) {
  const latest = readDraft(item.threadId, storage);
  if (!latest?.pending || latest.pending.body?.clientId !== item.clientId) return;
  const restoredText = typeof item.body.text === "string" ? item.body.text : latest.text;
  const next: ConversationDraft = latest.revision === item.revision
    ? { ...latest, text: restoredText, pending: undefined }
    : { ...latest, pending: undefined };
  writeDraft(item.threadId, next, storage);
  emit(item.threadId, { clientId: item.clientId, ok: false, error: message });
}

function acceptDraft(item: LocalThreadPending, storage?: DraftStorage) {
  const latest = readDraft(item.threadId, storage);
  if (!latest?.pending || latest.pending.body?.clientId !== item.clientId) return false;
  const remaining: ConversationDraft = latest.revision === item.revision
    ? { ...emptyDraft(), mode: latest.mode, connectionId: latest.connectionId }
    : { ...latest, pending: undefined };
  writeDraft(item.threadId, remaining, storage);
  emit(item.threadId, { clientId: item.clientId, ok: true, accountDraft: item.accountDraft });
  return true;
}

export async function clearSentAccountDraft(receipt: AccountDraftReceipt) {
  try {
    const [origin, actorCode] = JSON.parse(receipt.identity);
    if (typeof origin === "string" && typeof actorCode === "string") {
      const draftScope = JSON.stringify([receipt.identity, receipt.key]);
      try {
        const value: unknown = JSON.parse(localStorage.getItem("agentroom.conversation-draft." + draftScope) ?? "null");
        if (value && typeof value === "object" && (value as { editId?: unknown }).editId === receipt.editId) {
          localStorage.removeItem("agentroom.conversation-draft." + draftScope);
        }
      } catch { /* The local-first copy still gets cleared below. */ }
      await saveLocalDraft({ origin, actorCode }, draftScope, null);
    }
  } catch { /* A malformed receipt cannot block the sent message. */ }
  try {
    const { friendAction } = await import("./friend-api");
    await friendAction("conversation-draft-clear", {
      actorCode: receipt.actorCode, key: receipt.key, version: receipt.version, editId: receipt.editId,
    });
  } catch { /* The server draft is reconciled the next time the chat opens. */ }
}

export async function flushLocalThreadSends(request: (threadId: string, body: Record<string, unknown>) => Promise<unknown>,
  signal: AbortSignal, storage?: DraftStorage) {
  const pending = listLocalThreadSends(storage).filter(item => {
    if (activeSends.has(item.threadId + "\u0000" + item.clientId)) return false;
    const latest = readDraft(item.threadId, storage);
    return latest?.pending && latest.pending.body?.clientId === item.clientId;
  });
  const clearReceipts: AccountDraftReceipt[] = [];
  const sendOne = async (item: LocalThreadPending) => {
    if (signal.aborted) return;
    const run = async () => {
      if (signal.aborted) return;
      const latest = readDraft(item.threadId, storage);
      if (!latest?.pending || latest.pending.body?.clientId !== item.clientId) return;
      try {
        await request(item.threadId, item.body);
        if (signal.aborted) return;
        if (acceptDraft(item, storage) && item.accountDraft) clearReceipts.push(item.accountDraft);
      } catch (error) {
        if (signal.aborted) return;
        if (error instanceof RequestError) {
          if (error.status === 401 || error.code === "friend_login_changed") return;
          const rejected = error.status >= 400 && error.status < 500 && error.status !== 408 && error.code !== "idempotency_conflict";
          if (rejected) rejectDraft(item, error.message, storage);
          return;
        }
        // Unknown network outcome keeps the stable client id for a later retry.
      }
    };
    const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
    if (locks) await locks.request("local-thread-send:" + item.threadId, run).catch(() => {});
    else await run();
  };
  await Promise.allSettled(pending.map(sendOne));
  return clearReceipts;
}
