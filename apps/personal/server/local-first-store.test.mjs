import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PersonalStore } from './store.mjs';
import { LocalFirstStore, accountScope, applyLocalOverlay } from './local-first-store.mjs';

async function workspace() {
  const dir = await mkdtemp(join(tmpdir(), 'pile-in-local-first-'));
  return { dir, open() { const store = new PersonalStore(dir); return { store, local: new LocalFirstStore(store), close: () => store.close() }; },
    async cleanup() { await rm(dir, { recursive: true, force: true }); } };
}
const origin = 'https://friends-a.example';
const state = (code, revision = 1, extra = {}) => ({ enabled: true, origin, profile: { code, name: code }, auth: { required: true, available: true, signedIn: true },
  relationships: [], revision, conversationPreferences: [{ key: 'direct/AR-A', version: 1, pinned: false, archived: false }],
  conversationReads: [{ key: 'direct/AR-A', version: 1, sequence: 2, manualUnread: false }],
  conversationReadHeads: [{ key: 'direct/AR-A', sequence: 2 }], ...extra });
const intention = (id, kind, targetKey, payload) => ({ id, kind, targetKey, payload });

test('account snapshots are isolated by service origin and actor code', async () => {
  const fixture = await workspace();
  try {
    const first = fixture.open();
    first.local.saveSnapshot({ origin, actorCode: 'owner-a', state: state('owner-a') });
    first.local.saveSnapshot({ origin: 'https://friends-b.example', actorCode: 'owner-a', state: { ...state('owner-a'), origin: 'https://friends-b.example' } });
    first.local.saveSnapshot({ origin, actorCode: 'owner-b', state: state('owner-b') });
    assert.equal(first.local.readAccount(accountScope(origin, 'owner-a')).actorCode, 'owner-a');
    assert.equal(first.local.readAccount(accountScope('https://friends-b.example', 'owner-a')).origin, 'https://friends-b.example');
    assert.equal(first.local.readAccount(accountScope(origin, 'owner-b')).actorCode, 'owner-b');
    first.local.saveUi(accountScope(origin, 'owner-a'), { selected: 'one' });
    assert.equal(first.local.readAccount(accountScope(origin, 'owner-b')).ui, null);
    first.close();
  } finally { await fixture.cleanup(); }
});

test('snapshot, draft, ui and pending intent survive a restart without network', async () => {
  const fixture = await workspace();
  try {
    const first = fixture.open();
    const scope = accountScope(origin, 'owner-a');
    first.local.saveSnapshot({ origin, actorCode: 'owner-a', state: state('owner-a') });
    first.local.saveDraft(scope, 'direct/AR-A', { text: 'unsent words', version: 2, editId: 'edit-1' });
    first.local.saveUi(scope, { selected: { kind: 'friend', code: 'AR-A' }, showArchive: false });
    first.local.enqueueIntent(scope, intention('intent-0001', 'preference', 'direct/AR-A', { field: 'pinned', value: true }));
    first.local.enqueueIntent(scope, intention('intent-0002', 'read', 'direct/AR-A', { operation: 'mark-unread' }));
    first.close();
    const second = fixture.open();
    const account = second.local.readAccount(scope);
    assert.equal(account.state.profile.code, 'owner-a');
    assert.equal(account.drafts['direct/AR-A'].text, 'unsent words');
    assert.equal(account.ui.selected.code, 'AR-A');
    assert.equal(account.overlay.preferences.find(item => item.key === 'direct/AR-A').pinned, true);
    assert.equal(account.overlay.reads.find(item => item.key === 'direct/AR-A').manualUnread, true);
    assert.deepEqual(account.intents.map(item => item.seq), [1, 2]);
    second.close();
  } finally { await fixture.cleanup(); }
});

test('a lower revision from the same service never overwrites a newer snapshot, but a rebuilt service is accepted', async () => {
  const fixture = await workspace();
  try {
    const { local, close } = fixture.open();
    const base = local.saveSnapshot({ origin, actorCode: 'owner-a', state: state('owner-a', 10), serviceId: 'svc-one', revision: 10 });
    assert.equal(base.revision, 10);
    const stale = local.saveSnapshot({ origin, actorCode: 'owner-a', state: state('owner-a', 9), serviceId: 'svc-one', revision: 9 });
    assert.equal(stale.stale, true);
    assert.equal(local.readAccount(accountScope(origin, 'owner-a')).revision, 10);
    const rebuilt = local.saveSnapshot({ origin, actorCode: 'owner-a', state: state('owner-a', 1), serviceId: 'svc-two', revision: 1 });
    assert.equal(rebuilt.stale, false);
    assert.equal(local.readAccount(accountScope(origin, 'owner-a')).revision, 1);
    close();
  } finally { await fixture.cleanup(); }
});

test('pending intents preserve the last intent, manual unread wins over automatic observe, and errors stay recoverable', async () => {
  const fixture = await workspace();
  try {
    const { local, close } = fixture.open();
    const scope = accountScope(origin, 'owner-a');
    local.saveSnapshot({ origin, actorCode: 'owner-a', state: state('owner-a') });
    local.enqueueIntent(scope, intention('intent-0001', 'preference', 'direct/AR-A', { field: 'pinned', value: true }));
    local.enqueueIntent(scope, intention('intent-0002', 'preference', 'direct/AR-A', { field: 'pinned', value: false }));
    let account = local.readAccount(scope);
    assert.equal(account.intents.length, 1);
    assert.equal(account.intents[0].id, 'intent-0002');
    assert.equal(account.overlay.preferences.find(item => item.key === 'direct/AR-A').pinned, false);

    local.enqueueIntent(scope, intention('intent-0003', 'read', 'direct/AR-A', { operation: 'mark-unread' }));
    const ignored = local.enqueueIntent(scope, intention('intent-0004', 'read', 'direct/AR-A', { operation: 'observe', sequence: 9 }));
    assert.equal(ignored.ignored, true);
    account = local.readAccount(scope);
    assert.equal(account.overlay.reads.find(item => item.key === 'direct/AR-A').manualUnread, true);
    assert.equal(account.overlay.reads.find(item => item.key === 'direct/AR-A').sequence, 2);

    const claimed = local.claimNext(scope, 'window-one', 1000);
    assert.equal(claimed.id, 'intent-0002');
    account = local.resolveIntent(scope, claimed.id, { state: 'error', error: 'changed elsewhere' });
    assert.equal(account.intents.find(item => item.id === claimed.id).state, 'error');
    assert.equal(account.overlay.preferences.find(item => item.key === 'direct/AR-A').pinned, false);
    account = local.requeueIntent(scope, claimed.id);
    assert.equal(account.intents.find(item => item.id === claimed.id).state, 'pending');
    account = local.resolveIntent(scope, claimed.id, { state: 'done' });
    assert.equal(account.intents.some(item => item.id === claimed.id), false);
    assert.deepEqual(account.overlay.preferences, [{ key: 'direct/AR-A', version: 1, pinned: false, archived: false }]);
    close();
  } finally { await fixture.cleanup(); }
});

test('only one owner claims a pending intent and an expired lease can be reclaimed', async () => {
  const fixture = await workspace();
  try {
    const { local, store, close } = fixture.open();
    const scope = accountScope(origin, 'owner-a');
    local.saveSnapshot({ origin, actorCode: 'owner-a', state: state('owner-a') });
    local.enqueueIntent(scope, intention('intent-0001', 'preference', 'direct/AR-A', { field: 'archived', value: true }));
    assert.equal(local.claimNext(scope, 'window-one', 60_000).id, 'intent-0001');
    assert.equal(local.claimNext(scope, 'window-two', 60_000), null);
    store.db.prepare('UPDATE lf_intents SET claimed_until=0 WHERE scope=?').run(scope);
    assert.equal(local.claimNext(scope, 'window-two', 60_000).id, 'intent-0001');
    close();
  } finally { await fixture.cleanup(); }
});

test('corrupt snapshots and caches are rebuilt in isolation without touching valid records', async () => {
  const fixture = await workspace();
  try {
    const { local, store, close } = fixture.open();
    const scope = accountScope(origin, 'owner-a');
    local.saveSnapshot({ origin, actorCode: 'owner-a', state: state('owner-a') });
    store.db.prepare('UPDATE lf_accounts SET body=? WHERE scope=?').run('{broken', scope);
    assert.equal(local.readAccount(scope), null);
    assert.equal(store.db.prepare('SELECT count(*) AS n FROM lf_accounts WHERE scope=?').get(scope).n, 0);
    local.saveCache('bootstrap', { threads: [{ id: 'thr_ok' }], workspace: { displayName: 'x' } });
    local.saveCache('contacts', { contacts: [{ id: 'self', name: 'Me' }] });
    store.db.prepare("UPDATE lf_cache SET body='{' WHERE kind='bootstrap'").run();
    const read = local.readState({});
    assert.equal(read.device.cache.bootstrap, undefined);
    assert.deepEqual(read.device.cache.contacts, { contacts: [{ id: 'self', name: 'Me' }] });
    assert.throws(() => local.saveCache('bootstrap', { threads: { bad: true } }), /invalid_bootstrap_cache/);
    close();
  } finally { await fixture.cleanup(); }
});

test('a failed snapshot validation leaves the previous account state intact', async () => {
  const fixture = await workspace();
  try {
    const { local, close } = fixture.open();
    const scope = accountScope(origin, 'owner-a');
    local.saveSnapshot({ origin, actorCode: 'owner-a', state: state('owner-a') });
    assert.throws(() => local.saveSnapshot({ origin, actorCode: 'owner-a', state: { enabled: true, relationships: 'bad' } }));
    assert.equal(local.readAccount(scope).state.profile.code, 'owner-a');
    assert.throws(() => local.saveSnapshot({ origin, actorCode: 'owner-b', state: state('owner-a') }), /account_mismatch/);
    close();
  } finally { await fixture.cleanup(); }
});

test('the local overlay applies pin swaps and clears manual unread on open', () => {
  const snapshot = { ...state('owner-a'),
    conversationPreferences: [
      { key: 'a', version: 1, pinned: true, archived: false },
      { key: 'b', version: 1, pinned: true, archived: false },
    ],
    dialogList: [{ key: 'a', activityAt: 1, pinOrder: 2 }, { key: 'b', activityAt: 2, pinOrder: 1 }],
    conversationReads: [{ key: 'a', version: 1, sequence: 1, manualUnread: true }],
  };
  const result = applyLocalOverlay(snapshot, [
    { kind: 'pin-swap', targetKey: 'a', payload: { other: 'b' }, state: 'pending' },
    { kind: 'read', targetKey: 'a', payload: { operation: 'open' }, state: 'pending' },
  ]);
  assert.equal(result.dialogList.find(item => item.key === 'a').pinOrder, 1);
  assert.equal(result.dialogList.find(item => item.key === 'b').pinOrder, 2);
  assert.equal(result.reads.find(item => item.key === 'a').manualUnread, false);
});

test('conversation history cache stays inside one account, strips secrets, clears on revocation and stays bounded', async () => {
  const fixture = await workspace();
  try {
    const { local, store, close } = fixture.open();
    const scopeA = accountScope(origin, 'owner-a');
    const scopeB = accountScope(origin, 'owner-b');
    local.saveConversation(scopeA, 'direct/AR-A', { messages: [{ id: 'm1', text: 'hello' }], sessionToken: 'secret', cookie: 'x' });
    const cached = local.readConversation(scopeA, 'direct/AR-A');
    assert.equal(cached.value.messages[0].text, 'hello');
    assert.equal(cached.value.sessionToken, undefined);
    assert.equal(cached.value.cookie, undefined);
    assert.equal(local.readConversation(scopeB, 'direct/AR-A'), null);
    local.clearConversation(scopeA, 'direct/AR-A');
    assert.equal(local.readConversation(scopeA, 'direct/AR-A'), null);
    for (let i = 0; i < 35; i++) local.saveConversation(scopeA, 'key-' + i, { messages: [{ id: 'm' + i }] });
    const count = store.db.prepare('SELECT count(*) AS n FROM lf_conversations WHERE scope=?').get(scopeA).n;
    assert.equal(count, 32);
    assert.equal(local.readConversation(scopeA, 'key-0'), null);
    assert.ok(local.readConversation(scopeA, 'key-34'));
    store.db.prepare("UPDATE lf_conversations SET body='{' WHERE scope=? AND key='key-34'").run(scopeA);
    assert.equal(local.readConversation(scopeA, 'key-34'), null);
    local.saveConversation(scopeA, 'hidden', { messages: [] });
    local.clearConversations(scopeA);
    assert.equal(store.db.prepare('SELECT count(*) AS n FROM lf_conversations WHERE scope=?').get(scopeA).n, 0);
    close();
  } finally { await fixture.cleanup(); }
});
