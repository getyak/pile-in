import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PersonalStore } from './store.mjs';
import { MCPAccess, quickMCPBinding } from './mcp-access.mjs';
import { Decisions } from './decisions.mjs';
import { connectionBinding } from './decisions.mjs';

const catalog = [{ name: 'read_trip', description: 'Read trip notes', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } }, { name: 'write_trip', inputSchema: { type: 'object' } }];
async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'agentroom-mcp-access-'));
  const store = new PersonalStore(dir);
  store.put('contact', { id: 'planner', kind: 'agent', name: '规划师', binding: { type: 'local', localAgentId: 'codex' } });
  store.put('contact', { id: 'writer', kind: 'agent', name: '编辑', binding: { type: 'local', localAgentId: 'claude' } });
  store.put('connection', { id: 'trip', name: 'Trip tools', type: 'mcp', url: 'https://tools.example/mcp', protocolVersion: '2025-11-25', initializedAt: 'test' });
  const members = [{ contactId: 'self', membershipId: 'self-1' }, { contactId: 'planner', membershipId: 'planner-1' }, { contactId: 'writer', membershipId: 'writer-1' }];
  const run = { id: 'parent', mode: 'codex', status: 'running', localAgentId: 'codex', contactId: 'planner', contactSnapshot: { id: 'planner', name: '规划师' },
    messageId: 'message', participantSnapshot: members.map(m => ({ id: m.contactId })), participantMemberships: members,
    conversationSnapshot: { kind: 'group', version: 1 }, memoryIds: [], visibleAfterMessageId: null, artifactReads: [] };
  store.put('thread', { id: 'chat', kind: 'group', title: '旅行群', memberIds: members.map(m => m.contactId), members, messages: [{ id: 'message', role: 'user', text: '查看旅程', attachments: [], recipientIds: members.map(m => m.contactId) }], runs: [run], decisions: [], events: [], artifacts: [], memoryIds: [] });
  let discoveries = 0;
  const access = new MCPAccess(store, { discover: async connection => { discoveries++; return { tools: structuredClone(catalog), binding: connectionBinding(connection) }; }, validateAction: (args, tools) => {
    if (!tools.some(tool => tool.name === args.toolName) || (args.verification && !tools.some(tool => tool.name === args.verification.toolName))) throw new Error('unknown tool');
    return { toolName: args.toolName, arguments: args.arguments, ...(args.verification ? { verification: args.verification } : {}) };
  } });
  t.after(async () => { await access.close(); store.close(); await rm(dir, { recursive: true, force: true }); });
  const enable = (overrides = {}) => access.save('trip', { version: store.get('mcp_access', 'trip')?.version || 0, enabled: true, contactIds: ['planner'], threadIds: ['chat'], toolNames: ['read_trip'], ...overrides });
  const context = { threadId: 'chat', runId: 'parent' };
  const search = () => access.search(context, { query: 'trip' });
  const request = async (callId = 'one', more = {}) => {
    const result = await access.search(context, { query: 'trip', connectionId: 'trip' }), tool = result.tools[0];
    return access.request(context, { connectionId: 'trip', toolName: 'read_trip', arguments: { id: 'synthetic' }, catalogFingerprint: tool.catalogFingerprint, ...more }, callId);
  };
  return { store, access, enable, context, search, request, discoveries: () => discoveries };
}

test('a chat cannot attach a connection whose browser authorization has lapsed', async t => {
  const f = await fixture(t);
  const input = () => ({ version: f.store.get('mcp_access', 'trip')?.version || 0, contactIds: ['planner'], quickBinding: quickMCPBinding(f.store.require('connection', 'trip')) });
  f.store.put('mcp_oauth_connection', { id: 'trip', status: 'reauthorization_required' });
  assert.throws(() => f.access.attachThread('trip', 'chat', input()), { code: 'mcp_authorization_required' });
  assert.equal(f.store.get('mcp_access', 'trip'), null);
  f.store.put('mcp_oauth_connection', { id: 'trip', status: 'authorized' });
  assert.equal(f.access.attachThread('trip', 'chat', input()).enabled, true);
});

test('a lapsed authorization cannot be granted to anything new, but the saved scope can still be narrowed', async t => {
  const f = await fixture(t);
  f.store.put('mcp_oauth_connection', { id: 'trip', status: 'reauthorization_required' });
  assert.throws(() => f.enable(), { code: 'mcp_authorization_required' });
  assert.throws(() => f.access.saveAgent('trip', 'planner', { version: 0, action: 'default-allow' }), { code: 'mcp_authorization_required' });
  assert.equal(f.store.get('mcp_access', 'trip'), null);

  f.store.put('mcp_oauth_connection', { id: 'trip', status: 'authorized' });
  const granted = f.enable({ contactIds: ['planner', 'writer'] });
  f.store.put('mcp_oauth_connection', { id: 'trip', status: 'reauthorization_required' });
  // A stale editor is told to reload, not to authorize again.
  assert.throws(() => f.access.save('trip', { version: granted.version - 1, enabled: true, contactIds: ['planner'], threadIds: ['chat'], toolNames: ['read_trip'] }), { code: 'version_conflict' });
  // Narrowing the saved scope stays possible while it is lapsed, exactly as
  // the editor and the API documentation promise.
  const narrowed = f.enable({ contactIds: ['planner'] });
  assert.deepEqual(narrowed.contactIds, ['planner']);
  // Handing it to something new is not.
  assert.throws(() => f.enable({ contactIds: ['planner', 'writer'] }), { code: 'mcp_authorization_required' });
  // Revoking an Agent and turning the connection off stay possible too.
  const revoked = f.access.saveAgent('trip', 'planner', { version: narrowed.version, action: 'revoke' });
  assert.deepEqual(revoked.contactIds, []);
  const disabled = f.access.save('trip', { version: revoked.version, enabled: false, contactIds: revoked.contactIds, threadIds: revoked.threadIds, threadContactIds: revoked.threadContactIds, toolNames: revoked.toolNames });
  assert.equal(disabled.enabled, false);
});

test('a lapsed authorization is refused when dropping a chat override widens that chat, and closing it is always allowed', async t => {
  const f = await fixture(t);
  f.store.put('mcp_oauth_connection', { id: 'trip', status: 'authorized' });
  // This chat allows nobody while the default list holds an Agent.
  const granted = f.enable({ contactIds: ['planner'], threadContactIds: { chat: [] } });
  f.store.put('mcp_oauth_connection', { id: 'trip', status: 'reauthorization_required' });
  // Dropping the override hands the default list to that chat.
  assert.throws(() => f.access.save('trip', { version: granted.version, enabled: true, contactIds: ['planner'], threadIds: ['chat'], threadContactIds: {}, toolNames: ['read_trip'] }), { code: 'mcp_authorization_required' });
  // Keeping it is still allowed.
  const kept = f.access.save('trip', { version: granted.version, enabled: true, contactIds: ['planner'], threadIds: ['chat'], threadContactIds: { chat: [] }, toolNames: ['read_trip'] });
  assert.deepEqual(kept.threadContactIds, { chat: [] });
  // Turning the connection off is allowed even when the saved lists grow.
  const closed = f.access.save('trip', { version: kept.version, enabled: false, contactIds: ['planner', 'writer'], threadIds: ['chat'], threadContactIds: {}, toolNames: ['read_trip'] });
  assert.equal(closed.enabled, false);
});

test('a default list that no chat falls back to is not a new grant on a lapsed connection', async t => {
  const f = await fixture(t);
  f.store.put('mcp_oauth_connection', { id: 'trip', status: 'authorized' });
  // The only chat has its own list, so the default list grants nothing.
  const granted = f.enable({ contactIds: ['planner'], threadContactIds: { chat: ['writer'] } });
  f.store.put('mcp_oauth_connection', { id: 'trip', status: 'reauthorization_required' });
  const saved = f.access.save('trip', { version: granted.version, enabled: true, contactIds: ['planner', 'writer'], threadIds: ['chat'], threadContactIds: { chat: ['writer'] }, toolNames: ['read_trip'] });
  assert.deepEqual(saved.contactIds, ['planner', 'writer']);
  // The chat itself is what may gain something, and it gains nothing here.
  assert.throws(() => f.access.save('trip', { version: saved.version, enabled: true, contactIds: ['planner', 'writer'], threadIds: ['chat'], threadContactIds: { chat: ['writer', 'planner'] }, toolNames: ['read_trip'] }), { code: 'mcp_authorization_required' });
});

test('a default list that names an Agent outside a chat does not widen that chat', async t => {
  const f = await fixture(t);
  f.store.put('thread', { id: 'solo', kind: 'direct', title: '只有规划师的私聊', memberIds: ['self', 'planner'],
    members: [{ contactId: 'self', membershipId: 'self-1' }, { contactId: 'planner', membershipId: 'planner-1' }],
    messages: [], runs: [], decisions: [], events: [], artifacts: [], memoryIds: [] });
  f.store.put('mcp_oauth_connection', { id: 'trip', status: 'authorized' });
  const granted = f.enable({ contactIds: ['planner'], threadContactIds: { chat: ['planner'] } });
  f.store.put('mcp_oauth_connection', { id: 'trip', status: 'reauthorization_required' });
  // The chat keeps its own list, and the new chat has no member of the
  // default list, so no chat gains anything.
  const saved = f.access.save('trip', { version: granted.version, enabled: true, contactIds: ['writer'], threadIds: ['chat', 'solo'], threadContactIds: { chat: ['planner'] }, toolNames: ['read_trip'] });
  assert.deepEqual(saved.contactIds, ['writer']);
  // Dropping the override does hand the chat to a member of it.
  assert.throws(() => f.access.save('trip', { version: saved.version, enabled: true, contactIds: ['writer'], threadIds: ['chat', 'solo'], threadContactIds: {}, toolNames: ['read_trip'] }), { code: 'mcp_authorization_required' });
});

test('a lapsed connection is refused when a dropped chat override would widen a shared Agent chat', async t => {
  const f = await fixture(t);
  f.store.put('thread', { id: 'shared', kind: 'direct', title: '共享 Agent 聊天', sharedAgent: true, memberIds: ['self', 'planner'],
    members: [{ contactId: 'self', membershipId: 'self-1' }, { contactId: 'planner', membershipId: 'planner-1' }],
    messages: [], runs: [], decisions: [], events: [], artifacts: [], memoryIds: [] });
  f.store.put('mcp_oauth_connection', { id: 'trip', status: 'authorized' });
  // The only selected chat keeps a list of its own, so no shared Agent chat reads from it.
  const granted = f.enable({ contactIds: ['planner'], threadIds: ['chat'], threadContactIds: { chat: ['planner'] } });
  assert.equal(f.access.allowed('trip', 'shared', 'planner'), null);
  f.store.put('mcp_oauth_connection', { id: 'trip', status: 'reauthorization_required' });
  // Dropping that override grants the chat nothing new, but it turns the chat
  // into a source every shared Agent chat reads from.
  assert.throws(() => f.access.save('trip', { version: granted.version, enabled: true, contactIds: ['planner'], threadIds: ['chat'], threadContactIds: {}, toolNames: ['read_trip'] }), { code: 'mcp_authorization_required' });
  f.store.put('mcp_oauth_connection', { id: 'trip', status: 'authorized' });
  const widened = f.access.save('trip', { version: granted.version, enabled: true, contactIds: ['planner'], threadIds: ['chat'], threadContactIds: {}, toolNames: ['read_trip'] });
  assert.equal(widened.version, granted.version + 1);
  assert.ok(f.access.allowed('trip', 'shared', 'planner'));
});

test('a lapsed connection is refused when the tool name list would widen', async t => {
  const f = await fixture(t);
  f.store.put('mcp_oauth_connection', { id: 'trip', status: 'authorized' });
  const granted = f.enable({ toolNames: ['read_trip'] });
  f.store.put('mcp_oauth_connection', { id: 'trip', status: 'reauthorization_required' });
  assert.throws(() => f.access.save('trip', { version: granted.version, enabled: true, contactIds: ['planner'], threadIds: ['chat'], threadContactIds: {}, toolNames: ['read_trip', 'write_trip'] }), { code: 'mcp_authorization_required' });
  // An empty list allows every tool the service offers.
  assert.throws(() => f.access.save('trip', { version: granted.version, enabled: true, contactIds: ['planner'], threadIds: ['chat'], threadContactIds: {}, toolNames: [] }), { code: 'mcp_authorization_required' });
  const narrowed = f.access.save('trip', { version: granted.version, enabled: true, contactIds: ['planner'], threadIds: ['chat'], threadContactIds: {}, toolNames: ['read_trip'] });
  assert.deepEqual(narrowed.toolNames, ['read_trip']);
});

test('naming tools while a lapsed connection allowed every tool narrows it, unless it turns a Matrix grant on', async t => {
  const f = await fixture(t);
  f.store.put('mcp_oauth_connection', { id: 'trip', status: 'authorized' });
  // The editor starts with an empty list, which allows every tool the service offers.
  const granted = f.enable({ toolNames: [] });
  f.store.put('mcp_oauth_connection', { id: 'trip', status: 'reauthorization_required' });
  const narrowed = f.access.save('trip', { version: granted.version, enabled: true, contactIds: ['planner'], threadIds: ['chat'], threadContactIds: {}, toolNames: ['read_trip'] });
  assert.deepEqual(narrowed.toolNames, ['read_trip']);
  // A Matrix call has no grant while the list is empty. The API never saves
  // that combination, so the stored state is seeded directly: naming tools
  // there would hand the connection to a federated Agent for the first time.
  f.store.put('mcp_access', { ...f.store.require('mcp_access', 'trip'), version: narrowed.version + 1, toolNames: [], federatedContactIds: ['planner'] });
  assert.equal(f.access.federatedPolicy('trip', 'planner'), null);
  assert.throws(() => f.access.save('trip', { version: narrowed.version + 1, enabled: true, contactIds: ['planner'], threadIds: ['chat'], threadContactIds: {}, toolNames: ['read_trip'], federatedContactIds: ['planner'] }), { code: 'mcp_authorization_required' });
  assert.equal(f.access.federatedPolicy('trip', 'planner'), null);
});

test('MCP discovery is disabled by default and filters both agent/chat/tool scopes', async t => {
  const f = await fixture(t);
  assert.deepEqual((await f.search()).tools, []); assert.equal(f.discoveries(), 0);
  f.enable();
  const result = await f.search();
  assert.deepEqual(result.tools.map(tool => tool.name), ['read_trip']);
  assert.ok(!JSON.stringify(result).includes('https://'));
  f.store.updateThread('chat', thread => { thread.runs.push({ ...thread.runs[0], id: 'other', contactId: 'writer', localAgentId: 'claude' }); });
  assert.deepEqual((await f.access.search({ threadId: 'chat', runId: 'other' }, {})).tools, []);
  assert.throws(() => f.enable({ version: 0 }), error => error.code === 'version_conflict');
});

test('a federation-only tool policy requires explicit Agent and tool names and stays separate from private chats', async t => {
  const f = await fixture(t);
  const actor = 'planner';
  f.enable();
  assert.equal(f.access.federatedPolicy('trip', actor), null);
  assert.throws(() => f.enable({ federatedContactIds: [actor], toolNames: [] }), { code: 'invalid_mcp_access' });
  assert.throws(() => f.enable({ federatedContactIds: ['nonexistent'] }), { code: 'invalid_mcp_access' });
  const saved = f.enable({ contactIds: [], threadIds: [], federatedContactIds: [actor], toolNames: ['read_trip'] });
  assert.equal(f.access.allowed('trip', 'chat', actor), null);
  assert.equal(f.access.federatedPolicy('trip', 'writer'), null);
  assert.deepEqual(f.access.federatedPolicy('trip', actor).toolNames, ['read_trip']);
  assert.deepEqual(f.access.read().connections[0].access.federatedContactIds, [actor]);
  f.access.saveAgent('trip', actor, { version: saved.version, action: 'revoke' });
  assert.equal(f.access.federatedPolicy('trip', actor), null);
});

test('a repeated Agent removal cannot report a stale receipt after a new Matrix assignment', async t => {
  const f = await fixture(t);
  const grant = { contactIds: [], threadIds: [], federatedContactIds: ['planner'], toolNames: ['read_trip'] };
  const initial = f.enable(grant);
  const request = { version: initial.version, action: 'revoke', clientId: 'repeat-removal' };
  const removed = f.access.saveAgent('trip', 'planner', request);
  assert.deepEqual(f.access.saveAgent('trip', 'planner', request), removed);
  const restored = f.enable(grant);
  assert.throws(() => f.access.saveAgent('trip', 'planner', request), { code: 'version_conflict' });
  assert.equal(f.access.policy('trip').version, restored.version);
  assert.deepEqual(f.access.federatedPolicy('trip', 'planner').toolNames, ['read_trip']);
});

test('public group runs cannot discover or request private MCP tools', async t => {
  const f = await fixture(t); f.enable();
  f.store.updateThread('chat', thread => { thread.runs[0].sharedGroup = { id: 'public' }; });
  await assert.rejects(() => f.search(), e => e.code === 'mcp_access_changed');
  assert.equal(f.discoveries(), 0);
  f.store.updateThread('chat', thread => { delete thread.runs[0].sharedGroup; });
  f.store.put('play_room', { id: 'public', threadId: 'chat', state: 'published' });
  await assert.rejects(() => f.search(), e => e.code === 'mcp_access_changed');
});

test('MCP child retains revocable chat-source dependencies through owner approval', async t => {
  const f = await fixture(t); f.enable();
  f.store.updateThread('chat', thread => { thread.runs[0].chatToolReads = [{ roomId: 'source', members: [{ contactId: 'planner' }] }]; });
  const child = await f.request();
  assert.deepEqual(f.store.require('thread', 'chat').runs.find(run => run.id === child.runId).chatToolReads, f.store.require('thread', 'chat').runs[0].chatToolReads);
  f.access.options.canPublish = (threadId, runId) => !f.store.require('thread', threadId).runs.find(run => run.id === runId).chatToolReads?.length;
  assert.throws(() => f.access.assertRequest(f.store.require('thread', 'chat'), f.store.require('thread', 'chat').runs.find(run => run.id === child.runId)), e => e.code === 'mcp_access_changed');
});

test('per-chat agent overrides change only that chat and cannot authorize an unrelated agent', async t => {
  const f = await fixture(t); f.enable();
  f.store.put('thread', { ...f.store.require('thread', 'chat'), id: 'other-chat' });
  f.enable({ threadIds: ['chat', 'other-chat'], threadContactIds: { chat: ['writer'] } });
  assert.equal(f.access.allowed('trip', 'chat', 'planner'), null);
  assert.ok(f.access.allowed('trip', 'chat', 'writer'));
  assert.ok(f.access.allowed('trip', 'other-chat', 'planner'));
  assert.equal(f.access.allowed('trip', 'other-chat', 'writer'), null);
  assert.throws(() => f.enable({ threadContactIds: { chat: ['missing'] } }), error => error.code === 'invalid_mcp_access');
});

test('quick chat attachment preserves other scopes, catalog fingerprints, and pending approvals', async t => {
  const f = await fixture(t);
  f.store.put('thread', { ...f.store.require('thread', 'chat'), id: 'new-chat' });
  f.store.put('thread', { ...f.store.require('thread', 'chat'), id: 'other-chat' });
  f.store.put('thread', { ...f.store.require('thread', 'chat'), id: 'shared-chat', sharedAgent: {} });
  const initial = f.enable({
    threadIds: ['chat', 'other-chat'], threadContactIds: { 'other-chat': ['writer'] }, federatedContactIds: ['planner'],
  });
  const child = await f.request('before-attachment');
  const previousCatalog = await f.search();
  const federatedVersion = f.access.federatedPolicy('trip', 'planner').scopeVersion;
  const sharedVersion = f.access.allowed('trip', 'shared-chat', 'planner').scopeVersion;
  const otherVersion = f.access.allowed('trip', 'other-chat', 'writer').scopeVersion;

  const input = { version: initial.version, contactIds: ['writer'], clientId: 'attach-writer', quickBinding: f.access.read().connections[0].quickBinding };
  const saved = f.access.attachThread('trip', 'new-chat', input);
  assert.equal(saved.version, initial.version + 1);
  assert.deepEqual(saved.contactIds, initial.contactIds);
  assert.deepEqual(saved.federatedContactIds, initial.federatedContactIds);
  assert.deepEqual(saved.toolNames, initial.toolNames);
  assert.deepEqual(saved.threadIds, ['chat', 'other-chat', 'new-chat']);
  assert.deepEqual(saved.threadContactIds, { 'other-chat': ['writer'], 'new-chat': ['writer'] });
  assert.equal(f.access.federatedPolicy('trip', 'planner').scopeVersion, federatedVersion);
  assert.equal(f.access.allowed('trip', 'shared-chat', 'planner').scopeVersion, sharedVersion);
  assert.equal(f.access.allowed('trip', 'shared-chat', 'writer'), null);
  assert.equal(f.access.allowed('trip', 'other-chat', 'writer').scopeVersion, otherVersion);
  assert.equal(f.access.allowed('trip', 'chat', 'writer'), null);
  assert.equal(f.access.allowed('trip', 'new-chat', 'planner'), null);
  assert.deepEqual(f.access.allowed('trip', 'new-chat', 'writer').toolNames, ['read_trip']);
  assert.deepEqual(f.access.read().connections[0].access, saved);

  const thread = f.store.require('thread', 'chat');
  assert.equal(f.access.assertRequest(thread, thread.runs.find(run => run.id === child.runId)), true);
  assert.deepEqual(await f.search(), previousCatalog);
  assert.deepEqual(f.access.attachThread('trip', 'new-chat', input), saved);
  assert.throws(() => f.access.attachThread('trip', 'new-chat', { ...input, contactIds: ['planner'] }), { code: 'idempotency_conflict' });
  assert.throws(() => f.access.attachThread('trip', 'new-chat', { ...input, clientId: 'stale-attach' }), { code: 'version_conflict' });
  assert.throws(() => f.access.attachThread('trip', 'chat', { ...input, version: saved.version, clientId: 'already-active' }), { code: 'mcp_chat_already_enabled' });
});

test('quick chat attachment enables fresh connections without restoring other disabled permissions', async t => {
  const f = await fixture(t);
  const { quickBinding } = f.access.read().connections[0];
  f.store.put('thread', { ...f.store.require('thread', 'chat'), id: 'other-chat' });
  for (const policy of [
    { threadIds: ['other-chat'], federatedContactIds: [] },
    { threadIds: [], federatedContactIds: ['planner'] },
  ]) {
    const disabled = f.enable({ enabled: false, ...policy });
    assert.throws(() => f.access.attachThread('trip', 'chat', { version: disabled.version, contactIds: ['planner'], quickBinding }), { code: 'mcp_chat_enable_has_other_scopes' });
    assert.equal(f.access.allowed('trip', 'other-chat', 'planner'), null);
    assert.equal(f.access.federatedPolicy('trip', 'planner'), null);
  }
  f.store.delete('mcp_access', 'trip');
  const saved = f.access.attachThread('trip', 'chat', { version: 0, contactIds: ['writer'], quickBinding });
  assert.equal(saved.enabled, true);
  assert.deepEqual(saved.contactIds, []);
  assert.deepEqual(saved.threadIds, ['chat']);
  assert.deepEqual(saved.threadContactIds, { chat: ['writer'] });
  assert.equal(f.access.allowed('trip', 'other-chat', 'writer'), null);
});

test('quick chat attachment rejects a replaced MCP connection despite an unchanged policy version', async t => {
  const f = await fixture(t);
  const original = f.store.require('connection', 'trip');
  const reviewed = f.access.read().connections.find(item => item.id === 'trip');
  const input = { version: 0, contactIds: ['writer'], quickBinding: reviewed.quickBinding };
  for (const replacement of [
    { ...original, url: 'http://localhost/replacement' },
    { ...original, credentialVersion: (original.credentialVersion || 0) + 1 },
  ]) {
    f.store.put('connection', replacement);
    assert.throws(() => f.access.attachThread('trip', 'chat', input), { code: 'mcp_connection_changed' });
    assert.equal(f.store.get('mcp_access', 'trip'), null);
  }
  f.store.put('connection', original);
  assert.equal(f.access.attachThread('trip', 'chat', input).enabled, true);
});

test('quick chat attachment requires selected local Agent members in a supported private chat', async t => {
  const f = await fixture(t);
  const input = { version: 0, contactIds: ['writer'], quickBinding: f.access.read().connections[0].quickBinding };
  f.store.updateThread('chat', thread => { thread.memberIds = thread.memberIds.filter(id => id !== 'writer'); });
  assert.throws(() => f.access.attachThread('trip', 'chat', input), { code: 'invalid_mcp_access' });
  assert.throws(() => f.access.attachThread('trip', 'chat', { ...input, contactIds: [] }), { code: 'invalid_mcp_access' });
  f.store.put('thread', { ...f.store.require('thread', 'chat'), id: 'shared-chat', sharedAgent: {} });
  assert.throws(() => f.access.attachThread('trip', 'shared-chat', { ...input, contactIds: ['planner'] }), { code: 'invalid_mcp_access' });
  f.store.put('play_room', { id: 'public', threadId: 'chat', state: 'published' });
  assert.equal(f.access.read().threads.find(thread => thread.id === 'chat').quickAttach, false);
  assert.throws(() => f.access.attachThread('trip', 'chat', { ...input, contactIds: ['planner'] }), { code: 'invalid_mcp_access' });
});

test('per-Agent edits change only its assignment and can revoke the final allowed Agent', async t => {
  const f = await fixture(t);
  f.store.put('thread', { ...f.store.require('thread', 'chat'), id: 'other-chat' });
  const initial = f.enable({
    contactIds: ['planner', 'writer'], threadIds: ['chat', 'other-chat'], threadContactIds: { chat: ['planner', 'writer'] },
  });
  const input = { version: initial.version, action: 'default-deny', clientId: 'deny-planner-default' };
  const next = f.access.saveAgent('trip', 'planner', input);
  assert.deepEqual(next.contactIds, ['writer']);
  assert.deepEqual(next.threadContactIds, initial.threadContactIds);
  assert.ok(f.access.allowed('trip', 'chat', 'planner'));
  assert.equal(f.access.allowed('trip', 'other-chat', 'planner'), null);
  assert.deepEqual(f.access.saveAgent('trip', 'planner', input), next);
  assert.throws(() => f.access.saveAgent('trip', 'planner', { ...input, clientId: 'stale-planner' }), { code: 'version_conflict' });
  assert.throws(() => f.access.saveAgent('trip', 'outside', { version: next.version, action: 'default-allow' }), { code: 'invalid_mcp_access' });
  const revoked = f.access.saveAgent('trip', 'planner', { version: next.version, action: 'revoke' });
  assert.deepEqual(revoked.threadContactIds, { chat: ['writer'] });
  assert.equal(f.access.allowed('trip', 'chat', 'planner'), null);
  assert.ok(f.access.allowed('trip', 'chat', 'writer'));
  const empty = f.access.saveAgent('trip', 'writer', { version: revoked.version, action: 'revoke' });
  assert.equal(empty.enabled, true);
  assert.deepEqual(empty.threadIds, initial.threadIds);
  assert.deepEqual(empty.toolNames, initial.toolNames);
  assert.deepEqual(empty.threadContactIds, { chat: [] });
  assert.deepEqual(empty.contactIds, []);
  assert.equal(f.access.allowed('trip', 'chat', 'writer'), null);
});

test('one Agent’s permission change preserves another Agent’s catalog and pending approval', async t => {
  const f = await fixture(t);
  const initial = f.enable({ contactIds: ['planner', 'writer'] });
  f.store.updateThread('chat', thread => { thread.runs.push({ ...thread.runs[0], id: 'writer-parent', contactId: 'writer',
    contactSnapshot: { id: 'writer', name: '编辑' }, localAgentId: 'claude' }); });
  const writer = { threadId: 'chat', runId: 'writer-parent' };
  const plannerRequest = await f.request('planner');
  const tool = (await f.access.search(writer)).tools[0];
  const writerInput = { connectionId: 'trip', toolName: tool.name, arguments: { id: 'edit' }, catalogFingerprint: tool.catalogFingerprint };
  const writerRequest = await f.access.request(writer, writerInput, 'writer-first');
  const revoked = f.access.saveAgent('trip', 'planner', { version: initial.version, action: 'revoke' });
  const thread = f.store.require('thread', 'chat');
  assert.throws(() => f.access.assertRequest(thread, thread.runs.find(run => run.id === plannerRequest.runId)), { code: 'mcp_access_changed' });
  assert.equal(f.access.assertRequest(thread, thread.runs.find(run => run.id === writerRequest.runId)), true);
  assert.equal((await f.access.request(writer, writerInput, 'writer-second')).state, 'approval_required');
  f.access.saveAgent('trip', 'planner', { version: revoked.version, action: 'default-allow' });
  assert.throws(() => f.access.assertRequest(thread, thread.runs.find(run => run.id === plannerRequest.runId)), { code: 'mcp_access_changed' });
  f.enable({ contactIds: ['writer'] });
  assert.throws(() => f.access.assertRequest(thread, thread.runs.find(run => run.id === writerRequest.runId)), { code: 'mcp_access_changed' });
});

test('connection access can always be disabled after configured members leave or change executors', async t => {
  const f = await fixture(t); f.enable({ threadContactIds: { chat: ['planner'] } });
  f.store.updateThread('chat', thread => { thread.memberIds = thread.memberIds.filter(id => id !== 'planner'); thread.members = thread.members.filter(member => member.contactId !== 'planner'); });
  f.store.put('contact', { ...f.store.require('contact', 'planner'), binding: { type: 'connection', connectionId: 'other' } });
  const policy = f.store.require('mcp_access', 'trip');
  const disabled = f.access.save('trip', { version: policy.version, enabled: false, contactIds: policy.contactIds, threadIds: policy.threadIds, threadContactIds: policy.threadContactIds, toolNames: policy.toolNames });
  assert.equal(disabled.enabled, false);
  assert.equal(f.access.allowed('trip', 'chat', 'planner'), null);
});

test('a discovered request creates an attributed approval run only once and preserves accepted audience', async t => {
  const f = await fixture(t); f.enable();
  const receipt = await f.request();
  assert.equal(receipt.state, 'approval_required'); assert.equal(receipt.executed, false);
  const thread = f.store.require('thread', 'chat'), child = thread.runs.find(run => run.id === receipt.runId);
  assert.equal(thread.messages.length, 1); assert.equal(child.contactId, 'planner');
  assert.deepEqual(child.participantMemberships, thread.runs[0].participantMemberships);
  assert.equal(child.mode, 'connection'); assert.equal(child.messageId, 'message');
  assert.equal(f.store.list('decision_attempt').length, 0);
  assert.deepEqual(await f.request(), receipt); assert.equal(f.store.require('thread', 'chat').runs.length, 2);
  await assert.rejects(f.request('one', { arguments: { id: 'changed' } }), error => error.code === 'idempotency_conflict');
  f.store.updateThread('chat', item => { item.runs[0].status = 'completed'; });
  assert.doesNotThrow(() => f.access.assertRequest(f.store.require('thread', 'chat'), child));
});

test('model supplied fingerprints and tool names cannot manufacture discovery authority', async t => {
  const f = await fixture(t); f.enable();
  await assert.rejects(f.access.request(f.context, { connectionId: 'trip', toolName: 'read_trip', arguments: {}, catalogFingerprint: 'invented' }, 'bad'), error => error.code === 'catalog_changed');
  await assert.rejects(f.request('bad2', { toolName: 'write_trip' }), error => ['tool_unavailable', 'catalog_changed'].includes(error.code));
  await assert.rejects(f.request('bad3', { verification: { toolName: 'write_trip', arguments: {} } }), error => error.code === 'tool_unavailable');
});

test('scope, credential, local binding and membership replacement invalidate accepted child requests', async t => {
  for (const mutate of [
    f => f.enable({ enabled: false }),
    f => f.store.put('connection', { ...f.store.require('connection', 'trip'), credentialVersion: 2 }),
    f => f.store.put('contact', { ...f.store.require('contact', 'planner'), binding: { type: 'local', localAgentId: 'pi' } }),
    f => f.store.updateThread('chat', thread => { thread.members[1].membershipId = 'rejoined'; }),
  ]) {
    const f = await fixture(t); f.enable(); const receipt = await f.request(); mutate(f);
    const thread = f.store.require('thread', 'chat');
    assert.throws(() => f.access.assertRequest(thread, thread.runs.find(run => run.id === receipt.runId)), error => error.status === 409 || error.status === 403);
  }
});

test('Decisions accepts scoped local-agent requests and checks revocation again inside dispatch claim', async t => {
  const f = await fixture(t); f.enable(); const receipt = await f.request();
  const decisions = new Decisions(f.store, { assertMCPRequest: (thread, run) => f.access.assertRequest(thread, run) });
  const decision = decisions.request('chat', receipt.runId, { operationType: 'mcp', schemaFingerprint: 'schema', payload: { toolName: 'read_trip', arguments: { id: 'synthetic' } }, title: '读取行程', summary: '合成审批', preview: '{}' });
  decisions.respond(decision.id, { clientId: 'approve-once', version: decision.version, choice: 'approve' }, { type: 'owner' });
  f.enable({ enabled: false });
  assert.throws(() => decisions.executor.claim('chat', receipt.runId, 'schema'), error => error.code === 'mcp_access_changed');
  assert.equal(f.store.list('decision_attempt').length, 0);
});

test('revocation during another discovery prevents both later network reads and stale catalog disclosure', async t => {
  for (const revokeEarlier of [false, true]) {
    const f = await fixture(t); f.enable();
    f.store.put('connection', { ...f.store.require('connection', 'trip'), id: 'second', name: 'Second trip' });
    f.access.save('second', { version: 0, enabled: true, contactIds: ['planner'], threadIds: ['chat'], toolNames: [] });
    let release, entered;
    const started = new Promise(resolve => { entered = resolve; }), reads = [];
    // list() returns newest first: second, then trip.
    f.access.options.discover = async connection => {
      reads.push(connection.id);
      if (connection.id === (revokeEarlier ? 'trip' : 'second')) { entered(); await new Promise(resolve => { release = resolve; }); }
      return { tools: catalog, binding: connectionBinding(connection) };
    };
    const search = f.search();
    await started;
    if (revokeEarlier) f.access.save('second', { version: 1, enabled: false, contactIds: ['planner'], threadIds: ['chat'], toolNames: [] });
    else f.enable({ enabled: false });
    release();
    if (revokeEarlier) await assert.rejects(search, error => error.code === 'mcp_access_changed');
    else { await search; assert.deepEqual(reads, ['second']); }
  }
});

test('a catalog obtained before session rotation cannot be relabeled with the replacement credentials', async t => {
  const f = await fixture(t); f.enable(); let release, entered;
  const started = new Promise(resolve => { entered = resolve; });
  f.access.options.discover = async connection => { entered(); await new Promise(resolve => { release = resolve; }); return { tools: catalog, binding: connectionBinding(connection) }; };
  const search = f.search(); await started;
  f.store.put('connection', { ...f.store.require('connection', 'trip'), credentialVersion: 2 }); release();
  const result = await search;
  assert.equal(result.tools.length, 0);
  assert.equal(result.unavailable[0].code, 'catalog_identity_changed');
  assert.equal(f.store.list('mcp_catalog').length, 0);
});

test('connection discovery can page beyond twenty services and completed parent catalogs can be released', async t => {
  const f = await fixture(t); f.enable();
  for (let i = 0; i < 20; i++) {
    const id = `additional-${String(i).padStart(2, '0')}`;
    f.store.put('connection', { ...f.store.require('connection', 'trip'), id, name: 'Another service' });
    f.access.save(id, { version: 0, enabled: true, contactIds: ['planner'], threadIds: ['chat'], toolNames: [] });
  }
  const first = await f.access.search(f.context, { query: 'Trip tools' });
  assert.ok(first.nextConnectionCursor); assert.equal(first.truncated, true);
  const second = await f.access.search(f.context, { query: 'Trip tools', connectionCursor: first.nextConnectionCursor });
  assert.equal(second.tools[0].connectionId, 'trip');
  const receipt = await f.request();
  f.access.release('parent'); assert.equal(f.store.list('mcp_catalog').length, 0);
  const thread = f.store.require('thread', 'chat');
  assert.ok(f.access.assertRequest(thread, thread.runs.find(run => run.id === receipt.runId)));
});

test('explicit parent cancellation cancels only unclaimed children', async t => {
  const f = await fixture(t); f.enable();
  const first = await f.request('first'), second = await f.request('second');
  f.store.put('decision_attempt', { id: second.runId, state: 'claimed' });
  f.access.cancelChildren('chat', 'parent');
  const thread = f.store.require('thread', 'chat');
  assert.equal(thread.runs.find(run => run.id === first.runId).status, 'cancelled');
  assert.equal(thread.runs.find(run => run.id === second.runId).status, 'queued');
});

test('ACP requires an explicit scoped MCP grant and rechecks it before execution', async t => {
  const f = await fixture(t);
  const actor = f.store.require('contact','planner');
  actor.binding.localAgentId = 'acp_fixture';
  f.store.put('contact',actor);
  f.store.updateThread('chat', thread => {
    const run = thread.runs[0];
    run.localAgentId = actor.binding.localAgentId;
    run.executionSnapshot = {runtime:{agentId:run.localAgentId,protocol:'acp'}};
  });
  assert.deepEqual((await f.search()).tools, []);
  f.enable();
  assert.equal((await f.search()).tools.length,1);
  const pending = await f.request();
  assert.equal(pending.executed,false);
  assert.equal(pending.state,'approval_required');
  const thread = f.store.require('thread','chat'), child = thread.runs.find(r=>r.id===pending.runId);
  assert.ok(f.access.assertRequest(thread,child));
  f.enable({enabled:false});
  assert.throws(()=>f.access.assertRequest(thread,child),{code:'mcp_access_changed'});
});

test('web tools honor group scopes, named filters, revocation, and shared chat exclusions', async t => {
  const f = await fixture(t);
  const chat = f.store.require('thread', 'chat');
  const [run] = chat.runs;
  f.access.options.webPreset = { url: f.store.require('connection', 'trip').url };
  const names = thread => f.access.webTools(thread, run).map(tool => tool.name);
  assert.deepEqual(names(chat), []);
  f.enable({ toolNames: ['web_fetch_exa'] });
  assert.deepEqual(names(chat), ['web_fetch']);
  await assert.rejects(f.access.requestWeb(f.context, 'web_search', { query: 'public' }, 'blocked'), { code: 'mcp_access_changed' });
  assert.equal(f.discoveries(), 0);
  f.enable({ toolNames: [] });
  assert.deepEqual(names(chat), ['web_search', 'web_fetch']);
  assert.deepEqual(names({ ...chat, sharedAgent: {} }), []);
  assert.deepEqual(names({ ...chat, federatedAgentScope: {} }), []);
  assert.deepEqual(names({ ...chat, purpose: 'device_request' }), []);
  assert.deepEqual(f.access.webTools(chat, { ...run, sharedGroup: {} }), []);
  f.enable({ enabled: false, toolNames: [] });
  assert.deepEqual(names(chat), []);
});

test('web settings commit removal even when the vault needs a cleanup retry', async t => {
  const { saveWebSettings, cleanRetiredWebKeys } = await import('./web-settings.mjs');
  const { webSettings } = await import('./web-tools.mjs');
  const { store } = await fixture(t);
  const profile = { id: 'web_search_key', type: 'web', provider: 'deepseek', url: 'https://api.deepseek.com/v1' };
  profile.credentialRef = store.vault.create('synthetic-search-key', profile);
  store.put('web_settings', { ...webSettings(store), keyProfile: profile });
  const remove = t.mock.method(store.vault, 'remove', () => { throw Error('temporary file error'); });
  const result = await saveWebSettings(store, { version: 0, search: 'auto', fetch: 'auto', removeKey: true });
  assert.equal(result.hasKey, false);
  assert.equal(result.cleanupPending, true);
  assert.equal(result.version, 1);
  assert.equal(JSON.stringify(result).includes(profile.credentialRef), false);
  remove.mock.restore();
  cleanRetiredWebKeys(store);
  assert.deepEqual(store.list('retired_web_key'), []);
  assert.throws(() => store.vault.authorization(profile));
});

test('web tools keep custom and authenticated presets private, with explicit ACP selection and stale offer rejection', async t => {
  const { webSettings } = await import('./web-tools.mjs');
  const { saveWebSettings } = await import('./web-settings.mjs');
  const f = await fixture(t);
  const chat = f.store.require('thread', 'chat');
  chat.kind = 'direct';
  chat.memberIds.pop();
  chat.members.pop();
  const [run] = chat.runs;
  run.participantMemberships = chat.members;
  run.localAgentId = 'acp_demo';
  run.executionSnapshot = { runtime: { protocol: 'acp', agentId: run.localAgentId } };
  f.store.put('contact', { ...f.store.require('contact', 'planner'), binding: { type: 'local', localAgentId: run.localAgentId } });
  f.store.put('thread', chat);
  const connection = f.store.require('connection', 'trip');
  f.access.options.webPreset = { url: connection.url };
  const providers = () => f.access.webTools(chat, run).map(t => t.inputSchema.properties.provider.enum);
  const profile = { id: 'verified', provider: 'deepseek', model: 'd', url: 'https://api.deepseek.com/v1', verifiedAt: 'test', credentialRef: 'fixture' };
  f.store.put('dsh_profile', profile);
  assert.deepEqual(providers(), [['local']]);
  f.store.put('connection', { ...connection, presetId: 'exa' });
  assert.deepEqual(providers(), [['exa'], ['local', 'exa']]);
  f.store.put('mcp_oauth_connection', { id: 'trip', status: 'authorized' });
  assert.deepEqual(providers(), [['local']]);
  const offered = webSettings(f.store);
  const input = { search: 'deepseek', fetch: 'off', sourceId: profile.id };
  await saveWebSettings(f.store, { version: 0, ...input });
  assert.deepEqual(providers(), [['deepseek']]);
  assert.deepEqual(f.access.webTools({ ...chat, sharedAgent: {} }, run), []);
  const search = (...args) => f.access.requestWeb(f.context, 'web_search', { query: 'topic' }, 'one', ...args);
  await assert.rejects(search(offered), { code: 'mcp_access_changed' });
  const accepted = await search();
  const current = f.store.require('thread', 'chat');
  const child = current.runs.find(r => r.id === accepted.runId);
  assert.equal(f.access.assertRequest(current, child), true);
  await saveWebSettings(f.store, { ...input, version: 1, search: 'off' });
  assert.deepEqual(providers(), []);
  await saveWebSettings(f.store, { ...input, version: 2 });
  assert.throws(() => f.access.assertRequest(current, child), { code: 'mcp_access_changed' });
});

test('DeepSeek search and local fetch are the owner defaults and have no dependency on an Exa grant', async t => {
  const f = await fixture(t);
  const chat = f.store.require('thread', 'chat');
  const [run] = chat.runs;
  chat.kind = 'direct';
  chat.members = chat.members.slice(0, 2);
  chat.memberIds = chat.memberIds.slice(0, 2);
  run.participantMemberships = chat.members;
  run.localAgentId = 'dsh';
  run.contactSnapshot.modelProfileId = 'model';
  f.store.put('thread', chat);
  const binding = { type: 'local', localAgentId: 'dsh', modelProfileId: 'model' };
  f.store.put('contact', { ...f.store.require('contact', 'planner'), binding });
  const profile = { id: 'model', provider: 'deepseek', url: 'https://api.deepseek.com/v1', credentialRef: 'fixture', verifiedAt: 'test' };
  f.store.put('dsh_profile', profile);
  const providers = () => f.access.webTools(chat, run).map(t => t.inputSchema.properties.provider.enum);
  assert.deepEqual(providers(), [['deepseek'], ['local']]);
  f.access.options.webPreset = { url: 'https://exa.example/mcp' };
  assert.deepEqual(providers(), [['deepseek', 'exa'], ['local', 'exa']]);
  const result = await f.access.requestWeb(f.context, 'web_search', { query: 'topic' }, 'first');
  const current = f.store.require('thread', 'chat');
  const child = current.runs.find(r => r.id === result.runId);
  assert.deepEqual(child.action, { toolName: 'web_search', arguments: { query: 'topic', count: 5, need_content: false } });
  assert.equal(f.discoveries(), 0);
  assert.equal(f.access.assertRequest(current, child), true);
  const decisions = new Decisions(f.store, { assertMCPRequest: (thread, run) => f.access.assertRequest(thread, run) });
  const approval = decisions.request('chat', child.id, { operationType: 'web', schemaFingerprint: 'search', payload: child.action });
  assert.equal(approval.endpoint, 'https://api.deepseek.com/v1/tools/search');
  assert.equal(approval.exactOnly, true);
  assert.equal(approval.identity.authentication, 'bearer');
  decisions.respond(approval.id, { clientId: 'approve-search', version: approval.version, choice: 'approve' }, { type: 'owner' });
  f.store.put('dsh_profile', { ...profile, credentialRef: 'rotated' });
  assert.throws(() => decisions.executor.claim('chat', child.id, 'search'), { code: 'mcp_access_changed' });
  assert.throws(() => f.access.assertRequest(current, child), { code: 'mcp_access_changed' });
  f.store.put('dsh_profile', { ...profile, provider: 'custom' });
  assert.deepEqual(providers(), [['exa'], ['local', 'exa']]);
});

test('web permission guard isolates owner chats and checks mode and revocation again before claim', async t => {
  const { webApprovalPlugin } = await import('./web-approval.mjs');
  const f = await fixture(t);
  const web = webApprovalPlugin(f.store, f.access, Date.now);
  assert.equal(web.read('chat'), null);
  f.store.updateThread('chat', thread => {
    thread.kind = 'direct';
    thread.members.pop();
    thread.memberIds.pop();
    thread.runs[0].participantMemberships = thread.members;
  });
  const decisions = new Decisions(f.store, { webApproval: web, assertMCPRequest: (thread, run) => f.access.assertRequest(thread, run) });
  const read = async (callId, schemaFingerprint = 'reader-v1') => {
    const result = await f.access.requestWeb(f.context, 'web_fetch', { url: 'https://example.com/' + callId }, callId);
    const run = f.store.require('thread', 'chat').runs.find(r => r.id === result.runId);
    return decisions.request('chat', run.id, { operationType: 'web', schemaFingerprint, payload: run.action });
  };
  const update = change => web.update('chat', { revision: web.read('chat').revision, clientId: crypto.randomUUID(), ...change });
  const first = await read('one');
  decisions.respond(first.id, { clientId: 'remember-read', version: 1, choice: 'approve', grantDuration: 'web_always' }, { type: 'owner' });
  const { rules } = web.read('chat');
  assert.equal(rules.length, 1);
  assert.equal((await read('changed', 'reader-v2')).state, 'pending');
  const automatic = await read('two');
  assert.equal(automatic.decision.basis, 'web_always');
  update({ mode: 'auto' });
  const broad = await read('broad');
  assert.equal(update({ revoke: rules[0].id }).mode, 'standard');
  assert.throws(() => decisions.executor.claim('chat', broad.runId, 'reader-v1'), { code: 'grant_revoked' });
  assert.equal((await read('after-revoke')).state, 'pending');
  assert.throws(() => decisions.executor.claim('chat', automatic.runId, 'reader-v1'), { code: 'grant_revoked' });
  update({ mode: 'auto' });
  const third = await read('three');
  assert.equal(third.decision.basis, 'web_auto');
  update({ mode: 'ask' });
  assert.throws(() => decisions.executor.claim('chat', third.runId, 'reader-v1'), { code: 'grant_revoked' });
  const pending = await read('four');
  assert.equal(pending.webPermission.canRemember, false);
  update({ mode: 'standard' });
  const refreshed = decisions.read().find(item => item.id === pending.id);
  assert.equal(refreshed.webPermission.canRemember, true);
  assert.equal(refreshed.version, pending.version + 1);
  assert.equal(f.store.list('decision_attempt').length, 0);
  update({ mode: 'auto' });
  const chat = f.store.require('thread', 'chat');
  f.store.put('thread', { ...chat, id: 'other' });
  assert.equal(web.read('other').mode, 'standard');
  f.store.put('contact', { ...f.store.require('contact', 'planner'), binding: { type: 'local', localAgentId: 'pi' } });
  assert.equal(web.read('chat').mode, 'standard');
  f.store.put('thread', { ...chat, sharedAgent: {} });
  assert.equal(web.read('chat'), null);
});

test('local UI stays private and lost approvals or dispatched attempts cannot replay on restart', async t => {
  const { store, access, context } = await fixture(t);
  const tools = () => {
    const thread = store.require('thread', 'chat');
    return access.uiTools(thread, thread.runs[0]).map(tool => tool.name);
  };
  access.options.localUI = { browser_use: () => {} };
  access.options.waitForUI = (_context, id) => id;
  assert.deepEqual(tools(), []);
  store.updateThread('chat', thread => {
    thread.kind = 'direct';
    thread.members.pop(); thread.memberIds.pop();
    thread.runs[0].participantMemberships = thread.members;
  });
  assert.deepEqual(tools(), ['browser_use']);
  const thread = store.require('thread', 'chat');
  for (const change of [{ sharedAgent: true }, { purpose: 'device_request' }, { friendAgentGrant: {} }, { taskTeam: {} }]) {
    assert.deepEqual(access.uiTools({ ...thread, ...change }, thread.runs[0]), []);
  }
  assert.deepEqual(access.uiTools(thread, { ...thread.runs[0], agentSchedule: {} }), []);
  const enqueue = id => access.requestUI(context, 'browser_use', { url: 'https://example.com/', steps: [] }, id);
  const first = await enqueue('pending'), second = await enqueue('dispatched');
  store.put('decision_attempt', { id: second, state: 'claimed' });
  store.updateThread('chat', value => {
    value.runs[0].status = 'completed';
    value.runs[1].status = 'needs_input';
    value.decisions.push({ id: 'pending', runId: first, state: 'pending', version: 1 });
    Object.assign(value.runs[2], { status: 'running', deliveryState: 'sending', actionState: 'running' });
  });
  store.recover();
  const after = store.require('thread', 'chat');
  assert.equal(after.decisions[0].state, 'cancelled');
  assert.equal(after.runs[1].status, 'cancelled');
  assert.equal(after.runs[2].deliveryState, 'unknown');
  assert.equal(store.require('decision_attempt', second).state, 'unknown');
  assert.equal(after.runs.some(run => store.unresolved(run)), false);
  assert.equal(store.nextQueuedRun(after), null);
});

test('smart browser checks the originating owner message and mode generation at dispatch', async t => {
  const { webApprovalPlugin } = await import('./web-approval.mjs');
  const { store, access, context } = await fixture(t);
  access.options.localUI = { browser_use: () => {} };
  access.options.waitForUI = (_context, id) => id;
  const url = 'https://example.com/';
  store.updateThread('chat', thread => {
    thread.kind = 'direct';
    thread.members.pop();
    thread.memberIds.pop();
    thread.runs[0].participantMemberships = thread.members;
    thread.messages[0].text = 'Inspect ' + url;
  });
  const policy = webApprovalPlugin(store, access, Date.now);
  const decisions = new Decisions(store, { webApproval: policy, assertMCPRequest: (thread, run) => access.assertRequest(thread, run) });
  async function prepare(callId) {
    const id = await access.requestUI(context, 'browser_use', { url, steps: [] }, callId);
    const run = store.require('thread', 'chat').runs.find(item => item.id === id);
    const card = decisions.request('chat', id, { operationType: 'mcp', schemaFingerprint: 'browser', payload: run.action });
    assert.equal(card.decision.basis, 'ui_smart');
    return () => decisions.executor.claim('chat', id, 'browser');
  }
  const first = await prepare('first');
  for (const uiMode of ['ask', 'smart']) {
    policy.update('chat', { uiMode, revision: policy.read('chat').revision, clientId: crypto.randomUUID() });
  }
  assert.throws(first, { code: 'grant_revoked' });
  const second = await prepare('second');
  store.updateThread('chat', thread => { thread.messages[0].text = 'Changed'; });
  assert.throws(second, { code: 'grant_revoked' });
  assert.equal(store.list('decision_attempt').length, 0);
});

test('changing the local Agent cannot drop a restrictive UI preference, including legacy ask', async t => {
  const { webApprovalPlugin } = await import('./web-approval.mjs');
  const { store, access, context } = await fixture(t);
  access.options.localUI = { browser_use: () => {} };
  access.options.waitForUI = (_context, id) => id;
  const url = 'https://example.com/';
  store.updateThread('chat', thread => {
    thread.kind = 'direct';
    thread.members.pop();
    thread.memberIds.pop();
    thread.runs[0].participantMemberships = thread.members;
    thread.messages[0].text = url;
  });
  const policy = webApprovalPlugin(store, access, Date.now);
  store.put('web_policy', { id: 'chat', mode: 'ask', scope: 'old', rules: [] });
  assert.equal(policy.read('chat').uiMode, 'ask');
  policy.update('chat', { revision: policy.read('chat').revision, uiMode: 'ask', clientId: crypto.randomUUID() });
  store.put('contact', { ...store.require('contact', 'planner'), binding: { type: 'local', localAgentId: 'pi' } });
  store.updateThread('chat', thread => { thread.runs[0].localAgentId = 'pi'; });
  assert.equal(policy.read('chat').uiMode, 'ask');
  const id = await access.requestUI(context, 'browser_use', { url, steps: [] }, 'after-switch');
  const run = store.require('thread', 'chat').runs.find(item => item.id === id);
  const decisions = new Decisions(store, { webApproval: policy });
  assert.equal(decisions.request('chat', id, { operationType: 'mcp', schemaFingerprint: 'browser', payload: run.action }).state, 'pending');
});
