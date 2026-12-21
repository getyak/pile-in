import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once, EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Messenger } from './messenger.mjs';
import { createOwnedWorkspaceWorker } from './owned-workspace-worker.mjs';
import { PersonalWorker } from './runtime.mjs';
import { APIError, PersonalStore } from './store.mjs';
import { audienceVersion, createWorkspaceAgentChats, workspaceMember } from './workspace-agent-chats.mjs';

const scope = { ownerCode: 'owner-fixture', sourceId: 'mac-fixture' };
const agentId = 'agent_claude';
const assertFreshGrant = () => {};
const inventory = status => ({ agents: [{ id: 'claude', name: 'Claude Code', installed: true,
  execution: { supported: true }, auth: { status } }] });

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'agentroom-durable-send-'));
  let store;
  t.after(async () => {
    store?.close();
    await rm(directory, { recursive: true, force: true });
  });
  const changes = [];
  function open(status, accountIM = false, selected = [agentId]) {
    store = new PersonalStore(directory);
    const messenger = new Messenger(store);
    messenger.sync(inventory(status));
    store.put('contact', { ...store.require('contact', agentId), added: true });
    const chats = createWorkspaceAgentChats({ store, messenger, accountIM: () => accountIM, selectedAgents: new Set(selected),
      appendMessage: (thread, body, options) => messenger.appendMessage(thread, body, input => ({ ...input, attachments: [] }), 'self', options),
      onThreadChanged: (threadId, dispatched) => changes.push({ threadId, dispatched }),
      missing: () => new APIError(404, 'missing', 'Conversation unavailable'), durableSendScope: () => scope });
    return { chats, messenger };
  }
  return { open, changes, get store() { return store; }, close() { store.close(); store = null; } };
}

test('a durable source send survives missing login, lost receipts and a workspace restart', async t => {
  const f = await fixture(t);
  let current = f.open('required');
  const { id: threadId } = current.messenger.createChat({ kind: 'direct', memberIds: [agentId] });
  const command = { agentId, threadId, clientId: randomUUID(), text: 'Reply once, please.' };
  const receipt = current.chats.receiveDurableSend(command, assertFreshGrant);
  assert.deepEqual(current.chats.receiveDurableSend(command, assertFreshGrant), receipt);
  assert.deepEqual(f.store.require('thread', threadId).messages.map(message => message.id), [receipt.messageId]);
  assert.equal(f.store.require('thread', threadId).runs.length, 0);
  const waiting = current.chats.run({ operation: 'read', agentId, threadId }).thread.messages[0];
  assert.equal(waiting.executionState, 'waiting-login');
  assert.equal(waiting.outgoingClientId, command.clientId);
  assert.equal(current.chats.threadDetail(f.store.require('thread', threadId)).thread.messages[0].outgoingClientId, undefined);
  f.close();

  current = f.open('required');
  assert.equal(current.chats.hasDeferredSends(), true);
  current.chats.resumeDeferredSends();
  assert.equal(f.store.require('thread', threadId).runs.length, 0);
  current.messenger.sync(inventory('configured'));
  current.chats.resumeDeferredSends();
  current.chats.resumeDeferredSends();
  assert.deepEqual(current.chats.receiveDurableSend(command, assertFreshGrant), receipt);
  const thread = f.store.require('thread', threadId);
  assert.deepEqual(thread.messages.map(message => message.id), [receipt.messageId]);
  assert.deepEqual(thread.runs.map(run => run.messageId), [receipt.messageId]);
  assert.equal(f.changes.filter(change => change.dispatched).length, 1);
  assert.equal(current.chats.hasDeferredSends(), false);

  let invocations = 0;
  const events = new EventEmitter();
  const worker = new PersonalWorker(f.store, { executeLocalAgent: async ({ id }) => {
    assert.equal(id, 'claude');
    invocations++;
    return { markdown: 'Isolated reply' };
  } }, () => {
    if (f.store.require('thread', threadId).runs.at(-1).status === 'completed') events.emit('complete');
  });
  const timeout = setTimeout(() => events.emit('error', new Error('Fixture reply did not complete')), 10_000);
  try {
    const complete = once(events, 'complete');
    worker.start();
    await complete;
    assert.equal(invocations, 1);
    assert.deepEqual(current.chats.run({ operation: 'read', agentId, threadId }).thread.messages.map(message => [message.role, message.text]),
      [['user', command.text], ['assistant', 'Isolated reply']]);
  } finally {
    clearTimeout(timeout);
    await worker.close();
  }
});

test('an explicit retry targets one definitely failed run and reuses the delivered message', async t => {
  const f = await fixture(t);
  const { chats, messenger } = f.open('configured');
  const { id: threadId } = messenger.createChat({ kind: 'direct', memberIds: [agentId] });
  const command = { agentId, threadId, clientId: randomUUID(), text: 'Reply once, please.' };
  const { messageId } = chats.receiveDurableSend(command, assertFreshGrant);
  chats.resumeDeferredSends();
  const [first] = f.store.require('thread', threadId).runs;
  f.store.updateThread(threadId, thread => { thread.runs[0].status = 'blocked'; });
  const read = () => chats.run({ operation: 'read', agentId, threadId }).thread.messages[0];
  assert.equal(read().replyRetryRunId, first.id);
  const retry = { operation: 'retry-delivered', agentId, threadId, messageId, runId: first.id, clientId: randomUUID() };
  chats.run(retry);
  chats.run(retry);
  f.store.updateThread(threadId, thread => { thread.runs[1].status = 'blocked'; });
  assert.throws(() => chats.run({ ...retry, clientId: randomUUID() }));
  f.store.updateThread(threadId, thread => { thread.runs[1].deliveryState = 'unknown'; });
  assert.equal(read().replyRetryRunId, undefined);
  const thread = f.store.require('thread', threadId);
  assert.deepEqual(thread.messages.map(message => message.id), [messageId]);
  assert.deepEqual(thread.runs.map(run => run.messageId), [messageId, messageId]);
});

test('the source claims a signaled durable send and acknowledges only a committed message', async t => {
  const events = new EventEmitter();
  const command = { agentId, threadId: 'fixture-thread', clientId: randomUUID(), text: 'Reply once, please.' };
  const calls = [];
  let accepted = false;
  const worker = createOwnedWorkspaceWorker({
    captureSession: () => ({ id: 'fixture-session', current: () => true }),
    source: () => scope,
    nextEpoch: () => 1,
    authorize: current => assert.equal(current(), true),
    refreshAgents: async () => calls.push('refresh'),
    beginMutation: () => () => {},
    chats: {
      receiveDurableSend: request => {
        assert.deepEqual(request, command);
        accepted = true;
        return { messageId: 'fixture-message' };
      },
      hasDeferredSends: () => false,
      resumeDeferredSends: () => {},
    },
    async send(input) {
      calls.push(input.action);
      if (input.action === 'owned-workspace-claim') return { request: null, durableSendPending: true };
      if (input.action === 'owned-workspace-send-claim') return { request: command, validForMs: 4000 };
      if (input.action === 'owned-workspace-send-finish') {
        assert.equal(accepted, true);
        events.emit('finish', input);
      }
      return { ok: true };
    },
  });
  t.after(() => worker.stop());
  const finished = once(events, 'finish', { signal: AbortSignal.timeout(1000) });
  worker.start();
  const [receipt] = await finished;
  assert.equal(receipt.clientId, command.clientId);
  assert.equal(receipt.agentId, command.agentId);
  assert.equal(receipt.threadId, command.threadId);
  assert.deepEqual(receipt.result, { messageId: 'fixture-message' });
  assert.deepEqual(calls, ['owned-workspace-claim', 'refresh', 'owned-workspace-send-claim', 'owned-workspace-send-finish']);
});

for (const expiry of ['after the claim response', 'during the SQLite write']) test(`an expired claim ${expiry} leaves no writes and a fresh claim can recover`, async t => {
  const f = await fixture(t);
  const { chats, messenger } = f.open('required');
  const { id: threadId } = messenger.createChat({ kind: 'direct', memberIds: [agentId] });
  const command = { agentId, threadId, clientId: randomUUID(), text: 'A claim delayed by sleep' };
  const events = new EventEmitter();
  let wall = Date.now(), issued = 0, stateAfterExpiredClaim;
  const acceptedOn = [];
  t.mock.method(Date, 'now', () => wall);
  const put = f.store.put.bind(f.store);
  t.mock.method(f.store, 'put', (kind, body) => {
    const saved = put(kind, body);
    if (issued === 1 && kind === 'owned_workspace_send_receipt' && expiry === 'during the SQLite write') wall += 4010;
    return saved;
  });
  const worker = createOwnedWorkspaceWorker({
    captureSession: () => ({ id: 'fixture-session', current: () => true }),
    source: () => scope,
    nextEpoch: () => 1,
    authorize: current => assert.equal(current(), true),
    refreshAgents: async () => {},
    beginMutation: () => () => {},
    chats: {
      ...chats,
      receiveDurableSend(request, assertGrantCurrent) {
        const receipt = chats.receiveDurableSend(request, assertGrantCurrent);
        acceptedOn.push(issued);
        return receipt;
      },
    },
    async send(input) {
      if (input.action === 'owned-workspace-claim') return { request: null, durableSendPending: true };
      if (input.action === 'owned-workspace-send-claim') {
        if (++issued === 1 && expiry === 'after the claim response') wall += 4010;
        if (issued === 2) {
          const thread = f.store.require('thread', threadId);
          stateAfterExpiredClaim = [thread.messages.length, thread.runs.length,
            f.store.list('owned_workspace_deferred_send').length, f.store.list('owned_workspace_send_receipt').length,
            f.store.db.prepare('SELECT count(*) AS n FROM idempotency WHERE key=?').get(command.clientId).n];
        }
        return { request: command, validForMs: 4000 };
      }
      if (input.action === 'owned-workspace-send-finish') events.emit('finish');
      return { ok: true };
    },
  });
  const timeout = setTimeout(() => events.emit('error', new Error('Fresh claim did not recover')), 5000);
  try {
    const finished = once(events, 'finish');
    worker.start();
    await finished;
    assert.deepEqual(acceptedOn, [2]);
    assert.deepEqual(stateAfterExpiredClaim, [0, 0, 0, 0, 0]);
    const thread = f.store.require('thread', threadId);
    assert.deepEqual(thread.messages.map(message => message.text), [command.text]);
    assert.equal(thread.runs.length, 0);
  } finally {
    clearTimeout(timeout);
    await worker.stop();
  }
});

test('synced group quote text does not choose Agents or override a leading mention in the reply', async t => {
  const f = await fixture(t);
  const other = 'agent_codex';
  const { chats, messenger } = f.open('configured', true, [agentId, other]);
  messenger.sync({ agents: [...inventory('configured').agents,
    { ...inventory('configured').agents[0], id: 'codex', name: 'Codex' }] });
  f.store.put('contact', { ...f.store.require('contact', other), added: true });
  const group = messenger.createChat({ kind: 'group', memberIds: [agentId, other], title: 'Private' });
  const handle = id => f.store.require('contact', id).handle;
  const request = { agentId: 'pile-in-dialog', clientId: randomUUID(), threadId: group.id,
    text: `> @all
> @${handle(other)} earlier request

@${handle(agentId)} only you`, audience: audienceVersion(group) };
  const receipt = chats.receiveDurableSend(request, assertFreshGrant);
  assert.deepEqual(chats.receiveDurableSend(request, assertFreshGrant), receipt);
  const saved = f.store.require('thread', group.id);
  assert.deepEqual(saved.messages.map(message => message.text), [request.text]);
  assert.deepEqual(saved.runs.map(run => run.contactId), [agentId]);
  assert.deepEqual(saved.runs[0].conversationSnapshot.attention.addressedContactIds, [agentId]);
});

test('account groups apply directory privacy to rosters and author prefixes, preserving user text', async t => {
  const f = await fixture(t);
  const { chats, messenger } = f.open('configured', true);
  f.store.put('contact', { id: 'person', name: 'Alex', kind: 'human', color: 'blue' });
  const group = messenger.createChat({ kind: 'group', memberIds: [agentId, 'person'], title: 'Private' });
  const name = 'private.example 的工具';
  f.store.put('connection', { id: 'conn', url: 'https://private.example/mcp', type: 'mcp' });
  f.store.put('contact', { ...f.store.require('contact', agentId), name, binding: { type: 'connection', connectionId: 'conn' } });
  const member = workspaceMember(f.store, agentId);
  assert.equal(member.name, 'MCP');
  const message = { id: 'reply', role: 'assistant', contactId: agentId, contactSnapshot: { name }, text: 'https://example.test' };
  const detail = chats.threadDetail({ ...group, messages: [message] }, undefined, true, true, true);
  assert.equal(detail.thread.messages[0].text, 'MCP · ' + message.text);
  assert.deepEqual(detail.thread.messages[0].groupAuthor, member);
});

test('private dialog delivery is fenced by membership and any guest publication, including retired rooms', async t => {
  const f = await fixture(t);
  const { chats, messenger } = f.open('configured', true);
  f.store.put('contact', { id: 'person', name: 'Alex', kind: 'human', color: 'blue' });
  const group = messenger.createChat({ kind: 'group', memberIds: [agentId, 'person'], title: 'Private' });
  const request = { agentId: 'pile-in-dialog', clientId: randomUUID(), threadId: group.id, text: 'Private input',
    audience: audienceVersion(group) };
  assert.equal(chats.threadAgent(group), request.agentId);
  f.store.put('thread', { ...group, version: group.version + 1 });
  assert.throws(() => chats.receiveDurableSend(request, assertFreshGrant), { status: 404 });
  f.store.put('thread', group);
  f.store.put('play_room', { id: 'publication', threadId: group.id, state: 'published' });
  assert.equal(chats.threadAgent(group), null);
  assert.throws(() => chats.receiveDurableSend(request, assertFreshGrant), { status: 404 });
  f.store.put('play_room', { id: 'publication', threadId: group.id, closedAt: new Date().toISOString() });
  assert.equal(chats.threadAgent(group), null);
  f.store.delete('play_room', 'publication');
  assert.equal(chats.threadAgent({ ...group, messages: [{ groupShareId: 'old-share' }] }), null);
  assert.equal(chats.threadAgent({ ...group, runs: [{ sharedGroup: { id: 'old-share' } }] }), null);
  assert.equal(f.store.require('thread', group.id).messages.length, 0);
});

test('Scout retry is restricted to the original failed execution and never appends a second question', async t => {
  const f = await fixture(t);
  const { chats, messenger } = f.open('configured', true);
  const { id: threadId } = messenger.createChat({ kind: 'direct', memberIds: [agentId] });
  f.store.put('contact', { ...f.store.require('contact', agentId), systemRole: 'guide' });
  f.store.put('setting', { id: 'workspace-guide', threadId, contactId: agentId });
  const target = { agentId: 'pile-in-scout', threadId };
  const { messageId } = chats.receiveDurableSend({ ...target, clientId: randomUUID(), text: 'One turn' }, assertFreshGrant);
  chats.resumeDeferredSends();
  f.store.updateThread(threadId, thread => { thread.runs[0].status = 'blocked'; });
  const runId = f.store.require('thread', threadId).runs[0].id;
  const retry = { ...target, operation: 'retry-delivered', messageId, runId, clientId: randomUUID() };
  assert.throws(() => chats.run({ ...retry, operation: 'read' }));
  assert.throws(() => chats.run({ ...retry, runId: 'wrong' }));
  chats.run(retry);
  chats.run(retry);
  const thread = f.store.require('thread', threadId);
  assert.equal(thread.messages.length, 1);
  assert.deepEqual(thread.runs.map(run => run.messageId), [messageId, messageId]);
});
