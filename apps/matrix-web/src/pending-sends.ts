export type PendingScope = { friendsOrigin: string; home: string; mxid: string; device: string };

export type StoredPendingSend = {
  room: string;
  draftId: string;
  text: string;
  replyTo?: string;
  retryable: boolean;
  error?: string;
  errorKind?: string;
};

const prefix = 'agentroom-matrix-web-pending-v1:';
const draftPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const roomPattern = /^![^\s\u0000-\u001f\u007f]{1,254}$/;
const eventPattern = /^\$[^\s\u0000-\u001f\u007f]{1,254}$/;
const errorPattern = /^[A-Za-z0-9_.-]{1,100}$/;
const maximumEntries = 30;
const maximumStoredLength = 400_000;

export function pendingStorageKey(scope: PendingScope) {
  return prefix + encodeURIComponent(JSON.stringify([scope.friendsOrigin, scope.home, scope.mxid, scope.device]));
}

export function parsePendingSends(raw: string | null): StoredPendingSend[] {
  if (!raw || raw.length > maximumStoredLength) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const pending: StoredPendingSend[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object' || Array.isArray(item) || pending.length >= maximumEntries) continue;
      const value = item as Record<string, unknown>;
      if (typeof value.room !== 'string' || !roomPattern.test(value.room) || typeof value.draftId !== 'string' ||
          !draftPattern.test(value.draftId) || typeof value.text !== 'string' || !value.text.trim() || value.text.length > 10_000 ||
          value.replyTo !== undefined && (typeof value.replyTo !== 'string' || !eventPattern.test(value.replyTo)) ||
          value.error !== undefined && (typeof value.error !== 'string' || !value.error || value.error.length > 500) ||
          value.errorKind !== undefined && (typeof value.errorKind !== 'string' || !errorPattern.test(value.errorKind))) continue;
      if (seen.has(value.room)) continue;
      seen.add(value.room);
      pending.push({ room: value.room, draftId: value.draftId, text: value.text, retryable: value.retryable !== false,
        ...(value.replyTo !== undefined && { replyTo: value.replyTo }),
        ...(value.error !== undefined && { error: value.error }),
        ...(value.errorKind !== undefined && { errorKind: value.errorKind }) });
    }
    return pending;
  } catch { return []; }
}

export function readPendingSends(storage: Pick<Storage, 'getItem'>, scope: PendingScope) {
  try { return parsePendingSends(storage.getItem(pendingStorageKey(scope))); } catch { return []; }
}

export function writePendingSends(storage: Pick<Storage, 'setItem' | 'removeItem'>, scope: PendingScope, pending: readonly StoredPendingSend[]) {
  const key = pendingStorageKey(scope);
  try {
    if (!pending.length) { storage.removeItem(key); return true; }
    // Never write a record that readPendingSends will reject as too large.
    // Drop the oldest entries until the complete serialized value fits.
    const entries = pending.slice(0, maximumEntries);
    let serialized = JSON.stringify(entries);
    while (entries.length && serialized.length > maximumStoredLength) {
      entries.shift();
      serialized = JSON.stringify(entries);
    }
    if (!entries.length) storage.removeItem(key);
    else storage.setItem(key, serialized);
    return true;
  } catch { return false; }
}
