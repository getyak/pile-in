import assert from 'node:assert/strict';
import test from 'node:test';
import { ownedSendPump, clearOwnedWorkspaceRow, flushOwnedWorkspaceSends, isRetriedWorkspaceEcho, listOwnedWorkspaceSends, ownedWorkspaceMessageConfirmsSend, queueOwnedWorkspaceSend, reconcileOwnedWorkspaceRow, requestOwnedWorkspaceCancel, retryOwnedWorkspaceSend } from '../apps/personal/src/owned-workspace-outbox.ts';

function storageFixture() {
  const data = new Map();
  return {
    get length() { return data.size; },
    key: index => [...data.keys()][index] ?? null,
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value); },
    removeItem: key => { data.delete(key); },
  };
}
const signal = () => new AbortController().signal;
const send = { actorCode: 'owner', sourceId: 'macbook', agentId: 'claude', threadId: 'original',
  clientId: 'f18f475a-9a06-4c9d-a416-781cbccb09ef', text: 'one message', createdAt: new Date().toISOString() };

test('owned workspace outbox survives reload and checks delivery with the same ID after the relay has accepted it', async () => {
  const storage = storageFixture();
  const enqueues = [];
  const lookups = [];
  const transport = {
    async enqueue(entry) {
      enqueues.push(entry.clientId);
      if (enqueues.length === 1) throw new TypeError('Connection dropped after relay commit');
      return { state: 'queued', sourceOnline: false };
    },
    async status(entry) {
      lookups.push(entry.clientId);
      return { state: 'delivered', messageId: 'source-message' };
    },
  };

  assert.equal(queueOwnedWorkspaceSend(send, storage), true);
  await flushOwnedWorkspaceSends('another-account', transport, signal(), storage);
  assert.deepEqual(enqueues, []);
  await flushOwnedWorkspaceSends('owner', transport, signal(), storage);
  assert.equal(listOwnedWorkspaceSends('owner', storage)[0].state, 'local');
  await flushOwnedWorkspaceSends('owner', transport, signal(), storage);
  assert.equal(listOwnedWorkspaceSends('owner', storage)[0].state, 'queued');
  assert.equal(listOwnedWorkspaceSends('owner', storage)[0].sourceOnline, false);
  await flushOwnedWorkspaceSends('owner', transport, signal(), storage);
  assert.deepEqual(enqueues, [send.clientId, send.clientId]);
  assert.deepEqual(lookups, [send.clientId]);
  assert.equal(listOwnedWorkspaceSends('owner', storage)[0].state, 'delivered');
  assert.equal(listOwnedWorkspaceSends('owner', storage)[0].messageId, 'source-message');
});

test('owned workspace outbox retains a cancellation intent during an in-flight enqueue', async () => {
  const storage = storageFixture();
  const cancels = [];
  const transport = {
    async enqueue(entry) {
      requestOwnedWorkspaceCancel(entry, storage);
      return { state: 'queued', sourceOnline: false };
    },
    async cancel(entry) {
      cancels.push(entry.clientId);
      return { state: 'canceled' };
    },
  };

  assert.equal(queueOwnedWorkspaceSend(send, storage), true);
  await flushOwnedWorkspaceSends('owner', transport, signal(), storage);
  assert.equal(listOwnedWorkspaceSends('owner', storage)[0].cancelRequested, true);
  await flushOwnedWorkspaceSends('owner', transport, signal(), storage);
  assert.deepEqual(cancels, [send.clientId]);
  assert.deepEqual(listOwnedWorkspaceSends('owner', storage), []);
});

test('only a same-ID authoritative user message reconciles before relay acknowledgement', async () => {
  const storage = storageFixture();
  const scoped = { ...send, accountOrigin: 'https://my-friends.example' };
  assert.equal(queueOwnedWorkspaceSend(scoped, storage), true);
  assert.deepEqual(listOwnedWorkspaceSends(send.actorCode, storage, 'https://another.example'), []);
  const [saved] = listOwnedWorkspaceSends(send.actorCode, storage, scoped.accountOrigin);
  assert.equal(ownedWorkspaceMessageConfirmsSend(saved, { id: 'source-message', role: 'assistant', outgoingClientId: send.clientId }), false);
  assert.equal(ownedWorkspaceMessageConfirmsSend(saved, { id: 'unrelated-message', role: 'user', text: saved.text }), false);
  const approved = { id: 'source-message', role: 'user', outgoingClientId: send.clientId };
  assert.equal(ownedWorkspaceMessageConfirmsSend(saved, approved), true);
  assert.equal(reconcileOwnedWorkspaceRow(saved, approved, storage), true);
  assert.deepEqual(listOwnedWorkspaceSends(send.actorCode, storage, scoped.accountOrigin), []);
});

test('an unknown outcome after handoff never becomes a second enqueue', async () => {
  const storage = storageFixture();
  let submits = 0;
  const transport = {
    async enqueue() {
      submits++;
      return { state: 'delivering', sourceOnline: true };
    },
    async status() {
      return { state: 'unknown' };
    },
  };
  assert.equal(queueOwnedWorkspaceSend(send, storage), true);
  await flushOwnedWorkspaceSends('owner', transport, signal(), storage);
  assert.equal(listOwnedWorkspaceSends('owner', storage)[0].state, 'delivering');
  await flushOwnedWorkspaceSends('owner', transport, signal(), storage);
  const [row] = listOwnedWorkspaceSends('owner', storage);
  assert.equal(row.state, 'unknown');
  assert.equal(requestOwnedWorkspaceCancel(row, storage), false);
  await flushOwnedWorkspaceSends('owner', transport, signal(), storage);
  assert.equal(submits, 1);
});

test('an unknown outcome is removable without making it editable or re-enqueued', async () => {
  const storage = storageFixture();
  let submits = 0;
  const transport = {
    async enqueue() {
      submits++;
      return { state: 'delivering', sourceOnline: true };
    },
    async status() {
      return { state: 'unknown' };
    },
  };
  assert.equal(queueOwnedWorkspaceSend(send, storage), true);
  await flushOwnedWorkspaceSends('owner', transport, signal(), storage);
  await flushOwnedWorkspaceSends('owner', transport, signal(), storage);
  const [row] = listOwnedWorkspaceSends('owner', storage);
  assert.equal(row.state, 'unknown');
  assert.equal(requestOwnedWorkspaceCancel(row, storage), false);
  assert.equal(clearOwnedWorkspaceRow(row, storage), true);
  assert.deepEqual(listOwnedWorkspaceSends('owner', storage), []);
  assert.equal(submits, 1);
  assert.equal(queueOwnedWorkspaceSend({ ...send, clientId: 'pending-one' }, storage), true);
  assert.equal(clearOwnedWorkspaceRow(send, storage), false);
  assert.deepEqual(listOwnedWorkspaceSends('owner', storage).map(entry => entry.clientId), ['pending-one']);
});

test('only a settled row can be discarded, never a local, queued or delivering one', async () => {
  const storage = storageFixture();
  const local = { ...send, clientId: 'local-row' };
  assert.equal(queueOwnedWorkspaceSend(local, storage), true);
  assert.equal(clearOwnedWorkspaceRow(local, storage), false);
  const queued = { ...send, clientId: 'queued-row' };
  assert.equal(queueOwnedWorkspaceSend(queued, storage), true);
  await flushOwnedWorkspaceSends('owner', {
    async enqueue() { return { state: 'queued', sourceOnline: true }; },
    async status() { return { state: 'queued', sourceOnline: true }; },
  }, signal(), storage);
  const queuedRow = listOwnedWorkspaceSends('owner', storage).find(row => row.clientId === 'queued-row');
  assert.equal(queuedRow.state, 'queued');
  assert.equal(clearOwnedWorkspaceRow(queuedRow, storage), false);
  const delivering = { ...send, clientId: 'delivering-row' };
  assert.equal(queueOwnedWorkspaceSend(delivering, storage), true);
  await flushOwnedWorkspaceSends('owner', {
    async enqueue() { return { state: 'delivering', sourceOnline: true }; },
    async status() { return { state: 'delivering', sourceOnline: true }; },
  }, signal(), storage);
  const deliveringRow = listOwnedWorkspaceSends('owner', storage).find(row => row.clientId === 'delivering-row');
  assert.equal(deliveringRow.state, 'delivering');
  assert.equal(clearOwnedWorkspaceRow(deliveringRow, storage), false);
});

test('a rejection after a lost submit response does not make a previously attempted message editable', async () => {
  const storage = storageFixture();
  let submits = 0;
  const transport = {
    async enqueue() {
      if (++submits === 1) throw new Error('lost acknowledgement');
      throw Object.assign(new Error('source removed'), { status: 404 });
    },
  };
  assert.equal(queueOwnedWorkspaceSend(send, storage), true);
  await flushOwnedWorkspaceSends('owner', transport, signal(), storage);
  await flushOwnedWorkspaceSends('owner', transport, signal(), storage);
  assert.equal(listOwnedWorkspaceSends('owner', storage)[0].state, 'unknown');
  assert.equal(submits, 2);
});

test('directory sends are invisible to legacy consumers and keep their exact selection across retries', async () => {
  const storage = storageFixture();
  const target = { ...send, directoryKey: 'a'.repeat(64) };
  assert.equal(queueOwnedWorkspaceSend({ ...send, directoryKey: '' }, storage), false);
  assert.equal(queueOwnedWorkspaceSend(target, storage), true);
  const key = storage.key(0);
  assert.ok(!key.startsWith('agentroom.owned-workspace-outbox.'));
  const attempts = [];
  const transport = { async enqueue(row) {
    attempts.push(row.directoryKey);
    if (attempts.length === 1) throw new Error('offline');
    return { state: 'queued', sourceOnline: true };
  } };
  await flushOwnedWorkspaceSends('owner', transport, signal(), storage);
  await flushOwnedWorkspaceSends('owner', transport, signal(), storage);
  assert.deepEqual(attempts, [target.directoryKey, target.directoryKey]);
  const saved = JSON.parse(storage.getItem(key));
  delete saved.directoryKey;
  storage.setItem(key, JSON.stringify(saved));
  assert.deepEqual(listOwnedWorkspaceSends('owner', storage), []);
  assert.equal(queueOwnedWorkspaceSend({ ...send, clientId: 'plain' }, storage), true);
  assert.deepEqual(listOwnedWorkspaceSends('owner', storage).map(row => row.clientId), ['plain']);
});

test('an offline enqueue stays local and retries with the same id after reconnect', async () => {
  const storage = storageFixture();
  const enqueues = [];
  const transport = {
    async enqueue(entry) {
      enqueues.push(entry.clientId);
      if (enqueues.length === 1) throw new TypeError('Failed to fetch');
      return { state: 'queued', sourceOnline: true };
    },
    async status() { return { state: 'delivered', messageId: 'source-message' }; },
  };
  assert.equal(queueOwnedWorkspaceSend(send, storage), true);
  await flushOwnedWorkspaceSends('owner', transport, signal(), storage);
  let [row] = listOwnedWorkspaceSends('owner', storage);
  assert.equal(row.state, 'local');
  assert.equal(row.clientId, send.clientId);
  await flushOwnedWorkspaceSends('owner', transport, signal(), storage);
  [row] = listOwnedWorkspaceSends('owner', storage);
  assert.equal(row.state, 'queued');
  assert.deepEqual(enqueues, [send.clientId, send.clientId]);
  await flushOwnedWorkspaceSends('owner', transport, signal(), storage);
  [row] = listOwnedWorkspaceSends('owner', storage);
  assert.equal(row.state, 'delivered');
  assert.equal(row.messageId, 'source-message');
});

test('switching accounts flushes only that account outbox and keeps the other intact', async () => {
  const storage = storageFixture();
  const first = { ...send, actorCode: 'first-account', clientId: 'first-row' };
  const second = { ...send, actorCode: 'second-account', clientId: 'second-row' };
  assert.equal(queueOwnedWorkspaceSend(first, storage), true);
  assert.equal(queueOwnedWorkspaceSend(second, storage), true);
  const sent = [];
  const transport = {
    async enqueue(entry) { sent.push(entry.actorCode + ':' + entry.clientId); return { state: 'queued', sourceOnline: true }; },
    async status() { return { state: 'queued', sourceOnline: true }; },
  };
  await flushOwnedWorkspaceSends('second-account', transport, signal(), storage);
  assert.deepEqual(sent, ['second-account:second-row']);
  assert.deepEqual(listOwnedWorkspaceSends('first-account', storage).map(row => row.state), ['local']);
  await flushOwnedWorkspaceSends('first-account', transport, signal(), storage);
  assert.deepEqual(sent, ['second-account:second-row', 'first-account:first-row']);
  assert.equal(listOwnedWorkspaceSends('second-account', storage)[0].state, 'queued');
});

test('a revoked or changed account session leaves its outbox row for the next matching sign-in', async () => {
  const storage = storageFixture();
  assert.equal(queueOwnedWorkspaceSend(send, storage), true);
  const revoked = {
    async enqueue() { throw Object.assign(new Error('login changed'), { status: 401, code: 'friend_login_changed' }); },
  };
  await flushOwnedWorkspaceSends('owner', revoked, signal(), storage);
  let [row] = listOwnedWorkspaceSends('owner', storage);
  assert.equal(row.state, 'local');
  assert.equal(row.clientId, send.clientId);
  const enqueues = [];
  const transport = {
    async enqueue(entry) { enqueues.push(entry.clientId); return { state: 'queued', sourceOnline: true }; },
    async status() { return { state: 'queued', sourceOnline: true }; },
  };
  await flushOwnedWorkspaceSends('owner', transport, signal(), storage);
  assert.deepEqual(enqueues, [send.clientId]);
  [row] = listOwnedWorkspaceSends('owner', storage);
  assert.equal(row.state, 'queued');
});

test('same-conversation sends keep their enqueue order across equal timestamps and clock rollback', async () => {
  const storage = storageFixture();
  const now = Date.now();
  const first = { ...send, clientId: 'z-first', createdAt: new Date(now).toISOString() };
  const second = { ...send, clientId: 'a-second', createdAt: new Date(now).toISOString() };
  const rolledBack = { ...send, clientId: 'm-clock', createdAt: new Date(now - 60_000).toISOString() };
  assert.equal(queueOwnedWorkspaceSend(first, storage), true);
  assert.equal(queueOwnedWorkspaceSend(second, storage), true);
  assert.equal(queueOwnedWorkspaceSend(rolledBack, storage), true);
  assert.deepEqual(listOwnedWorkspaceSends('owner', storage).map(row => row.clientId),
    ['z-first', 'a-second', 'm-clock']);
  const attempts = [];
  let failFirst = true;
  const transport = {
    async enqueue(row) {
      attempts.push(row.clientId);
      if (row.clientId === 'z-first' && failFirst) { failFirst = false; throw new TypeError('offline'); }
      return { state: 'queued', sourceOnline: true };
    },
    async status() { return { state: 'queued', sourceOnline: true }; },
  };
  await flushOwnedWorkspaceSends('owner', transport, signal(), storage);
  assert.deepEqual(attempts, ['z-first'], 'a transient failure blocks the later messages in the same conversation');
  assert.deepEqual(listOwnedWorkspaceSends('owner', storage).map(row => row.state), ['local', 'local', 'local']);
  await flushOwnedWorkspaceSends('owner', transport, signal(), storage);
  assert.deepEqual(attempts, ['z-first', 'z-first', 'a-second', 'm-clock']);
  assert.deepEqual(listOwnedWorkspaceSends('owner', storage).map(row => row.state), ['queued', 'queued', 'queued']);
});

test('a blocked conversation does not hold back another conversation and an unknown head is reconciled first', async () => {
  const storage = storageFixture();
  const one = { ...send, threadId: 'one', clientId: 'one-a' };
  const two = { ...send, threadId: 'two', clientId: 'two-a' };
  assert.equal(queueOwnedWorkspaceSend(one, storage), true);
  assert.equal(queueOwnedWorkspaceSend(two, storage), true);
  let releaseOne;
  const gate = new Promise(resolve => { releaseOne = resolve; });
  const started = [], accepted = [];
  const transport = {
    async enqueue(row) {
      started.push(row.clientId);
      if (row.threadId === 'one') { await gate; throw new TypeError('offline'); }
      accepted.push(row.clientId);
      return { state: 'queued', sourceOnline: true };
    },
    async status() { return { state: 'queued', sourceOnline: true }; },
  };
  const flushing = flushOwnedWorkspaceSends('owner', transport, signal(), storage);
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.ok(started.includes('one-a') && started.includes('two-a'));
  assert.deepEqual(accepted, ['two-a']);
  releaseOne();
  await flushing;
  const rows = new Map(listOwnedWorkspaceSends('owner', storage).map(row => [row.clientId, row.state]));
  assert.equal(rows.get('one-a'), 'local');
  assert.equal(rows.get('two-a'), 'queued');

  const unknownStorage = storageFixture();
  const head = { ...send, clientId: 'head' }, tail = { ...send, clientId: 'tail' };
  assert.equal(queueOwnedWorkspaceSend(head, unknownStorage), true);
  assert.equal(queueOwnedWorkspaceSend(tail, unknownStorage), true);
  const order = [];
  const unknownTransport = {
    async enqueue(row) {
      order.push('enqueue:' + row.clientId);
      return row.clientId === 'head' ? { state: 'unknown' } : { state: 'queued', sourceOnline: true };
    },
    async status(row) {
      order.push('status:' + row.clientId);
      return { state: 'delivered', messageId: 'source-head' };
    },
  };
  await flushOwnedWorkspaceSends('owner', unknownTransport, signal(), unknownStorage);
  assert.deepEqual(order, ['enqueue:head']);
  assert.deepEqual(listOwnedWorkspaceSends('owner', unknownStorage).map(row => [row.clientId, row.state]),
    [['head', 'unknown'], ['tail', 'local']]);
  await flushOwnedWorkspaceSends('owner', unknownTransport, signal(), unknownStorage);
  assert.deepEqual(order, ['enqueue:head', 'status:head', 'enqueue:tail']);
  assert.equal(listOwnedWorkspaceSends('owner', unknownStorage).find(row => row.clientId === 'head').state, 'delivered');
  const tailRow = listOwnedWorkspaceSends('owner', unknownStorage).find(row => row.clientId === 'tail');
  assert.equal(tailRow.state, 'queued');
});

test('retry replaces only a confirmed rejection, once, with the same target and no stale attempt flags', async () => {
  const storage = storageFixture();
  const scoped = { ...send, directoryKey: 'a'.repeat(64), accountOrigin: 'https://friends.example' };
  const rows = () => listOwnedWorkspaceSends('owner', storage, scoped.accountOrigin);
  queueOwnedWorkspaceSend(scoped, storage);
  const flush = state => flushOwnedWorkspaceSends('owner', { enqueue: async () => ({ state }) }, signal(), storage, scoped.accountOrigin);
  await flush('unavailable');
  const [failed] = rows();
  const full = { ...storage, setItem() { throw new Error('storage full'); } };
  assert.equal(await retryOwnedWorkspaceSend(failed, full), false);
  assert.deepEqual(rows(), [failed]);
  await Promise.all([retryOwnedWorkspaceSend(failed, storage), retryOwnedWorkspaceSend(failed, storage)]);
  const [next] = rows();
  assert.notEqual(next.clientId, scoped.clientId);
  const echo = { role: 'user', queued: true, outgoingClientId: scoped.clientId };
  assert.equal(isRetriedWorkspaceEcho('owner', scoped.accountOrigin, echo, storage), true);
  assert.equal(isRetriedWorkspaceEcho('owner', scoped.accountOrigin, { ...echo, queued: false }, storage), false);
  assert.equal(isRetriedWorkspaceEcho('owner', 'https://other.example', echo, storage), false);
  assert.deepEqual(rows(), [{ ...scoped, state: 'local', clientId: next.clientId, createdAt: next.createdAt }]);
  await flush('unknown');
  await retryOwnedWorkspaceSend(rows()[0], storage);
  assert.deepEqual(rows(), [{ ...next, attempted: true, state: 'unknown' }]);
});

test('input during delivery drains in order without a polling delay or feedback loop', async () => {
  const storage = storageFixture(), controller = new AbortController();
  const entered = Promise.withResolvers(), release = Promise.withResolvers();
  const delivered = [];
  const transport = {
    async enqueue(row) {
      delivered.push(row.text);
      if (delivered.length === 1) { entered.resolve(); await release.promise; }
      wake(false); // the worker's own status write
      return { state: 'delivered', messageId: row.clientId };
    },
  };
  let batches = 0;
  const wake = ownedSendPump(() => {
    batches++;
    return flushOwnedWorkspaceSends(send.actorCode, transport, controller.signal, storage);
  }, controller.signal);
  queueOwnedWorkspaceSend(send, storage);
  const pending = wake(true);
  await entered.promise;
  for (const text of ['second', 'third']) {
    queueOwnedWorkspaceSend({ ...send, clientId: crypto.randomUUID(), text }, storage);
    wake(true);
  }
  assert.deepEqual(delivered, [send.text]);
  release.resolve();
  await pending;
  assert.deepEqual(delivered, [send.text, 'second', 'third']);
  assert.equal(batches, 2);
  controller.abort();
  assert.equal(wake(true), undefined);
});
