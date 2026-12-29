import { api } from "./api";
import type { FriendsState } from "./Friends";
import type { ConversationPreference } from "./conversation-preferences";
import type { ConversationRead, ConversationReadHead } from "./conversation-reading";
import type { Bootstrap, Contact } from "./types";

export type LocalIntentKind = "preference" | "pin-swap" | "read" | "read-position";
export type LocalIntentState = "pending" | "error" | "dropped";
export type LocalIntentResolution = LocalIntentState | "done";

export type LocalIntent = {
  id: string;
  seq: number;
  kind: LocalIntentKind;
  targetKey: string;
  payload: Record<string, unknown>;
  state: LocalIntentState;
  error?: string;
  createdAt: number;
  updatedAt: number;
  claimedBy?: string | null;
  claimedUntil?: number | null;
};

export type LocalDialogEntry = { key: string; activityAt: number; pinOrder?: number; hasDraft?: boolean };
export type LocalOverlay = {
  preferences: ConversationPreference[];
  dialogList?: LocalDialogEntry[];
  reads: ConversationRead[];
  readHeads: ConversationReadHead[];
  friendInbox?: FriendsState["friendInbox"];
};

export type LocalDraftRecord = { text: string; replyTo?: string; targetAgentId?: string; version?: number; editId?: string; dirty?: boolean };

export type LocalFirstAccount = {
  scope: string;
  origin: string;
  actorCode: string;
  serviceId?: string | null;
  revision?: number | null;
  updatedAt: number;
  state: FriendsState;
  overlay?: LocalOverlay;
  ui: Record<string, unknown> | null;
  intents: LocalIntent[];
  drafts: Record<string, LocalDraftRecord>;
};

export type LocalFirstState = {
  identity?: { origin: string; actorCode: string };
  account: LocalFirstAccount | null;
  device: { ui: Record<string, unknown> | null; cache: { bootstrap?: Bootstrap; contacts?: Contact[] } };
};

export function accountIdentity(state: FriendsState | null | undefined) {
  if (!state?.enabled || !state.auth?.signedIn || !state.profile?.code || !state.origin) return undefined;
  return { origin: state.origin, actorCode: state.profile.code };
}

// A new account reads its first snapshot only when the local-first store already
// points at that same identity; an unrelated in-flight read would otherwise
// outlive an account switch and publish the previous account's state.
export function needsFirstSnapshotRefresh(identityKey: string | undefined, storedKey: string | undefined, hasSnapshot: boolean) {
  return Boolean(identityKey && storedKey === identityKey && !hasSnapshot);
}

// Only talk to the local-first endpoints after this server answered the state
// probe. An older service or an isolated stub keeps the direct API fallback.
let localFirstServer = false;

export async function loadLocalFirstState(): Promise<LocalFirstState | null> {
  try {
    const value = await api<LocalFirstState>("/local-first/state");
    if (!value || typeof value !== "object" || !value.device) { localFirstServer = false; return null; }
    localFirstServer = true;
    const cache = value.device.cache ?? {};
    const contacts = cache.contacts as unknown;
    const normalized = contacts && typeof contacts === "object" && !Array.isArray(contacts) &&
        Array.isArray((contacts as { contacts?: unknown }).contacts)
      ? (contacts as { contacts: Contact[] }).contacts
      : contacts;
    return { ...value, device: { ...value.device,
      cache: { ...(validBootstrapCache(cache.bootstrap) ? { bootstrap: cache.bootstrap } : {}),
        ...(validContactsCache(normalized) ? { contacts: normalized } : {}) } } };
  } catch (error) {
    const status = error && typeof error === "object" && "status" in error ? (error as { status?: unknown }).status : undefined;
    if (status === 404 || status === 405 || status === 501) localFirstServer = false;
    return null;
  }
}

export async function saveLocalSnapshot(state: FriendsState): Promise<boolean> {
  const identity = accountIdentity(state);
  if (!identity) return true;
  try {
    const result = await api<{ stale?: boolean }>("/local-first/snapshot", {
      ...identity, state, serviceId: state.serviceId, revision: state.revision,
    });
    return result?.stale !== true;
  } catch { return false; }
}

export async function enqueueLocalIntent(identity: { origin: string; actorCode: string }, input: {
  id?: string; kind: LocalIntentKind; targetKey: string; payload: Record<string, unknown>;
}): Promise<{ intent?: LocalIntent; intents?: LocalIntent[]; ignored?: boolean } | null> {
  try {
    return await api("/local-first/intent", { ...identity, id: input.id ?? crypto.randomUUID(), kind: input.kind,
      targetKey: input.targetKey, payload: input.payload });
  } catch { return null; }
}

export async function claimLocalIntent(identity: { origin: string; actorCode: string }, owner: string) {
  try {
    const response = await api<{ intent: LocalIntent | null }>("/local-first/intent-next", { ...identity, owner, leaseMs: 15000 });
    return response?.intent ?? null;
  } catch { return null; }
}

export async function resolveLocalIntent(identity: { origin: string; actorCode: string }, id: string,
  state: LocalIntentResolution, error?: string) {
  try {
    return await api<{ intents: LocalIntent[] }>("/local-first/intent-resolve", { ...identity, id, state, error });
  } catch { return null; }
}

export async function requeueLocalIntent(identity: { origin: string; actorCode: string }, id: string) {
  try { return await api<{ intents: LocalIntent[] }>("/local-first/intent-requeue", { ...identity, id }); }
  catch { return null; }
}

export async function saveLocalUi(ui: Record<string, unknown>, accountScoped = true) {
  try { await api("/local-first/ui", { ui, accountScoped }); return true; } catch { return false; }
}

export async function saveLocalDraft(identity: { origin: string; actorCode: string }, key: string, draft: LocalDraftRecord | null) {
  try { await api("/local-first/draft", { ...identity, key, draft }); return true; } catch { return false; }
}

export async function readLocalConversation<T>(identity: { origin: string; actorCode: string }, key: string): Promise<T | null> {
  if (!localFirstServer) return null;
  try {
    const result = await api<{ conversation?: { value?: T } | null }>("/local-first/conversation",
      { ...identity, action: "get", key });
    return result?.conversation?.value ?? null;
  } catch { return null; }
}

export async function saveLocalConversation(identity: { origin: string; actorCode: string }, key: string, value: unknown) {
  if (!localFirstServer) return false;
  try {
    await api("/local-first/conversation", { ...identity, action: "save", key, value });
    return true;
  } catch { return false; }
}

export async function clearLocalConversation(identity: { origin: string; actorCode: string }, key: string) {
  if (!localFirstServer) return false;
  try {
    await api("/local-first/conversation", { ...identity, action: "clear", key });
    return true;
  } catch { return false; }
}

export async function clearAllLocalConversations(identity: { origin: string; actorCode: string }) {
  if (!localFirstServer) return false;
  try {
    await api("/local-first/conversation", { ...identity, action: "clear-all" });
    return true;
  } catch { return false; }
}

export async function saveLocalCache(kind: "bootstrap" | "contacts", value: unknown) {
  if (!localFirstServer) return false;
  try {
    const stored = kind === "contacts" && Array.isArray(value) ? { contacts: value } : value;
    await api("/local-first/cache", { kind, value: stored });
    return true;
  } catch { return false; }
}

function preferenceRecord(preferences: Map<string, ConversationPreference>, key: string): ConversationPreference {
  return preferences.get(key) || { key, version: 0, pinned: false, archived: false };
}

// Mirrors the server overlay so optimistic intent changes render at once.
export function applyLocalOverlay(state: FriendsState | null | undefined, intents: readonly LocalIntent[]): LocalOverlay {
  const preferences = new Map((state?.conversationPreferences || []).map(item => [item.key, { ...item }]));
  const dialogList = Array.isArray(state?.dialogList) ? state!.dialogList.map(item => ({ ...item })) : undefined;
  const reads = new Map((state?.conversationReads || []).map(item => [item.key, { ...item }]));
  const readHeads = new Map((state?.conversationReadHeads || []).map(item => [item.key, { ...item }]));
  const friendInbox: NonNullable<FriendsState["friendInbox"]> | undefined = state?.friendInbox
    ? { direct: (Array.isArray(state.friendInbox.direct) ? state.friendInbox.direct : []).map(row => ({ ...row })),
        groupUnread: Array.isArray(state.friendInbox.groupUnread) ? [...state.friendInbox.groupUnread] : [] }
    : undefined;
  const clearInboxUnread = (key: string) => {
    if (!friendInbox) return;
    if (key.startsWith("direct/")) {
      const code = key.slice("direct/".length);
      for (const row of friendInbox.direct) if (row.code === code) row.unread = false;
    } else if (key.startsWith("group/")) {
      const id = key.slice("group/".length);
      friendInbox.groupUnread = friendInbox.groupUnread.filter(item => item !== id);
    }
  };
  const clearsToHead = (key: string, messageId: unknown) =>
    typeof messageId === "string" && readHeads.get(key)?.messageId === messageId;
  let nextPinOrder = dialogList?.reduce((max, item) => Math.max(max, item.pinOrder || 0), 0) ?? 0;
  const dialogFor = (key: string) => {
    if (!dialogList) return undefined;
    let row = dialogList.find(item => item.key === key);
    if (!row) { row = { key, activityAt: 0, hasDraft: false }; dialogList.push(row); }
    return row;
  };
  for (const intent of intents) {
    if (intent.state === "dropped") continue;
    const payload = intent.payload || {};
    if (intent.kind === "preference") {
      const field = payload.field;
      if ((field !== "pinned" && field !== "archived" && field !== "muted") || typeof payload.value !== "boolean") continue;
      const current = preferenceRecord(preferences, intent.targetKey);
      preferences.set(intent.targetKey, { ...current, [field]: payload.value, version: (current.version || 0) + 1 });
      if (field === "pinned" && dialogList) {
        const row = dialogFor(intent.targetKey);
        if (row && payload.value && !row.pinOrder) row.pinOrder = ++nextPinOrder;
        if (row && !payload.value) delete row.pinOrder;
      }
    } else if (intent.kind === "pin-swap") {
      const other = typeof payload.other === "string" && payload.other ? payload.other : undefined;
      if (!other || !dialogList) continue;
      const left = dialogFor(intent.targetKey), right = dialogFor(other);
      if (!left || !right) continue;
      const order = left.pinOrder ?? ++nextPinOrder;
      left.pinOrder = right.pinOrder ?? ++nextPinOrder;
      right.pinOrder = order;
    } else if (intent.kind === "read") {
      const operation = payload.operation;
      const current = reads.get(intent.targetKey) || { key: intent.targetKey, version: 0, manualUnread: false };
      if (operation === "mark-read" || operation === "observe") {
        if (operation === "observe" && current.manualUnread) continue;
        const sequence = typeof payload.sequence === "number" && Number.isSafeInteger(payload.sequence)
          ? Math.max(0, payload.sequence) : undefined;
        if (operation === "observe" && sequence !== undefined && sequence <= (current.sequence ?? 0)) continue;
        reads.set(intent.targetKey, { ...current, ...(sequence !== undefined ? { sequence: Math.max(sequence, current.sequence ?? 0) } : {}),
          manualUnread: false, version: (current.version || 0) + 1 });
      } else if (operation === "mark-unread") {
        reads.set(intent.targetKey, { ...current, manualUnread: true, version: (current.version || 0) + 1 });
      } else if (operation === "open") {
        reads.set(intent.targetKey, { ...current, manualUnread: false, version: (current.version || 0) + 1 });
      }
      if (operation === "mark-read" && clearsToHead(intent.targetKey, payload.messageId)) clearInboxUnread(intent.targetKey);
    } else if (intent.kind === "read-position") {
      if (clearsToHead(intent.targetKey, payload.messageId)) clearInboxUnread(intent.targetKey);
    }
  }
  return { preferences: [...preferences.values()], ...(dialogList ? { dialogList } : {}),
    reads: [...reads.values()], readHeads: [...readHeads.values()], ...(friendInbox ? { friendInbox } : {}) };
}

export function validBootstrapCache(value: unknown): value is Bootstrap {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const bootstrap = value as Partial<Bootstrap>;
  return Array.isArray(bootstrap.threads) && bootstrap.threads.every(thread =>
    Boolean(thread) && typeof thread === "object" && typeof thread.id === "string" && typeof thread.title === "string") &&
    Boolean(bootstrap.workspace) && typeof bootstrap.workspace === "object";
}

export function validContactsCache(value: unknown): value is Contact[] {
  return Array.isArray(value) && value.every(contact =>
    Boolean(contact) && typeof contact === "object" && typeof contact.id === "string" && typeof contact.name === "string");
}
