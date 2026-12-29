import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { resolve } from 'node:path';
import vm from 'node:vm';
import { chatQueueKey, chatSendPrefix, readChatQueue, saveChatQueue } from '../apps/personal/src/chat-outbox.ts';

const repo = resolve(import.meta.dirname, '..');

function loadTs(relativePath, context, names) {
  const source = readFileSync(resolve(repo, relativePath), 'utf8');
  const stripped = stripTypeScriptTypes(source);
  const body = stripped.split('\n').filter(line => !/^\s*import\s/.test(line)).join('\n')
    .replace(/^export\s+/gm, '');
  vm.runInNewContext(`${body}\n;globalThis.__loaded = { ${names.join(', ')} };`, context, { filename: relativePath });
  return context.__loaded;
}

function memoryStorage() {
  const data = new Map();
  return {
    get length() { return data.size; },
    key: index => [...data.keys()][index] ?? null,
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, String(value)); },
    removeItem: key => { data.delete(key); },
  };
}

class StubRequestError extends Error {
  constructor(message, code, status) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

function loadLocalThreadOutbox() {
  const events = [];
  const store = memoryStorage();
  const savedDrafts = [];
  const context = {
    RequestError: StubRequestError,
    emptyDraft: () => ({ text: '', attachments: [], revision: 0 }),
    saveLocalDraft: async (...args) => { savedDrafts.push(args); return true; },
    localStorage: store,
    window: { dispatchEvent: event => { events.push(event); return true; } },
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
    navigator: {},
    console,
  };
  const mod = loadTs('apps/personal/src/local-thread-outbox.ts', context, [
    'localDraftPrefix', 'listLocalThreadSends', 'flushLocalThreadSends',
    'markLocalThreadSend', 'unmarkLocalThreadSend', 'readLocalThreadDraft',
  ]);
  return { ...mod, store, events, savedDrafts };
}

function writePending(mod, threadId, options = {}) {
  const { clientId = 'client-' + threadId, text = 'hello', at = '2026-01-01T00:00:00.000Z', revision = 1,
    draftText = '', outbox = true, accountDraft, attachments, workspaceFiles, artifactHandoff, steerRunId, ...extra } = options;
  const body = { clientId, text, ...(attachments !== undefined && { attachments }),
    ...(workspaceFiles !== undefined && { workspaceFiles }), ...(artifactHandoff !== undefined && { artifactHandoff }),
    ...(steerRunId !== undefined && { steerRunId }) };
  const draft = {
    text: draftText, attachments: [], revision,
    pending: { body, revision, outbox: outbox ? true : undefined, timeline: { at }, ...extra },
  };
  if (accountDraft) draft.pending.accountDraft = accountDraft;
  mod.store.setItem(mod.localDraftPrefix + threadId, JSON.stringify(draft));
}

const tick = () => new Promise(resolve => setImmediate(resolve));
const signal = () => new AbortController().signal;

test('local thread recovery auto-sends only new-version safe outbox entries', () => {
  const mod = loadLocalThreadOutbox();
  writePending(mod, 'thr_later', { at: '2026-01-01T00:00:02.000Z', text: 'later' });
  writePending(mod, 'thr_earlier', { at: '2026-01-01T00:00:01.000Z', text: 'earlier' });
  writePending(mod, 'thr_legacy', { outbox: false });
  writePending(mod, 'thr_create', { create: true });
  writePending(mod, 'thr_attach', { attachments: [{ name: 'a.txt', text: 'x' }] });
  writePending(mod, 'thr_wd', { workingDirectoryRejected: true });
  writePending(mod, 'thr_ws', { workspaceFiles: [{ path: 'a', revision: 1 }] });
  writePending(mod, 'thr_steer', { steerRunId: 'run-1' });
  mod.store.setItem(mod.localDraftPrefix + 'thr_damaged', '{not json');
  const pending = mod.listLocalThreadSends(mod.store);
  assert.deepEqual(JSON.parse(JSON.stringify(pending.map(item => item.threadId))), ['thr_earlier', 'thr_later']);
  assert.deepEqual(JSON.parse(JSON.stringify(pending.map(item => item.clientId))), ['client-thr_earlier', 'client-thr_later']);
});

test('local thread flush preserves stable IDs, clears sent drafts, and keeps a newer edit', async () => {
  const mod = loadLocalThreadOutbox();
  const receipt = { identity: '["https://friends.example.test","AR-1"]', actorCode: 'AR-1', key: 'direct/peer', version: 3, editId: 'e1' };
  writePending(mod, 'thr_clear', { clientId: 'c1', revision: 2, accountDraft: receipt });
  const calls = [];
  const cleared = await mod.flushLocalThreadSends(async (threadId, body) => {
    calls.push({ threadId, clientId: body.clientId, text: body.text });
  }, signal(), mod.store);
  assert.deepEqual(calls, [{ threadId: 'thr_clear', clientId: 'c1', text: 'hello' }]);
  assert.deepEqual(JSON.parse(JSON.stringify(cleared)), [receipt]);
  const clearedDraft = JSON.parse(mod.store.getItem(mod.localDraftPrefix + 'thr_clear'));
  assert.equal(clearedDraft.pending, undefined);
  assert.equal(clearedDraft.text, '');
  assert.equal(mod.events.at(-1).detail.ok, true);

  writePending(mod, 'thr_edit', { clientId: 'c2', revision: 2, text: 'first' });
  await mod.flushLocalThreadSends(async (threadId, body) => {
    const latest = JSON.parse(mod.store.getItem(mod.localDraftPrefix + threadId));
    mod.store.setItem(mod.localDraftPrefix + threadId, JSON.stringify({
      ...latest, text: 'typed while sending', revision: 3,
      pending: { ...latest.pending, body: body, revision: 2, outbox: true },
    }));
  }, signal(), mod.store);
  const edited = JSON.parse(mod.store.getItem(mod.localDraftPrefix + 'thr_edit'));
  assert.equal(edited.text, 'typed while sending');
  assert.equal(edited.pending, undefined);
});

test('local thread rejection restores the text once while auth and network failures stay queued', async () => {
  const mod = loadLocalThreadOutbox();
  writePending(mod, 'thr_reject', { clientId: 'r1', text: 'blocked', revision: 4 });
  let attempts = 0;
  await mod.flushLocalThreadSends(async () => {
    attempts++;
    throw new StubRequestError('没有权限', 'forbidden', 403);
  }, signal(), mod.store);
  const rejected = JSON.parse(mod.store.getItem(mod.localDraftPrefix + 'thr_reject'));
  assert.equal(rejected.pending, undefined);
  assert.equal(rejected.text, 'blocked');
  assert.equal(mod.events.at(-1).detail.ok, false);
  assert.equal(mod.events.at(-1).detail.error, '没有权限');
  await mod.flushLocalThreadSends(async () => { attempts++; }, signal(), mod.store);
  assert.equal(attempts, 1);

  writePending(mod, 'thr_auth', { clientId: 'a1', text: 'relogin' });
  await mod.flushLocalThreadSends(async () => {
    throw new StubRequestError('登录已变化', 'friend_login_changed', 401);
  }, signal(), mod.store);
  let auth = JSON.parse(mod.store.getItem(mod.localDraftPrefix + 'thr_auth'));
  assert.equal(auth.pending.body.clientId, 'a1');

  mod.store.removeItem(mod.localDraftPrefix + 'thr_auth');
  writePending(mod, 'thr_network', { clientId: 'n1', text: 'offline' });
  const sent = [];
  let networkFailed = false;
  await mod.flushLocalThreadSends(async (threadId, body) => {
    if (!networkFailed) { networkFailed = true; throw new TypeError('offline'); }
    sent.push({ threadId, clientId: body.clientId });
  }, signal(), mod.store);
  let network = JSON.parse(mod.store.getItem(mod.localDraftPrefix + 'thr_network'));
  assert.equal(network.pending.body.clientId, 'n1');
  await mod.flushLocalThreadSends(async (threadId, body) => {
    sent.push({ threadId, clientId: body.clientId });
  }, signal(), mod.store);
  assert.deepEqual(sent, [{ threadId: 'thr_network', clientId: 'n1' }]);
  network = JSON.parse(mod.store.getItem(mod.localDraftPrefix + 'thr_network'));
  assert.equal(network.pending, undefined);
});

test('an active local send is not duplicated by the background worker', async () => {
  const mod = loadLocalThreadOutbox();
  writePending(mod, 'thr_active', { clientId: 'active-1' });
  let calls = 0;
  mod.markLocalThreadSend('thr_active', 'active-1');
  await mod.flushLocalThreadSends(async () => { calls++; }, signal(), mod.store);
  assert.equal(calls, 0);
  mod.unmarkLocalThreadSend('thr_active', 'active-1');
  await mod.flushLocalThreadSends(async () => { calls++; }, signal(), mod.store);
  assert.equal(calls, 1);
});

function loadFriendOutbox({ origin, actorCode, state, action }) {
  const events = [];
  const calls = [];
  const store = memoryStorage();
  const context = {
    RequestError: StubRequestError,
    chatSendPrefix, chatQueueKey, readChatQueue, saveChatQueue,
    friendAction: async (name, body) => {
      calls.push({ action: name, body });
      return action(name, body);
    },
    confirmedFriendMessage: (reply, clientId, author) => {
      if (!reply?.message?.id || reply.message.from !== author) throw new Error('no delivery receipt');
      return { ...reply.message, outgoingClientId: clientId };
    },
    friendTextPayload: (text, version) => version === 1
      ? { content: { version: 1, parts: text ? [{ type: 'text', text }] : [] } } : { text },
    desktopBridge: () => undefined,
    window: { dispatchEvent: event => { events.push(event); return true; } },
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
    navigator: {},
    console,
  };
  const mod = loadTs('apps/personal/src/friend-outbox-recovery.ts', context, [
    'parseFriendOutboxScope', 'flushFriendOutbox', 'pendingFriendPreviews', 'friendOutboxEvent',
  ]);
  return { ...mod, events, calls, store, origin, actorCode, state };
}

const peerState = (origin, extra = {}) => ({
  origin, relationships: [{ state: 'accepted', person: { code: 'peer' } }],
  socialContacts: [], devicePeers: [], rooms: [{ id: 'room-1', membership: 'joined' }],
  messageReceiptVersion: 1, messageReplies: true, ...extra,
});
const scopeKey = (origin, actorCode, kind, id, handoff = null) => JSON.stringify([origin, actorCode, kind, id, handoff]);

test('friend outbox scopes require the origin and account; legacy or malformed scopes never send', () => {
  const origin = 'https://friends.example.test';
  const fixture = loadFriendOutbox({ origin, actorCode: 'AR-1', state: peerState(origin), action: () => ({}) });
  assert.deepEqual(JSON.parse(JSON.stringify(fixture.parseFriendOutboxScope(scopeKey(origin, 'AR-1', 'direct', 'peer')))),
    { origin, actorCode: 'AR-1', kind: 'direct', conversationId: 'peer', handoff: null });
  assert.equal(fixture.parseFriendOutboxScope(JSON.stringify(['AR-1', 'direct', 'peer', null])), undefined);
  assert.equal(fixture.parseFriendOutboxScope(JSON.stringify(['ftp://x', 'AR-1', 'direct', 'peer', null])), undefined);
  assert.equal(fixture.parseFriendOutboxScope(JSON.stringify([origin, 'AR-1', 'direct', 'peer', 7])), undefined);
});

test('friend outbox flushes only authorized matching conversations and removes confirmed sends', async () => {
  const origin = 'https://friends.example.test';
  const fixture = loadFriendOutbox({
    origin, actorCode: 'AR-1', state: peerState(origin),
    action: (name, body) => ({ message: { id: 'm-' + body.clientId, from: 'AR-1', text: body.text ?? '' },
      receipt: { version: 1, state: 'committed', clientId: body.clientId, messageId: 'm-' + body.clientId } }),
  });
  const send = (clientId, text) => [{ clientId, text, createdAt: '2026-01-01T00:00:00.000Z' }];
  const validDirect = scopeKey(origin, 'AR-1', 'direct', 'peer');
  const validGroup = scopeKey(origin, 'AR-1', 'group', 'room-1');
  const otherOrigin = scopeKey('https://other.example.test', 'AR-1', 'direct', 'peer');
  const otherActor = scopeKey(origin, 'AR-2', 'direct', 'peer');
  const legacy = JSON.stringify(['AR-1', 'direct', 'peer', null]);
  const blockedDirect = scopeKey(origin, 'AR-1', 'direct', 'blocked');
  const leftGroup = scopeKey(origin, 'AR-1', 'group', 'left-room');
  saveChatQueue(validDirect, send('c-direct', 'hello friend'), fixture.store);
  saveChatQueue(validGroup, send('c-group', 'hello group'), fixture.store);
  saveChatQueue(otherOrigin, send('c-origin', 'wrong origin'), fixture.store);
  saveChatQueue(otherActor, send('c-actor', 'wrong actor'), fixture.store);
  saveChatQueue(legacy, send('c-legacy', 'legacy'), fixture.store);
  saveChatQueue(blockedDirect, send('c-blocked', 'blocked'), fixture.store);
  saveChatQueue(leftGroup, send('c-left', 'left group'), fixture.store);
  await fixture.flushFriendOutbox({ origin, actorCode: 'AR-1', state: fixture.state, signal: signal(), storage: fixture.store });
  assert.deepEqual(fixture.calls.map(call => [call.action, call.body.clientId]), [
    ['send', 'c-direct'], ['group-send', 'c-group'],
  ]);
  assert.equal(fixture.calls[0].body.content.parts[0].text, 'hello friend');
  assert.deepEqual(readChatQueue(validDirect, fixture.store), []);
  assert.deepEqual(readChatQueue(validGroup, fixture.store), []);
  for (const untouched of [otherOrigin, otherActor, legacy, blockedDirect, leftGroup]) {
    assert.equal(readChatQueue(untouched, fixture.store).length, 1, untouched + ' must stay queued');
  }
});

test('a mounted conversation and incomplete attachments are left for foreground recovery', async () => {
  const origin = 'https://friends.example.test';
  const fixture = loadFriendOutbox({ origin, actorCode: 'AR-1', state: peerState(origin),
    action: (name, body) => ({ message: { id: 'm-' + body.clientId, from: 'AR-1' }, receipt: undefined }) });
  const base = (clientId, extra = {}) => [{ clientId, text: 'hello', createdAt: '2026-01-01T00:00:00.000Z', ...extra }];
  const mounted = scopeKey(origin, 'AR-1', 'direct', 'peer');
  const media = scopeKey(origin, 'AR-1', 'direct', 'peer2');
  const mediaExpired = scopeKey(origin, 'AR-1', 'direct', 'peer3');
  const reply = scopeKey(origin, 'AR-1', 'direct', 'peer4');
  const abandoned = scopeKey(origin, 'AR-1', 'direct', 'peer5');
  const failed = scopeKey(origin, 'AR-1', 'direct', 'peer6');
  const state = peerState(origin, {
    relationships: ['peer', 'peer2', 'peer3', 'peer4', 'peer5', 'peer6']
      .map(code => ({ state: 'accepted', person: { code } })), messageReplies: false,
  });
  saveChatQueue(mounted, base('mounted'), fixture.store);
  saveChatQueue(media, base('media', { media: [{ id: 'f1', name: 'photo.png' }] }), fixture.store);
  saveChatQueue(mediaExpired, base('expired', { mediaExpired: true }), fixture.store);
  saveChatQueue(reply, base('reply', { replyTo: 'old-message' }), fixture.store);
  saveChatQueue(abandoned, base('abandoned', { abandoned: true }), fixture.store);
  saveChatQueue(failed, base('failed', { lastError: 'explicit rejection' }), fixture.store);
  await fixture.flushFriendOutbox({ origin, actorCode: 'AR-1', state, signal: signal(), storage: fixture.store,
    isMounted: scope => scope === mounted });
  assert.equal(fixture.calls.length, 0);
  for (const scope of [mounted, media, mediaExpired, reply, abandoned, failed]) {
    assert.equal(readChatQueue(scope, fixture.store).length, 1);
  }
});

test('friend outbox keeps terminal and transient failures queued until a safe retry', async () => {
  const origin = 'https://friends.example.test';
  let mode = 'terminal';
  const fixture = loadFriendOutbox({ origin, actorCode: 'AR-1', state: peerState(origin),
    action: async (name, body) => {
      if (mode === 'terminal') throw new StubRequestError('已被拒绝', 'forbidden', 403);
      if (mode === 'transient') throw new TypeError('offline');
      return { message: { id: 'm-' + body.clientId, from: 'AR-1' }, receipt: undefined };
    } });
  const scope = scopeKey(origin, 'AR-1', 'direct', 'peer');
  saveChatQueue(scope, [{ clientId: 'c1', text: 'hello', createdAt: '2026-01-01T00:00:00.000Z' }], fixture.store);
  await fixture.flushFriendOutbox({ origin, actorCode: 'AR-1', state: fixture.state, signal: signal(), storage: fixture.store });
  let [head] = readChatQueue(scope, fixture.store);
  assert.equal(head.lastError, '已被拒绝');
  assert.equal(head.attempted, true);
  assert.equal(fixture.calls.length, 1);
  await fixture.flushFriendOutbox({ origin, actorCode: 'AR-1', state: fixture.state, signal: signal(), storage: fixture.store });
  assert.equal(fixture.calls.length, 1, 'a rejected message must not retry automatically');

  const networkScope = scopeKey(origin, 'AR-1', 'direct', 'peer', 'handoff-1');
  saveChatQueue(networkScope, [{ clientId: 'c2', text: 'retry me', createdAt: '2026-01-01T00:00:00.000Z' }], fixture.store);
  mode = 'transient';
  await fixture.flushFriendOutbox({ origin, actorCode: 'AR-1', state: fixture.state, signal: signal(), storage: fixture.store });
  let [networkHead] = readChatQueue(networkScope, fixture.store);
  assert.equal(networkHead.lastError, undefined);
  assert.equal(networkHead.clientId, 'c2');
  saveChatQueue(networkScope, [{ ...networkHead, attemptedAt: 0 }], fixture.store);
  mode = 'success';
  await fixture.flushFriendOutbox({ origin, actorCode: 'AR-1', state: fixture.state, signal: signal(), storage: fixture.store });
  assert.deepEqual(readChatQueue(networkScope, fixture.store), []);
});

test('a background worker respects a stored retry deadline across queue reloads', async () => {
  const origin = 'https://friends.example.test', actorCode = 'AR-1';
  let limited = true;
  const fixture = loadFriendOutbox({ origin, actorCode, state: peerState(origin),
    action: async (name, body) => {
      if (limited) throw Object.assign(new StubRequestError('Busy', 'friends_busy', 429), { retryAfter: 60 });
      return { message: { id: 'm-' + body.clientId, from: actorCode } };
    } });
  const scope = scopeKey(origin, actorCode, 'direct', 'peer');
  const flush = () => fixture.flushFriendOutbox({ origin, actorCode, state: fixture.state, signal: signal(), storage: fixture.store });
  saveChatQueue(scope, [{ clientId: 'c1', text: 'hello', createdAt: new Date().toISOString() }], fixture.store);
  const start = Date.now();
  await flush();
  const [head] = readChatQueue(scope, fixture.store);
  assert.ok(head.retryAt >= start + 60000);
  limited = false;
  saveChatQueue(scope, [{ ...head, attemptedAt: 0 }], fixture.store);
  await flush();
  assert.equal(fixture.calls.length, 1);
  saveChatQueue(scope, [{ ...head, attemptedAt: 0, retryAt: Date.now() - 1 }], fixture.store);
  await flush();
  assert.equal(fixture.calls.length, 2);
  assert.deepEqual(readChatQueue(scope, fixture.store), []);
});

test('concurrent workers claim one friend send at a time', async () => {
  const origin = 'https://friends.example.test';
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const fixture = loadFriendOutbox({ origin, actorCode: 'AR-1', state: peerState(origin),
    action: async (name, body) => {
      await gate;
      return { message: { id: 'm-' + body.clientId, from: 'AR-1' }, receipt: undefined };
    } });
  const scope = scopeKey(origin, 'AR-1', 'direct', 'peer');
  saveChatQueue(scope, [{ clientId: 'once', text: 'hello', createdAt: '2026-01-01T00:00:00.000Z' }], fixture.store);
  const options = { origin, actorCode: 'AR-1', state: fixture.state, signal: signal(), storage: fixture.store };
  const first = fixture.flushFriendOutbox(options);
  await tick();
  const second = fixture.flushFriendOutbox(options);
  await tick();
  assert.equal(fixture.calls.length, 1);
  release();
  await Promise.all([first, second]);
  assert.equal(fixture.calls.length, 1);
  assert.deepEqual(readChatQueue(scope, fixture.store), []);
});

test('pending previews are origin/account scoped and prefer the newest visible queued text', () => {
  const origin = 'https://friends.example.test';
  const fixture = loadFriendOutbox({ origin, actorCode: 'AR-1', state: peerState(origin), action: () => ({}) });
  saveChatQueue(scopeKey(origin, 'AR-1', 'direct', 'peer'), [
    { clientId: 'old', text: 'older', createdAt: '2026-01-01T00:00:00.000Z' },
    { clientId: 'latest', text: 'latest', createdAt: '2026-01-01T00:00:09.000Z' },
    { clientId: 'discarded', text: 'discarded', abandoned: true, createdAt: '2026-01-01T00:00:12.000Z' },
  ], fixture.store);
  saveChatQueue(scopeKey(origin, 'AR-1', 'direct', 'peer', 'handoff'),
    [{ clientId: 'newer', text: 'newest', createdAt: '2026-01-01T00:00:05.000Z' }], fixture.store);
  saveChatQueue(scopeKey(origin, 'AR-1', 'group', 'room-1'),
    [{ clientId: 'g1', text: 'group text', createdAt: '2026-01-01T00:00:03.000Z' }], fixture.store);
  saveChatQueue(scopeKey(origin, 'AR-1', 'direct', 'peer2', 'handoff-2'),
    [{ clientId: 'h2', text: 'handoff only', createdAt: '2026-01-01T00:00:10.000Z' }], fixture.store);
  saveChatQueue(scopeKey(origin, 'AR-2', 'direct', 'peer'),
    [{ clientId: 'other', text: 'other actor', createdAt: '2026-01-01T00:00:11.000Z' }], fixture.store);
  saveChatQueue(JSON.stringify(['AR-1', 'direct', 'peer', null]),
    [{ clientId: 'legacy', text: 'legacy', createdAt: '2026-01-01T00:00:12.000Z' }], fixture.store);
  const previews = fixture.pendingFriendPreviews('AR-1', origin, fixture.store);
  assert.deepEqual([...previews.direct.entries()].map(([code, value]) => [code, value.text]), [['peer', 'latest']]);
  assert.deepEqual([...previews.groups.entries()].map(([id, value]) => [id, value.text]), [['room-1', 'group text']]);
});

test('local-first writers stay silent when the service only offers the direct API', async () => {
  const calls = [];
  const mod = loadTs('apps/personal/src/local-first.ts', {
    api: async path => { calls.push(path); throw new Error('not found'); },
  }, ['loadLocalFirstState', 'saveLocalCache', 'saveLocalConversation', 'readLocalConversation', 'clearLocalConversation']);
  assert.equal(await mod.loadLocalFirstState(), null);
  assert.equal(await mod.saveLocalCache('bootstrap', { threads: [], workspace: {} }), false);
  assert.equal(await mod.saveLocalConversation({ origin: 'https://friends.example.test', actorCode: 'AR-1' }, 'direct/peer', { messages: [] }), false);
  assert.equal(await mod.readLocalConversation({ origin: 'https://friends.example.test', actorCode: 'AR-1' }, 'direct/peer'), null);
  assert.equal(await mod.clearLocalConversation({ origin: 'https://friends.example.test', actorCode: 'AR-1' }, 'direct/peer'), false);
  assert.deepEqual(calls, ['/local-first/state']);
});


test('client overlay matches server inbox unread clearing and chained pin swaps', () => {
  const mod = loadTs('apps/personal/src/local-first.ts', { api: async () => { throw new Error('offline'); } }, ['applyLocalOverlay']);
  const state = {
    enabled: true, origin: 'https://friends.example.test', profile: { code: 'AR-1' },
    conversationPreferences: ['direct/A', 'direct/B', 'direct/C'].map(key => ({ key, version: 1, pinned: true, archived: false })),
    dialogList: [
      { key: 'direct/A', activityAt: 3, pinOrder: 3 },
      { key: 'direct/B', activityAt: 2, pinOrder: 2 },
      { key: 'direct/C', activityAt: 1, pinOrder: 1 },
    ],
    conversationReads: [],
    conversationReadHeads: [
      { key: 'direct/A', messageId: 'm-a' },
      { key: 'direct/B', messageId: 'm-b' },
      { key: 'group/g1', messageId: 'm-g' },
    ],
    friendInbox: {
      direct: [
        { code: 'A', lastMessageAt: 10, unread: true },
        { code: 'B', lastMessageAt: 9, unread: true },
      ],
      groupUnread: ['g1', 'g2'],
    },
  };
  const result = mod.applyLocalOverlay(state, [
    { kind: 'pin-swap', targetKey: 'direct/A', payload: { other: 'direct/B' }, state: 'pending' },
    { kind: 'pin-swap', targetKey: 'direct/A', payload: { other: 'direct/C' }, state: 'pending' },
    { kind: 'read', targetKey: 'direct/A', payload: { operation: 'mark-read', messageId: 'm-old' }, state: 'pending' },
    { kind: 'read', targetKey: 'direct/B', payload: { operation: 'mark-read', messageId: 'm-b' }, state: 'pending' },
    { kind: 'read-position', targetKey: 'group/g1', payload: { messageId: 'm-g', groupId: 'g1' }, state: 'pending' },
  ]);
  const plain = value => JSON.parse(JSON.stringify(value));
  const order = [...result.dialogList].sort((a, b) => (b.pinOrder ?? 0) - (a.pinOrder ?? 0)).map(item => item.key);
  assert.deepEqual(plain(order), ['direct/B', 'direct/C', 'direct/A']);
  assert.equal(result.friendInbox.direct.find(row => row.code === 'A').unread, true);
  assert.equal(result.friendInbox.direct.find(row => row.code === 'B').unread, false);
  assert.deepEqual(plain(result.friendInbox.groupUnread), ['g2']);
  assert.equal(state.friendInbox.direct.find(row => row.code === 'B').unread, true);
});

test('first snapshot refresh only follows an account the local-first store already points at', () => {
  const mod = loadTs('apps/personal/src/local-first.ts', {}, ['needsFirstSnapshotRefresh']);
  const key = '["https://friends.example.test","AR-1"]';
  assert.equal(mod.needsFirstSnapshotRefresh(key, key, false), true);
  assert.equal(mod.needsFirstSnapshotRefresh(key, key, true), false);
  assert.equal(mod.needsFirstSnapshotRefresh(key, undefined, false), false);
  assert.equal(mod.needsFirstSnapshotRefresh(key, '["https://friends.example.test","AR-2"]', false), false);
  assert.equal(mod.needsFirstSnapshotRefresh(undefined, key, false), false);
});
