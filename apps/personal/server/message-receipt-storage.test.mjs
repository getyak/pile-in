import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createPersonalServer } from './index.mjs';
import { Messenger } from './messenger.mjs';
import { APIError, PersonalStore } from './store.mjs';
import { createWorkspaceAgentChats } from './workspace-agent-chats.mjs';

const agentId = 'agent_claude';
const scope = { ownerCode: 'owner-fixture', sourceId: 'mac-fixture' };

function workspaceFixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'agentroom-receipt-storage-'));
  let store = new PersonalStore(directory);
  const open = () => {
    const messenger = new Messenger(store);
    messenger.sync({ agents: [{ id: 'claude', name: 'Claude Code', installed: true,
      execution: { supported: true }, auth: { status: 'configured' } }] });
    store.put('contact', { ...store.require('contact', agentId), added: true });
    const chats = createWorkspaceAgentChats({ store, messenger, accountIM: () => false, selectedAgents: new Set([agentId]),
      appendMessage: (thread, body, options) => messenger.appendMessage(thread, body, input => ({ ...input, attachments: [] }), 'self', options),
      onThreadChanged: () => {}, missing: () => new APIError(404, 'missing', 'Conversation unavailable'), durableSendScope: () => scope });
    return { chats, messenger };
  };
  t.after(() => { store?.close(); rmSync(directory, { recursive: true, force: true }); });
  return { directory, open, get store() { return store; }, restart() { store.close(); store = new PersonalStore(directory); } };
}

test('message idempotency receipts keep only the sent message id and replays stay stable', t => {
  const f = workspaceFixture(t);
  const { chats, messenger } = f.open();
  const { id: threadId } = messenger.createChat({ kind: 'direct', memberIds: [agentId] });
  const sends = Array.from({ length: 50 }, (_, index) => ({ text: 'short message ' + index, clientId: randomUUID() }));
  for (const command of sends) chats.send(threadId, command);
  const idempotency = route => f.store.db.prepare(
    'SELECT count(*) AS count, coalesce(sum(length(body)), 0) AS bytes, coalesce(max(length(body)), 0) AS largest FROM idempotency WHERE route=?'
  ).get(route);
  const route = 'threads:' + threadId + ':messages';
  const stored = idempotency(route);
  assert.equal(stored.count, 50);
  assert.ok(stored.largest < 200, 'each receipt stores only the message id, not the thread transcript');
  assert.ok(stored.bytes < 50 * 200, 'receipt storage is linear in the message count');
  const thread = f.store.require('thread', threadId);
  assert.equal(thread.messages.length, 50);
  const messageId = thread.messages.find(message => message.text === sends[0].text).id;
  assert.deepEqual(f.store.replay(route, sends[0].clientId, sends[0]).value, { ownedMessageId: messageId });
  const before = f.store.require('thread', threadId).messages.length;
  const replay = chats.send(threadId, sends[0]);
  assert.equal(f.store.require('thread', threadId).messages.length, before, 'a replay never appends another message');
  assert.equal(replay.thread.messages.find(message => message.text === sends[0].text).id, messageId);
});

test('a legacy full-thread receipt is compacted on open and still replays', t => {
  const f = workspaceFixture(t);
  const { chats, messenger } = f.open();
  const { id: threadId } = messenger.createChat({ kind: 'direct', memberIds: [agentId] });
  const command = { text: 'legacy receipt', clientId: randomUUID() };
  chats.send(threadId, command);
  const route = 'threads:' + threadId + ':messages';
  const legacy = f.store.require('thread', threadId);
  f.store.db.prepare('UPDATE idempotency SET body=? WHERE route=? AND key=?')
    .run(JSON.stringify(legacy), route, command.clientId);
  f.store.db.exec('PRAGMA user_version=1');
  const messageId = legacy.messages.find(message => message.text === command.text).id;
  f.restart();
  const row = f.store.db.prepare('SELECT body FROM idempotency WHERE route=? AND key=?').get(route, command.clientId);
  assert.deepEqual(JSON.parse(row.body), { ownedMessageId: messageId });
  assert.deepEqual(f.store.replay(route, command.clientId, command).value, { ownedMessageId: messageId });
  assert.equal(f.store.db.prepare('PRAGMA user_version').get().user_version, 2);
});

test('legacy compaction visits all matching rows and preserves other receipts', t => {
  const f = workspaceFixture(t);
  const route = 'threads:legacy:messages';
  const insert = f.store.db.prepare('INSERT INTO idempotency VALUES (?, ?, ?, ?)');
  const legacy = i => JSON.stringify({ messages: [{ role: 'user', id: 'm' + i }, { role: 'assistant', id: 'other' }] });
  const unchanged = ['bad json', 'null', '{"messages":[]}', '{"ownedMessageId":"already"}', '{"messages":[{"role":"assistant"}]}'];
  f.store.transaction(() => {
    for (let i = 0; i < 301; i++) insert.run(route, 'key' + i, 'fp', legacy(i));
    unchanged.forEach((body, i) => insert.run(route, 'unchanged' + i, 'fp', body));
    insert.run('other', 'key0', 'fp', legacy(0));
    f.store.db.exec('PRAGMA user_version=1');
  });
  f.restart();
  const read = f.store.db.prepare('SELECT body FROM idempotency WHERE route=? AND key=?');
  for (let i = 0; i < 301; i++) assert.deepEqual(JSON.parse(read.get(route, 'key' + i).body), { ownedMessageId: 'm' + i });
  unchanged.forEach((body, i) => assert.equal(read.get(route, 'unchanged' + i).body, body));
  assert.equal(read.get('other', 'key0').body, legacy(0));
});

test('a compact receipt survives a restart and replays without appending again', t => {
  const f = workspaceFixture(t);
  const { chats, messenger } = f.open();
  const { id: threadId } = messenger.createChat({ kind: 'direct', memberIds: [agentId] });
  const command = { text: 'survives restart', clientId: randomUUID() };
  chats.send(threadId, command);
  const route = 'threads:' + threadId + ':messages';
  const messageId = f.store.require('thread', threadId).messages.find(message => message.text === command.text).id;
  f.restart();
  const reopened = f.open();
  const replay = reopened.chats.send(threadId, command);
  assert.equal(f.store.require('thread', threadId).messages.length, 1);
  assert.equal(replay.thread.messages[0].id, messageId);
  assert.deepEqual(f.store.replay(route, command.clientId, command).value, { ownedMessageId: messageId });
});

test('the HTTP message route stores a compact receipt and replays the current thread', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'agentroom-receipt-http-'));
  const agent = { id: 'codex', name: 'Codex', installed: true, auth: { status: 'configured' }, execution: { supported: true },
    profile: { agentId: 'codex', defaults: { provider: 'synthetic', model: 'fixture-model', thinking: 'medium' }, models: [],
      providers: ['synthetic'], thinkingLevels: ['medium'], modelThinkingLevels: {}, fingerprint: 'fixture' } };
  let app;
  t.after(async () => { try { await app?.close(); } finally { rmSync(directory, { recursive: true, force: true }); } });
  app = await createPersonalServer({ dataDir: directory, port: 0, codexCommand: '/missing-roo-synthetic',
    discoverLocalAgents: async () => ({ agents: [agent], checkedAt: new Date().toISOString() }),
    executeLocalAgent: async () => ({ markdown: 'Isolated reply' }) });
  await app.listen();
  const base = 'http://127.0.0.1:' + app.address().port + '/api';
  const boot = await (await fetch(base + '/bootstrap')).json();
  const threadId = boot.workspace.guide.threadId;
  const send = async (clientId, text) => {
    const response = await fetch(base + '/threads/' + threadId + '/messages', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text, clientId }) });
    assert.equal(response.status, 200);
    return response.json();
  };
  const clientId = 'http-receipt-storage-fixture';
  const first = await send(clientId, 'compact receipt please');
  const row = app.store.db.prepare('SELECT body FROM idempotency WHERE route=? AND key=?').get('threads:' + threadId + ':messages', clientId);
  assert.ok(Buffer.byteLength(row.body) < 200);
  assert.deepEqual(JSON.parse(row.body), { ownedMessageId: first.messages.find(message => message.role === 'user' && message.text === 'compact receipt please').id });
  const replay = await send(clientId, 'compact receipt please');
  assert.equal(replay.id, threadId);
  assert.equal(replay.messages.filter(message => message.role === 'user' && message.text === 'compact receipt please').length, 1);
  assert.ok(app.store.require('thread', threadId).messages.some(message => message.id === replay.messages[0].id));
});
