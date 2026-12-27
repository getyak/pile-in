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
const orderPrefix = "agentroom.owned-outbox-order.";
const validDirectoryKey = (key: unknown) => typeof key === "string" && /^[a-f0-9]{64}$/.test(key);
export const ownedOutboxChanged = "agentroom:owned-workspace-outbox";
const prefixFor = (actorCode: string, origin?: string, targeted = false) =>
  (targeted ? directoryPrefix : storagePrefix) + encodeURIComponent(JSON.stringify([origin ?? "", actorCode])) + ".";
const orderKey = (actorCode: string, origin?: string) =>
  orderPrefix + encodeURIComponent(JSON.stringify([origin ?? "", actorCode]));
const keyFor = (row: Pick<OwnedWorkspaceSend, "actorCode" | "accountOrigin" | "clientId" | "directoryKey">) =>
  prefixFor(row.actorCode, row.accountOrigin, row.directoryKey !== undefined) + row.clientId;
const localSendLifetime = 6 * 24 * 60 * 60 * 1000;

type OutboxOrder = { last: number; ids: Record<string, number> };
function readOrder(storage: OutboxStorage, actorCode: string, origin?: string): OutboxOrder {
  try {
    const value: unknown = JSON.parse(storage.getItem(orderKey(actorCode, origin)) ?? "null");
    if (value && typeof value === "object" && !Array.isArray(value)) {
      const parsed = value as Partial<OutboxOrder>;
      const ids: Record<string, number> = {};
      if (parsed.ids && typeof parsed.ids === "object") {
        for (const [id, seq] of Object.entries(parsed.ids)) {
          if (Number.isSafeInteger(seq) && (seq as number) > 0) ids[id] = seq as number;
        }
      }
      const last = Number.isSafeInteger(parsed.last) && (parsed.last as number) > 0 ? parsed.last as number : 0;
      return { last: Math.max(last, ...Object.values(ids), 0), ids };
    }
  } catch { /* Rebuild order from timestamps if the sidecar is damaged. */ }
  return { last: 0, ids: {} };
}

function writeOrder(storage: OutboxStorage, actorCode: string, origin: string | undefined, order: OutboxOrder) {
  try { storage.setItem(orderKey(actorCode, origin), JSON.stringify(order)); return true; }
  catch { return false; }
}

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
    const order = readOrder(stored, actorCode, origin);
    const sequence = (row: OwnedWorkspaceOutboxRow) => order.ids[row.clientId] ?? 0;
    return rows.sort((a, b) => sequence(a) - sequence(b) ||
      a.createdAt.localeCompare(b.createdAt) || a.clientId.localeCompare(b.clientId));
  } catch { return []; }
}

function update(row: OwnedWorkspaceOutboxRow, storage: OutboxStorage | undefined, remove = false) {
  try {
    const stored = storage ?? localStorage;
    if (remove) stored.removeItem(keyFor(row));
    else stored.setItem(keyFor(row), JSON.stringify(row));
    if (!storage) window.dispatchEvent(new CustomEvent(ownedOutboxChanged, {
      detail: { submitted: !remove && row.state === "local" && !row.attempted },
    }));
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
  if (current(send, storage) !== undefined) return false;
  const stored = storage ?? localStorage;
  // The durable row is written first; the ordering sidecar lands after it so
  // older readers scanning the directory prefix never mistake metadata for a send.
  if (!update({ ...send, state: "local" }, storage)) return false;
  try {
    const order = readOrder(stored, send.actorCode, send.accountOrigin);
    const sequence = order.last + 1;
    order.last = sequence;
    order.ids[send.clientId] = sequence;
    if (!writeOrder(stored, send.actorCode, send.accountOrigin, order)) {
      const saved = current(send, storage);
      if (saved) update(saved, storage, true);
      return false;
    }
    return true;
  } catch { return false; }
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

function conversationKey(row: OwnedWorkspaceSend) {
  return JSON.stringify([row.sourceId, row.agentId, row.threadId]);
}

export async function flushOwnedWorkspaceSends(actorCode: string, transport: OwnedWorkspaceSendTransport,
  signal: AbortSignal, storage?: OutboxStorage, origin?: string) {
  const rows = listOwnedWorkspaceSends(actorCode, storage, origin);
  if (!rows.length) return;
  const groups = new Map<string, OwnedWorkspaceOutboxRow[]>();
  for (const row of rows) {
    const key = conversationKey(row);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  const halt = { stopped: false };
  const chain = async (group: OwnedWorkspaceOutboxRow[]) => {
    for (const row of group) {
      if (signal.aborted || halt.stopped) return;
      const saved = current(row, storage);
      if (!saved || saved.state === "delivered" || saved.state === "unavailable" || saved.state === "canceled") continue;
      const age = Date.now() - Date.parse(saved.createdAt);
      const canEnqueue = saved.state === "local" && age < localSendLifetime;
      const action = saved.cancelRequested ? "cancel" : canEnqueue ? "enqueue" : "status";
      if (action === "enqueue" && !saved.attempted && !update({ ...saved, attempted: true }, storage)) return;
      let next: OwnedWorkspaceSendResult | undefined;
      let transient = false;
      try {
        next = await transport[action](saved, signal);
      } catch (error) {
        if (signal.aborted) return;
        const failure = typeof error === "object" && error ? error as { status?: number; code?: string } : undefined;
        if (failure?.code === "friend_login_changed") { halt.stopped = true; return; }
        if (action === "status" && failure?.status === 404) next = { state: "unknown" };
        else if (action === "enqueue" && [400, 403, 404, 409, 413].includes(failure?.status ?? 0)) {
          next = { state: saved.attempted ? "unknown" : "unavailable" };
        } else transient = true;
      }
      if (signal.aborted || halt.stopped) return;
      if (!next) {
        if (transient) return;
        continue;
      }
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
      // A message whose outcome is unknown stays at the head of its
      // conversation: a later message must not overtake it until reconciled.
      if (next.state === "unknown") return;
    }
  };
  const tasks = [...groups.entries()].map(([key, group]) => {
    const run = () => chain(group);
    const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
    return locks
      ? locks.request("owned-outbox:" + encodeURIComponent(JSON.stringify([origin ?? "", actorCode, key])), run).catch(() => {})
      : run();
  });
  await Promise.allSettled(tasks);
}

// A flush takes a snapshot before the first network call. Remember submissions
// arriving during that call, but never spin on our own status/attempt writes.
export function ownedSendPump(flush: () => Promise<void>, signal: AbortSignal) {
  let active: Promise<void> | undefined;
  let submitted = false;
  return (newInput = false) => {
    if (signal.aborted) return;
    if (active) {
      submitted ||= newInput;
      return active;
    }
    // Allow the queue writer to commit the ordering sidecar first.
    active = Promise.resolve().then(async () => {
      try {
        do {
          submitted = false;
          if (!signal.aborted) await flush();
        } while (submitted && !signal.aborted);
      } finally { active = undefined; }
    });
    return active;
  };
}
