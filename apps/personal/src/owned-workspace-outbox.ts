export type OwnedWorkspaceSend = {
  actorCode: string;
  accountOrigin?: string;
  sourceId: string;
  agentId: string;
  threadId: string;
  clientId: string;
  text: string;
  directoryKey?: string;
  createdAt: string;
};

export type OwnedWorkspaceSendResult =
  | { state: "queued" | "delivering"; sourceOnline: boolean }
  | { state: "delivered"; messageId: string }
  | { state: "canceled" | "unavailable" | "unknown" };

export type OwnedWorkspaceOutboxRow = OwnedWorkspaceSend & (
  OwnedWorkspaceSendResult | { state: "local" }
) & { attempted?: true; cancelRequested?: true };

export type OwnedWorkspaceSendTransport = Record<"enqueue" | "status" | "cancel",
  (send: OwnedWorkspaceSend, signal: AbortSignal) => Promise<OwnedWorkspaceSendResult>>;

type OutboxStorage = Pick<Storage, "length" | "key" | "getItem" | "setItem" | "removeItem">;

// A pre-directory tab also wakes on storage events. It must never enqueue
// a targeted message after dropping the field it does not understand.
const storagePrefix = "agentroom.owned-workspace-outbox.";
const directoryPrefix = "pile-in.directory-outbox.";
const validDirectoryKey = (key: unknown) => typeof key === "string" && /^[a-f0-9]{64}$/.test(key);
export const ownedOutboxChanged = "agentroom:owned-workspace-outbox";
const prefixFor = (actorCode: string, origin?: string, targeted = false) =>
  (targeted ? directoryPrefix : storagePrefix) + encodeURIComponent(JSON.stringify([origin ?? "", actorCode])) + ".";
const keyFor = (row: Pick<OwnedWorkspaceSend, "actorCode" | "accountOrigin" | "clientId" | "directoryKey">) =>
  prefixFor(row.actorCode, row.accountOrigin, row.directoryKey !== undefined) + row.clientId;
const localSendLifetime = 6 * 24 * 60 * 60 * 1000;

function readRow(value: string | null, actorCode: string): OwnedWorkspaceOutboxRow | undefined {
  const row = JSON.parse(value ?? "null");
  if (!row || row.actorCode !== actorCode || (row.directoryKey !== undefined && !validDirectoryKey(row.directoryKey)) ||
      ![row.sourceId, row.agentId, row.threadId, row.clientId, row.text].every(field => typeof field === "string" && field.length) ||
      typeof row.createdAt !== "string" || !Number.isFinite(Date.parse(row.createdAt)) ||
      !["local", "unknown", "queued", "delivering", "delivered", "canceled", "unavailable"].includes(row.state) ||
      row.state === "delivered" && typeof row.messageId !== "string") return;
  return row;
}

export function listOwnedWorkspaceSends(actorCode: string, storage?: OutboxStorage, origin?: string): OwnedWorkspaceOutboxRow[] {
  try {
    const stored = storage ?? localStorage;
    const rows = [];
    const prefix = prefixFor(actorCode, origin), targeted = prefixFor(actorCode, origin, true);
    for (let index = 0; index < stored.length; index++) {
      const key = stored.key(index);
      if (!key || (!key.startsWith(prefix) && !key.startsWith(targeted))) continue;
      try {
        const row = readRow(stored.getItem(key), actorCode);
        if (row && keyFor(row) === key) rows.push(row);
      } catch { /* A damaged record cannot block other messages. */ }
    }
    return rows.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.clientId.localeCompare(b.clientId));
  } catch { return []; }
}

function update(row: OwnedWorkspaceOutboxRow, storage: OutboxStorage | undefined, remove = false) {
  try {
    const stored = storage ?? localStorage;
    if (remove) stored.removeItem(keyFor(row));
    else stored.setItem(keyFor(row), JSON.stringify(row));
    if (!storage) window.dispatchEvent(new Event(ownedOutboxChanged));
    return true;
  } catch { return false; }
}

function current(row: OwnedWorkspaceSend, storage?: OutboxStorage) {
  try {
    const saved = readRow((storage ?? localStorage).getItem(keyFor(row)), row.actorCode);
    if (saved && keyFor(saved) === keyFor(row) && saved.directoryKey === row.directoryKey) return saved;
  }
  catch { return undefined; }
}

export function queueOwnedWorkspaceSend(send: OwnedWorkspaceSend, storage?: OutboxStorage) {
  if (send.directoryKey !== undefined && !validDirectoryKey(send.directoryKey)) return false;
  return current(send, storage) === undefined && update({ ...send, state: "local" }, storage);
}

// Account history retains rejected queue entries. Keep only a marker in
// the old slot so those echoes cannot reappear as a second user turn.
const retried = JSON.stringify("retried");
export function isRetriedWorkspaceEcho(actorCode: string, origin: string | undefined,
  message: { queued?: boolean; outgoingClientId?: string; role: string }, storage?: OutboxStorage) {
  if (!message.queued || message.role !== "user" || !message.outgoingClientId) return false;
  try {
    const stored = storage ?? localStorage;
    return [false, true].some(targeted =>
      stored.getItem(prefixFor(actorCode, origin, targeted) + message.outgoingClientId) === retried);
  } catch { return false; }
}

// A rejected ID is terminal at the relay. Serialize competing tabs and read
// the durable row again so a stale retry cannot send a second copy.
export async function retryOwnedWorkspaceSend(row: OwnedWorkspaceOutboxRow, storage?: OutboxStorage) {
  const retry = () => {
    const saved = current(row, storage);
    if (saved?.state !== "unavailable" || saved.cancelRequested) return;
    const { actorCode, accountOrigin, sourceId, agentId, threadId, directoryKey, text } = saved;
    if (!queueOwnedWorkspaceSend({ actorCode, accountOrigin, sourceId, agentId, threadId, directoryKey, text,
      clientId: crypto.randomUUID(), createdAt: new Date().toISOString() }, storage)) return false;
    try {
      (storage ?? localStorage).setItem(keyFor(saved), retried);
      if (!storage) window.dispatchEvent(new Event(ownedOutboxChanged));
      return true;
    } catch {
      // The replacement is already queued. Prefer retiring the failed row
      // to offering another send if the browser cannot store the marker.
      return update(saved, storage, true);
    }
  };
  try {
    return globalThis.navigator?.locks ? await navigator.locks.request(keyFor(row), retry) : retry();
  } catch { return false; }
}

export function requestOwnedWorkspaceCancel(row: OwnedWorkspaceSend, storage?: OutboxStorage) {
  const saved = current(row, storage);
  return Boolean(saved && ["local", "queued"].includes(saved.state) &&
    update({ ...saved, cancelRequested: true }, storage));
}

export function clearOwnedWorkspaceRow(row: OwnedWorkspaceOutboxRow, storage?: OutboxStorage) {
  const saved = current(row, storage);
  if (saved && (saved.state === "delivered" || saved.state === "unavailable" || saved.state === "unknown")) return update(saved, storage, true);
  return false;
}

export function ownedWorkspaceMessageConfirmsSend(row: OwnedWorkspaceOutboxRow,
  message: { id: string; role: string; outgoingClientId?: string }) {
  return message.role === "user" && (message.outgoingClientId === row.clientId ||
    row.state === "delivered" && message.id === row.messageId);
}

export function reconcileOwnedWorkspaceRow(row: OwnedWorkspaceOutboxRow,
  message: { id: string; role: string; outgoingClientId?: string }, storage?: OutboxStorage) {
  const saved = current(row, storage);
  return Boolean(saved && ownedWorkspaceMessageConfirmsSend(saved, message) && update(saved, storage, true));
}

export async function flushOwnedWorkspaceSends(actorCode: string, transport: OwnedWorkspaceSendTransport,
  signal: AbortSignal, storage?: OutboxStorage, origin?: string) {
  for (const row of listOwnedWorkspaceSends(actorCode, storage, origin)) {
    if (signal.aborted) return;
    const saved = current(row, storage);
    if (!saved || saved.state === "delivered" || saved.state === "unavailable" || saved.state === "canceled") continue;
    const age = Date.now() - Date.parse(saved.createdAt);
    const canEnqueue = saved.state === "local" && age >= 0 && age < localSendLifetime;
    const action = saved.cancelRequested ? "cancel" : canEnqueue ? "enqueue" : "status";
    if (action === "enqueue" && !saved.attempted && !update({ ...saved, attempted: true }, storage)) continue;
    let next: OwnedWorkspaceSendResult;
    try {
      next = await transport[action](saved, signal);
    } catch (error) {
      if (signal.aborted) return;
      const failure = typeof error === "object" && error ? error as { status?: number; code?: string } : undefined;
      if (failure?.code === "friend_login_changed") continue;
      if (action === "status" && failure?.status === 404) next = { state: "unknown" };
      else if (action === "enqueue" && [400, 403, 404, 409, 413].includes(failure?.status ?? 0)) {
        next = { state: saved.attempted ? "unknown" : "unavailable" };
      } else continue;
    }
    if (signal.aborted) return;
    const latest = current(saved, storage);
    if (!latest || latest.state === "delivered" || latest.state === "unavailable" || latest.state === "canceled") continue;
    // A different tab may have just learned that the source already claimed this message.
    if (latest.state === "delivering" && next.state === "queued") continue;
    const preserveCancel = action !== "cancel" && (next.state === "queued" || next.state === "unknown");
    const updated = { ...latest, ...next, cancelRequested: preserveCancel ? latest.cancelRequested : undefined };
    if (next.state === "canceled") update(updated, storage, true);
    else if (latest.state !== next.state || latest.cancelRequested !== updated.cancelRequested ||
      (next.state === "queued" || next.state === "delivering") && (!("sourceOnline" in latest) || latest.sourceOnline !== next.sourceOnline)) {
      update(updated, storage);
    }
  }
}
