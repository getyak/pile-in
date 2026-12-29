import { digest } from './store.mjs';

const now = () => Date.now();
const isRecord = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const clone = value => JSON.parse(JSON.stringify(value));

export const localFirstKinds = new Set(['preference', 'pin-swap', 'read', 'read-position']);
export const cacheKinds = new Set(['bootstrap', 'contacts']);

const cacheableStateFields = [
  'currentDevice', 'devicePeers', 'cardSentRequests', 'cardOwnedShares', 'cloudAgents', 'cardContactShares',
  'cardAccessApprovals', 'enabled', 'profile', 'relationships', 'invitation', 'origin', 'revision', 'rooms',
  'auth', 'emailDiscovery', 'profileAgents', 'localProfileAgents', 'otherProfileAgents', 'managedMatrix',
  'matrixWebOrigin', 'matrixWelcome', 'officialFeedback', 'feedbackAt', 'feedbackPreview', 'communityRoomId',
  'communityUserId', 'sessionExpired', 'profileNameEditing', 'messageReactions', 'messageReplies',
  'messageReceiptVersion', 'friendMediaVersion', 'deviceMediaVersion', 'readPositions', 'conversationReads',
  'conversationReadHeads', 'mobileSourceRetirement', 'directImageWrites', 'friendInbox', 'conversationPreferences',
  'agentDirectoryPins', 'dialogList', 'conversationMute', 'conversationDrafts', 'conversationDraftContext', 'conversationDraftPreviews',
  'conversationPreferenceSources', 'receivedConversations', 'receivedAgentResume', 'receivedAgentExcerpt',
  'boundSessionRevocation', 'ownedAgentThreads', 'desktopDirectory', 'localOwnedWorkspaceId', 'localHistorySync',
  'accountIMProtocol', 'localAccountIM', 'accountSyncFailed', 'requestActors', 'friendJoinActor', 'socialProfile',
  'socialContacts', 'contactPreferences', 'contactLabelOverrides', 'contactLabelsSet', 'serviceId',
];
const sensitiveKey = /^(token|sessionToken|accessToken|refreshToken|cookie|secret|password|credentialRef|authorization)$/i;

function sanitizeValue(value) {
  if (Array.isArray(value)) return value.map(sanitizeValue);
  if (!isRecord(value)) return value;
  const result = {};
  for (const [key, item] of Object.entries(value)) {
    if (sensitiveKey.test(key)) continue;
    result[key] = sanitizeValue(item);
  }
  return result;
}

export function accountScope(origin, actorCode) {
  return 'acct_' + digest(JSON.stringify([origin, actorCode]));
}

export function sanitizeFriendsState(state, origin, actorCode) {
  if (!isRecord(state) || typeof state.enabled !== 'boolean' || !Array.isArray(state.relationships)) {
    throw new TypeError('Invalid friends state');
  }
  if (isRecord(state.profile) && state.profile.code !== actorCode) throw new Error('account_mismatch');
  if (state.origin && state.origin !== origin) throw new Error('account_origin_mismatch');
  const cached = {};
  for (const field of cacheableStateFields) {
    if (Object.hasOwn(state, field) && state[field] !== undefined) cached[field] = sanitizeValue(state[field]);
  }
  if (isRecord(state.profile)) cached.profile = { ...cached.profile, code: actorCode };
  cached.origin = origin;
  const encoded = JSON.stringify(cached);
  if (encoded.length > 8_000_000) throw new Error('state_too_large');
  return JSON.parse(encoded);
}

function validIntentId(value) {
  return typeof value === 'string' && value.length >= 8 && value.length <= 160 && /^[A-Za-z0-9_.:-]+$/.test(value);
}

function readIntent(row) {
  return row && { id: row.id, seq: row.seq, kind: row.kind, targetKey: row.target_key,
    payload: JSON.parse(row.payload), state: row.state, error: row.error || undefined,
    createdAt: row.created_at, updatedAt: row.updated_at };
}

function preferenceRecord(map, key) {
  return map.get(key) || { key, version: 0, pinned: false, archived: false };
}

export function applyLocalOverlay(snapshot, intents) {
  const preferences = new Map((snapshot?.conversationPreferences || []).map(item => [item.key, { ...item }]));
  const dialogList = Array.isArray(snapshot?.dialogList) ? snapshot.dialogList.map(item => ({ ...item })) : undefined;
  const reads = new Map((snapshot?.conversationReads || []).map(item => [item.key, { ...item }]));
  const readHeads = new Map((snapshot?.conversationReadHeads || []).map(item => [item.key, { ...item }]));
  const friendInbox = snapshot?.friendInbox && isRecord(snapshot.friendInbox)
    ? { direct: (Array.isArray(snapshot.friendInbox.direct) ? snapshot.friendInbox.direct : []).map(row => ({ ...row })),
        groupUnread: Array.isArray(snapshot.friendInbox.groupUnread) ? [...snapshot.friendInbox.groupUnread] : [] }
    : undefined;
  const clearInboxUnread = key => {
    if (!friendInbox) return;
    if (key.startsWith('direct/')) {
      const code = key.slice('direct/'.length);
      for (const row of friendInbox.direct) if (row.code === code) row.unread = false;
    } else if (key.startsWith('group/')) {
      const id = key.slice('group/'.length);
      friendInbox.groupUnread = friendInbox.groupUnread.filter(item => item !== id);
    }
  };
  const clearsToHead = (key, messageId) =>
    typeof messageId === 'string' && readHeads.get(key)?.messageId === messageId;
  let nextPinOrder = dialogList?.reduce((max, item) => Math.max(max, item.pinOrder || 0), 0) ?? 0;
  const dialogFor = key => {
    if (!dialogList) return undefined;
    let row = dialogList.find(item => item.key === key);
    if (!row) {
      row = { key, activityAt: 0, hasDraft: false };
      dialogList.push(row);
    }
    return row;
  };
  for (const intent of intents) {
    if (intent.state === 'dropped') continue;
    const payload = intent.payload || {};
    if (intent.kind === 'preference') {
      const field = payload.field;
      if (!['pinned', 'archived', 'muted'].includes(field) || typeof payload.value !== 'boolean') continue;
      const current = preferenceRecord(preferences, intent.targetKey);
      const next = { ...current, [field]: payload.value, version: (current.version || 0) + 1 };
      preferences.set(intent.targetKey, next);
      if (field === 'pinned' && dialogList) {
        const row = dialogFor(intent.targetKey);
        if (payload.value && !row.pinOrder) row.pinOrder = ++nextPinOrder;
        if (!payload.value) delete row.pinOrder;
      }
    } else if (intent.kind === 'pin-swap') {
      const other = typeof payload.other === 'string' && payload.other ? payload.other : undefined;
      if (!other || !dialogList) continue;
      const left = dialogFor(intent.targetKey), right = dialogFor(other);
      const order = left.pinOrder ?? ++nextPinOrder;
      left.pinOrder = right.pinOrder ?? ++nextPinOrder;
      right.pinOrder = order;
    } else if (intent.kind === 'read') {
      const operation = payload.operation;
      const current = reads.get(intent.targetKey) || { key: intent.targetKey, version: 0, manualUnread: false };
      if (operation === 'mark-read' || operation === 'observe') {
        if (operation === 'observe' && current.manualUnread) continue;
        const sequence = Number.isSafeInteger(payload.sequence) ? Math.max(0, payload.sequence) : undefined;
        if (operation === 'observe' && sequence !== undefined && sequence <= (current.sequence ?? 0)) continue;
        reads.set(intent.targetKey, { ...current, ...(sequence !== undefined ? { sequence: Math.max(sequence, current.sequence ?? 0) } : {}),
          manualUnread: false, version: (current.version || 0) + 1 });
      } else if (operation === 'mark-unread') {
        reads.set(intent.targetKey, { ...current, manualUnread: true, version: (current.version || 0) + 1 });
      } else if (operation === 'open') {
        reads.set(intent.targetKey, { ...current, manualUnread: false, version: (current.version || 0) + 1 });
      }
      if (operation === 'mark-read' && clearsToHead(intent.targetKey, payload.messageId)) clearInboxUnread(intent.targetKey);
    } else if (intent.kind === 'read-position') {
      if (clearsToHead(intent.targetKey, payload.messageId)) clearInboxUnread(intent.targetKey);
    }
  }
  return {
    preferences: [...preferences.values()],
    ...(dialogList ? { dialogList } : {}),
    reads: [...reads.values()],
    readHeads: [...readHeads.values()],
    ...(friendInbox ? { friendInbox } : {}),
  };
}

export class LocalFirstStore {
  constructor(store) {
    this.store = store;
    this.db = store.db;
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS lf_accounts(scope TEXT PRIMARY KEY, origin TEXT NOT NULL, actor_code TEXT NOT NULL,
        service_id TEXT, revision INTEGER, body TEXT NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS lf_ui(scope TEXT PRIMARY KEY, body TEXT NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS lf_intents(scope TEXT NOT NULL, id TEXT NOT NULL, seq INTEGER NOT NULL,
        kind TEXT NOT NULL, target_key TEXT NOT NULL, payload TEXT NOT NULL, state TEXT NOT NULL,
        error TEXT, claimed_by TEXT, claimed_until INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
        PRIMARY KEY(scope,id));
      CREATE INDEX IF NOT EXISTS lf_intents_order ON lf_intents(scope,seq);
      CREATE TABLE IF NOT EXISTS lf_drafts(scope TEXT NOT NULL, key TEXT NOT NULL, body TEXT NOT NULL,
        updated_at INTEGER NOT NULL, PRIMARY KEY(scope,key));
      CREATE TABLE IF NOT EXISTS lf_cache(scope TEXT NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL,
        updated_at INTEGER NOT NULL, PRIMARY KEY(scope,kind));
      CREATE TABLE IF NOT EXISTS lf_conversations(scope TEXT NOT NULL, key TEXT NOT NULL, body TEXT NOT NULL,
        updated_at INTEGER NOT NULL, PRIMARY KEY(scope,key));
    `);
  }

  activeAccount(friends) {
    const session = friends?.session;
    const actorCode = session?.profileCode;
    const origin = friends?.origin || session?.url;
    if (!actorCode || typeof actorCode !== 'string' || !origin || typeof origin !== 'string') return null;
    return { origin, actorCode, scope: accountScope(origin, actorCode) };
  }

  saveSnapshot({ origin, actorCode, state, serviceId, revision }) {
    if (typeof origin !== 'string' || !origin || typeof actorCode !== 'string' || !actorCode) throw new Error('account_required');
    const cached = sanitizeFriendsState(state, origin, actorCode);
    const scope = accountScope(origin, actorCode);
    const incomingRevision = Number.isSafeInteger(revision) ? revision : (Number.isSafeInteger(cached.revision) ? cached.revision : 0);
    const incomingService = typeof serviceId === 'string' ? serviceId : (typeof cached.serviceId === 'string' ? cached.serviceId : null);
    return this.store.transaction(() => {
      const previous = this.db.prepare('SELECT service_id, revision FROM lf_accounts WHERE scope=?').get(scope);
      if (previous) {
        const sameService = !incomingService || !previous.service_id || incomingService === previous.service_id;
        if (sameService && Number.isSafeInteger(previous.revision) && incomingRevision < previous.revision) {
          return { stale: true, revision: previous.revision };
        }
      }
      const at = now();
      this.db.prepare(`INSERT INTO lf_accounts(scope,origin,actor_code,service_id,revision,body,updated_at)
        VALUES(?,?,?,?,?,?,?) ON CONFLICT(scope) DO UPDATE SET origin=excluded.origin,actor_code=excluded.actor_code,
        service_id=excluded.service_id,revision=excluded.revision,body=excluded.body,updated_at=excluded.updated_at`)
        .run(scope, origin, actorCode, incomingService, incomingRevision, JSON.stringify(cached), at);
      return { stale: false, revision: incomingRevision, updatedAt: at };
    });
  }

  readAccount(scope) {
    const row = this.db.prepare('SELECT * FROM lf_accounts WHERE scope=?').get(scope);
    if (!row) return null;
    let state;
    try { state = JSON.parse(row.body); }
    catch {
      this.db.prepare('DELETE FROM lf_accounts WHERE scope=?').run(scope);
      return null;
    }
    if (!isRecord(state) || !Array.isArray(state.relationships)) {
      this.db.prepare('DELETE FROM lf_accounts WHERE scope=?').run(scope);
      return null;
    }
    const intents = this.listIntents(scope);
    const overlay = applyLocalOverlay(state, intents);
    const ui = this.readUi(scope);
    const drafts = Object.fromEntries(this.db.prepare('SELECT key,body FROM lf_drafts WHERE scope=?').all(scope)
      .flatMap(item => { try { return [[item.key, JSON.parse(item.body)]]; } catch { return []; } }));
    return { scope, origin: row.origin, actorCode: row.actor_code, serviceId: row.service_id,
      revision: row.revision, updatedAt: row.updated_at, state, overlay, ui, intents, drafts };
  }

  listIntents(scope) {
    return this.db.prepare('SELECT * FROM lf_intents WHERE scope=? ORDER BY seq').all(scope).map(readIntent);
  }

  enqueueIntent(scope, input) {
    const { id, kind, targetKey, payload } = input;
    if (!validIntentId(id)) throw new Error('invalid_intent_id');
    if (!localFirstKinds.has(kind)) throw new Error('invalid_intent_kind');
    if (typeof targetKey !== 'string' || !targetKey || targetKey.length > 500) throw new Error('invalid_target');
    if (!isRecord(payload)) throw new Error('invalid_payload');
    if (kind === 'preference' && (!['pinned', 'archived', 'muted'].includes(payload.field) || typeof payload.value !== 'boolean')) throw new Error('invalid_payload');
    if (kind === 'pin-swap' && (typeof payload.other !== 'string' || !payload.other || payload.other.length > 500)) throw new Error('invalid_payload');
    if (kind === 'read' && !['mark-read', 'mark-unread', 'open', 'observe'].includes(payload.operation)) throw new Error('invalid_payload');
    if (kind === 'read-position' && (typeof payload.messageId !== 'string' || !payload.messageId || payload.messageId.length > 300 ||
        (payload.code !== undefined && (typeof payload.code !== 'string' || !payload.code)) ||
        (payload.groupId !== undefined && (typeof payload.groupId !== 'string' || !payload.groupId)) ||
        (payload.code === undefined) === (payload.groupId === undefined))) throw new Error('invalid_payload');
    return this.store.transaction(() => {
      const existing = this.db.prepare('SELECT * FROM lf_intents WHERE scope=? AND id=?').get(scope, id);
      if (existing) return readIntent(existing);
      if (kind === 'preference') {
        this.db.prepare(`DELETE FROM lf_intents WHERE scope=? AND kind='preference' AND target_key=?
          AND json_extract(payload,'$.field')=?`).run(scope, targetKey, payload.field);
      } else if (kind === 'pin-swap') {
        // Pending swaps compose in queue order; keep every pending step so
        // successive offline moves replay against the server's fresh positions.
        // Only stale failed swaps touching these keys are replaced by a new action.
        const rows = this.db.prepare("SELECT id,target_key,payload,state FROM lf_intents WHERE scope=? AND kind='pin-swap'").all(scope);
        for (const row of rows) {
          if (row.state === 'pending') continue;
          const previous = JSON.parse(row.payload);
          if ((row.id !== id) && ((row.target_key === targetKey && previous.other === payload.other) ||
              (row.target_key === payload.other && previous.other === targetKey) ||
              [row.target_key, previous.other].includes(targetKey) || [row.target_key, previous.other].includes(payload.other))) {
            this.db.prepare('DELETE FROM lf_intents WHERE scope=? AND id=?').run(scope, row.id);
          }
        }
      } else if (kind === 'read-position') {
        this.db.prepare("DELETE FROM lf_intents WHERE scope=? AND kind='read-position' AND target_key=? AND state='pending'")
          .run(scope, targetKey);
      } else if (kind === 'read') {
        const pending = this.db.prepare("SELECT id,payload,state FROM lf_intents WHERE scope=? AND kind='read' AND target_key=? ORDER BY seq").all(scope, targetKey);
        if (payload.operation === 'observe' && pending.some(row => JSON.parse(row.payload).operation === 'mark-unread')) {
          return { ignored: true, reason: 'manual_unread' };
        }
        if (payload.operation === 'mark-read' || payload.operation === 'mark-unread' || payload.operation === 'open') {
          for (const row of pending) this.db.prepare('DELETE FROM lf_intents WHERE scope=? AND id=?').run(scope, row.id);
        } else if (payload.operation === 'observe') {
          for (const row of pending) {
            if (JSON.parse(row.payload).operation === 'observe') this.db.prepare('DELETE FROM lf_intents WHERE scope=? AND id=?').run(scope, row.id);
          }
        }
      }
      const next = this.db.prepare('SELECT coalesce(max(seq),0)+1 AS seq FROM lf_intents WHERE scope=?').get(scope).seq;
      const at = now();
      this.db.prepare(`INSERT INTO lf_intents(scope,id,seq,kind,target_key,payload,state,created_at,updated_at)
        VALUES(?,?,?,?,?,?,'pending',?,?)`).run(scope, id, next, kind, targetKey, JSON.stringify(payload), at, at);
      return readIntent(this.db.prepare('SELECT * FROM lf_intents WHERE scope=? AND id=?').get(scope, id));
    });
  }

  claimNext(scope, owner, leaseMs = 15_000) {
    if (typeof owner !== 'string' || !owner || owner.length > 160) throw new Error('invalid_owner');
    const lease = Math.max(1_000, Math.min(120_000, Number.isFinite(leaseMs) ? leaseMs : 15_000));
    return this.store.transaction(() => {
      const at = now();
      // Only the oldest pending intent is claimable. Skipping a leased head would
      // let a later intent (for example a chained pin move) replay out of order.
      const row = this.db.prepare("SELECT * FROM lf_intents WHERE scope=? AND state='pending' ORDER BY seq LIMIT 1").get(scope);
      if (!row) return null;
      if (row.claimed_until != null && row.claimed_until >= at && row.claimed_by !== owner) return null;
      this.db.prepare('UPDATE lf_intents SET claimed_by=?, claimed_until=?, updated_at=? WHERE scope=? AND id=?')
        .run(owner, at + lease, at, scope, row.id);
      return readIntent(this.db.prepare('SELECT * FROM lf_intents WHERE scope=? AND id=?').get(scope, row.id));
    });
  }

  resolveIntent(scope, id, { state = 'done', error } = {}) {
    if (!['done', 'error', 'dropped'].includes(state)) throw new Error('invalid_resolution');
    if (!validIntentId(id)) throw new Error('invalid_intent_id');
    return this.store.transaction(() => {
      if (state === 'done') {
        this.db.prepare('DELETE FROM lf_intents WHERE scope=? AND id=?').run(scope, id);
      } else {
        this.db.prepare('UPDATE lf_intents SET state=?, error=?, claimed_by=NULL, claimed_until=NULL, updated_at=? WHERE scope=? AND id=?')
          .run(state, error ? String(error).slice(0, 500) : null, now(), scope, id);
      }
      return this.readAccount(scope);
    });
  }

  requeueIntent(scope, id) {
    if (!validIntentId(id)) throw new Error('invalid_intent_id');
    this.store.transaction(() => {
      this.db.prepare("UPDATE lf_intents SET state='pending', error=NULL, claimed_by=NULL, claimed_until=NULL, updated_at=? WHERE scope=? AND id=?")
        .run(now(), scope, id);
    });
    return this.readAccount(scope);
  }

  readUi(scope) {
    const row = this.db.prepare('SELECT body,updated_at FROM lf_ui WHERE scope=?').get(scope);
    if (!row) return null;
    try { return { ...JSON.parse(row.body), updatedAt: row.updated_at }; }
    catch { this.db.prepare('DELETE FROM lf_ui WHERE scope=?').run(scope); return null; }
  }

  saveUi(scope, ui) {
    if (!isRecord(ui)) throw new Error('invalid_ui_state');
    const encoded = JSON.stringify(ui);
    if (encoded.length > 64_000) throw new Error('ui_state_too_large');
    const at = now();
    this.db.prepare(`INSERT INTO lf_ui(scope,body,updated_at) VALUES(?,?,?)
      ON CONFLICT(scope) DO UPDATE SET body=excluded.body,updated_at=excluded.updated_at`).run(scope, encoded, at);
    return { ...ui, updatedAt: at };
  }

  saveDraft(scope, key, draft) {
    if (typeof key !== 'string' || !key || key.length > 500) throw new Error('invalid_draft_key');
    if (draft == null || (isRecord(draft) && typeof draft.text === 'string' && !draft.text)) {
      this.db.prepare('DELETE FROM lf_drafts WHERE scope=? AND key=?').run(scope, key);
      return null;
    }
    if (!isRecord(draft) || typeof draft.text !== 'string' || draft.text.length > 30_000) throw new Error('invalid_draft');
    const value = { text: draft.text, ...(Number.isFinite(draft.version) ? { version: draft.version } : {}),
      ...(typeof draft.replyTo === 'string' && draft.replyTo && { replyTo: draft.replyTo }),
      ...(typeof draft.targetAgentId === 'string' && draft.targetAgentId && { targetAgentId: draft.targetAgentId }),
      ...(typeof draft.editId === 'string' ? { editId: draft.editId } : {}), dirty: draft.dirty !== false };
    this.db.prepare(`INSERT INTO lf_drafts(scope,key,body,updated_at) VALUES(?,?,?,?)
      ON CONFLICT(scope,key) DO UPDATE SET body=excluded.body,updated_at=excluded.updated_at`)
      .run(scope, key, JSON.stringify(value), now());
    return value;
  }

  saveCache(kind, value) {
    if (!cacheKinds.has(kind)) throw new Error('invalid_cache_kind');
    let validated;
    if (kind === 'bootstrap') {
      if (!isRecord(value) || !Array.isArray(value.threads) ||
          !value.threads.every(item => isRecord(item) && typeof item.id === 'string')) throw new Error('invalid_bootstrap_cache');
      validated = sanitizeValue(value);
    } else {
      if (!isRecord(value) || !Array.isArray(value.contacts) ||
          !value.contacts.every(item => isRecord(item) && typeof item.id === 'string' && typeof item.name === 'string')) throw new Error('invalid_contacts_cache');
      validated = sanitizeValue(value);
    }
    const encoded = JSON.stringify(validated);
    if (encoded.length > 4_000_000) throw new Error('cache_too_large');
    this.db.prepare(`INSERT INTO lf_cache(scope,kind,body,updated_at) VALUES('device',?,?,?)
      ON CONFLICT(scope,kind) DO UPDATE SET body=excluded.body,updated_at=excluded.updated_at`).run(kind, encoded, now());
  }

  // Recent messages cached for offline reopening. This is rebuildable display
  // data, not authority: a fresh read or a revoked conversation replaces it.
  saveConversation(scope, key, value) {
    if (typeof key !== 'string' || !key || key.length > 500) throw new Error('invalid_conversation_key');
    if (!isRecord(value)) throw new Error('invalid_conversation_cache');
    const validated = sanitizeValue(value);
    const encoded = JSON.stringify(validated);
    if (encoded.length > 400_000) throw new Error('conversation_cache_too_large');
    const at = now();
    this.store.transaction(() => {
      this.db.prepare(`INSERT INTO lf_conversations(scope,key,body,updated_at) VALUES(?,?,?,?)
        ON CONFLICT(scope,key) DO UPDATE SET body=excluded.body,updated_at=excluded.updated_at`)
        .run(scope, key, encoded, at);
      const stale = this.db.prepare(`SELECT key FROM lf_conversations WHERE scope=?
        ORDER BY updated_at DESC, rowid DESC LIMIT -1 OFFSET 32`).all(scope);
      for (const row of stale) this.db.prepare('DELETE FROM lf_conversations WHERE scope=? AND key=?').run(scope, row.key);
    });
    return { key, value: validated, updatedAt: at };
  }

  readConversation(scope, key) {
    if (typeof key !== 'string' || !key || key.length > 500) throw new Error('invalid_conversation_key');
    const row = this.db.prepare('SELECT * FROM lf_conversations WHERE scope=? AND key=?').get(scope, key);
    if (!row) return null;
    let value;
    try { value = JSON.parse(row.body); }
    catch { this.db.prepare('DELETE FROM lf_conversations WHERE scope=? AND key=?').run(scope, key); return null; }
    if (!isRecord(value)) { this.db.prepare('DELETE FROM lf_conversations WHERE scope=? AND key=?').run(scope, key); return null; }
    return { key, value, updatedAt: row.updated_at };
  }

  clearConversation(scope, key) {
    if (typeof key !== 'string' || !key || key.length > 500) throw new Error('invalid_conversation_key');
    this.db.prepare('DELETE FROM lf_conversations WHERE scope=? AND key=?').run(scope, key);
    return { ok: true };
  }

  clearConversations(scope) {
    this.db.prepare('DELETE FROM lf_conversations WHERE scope=?').run(scope);
    return { ok: true };
  }

  readState(friends) {
    const active = this.activeAccount(friends);
    const account = active ? this.readAccount(active.scope) : null;
    const cache = {};
    for (const row of this.db.prepare("SELECT kind,body FROM lf_cache WHERE scope='device'").all()) {
      try { cache[row.kind] = JSON.parse(row.body); }
      catch { this.db.prepare("DELETE FROM lf_cache WHERE scope='device' AND kind=?").run(row.kind); }
    }
    return {
      ...(active ? { identity: { origin: active.origin, actorCode: active.actorCode } } : {}),
      account,
      device: { ui: this.readUi('device'), cache },
    };
  }
}
