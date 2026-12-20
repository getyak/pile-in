import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PersonalStore } from './store.mjs';
import { Messenger } from './messenger.mjs';
import { ChatTools, CHAT_TOOLS } from './chat-tools.mjs';
import { Decisions } from './decisions.mjs';
import { MCPAccess } from './mcp-access.mjs';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'agentroom-agent-readonly-tools-')), store = new PersonalStore(dir), messenger = new Messenger(store);
  for (const [id, name, localAgentId] of [['planner', '规划师', 'codex'], ['writer', '编辑', 'claude']]) store.put('contact', {
    id, name, handle: id, kind: 'agent', added: true, binding: { type: 'local', localAgentId }, version: 1, instructions: 'PRIVATE_INSTRUCTIONS', profile: null });
  store.put('contact', { id: 'self', name: '本人', handle: 'self', kind: 'human', version: 1 });
  const thread = messenger.createChat({ kind: 'group', title: '项目组', memberIds: ['planner', 'writer'] });
  thread.messages.push({ id: 'input', role: 'user', text: '请处理', contactId: 'self', recipientIds: thread.memberIds, attachments: [] });
  const run = (id, agent, localAgentId) => ({ id, mode: 'codex', localAgentId, contactId: agent, contactSnapshot: { id: agent, name: agent },
    status: 'running', messageId: 'input', memoryIds: [], artifactReads: [], participantSnapshot: thread.memberIds.map(memberId => ({ id: memberId })),
    participantMemberships: structuredClone(thread.members) });
  thread.runs.push(run('run-planner', 'planner', 'codex'), run('run-writer', 'writer', 'claude'));
  store.put('thread', thread);
  const mcpAccess = new MCPAccess(store);
  const tools = new ChatTools(store, messenger, { mcpAccess });
  const decisions = new Decisions(store, { chatTools: tools });
  t.after(async () => { await tools.close(); await mcpAccess.close(); store.close(); rmSync(dir, { recursive: true, force: true }); });
  let n = 0;
  const context = agent => ({ threadId: thread.id, runId: 'run-' + agent });
  const call = (agent, name, args = {}) => tools.call(context(agent), name, args, 'call-' + (++n));
  return { store, messenger, thread, tools, decisions, mcpAccess, context, call };
}

test('list_my_decisions is read-only and returns only this Agent decisions without previews or results', t => {
  const f = fixture(t);
  for (const name of ['list_my_decisions', 'list_my_services']) {
    const tool = CHAT_TOOLS.find(item => item.name === name);
    assert.equal(tool.annotations.readOnlyHint, true);
    assert.deepEqual(tool.inputSchema.properties, {});
    assert.deepEqual(tool.inputSchema.required, []);
  }
  const pending = f.call('planner', 'send_message', { roomId: f.thread.id, text: 'SECRET_MESSAGE_TEXT' });
  assert.equal(pending.status, 'pending_approval');

  const pendingResult = f.call('planner', 'list_my_decisions');
  assert.equal(pendingResult.scope, 'agent_conversation');
  const pendingEntry = pendingResult.decisions.find(item => item.id === pending.decisionId);
  assert.deepEqual(pendingEntry, { id: pending.decisionId, kind: 'chat_action', operationType: null, state: 'pending',
    createdAt: pendingEntry.createdAt, decided: false, choice: null, decidedAt: null, actionState: 'not_started', deliveryState: 'not_sent' });
  assert.ok(!JSON.stringify(pendingResult).includes('SECRET_MESSAGE_TEXT'));

  f.decisions.respond(pending.decisionId, { clientId: 'reject-once', version: 1, choice: 'reject' }, { type: 'owner' });
  const thread = f.store.require('thread', f.thread.id);
  thread.decisions.push(
    { id: 'dec_writer', kind: 'chat_action', runId: 'run-writer', version: 1, title: 'WRITER_TITLE', summary: 'SECRET_SUMMARY', preview: 'SECRET_PREVIEW',
      payload: { text: 'SECRET_PAYLOAD' }, choices: [], state: 'pending', decision: null, createdAt: '2026-01-03T00:00:00.000Z', deliveryState: 'not_sent', actionState: 'not_started' },
    { id: 'dec_unowned', kind: 'provider_approval', version: 1, title: 'OWNER_TITLE', summary: 'SECRET_SUMMARY', preview: 'SECRET_PREVIEW',
      choices: [], state: 'pending', decision: null, createdAt: '2026-01-04T00:00:00.000Z' },
    { id: 'dec_orphan', kind: 'chat_action', runId: 'run-missing', version: 1, title: 'ORPHAN_TITLE', summary: 'SECRET_SUMMARY', preview: 'SECRET_PREVIEW',
      choices: [], state: 'pending', decision: null, createdAt: '2026-01-05T00:00:00.000Z' },
    { id: 'dec_provider', kind: 'provider_approval', requestType: 'choice', runId: 'run-planner', version: 1, title: 'PROVIDER_TITLE', summary: 'SECRET_SUMMARY',
      preview: 'SECRET_PREVIEW', choices: [{ key: 'SECRET_CHOICE_KEY', label: 'PROVIDER_LABEL' }], state: 'decided', createdAt: '2026-01-02T12:00:00.000Z',
      decision: { choice: 'SECRET_CHOICE_KEY', decidedAt: '2026-01-02T12:30:00.000Z' }, actionState: 'SECRET_ACTION_STATE', deliveryState: 'SECRET_DELIVERY_STATE' },
    { id: 'dec_mcp', requestType: 'authorization', operationType: 'mcp', runId: 'run-planner', version: 1, title: 'MCP_TITLE', summary: 'SECRET_SUMMARY',
      preview: 'SECRET_PREVIEW', payload: { arguments: { secret: 'SECRET_PAYLOAD' } }, choices: [{ key: 'approve', label: '允许' }, { key: 'reject', label: '不执行' }],
      state: 'pending', decision: null, createdAt: '2026-01-02T00:00:00.000Z', deliveryState: 'not_sent', actionState: 'not_started', verificationState: 'not_started' });
  f.store.put('thread', thread);

  const other = f.messenger.createChat({ kind: 'direct', memberIds: ['planner'] });
  other.runs.push({ id: 'run-other', mode: 'codex', localAgentId: 'codex', contactId: 'planner', contactSnapshot: { id: 'planner', name: '规划师' },
    status: 'running', messageId: 'm1', memoryIds: [], artifactReads: [], participantSnapshot: other.memberIds.map(id => ({ id })), participantMemberships: structuredClone(other.members) });
  other.decisions.push({ id: 'dec_other_thread', kind: 'chat_action', runId: 'run-other', version: 1, title: 'ELSEWHERE', summary: 's', preview: 'SECRET_PREVIEW',
    choices: [], state: 'pending', decision: null, createdAt: '2026-01-06T00:00:00.000Z' });
  f.store.put('thread', other);

  const result = f.call('planner', 'list_my_decisions');
  const ids = result.decisions.map(item => item.id);
  assert.ok(ids.includes(pending.decisionId));
  assert.ok(ids.includes('dec_mcp'));
  assert.ok(ids.includes('dec_provider'));
  assert.ok(!ids.includes('dec_writer'));
  assert.ok(!ids.includes('dec_unowned'));
  assert.ok(!ids.includes('dec_orphan'));
  assert.ok(!ids.includes('dec_other_thread'));
  const byId = new Map(result.decisions.map(item => [item.id, item]));
  assert.equal(byId.get(pending.decisionId).state, 'decided');
  assert.equal(byId.get(pending.decisionId).decided, true);
  assert.equal(byId.get(pending.decisionId).choice, 'reject');
  assert.ok(byId.get(pending.decisionId).decidedAt);
  assert.equal(byId.get('dec_mcp').kind, 'authorization');
  assert.equal(byId.get('dec_mcp').operationType, 'mcp');
  assert.equal(byId.get('dec_mcp').state, 'pending');
  assert.equal(byId.get('dec_mcp').decided, false);
  // A provider card bound to this Agent's own run still never exposes its choice key or its unvalidated state strings.
  assert.equal(byId.get('dec_provider').kind, 'provider_approval');
  assert.equal(byId.get('dec_provider').choice, null);
  assert.equal(byId.get('dec_provider').actionState, null);
  assert.equal(byId.get('dec_provider').deliveryState, null);
  const sorted = [...result.decisions].sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  assert.deepEqual(ids, sorted.map(item => item.id));
  const serialized = JSON.stringify(result);
  for (const secret of ['SECRET_MESSAGE_TEXT', 'SECRET_PREVIEW', 'SECRET_PAYLOAD', 'SECRET_SUMMARY', 'WRITER_TITLE', 'OWNER_TITLE', 'ORPHAN_TITLE', 'PRIVATE_INSTRUCTIONS',
    'SECRET_CHOICE_KEY', 'PROVIDER_TITLE', 'PROVIDER_LABEL', 'SECRET_ACTION_STATE', 'SECRET_DELIVERY_STATE']) {
    assert.ok(!serialized.includes(secret), secret);
  }
  for (const item of result.decisions) for (const key of ['preview', 'payload', 'result', 'summary', 'title']) assert.ok(!(key in item), key);

  const writer = f.call('writer', 'list_my_decisions');
  assert.deepEqual(writer.decisions.map(item => item.id), ['dec_writer']);
});

test('list_my_services lists only authorized MCP connections with reauthorization state and no credentials', t => {
  const f = fixture(t);
  const thread = f.store.require('thread', f.thread.id);
  for (const connection of [
    { id: 'trip', name: 'Trip tools', type: 'mcp', url: 'https://tools.example/mcp?token=SECRET_URL', credentialRef: 'SECRET_VAULT_REF', protocolVersion: '2025-11-25', initializedAt: 'test' },
    { id: 'notes', name: 'Notes', type: 'mcp', url: 'https://notes.example/mcp' },
    { id: 'unrelated', name: 'Unrelated', type: 'mcp', url: 'https://unrelated.example/mcp' },
    { id: 'disabled', name: 'Disabled', type: 'mcp', url: 'https://disabled.example/mcp' },
    { id: 'remote', name: 'Remote A2A', type: 'a2a', url: 'https://remote.example/.well-known/agent.json' },
  ]) f.store.put('connection', connection);
  const policy = (id, overrides = {}) => f.store.put('mcp_access', { id, version: 1, enabled: true, contactIds: ['planner'],
    threadIds: [thread.id], threadContactIds: {}, toolNames: ['read_trip'], federatedContactIds: [], agentScopeVersions: {}, threadScopeVersions: {}, globalScopeVersion: 1, ...overrides });
  policy('trip');
  policy('notes', { contactIds: ['writer'], toolNames: [] });
  policy('unrelated', { contactIds: ['writer'], threadIds: ['other-chat'] });
  policy('disabled', { enabled: false });

  const planner = f.call('planner', 'list_my_services');
  assert.deepEqual(planner, { services: [{ connectionId: 'trip', name: 'Trip tools', toolNames: ['read_trip'], allTools: false }] });
  const writer = f.call('writer', 'list_my_services');
  assert.deepEqual(writer, { services: [{ connectionId: 'notes', name: 'Notes', toolNames: [], allTools: true }] });
  const serialized = JSON.stringify([planner, writer]);
  for (const secret of ['SECRET_URL', 'SECRET_VAULT_REF', 'tools.example', 'notes.example', 'credentialRef', 'url', 'PRIVATE_INSTRUCTIONS']) {
    assert.ok(!serialized.includes(secret), secret);
  }
  for (const service of [...planner.services, ...writer.services]) {
    for (const key of ['url', 'credentialRef', 'token', 'authorization_header']) assert.ok(!(key in service), key);
  }

  f.store.put('mcp_oauth_connection', { id: 'trip', status: 'reauthorization_required' });
  assert.equal(f.call('planner', 'list_my_services').services[0].authorization, 'reauthorization_required');
  f.store.put('mcp_oauth_connection', { id: 'trip', status: 'authorization_uncertain' });
  assert.equal(f.call('planner', 'list_my_services').services[0].authorization, 'authorization_uncertain');
  f.store.put('mcp_oauth_connection', { id: 'trip', status: 'authorized' });
  assert.equal('authorization' in f.call('planner', 'list_my_services').services[0], false);

  // An external A2A run is not offered MCP tools on this transport, so it is not told which services exist either.
  assert.deepEqual(f.tools.myServices({ run: { mode: 'connection' }, thread, contact: { id: 'planner' } }), { services: [] });
});

test('decision summaries respect group membership, shared audience and the accepted input cutoff', t => {
  const f = fixture(t);
  const thread = f.store.require('thread', f.thread.id);
  const current = thread.runs[0];
  const add = (id, messageId, change = {}) => {
    thread.runs.push({ ...structuredClone(current), id, messageId, status: 'completed', ...change });
    thread.decisions.push({ id: 'dec_' + id, kind: 'chat_action', runId: id, state: 'pending' });
  };
  const input = thread.messages[0];
  const message = id => ({ ...structuredClone(input), id });
  thread.messages = [message('early'), message('hidden'), message('visible'), input, message('future')];
  thread.messages[1].recipientIds = ['self', 'planner'];
  add('early', 'early');
  add('hidden', 'hidden');
  add('visible', 'visible');
  add('future', 'future');
  add('missing', 'removed');
  add('rebound', 'visible', { localAgentId: 'claude' });
  add('other-profile', 'visible', { contactSnapshot: { id: 'planner', modelProfileId: 'old-profile' } });
  add('old-membership', 'visible');
  thread.runs.at(-1).participantMemberships.find(m => m.contactId === 'planner').membershipId = 'former';
  const joined = thread.members.find(m => m.contactId === 'writer');
  joined.visibleAfterMessageId = 'early';
  current.participantMemberships = structuredClone(thread.members);
  f.store.put('thread', thread);
  const ids = () => f.call('planner', 'list_my_decisions').decisions.map(d => d.id);
  assert.deepEqual(ids(), ['dec_visible']);
  // Removing and re-adding the caller assigns a new membership even with the same contact ID.
  const planner = thread.members.find(m => m.contactId === 'planner');
  planner.membershipId = 'rejoined';
  planner.visibleAfterMessageId = 'visible';
  current.participantMemberships = structuredClone(thread.members);
  f.store.put('thread', thread);
  assert.deepEqual(ids(), []);
});

test('service metadata uses the same live authorization boundary as MCP discovery', t => {
  const f = fixture(t);
  f.store.put('connection', { id: 'trip', type: 'mcp', name: 'Trip tools', url: 'https://tools.example/mcp' });
  f.store.put('mcp_access', { id: 'trip', enabled: true, threadIds: [f.thread.id], contactIds: ['planner'], toolNames: [] });
  f.mcpAccess.options.canPublish = () => false;
  assert.throws(() => f.call('planner', 'list_my_services'), { code: 'mcp_access_changed' });
});

test('remote rebinding cannot inherit local decisions or a former endpoint identity', t => {
  const f = fixture(t);
  const thread = f.store.require('thread', f.thread.id);
  const contact = f.store.require('contact', 'planner');
  const connection = { id: 'remote', type: 'a2a', url: 'https://remote.example/agent' };
  f.store.put('connection', connection);
  f.store.put('contact', { ...contact, binding: { type: 'connection', connectionId: connection.id } });
  const current = thread.runs[0];
  thread.runs.push({ ...current, id: 'former-local', status: 'completed' });
  Object.assign(current, { mode: 'connection', connectionId: connection.id });
  for (const id of [current.id, 'former-endpoint', 'same-endpoint']) {
    if (id !== current.id) thread.runs.push({ ...current, id, status: 'completed' });
    f.store.put('message_identity', { id, connectionId: connection.id, url: connection.url,
      credentialRef: null, credentialVersion: id === 'former-endpoint' ? 1 : 0 });
  }
  thread.decisions = thread.runs.map(run => ({ id: 'dec_' + run.id, runId: run.id, state: 'pending' }));
  f.store.put('thread', thread);
  assert.deepEqual(f.call('planner', 'list_my_decisions').decisions.map(row => row.id).sort(),
    ['dec_run-planner', 'dec_same-endpoint']);
  assert.deepEqual(f.call('planner', 'list_my_services'), { services: [] });
});

test('MCP decisions follow the accepted local parent, not just the action contact', t => {
  const f = fixture(t);
  const thread = f.store.require('thread', f.thread.id);
  for (const parentRunId of ['run-planner', 'run-writer', 'missing']) {
    const id = 'child-' + parentRunId;
    thread.runs.push({ ...thread.runs[0], id, mode: 'connection', connectionId: 'service' });
    f.store.put('mcp_request', { id, parentRunId, contactId: 'planner', threadId: thread.id });
    thread.decisions.push({ id: 'dec_' + id, runId: id, state: 'pending' });
  }
  f.store.put('thread', thread);
  assert.deepEqual(f.call('planner', 'list_my_decisions').decisions.map(row => row.id), ['dec_child-run-planner']);
});

test('service labels omit embedded endpoints and secrets without widening grants or overflowing the catalog', t => {
  const f = fixture(t);
  const add = (id, name, toolNames) => {
    f.store.put('connection', { id, name, type: 'mcp', url: 'https://tools.example/mcp' });
    f.store.put('mcp_access', { id, enabled: true, threadIds: [f.thread.id], contactIds: ['planner'], toolNames });
  };
  add('a', 'Docs https://tools.example/mcp?key=PRIVATE', ['https://tools.example/mcp?token=PRIVATE']);
  add('b', 'Bearer PRIVATE', ['valid', 'key=PRIVATE']);
  add('c', 'Cookie: session=PRIVATE', []);
  add('d', 'credential=PRIVATE', []);
  const visible = f.call('planner', 'list_my_services');
  assert.doesNotMatch(JSON.stringify(visible), /PRIVATE|tools\.example/);
  assert.equal(visible.services[0].allTools, false);
  assert.deepEqual(visible.services[0].toolNames, []);
  assert.deepEqual(visible.services[1].toolNames, ['valid']);
  for (let i = 0; i < 4; i++) add('bulk-' + i, 'Bulk', Array.from({ length: 300 }, (_, j) => String(j).padStart(128, 'x')));
  const result = f.call('planner', 'list_my_services');
  assert.equal(result.truncated, true);
  assert.ok(Buffer.byteLength(JSON.stringify(result)) <= 128000);
});
