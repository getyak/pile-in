import assert from 'node:assert/strict';
import test from 'node:test';
import { agentPageKey, contactPreferenceRequest, ConversationPages, createFriendsAccountState, hasSyncedContactLabels } from '../src/friends-account-state.ts';

const origin = 'https://friends.example';
const signedOut = { enabled: true, profile: null, relationships: [], invitation: null, auth: { required: true, available: true, signedIn: false } };
const signedIn = code => ({ ...signedOut, origin, profile: { code, name: code }, auth: { ...signedOut.auth, signedIn: true } });
const clearedContact = { code: 'Bob', version: 2, alias: '', note: '', labels: [], labelsSet: true, favorite: false, hidden: false };
function deferred() {
  let resolve, reject;
  const promise = new Promise((accept, fail) => { resolve = accept; reject = fail; });
  return { promise, resolve, reject };
}

test('a clear reaches reopened Agent views without removing newer replies or another account', async () => {
  const pages = new ConversationPages();
  const other = new ConversationPages();
  const pending = deferred();
  const old = agentPageKey('agent', 'v1');
  const current = agentPageKey('agent', 'v2');
  const visible = agentPageKey('agent-new');
  pages.put(old, { epoch: 1 });
  other.put(old, { epoch: 1 });
  pages.put(current, { epoch: 2 });
  pages.put(visible, { epoch: 1 });
  const stale = pages.read(old, () => pending.promise);
  const history = [];
  const unsubscribe = pages.onAgentClear((agent, epoch) => history.push([agent, epoch]));
  pages.agentCleared('agent', 2);
  pending.resolve({ epoch: 1 });
  await assert.rejects(stale, { name: 'AbortError' });
  assert.equal(pages.peek(old), undefined);
  assert.equal(other.peek(old).epoch, 1);
  assert.equal(pages.peek(current).epoch, 2);
  assert.equal(pages.peek(visible).epoch, 1);
  unsubscribe();
  pages.agentCleared('agent', 1);
  assert.equal(pages.peek(current).epoch, 2);
  assert.deepEqual(history, [['agent', 2]]);
});

test('explicitly cleared contact labels survive both account response shapes', () => {
  const state = signedIn('Alice');
  const { labelsSet, ...compatibleRecord } = clearedContact;
  assert.equal(hasSyncedContactLabels(clearedContact, state.contactLabelsSet?.includes('Bob')), true);
  const current = { ...state, contactLabelsSet: ['Bob'] };
  assert.equal(hasSyncedContactLabels(compatibleRecord, current.contactLabelsSet.includes('Bob')), true);
  assert.equal(hasSyncedContactLabels(clearedContact, false), false);
  assert.equal(hasSyncedContactLabels({ ...compatibleRecord, labels: ['Synced tag'] }), true);
});

test('saving with an older service omits unsupported metadata and local tags', () => {
  const draft = { ...clearedContact, labels: ['Local Mac tag'] };
  const state = { ...signedIn('Alice'), contactPreferences: [{ ...clearedContact, labels: ['Synced tag'] }] };
  const legacy = contactPreferenceRequest(draft, false, state);
  assert.equal(Object.hasOwn(legacy, 'labelsSet'), false);
  assert.deepEqual(legacy.labels, ['Synced tag']);
  const current = { ...state, contactLabelOverrides: true };
  assert.deepEqual(contactPreferenceRequest(draft, false, current), { ...clearedContact, labelsSet: false });
  assert.deepEqual(contactPreferenceRequest(clearedContact, true, current), clearedContact);
});

test('shares a single in-flight account read and exposes it in the snapshot', async () => {
  const read = deferred();
  let count = 0;
  const account = createFriendsAccountState(() => { count++; return read.promise; });
  const main = account.refresh();
  const settings = account.refresh();
  assert.equal(main, settings);
  read.resolve(signedIn('Alice'));
  assert.equal((await main).profile.code, 'Alice');
  assert.equal(account.getSnapshot().state.profile.code, 'Alice');
  assert.equal(count, 1);
});

test('retains the account after a transport failure and accepts a confirmed sign-out', async () => {
  const account = createFriendsAccountState(async () => { throw new Error('暂时无法连接'); });
  account.setState(signedIn('Alice'));
  assert.equal(await account.refresh(), null);
  assert.equal(account.getSnapshot().state.profile.code, 'Alice');
  assert.equal(account.getSnapshot().error, '暂时无法连接');
  account.setState(signedOut);
  assert.equal(account.getSnapshot().state.profile, null);
  assert.equal(account.getSnapshot().error, '');
});

test('keeps workspace history only for the current signed-in account and service', () => {
  const account = createFriendsAccountState(async () => signedOut);
  const alice = signedIn('Alice');
  account.setState(alice);
  const history = account.getSnapshot().ownedWorkspaceHistory;
  history.set('fixture', { sourceId: 'fixture-source', id: 'fixture', title: 'Saved chat', messages: [] });
  account.setState({ ...alice, revision: 2 });
  assert.equal(account.getSnapshot().ownedWorkspaceHistory, history);
  account.setState({ ...alice, origin: 'https://other.example' });
  assert.equal(account.getSnapshot().ownedWorkspaceHistory.size, 0);
  assert.equal(history.size, 0);
  account.setState(alice);
  const signedInHistory = account.getSnapshot().ownedWorkspaceHistory;
  assert.notEqual(signedInHistory, history);
  signedInHistory.set('fixture', { sourceId: 'fixture-source', id: 'fixture', title: 'Saved chat', messages: [] });
  account.setBrowserAuthPending(true);
  assert.equal(signedInHistory.size, 0);
  assert.equal(account.getSnapshot().ownedWorkspaceHistory.size, 0);
});

test('a late anonymous bootstrap read cannot undo a verified account', async () => {
  const oldRead = deferred();
  const account = createFriendsAccountState(() => oldRead.promise);
  const oldRefresh = account.refresh();
  account.setState(signedIn('Alice'));
  oldRead.resolve(signedOut);
  assert.equal(await oldRefresh, null);
  assert.equal(account.getSnapshot().state.profile.code, 'Alice');
});

test('a fresh post-change read cannot be overwritten by an earlier private response', async () => {
  const older = deferred();
  const newer = deferred();
  const reads = [older, newer];
  const account = createFriendsAccountState(() => reads.shift().promise);
  const oldRefresh = account.refresh();
  const switchedRefresh = account.refresh({ fresh: true });
  newer.resolve(signedIn('Bob'));
  assert.equal((await switchedRefresh).profile.code, 'Bob');
  older.resolve(signedIn('Alice'));
  assert.equal(await oldRefresh, null);
  assert.equal(account.getSnapshot().state.profile.code, 'Bob');
});

test('a peer browser authentication transition clears private state and defers older results until settled', async () => {
  const previous = deferred();
  const following = deferred();
  const reads = [previous, following];
  const account = createFriendsAccountState(() => reads.shift().promise);
  account.setState(signedIn('Alice'));
  const initialEpoch = account.getSnapshot().browserAuthEpoch;
  const earlier = account.refresh();
  account.setBrowserAuthPending(true);
  assert.equal(account.getSnapshot().state, null);
  assert.equal(account.getSnapshot().browserAuthPending, true);
  account.setState(signedIn('Alice'));
  assert.equal(await account.refresh({ fresh: true }), null);
  previous.resolve(signedIn('Alice'));
  assert.equal(await earlier, null);
  assert.equal(account.getSnapshot().state, null);
  account.setBrowserAuthPending(false);
  const settled = account.refresh({ fresh: true });
  following.resolve(signedIn('Bob'));
  assert.equal((await settled).profile.code, 'Bob');
  assert.equal(account.getSnapshot().browserAuthPending, false);
  account.setState(signedIn('Alice'), initialEpoch);
  assert.equal(account.getSnapshot().state.profile.code, 'Bob');
  assert.equal(reads.length, 0);
});

test('an expired session stays named as expired across reads until the account signs in again', async () => {
  const reads = [signedOut, signedOut, signedIn('Alice')];
  const account = createFriendsAccountState(async () => reads.shift());
  account.setState({ ...signedOut, sessionExpired: true });
  const first = await account.refresh();
  assert.equal(first.profile, null);
  assert.equal(first.sessionExpired, true);
  assert.equal((await account.refresh({ fresh: true })).sessionExpired, true);
  assert.equal(account.getSnapshot().state.sessionExpired, true);
  account.setState(signedIn('Alice'));
  assert.equal(account.getSnapshot().state.sessionExpired, undefined);
  const again = await account.refresh({ fresh: true });
  assert.equal(again.profile.code, 'Alice');
  assert.equal(again.sessionExpired, undefined);
  assert.equal(reads.length, 0);
});

test('an ordinary sign-out is not reported as an expired session', async () => {
  const account = createFriendsAccountState(async () => signedOut);
  account.setState(signedIn('Alice'));
  const state = await account.refresh();
  assert.equal(state.auth.signedIn, false);
  assert.equal(state.sessionExpired, undefined);
});

test('successful account reads refresh the open conversation even when its revision stays the same', async () => {
  const state = { ...signedIn('Alice'), revision: 5 };
  let unavailable = false;
  const account = createFriendsAccountState(async () => {
    if (unavailable) throw new Error('Connection interrupted');
    return state;
  });
  await account.refresh();
  assert.equal(account.getSnapshot().refreshCount, 1);
  await account.refresh({ fresh: true });
  assert.equal(account.getSnapshot().refreshCount, 2);
  unavailable = true;
  await account.refresh({ fresh: true });
  assert.equal(account.getSnapshot().refreshCount, 2);
  assert.equal(account.getSnapshot().state, state);
});

test('conversation pages share pending reads and never restore a stale approval or another login', async () => {
  const account = createFriendsAccountState(async () => signedIn('Alice'));
  await account.refresh();
  const { pages } = account.getSnapshot();
  const request = deferred();
  const first = pages.read('feedback', () => request.promise);
  assert.equal(first, pages.read('feedback', () => assert.fail('duplicate fetch')));
  pages.put('feedback', { state: 'cancelled' });
  request.resolve({ state: 'draft' });
  await assert.rejects(first, { name: 'AbortError' });
  assert.equal(pages.peek('feedback').state, 'cancelled');
  const delayed = deferred();
  const previous = pages.read('direct/Bob', () => delayed.promise);
  account.setBrowserAuthPending(true);
  assert.equal(pages.peek('feedback'), undefined);
  delayed.resolve({ messages: [] });
  await assert.rejects(previous, { name: 'AbortError' });
  assert.notEqual(account.getSnapshot().pages, pages);
  assert.equal(account.getSnapshot().pages.peek('direct/Bob'), undefined);
});

test('a post-send refresh never joins a pre-send poll or surfaces its late error', async () => {
  const account = createFriendsAccountState(async () => signedIn('Alice'));
  await account.refresh();
  const { pages } = account.getSnapshot();
  const key = 'group/team';
  pages.put(key, { messages: [1] });
  const stale = deferred();
  const pending = pages.read(key, () => stale.promise);
  pages.supersede(key);
  assert.deepEqual(pages.peek(key).messages, [1]);
  await pages.read(key, async () => ({ messages: [1, 2] }));
  stale.reject(new Error('stale'));
  await assert.rejects(pending, { name: 'AbortError' });
  assert.deepEqual(pages.peek(key).messages, [1, 2]);
});

test('revoked groups and changed relationship versions evict their last page', () => {
  const account = createFriendsAccountState(async () => signedOut);
  const alice = { ...signedIn('Alice'), rooms: [{ id: 'weekend', membership: 'joined' }],
    relationships: [{ person: { code: 'Bob' }, state: 'accepted', version: 2 }] };
  account.setState(alice);
  const { pages } = account.getSnapshot();
  pages.put('group/weekend', {});
  pages.put('direct/Bob', {});
  account.setState({ ...alice, rooms: [], relationships: [{ ...alice.relationships[0], version: 3 }] });
  assert.equal(pages.peek('group/weekend'), undefined);
  assert.equal(pages.peek('direct/Bob'), undefined);
});

test('rejoining between refreshes invalidates cached and in-flight group history', async () => {
  const account = createFriendsAccountState(async () => signedOut);
  const joined = historyScope => ({ ...signedIn('Alice'), rooms: [{ id: 'weekend', membership: 'joined', historyScope }] });
  account.setState(joined('first'));
  const { pages } = account.getSnapshot();
  const key = 'group/weekend';
  pages.put(key, { messages: [1] });
  const stale = deferred();
  const pending = pages.read(key, () => stale.promise);
  account.setState(joined('first'));
  assert.deepEqual(pages.peek(key).messages, [1]);
  account.setState(joined('second'));
  assert.equal(pages.peek(key), undefined);
  await pages.read(key, async () => ({ messages: [2] }));
  stale.resolve({ messages: [1] });
  await assert.rejects(pending, { name: 'AbortError' });
  assert.deepEqual(pages.peek(key).messages, [2]);
});

test('healthy desktop account polls skip conversation reads, recovery and joined retries revalidate once', async () => {
  let fail = false;
  const account = createFriendsAccountState(async () => {
    if (fail) throw new Error('offline');
    return signedIn('Alice');
  });
  await account.refresh();
  await account.refresh({ background: true });
  assert.equal(account.getSnapshot().refreshCount, 1);
  fail = true;
  await account.refresh({ background: true });
  assert.equal(account.getSnapshot().refreshCount, 1);
  fail = false;
  await account.refresh({ background: true });
  assert.equal(account.getSnapshot().refreshCount, 2);
  const poll = account.refresh({ background: true });
  assert.equal(account.refresh(), poll);
  await poll;
  assert.equal(account.getSnapshot().refreshCount, 3);
});

test('host session invalidation discards the old directory even if the replacement read fails', async () => {
  const old = deferred();
  let initial = true;
  const account = createFriendsAccountState(async () => {
    if (initial) { initial = false; return old.promise; }
    throw new Error('502');
  });
  const previous = { ...signedIn('Owner'), desktopDirectory: [{ id: 'old' }] };
  account.setState(previous);
  const epoch = account.getSnapshot().browserAuthEpoch;
  const request = account.refresh();
  account.invalidateSession();
  await account.refresh({ fresh: true });
  old.resolve(previous);
  await request;
  account.setState(previous, epoch);
  assert.equal(account.getSnapshot().state, null);
  assert.equal(account.getSnapshot().error, '502');
});

test('manual progress follows the active account read in either response order', async () => {
  for (const oldFirst of [true, false]) {
    const old = deferred(), next = deferred();
    const reads = [old, next];
    const account = createFriendsAccountState(() => reads.shift().promise);
    account.setState(signedIn('Alice'));
    const background = account.refresh({ background: true });
    assert.equal(account.refresh({ manual: true }), background);
    assert.equal(account.getSnapshot().manualRefreshing, true);
    assert.equal(account.refresh({ manual: true, fresh: true }), background);
    const replacement = account.refresh({ fresh: true });
    if (oldFirst) {
      old.resolve(signedOut);
      assert.equal(await background, null);
      assert.equal(account.getSnapshot().manualRefreshing, true);
    }
    next.resolve(signedIn('Alice'));
    await replacement;
    assert.equal(account.getSnapshot().manualRefreshing, false);
    if (!oldFirst) {
      old.resolve(signedOut);
      assert.equal(await background, null);
    }
    assert.equal(account.getSnapshot().state.profile.code, 'Alice');
  }
});

test('auth transitions and failed reads release manual progress for the current account only', async () => {
  const old = deferred(), next = deferred();
  const reads = [old, next];
  const account = createFriendsAccountState(() => reads.shift().promise);
  account.setState(signedIn('Alice'));
  const former = account.refresh({ manual: true, fresh: true });
  account.setBrowserAuthPending(true);
  assert.equal(account.getSnapshot().manualRefreshing, false);
  account.setBrowserAuthPending(false);
  account.setState(signedIn('Bob'));
  const current = account.refresh({ manual: true });
  old.resolve(signedIn('Alice'));
  await former;
  assert.equal(account.getSnapshot().manualRefreshing, true);
  next.reject(new Error('offline'));
  await current;
  assert.equal(account.getSnapshot().manualRefreshing, false);
  assert.equal(account.getSnapshot().state.profile.code, 'Bob');
  assert.equal(account.getSnapshot().error, 'offline');
});

test('a lower revision from the same service is rejected while a rebuilt service is accepted', async () => {
  const reads = [
    { ...signedIn('Alice'), revision: 10, serviceId: 'svc-one' },
    { ...signedIn('Alice'), revision: 9, serviceId: 'svc-one' },
    { ...signedIn('Alice'), revision: 11, serviceId: 'svc-one' },
    { ...signedIn('Alice'), revision: 1, serviceId: 'svc-two' },
  ];
  const account = createFriendsAccountState(async () => reads.shift());
  await account.refresh();
  assert.equal(account.getSnapshot().state.revision, 10);
  await account.refresh({ fresh: true });
  assert.equal(account.getSnapshot().state.revision, 10);
  await account.refresh({ fresh: true });
  assert.equal(account.getSnapshot().state.revision, 11);
  await account.refresh({ fresh: true });
  assert.equal(account.getSnapshot().state.revision, 1);
  assert.equal(account.getSnapshot().state.serviceId, 'svc-two');
});
