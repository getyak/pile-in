import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { createPersonalServer } from './index.mjs';
import { FederatedAgentUtility } from './federated-agent-utility.mjs';

const scope = { roomId: '!private:matrix.example', ownerMxid: '@owner:matrix.example', peerMxid: '@peer:matrix.example',
  deviceId: 'OWNER_DEVICE', membership: 'both-join-events-and-accepted-friendship' };
const requestId = 'private-message-request-1';
const prepare = { action: 'matrix-dm-prepare', scope, requestId, agentId: 'role_local', text: 'Can you explain this?', includeHistory: true };
const receipt = { eventId: '$mention', ownerName: 'Lin', peerName: 'Qiao', history: [
  { id: '$context', speaker: 'peer', text: 'Use orchid as the example.' },
  { id: '$earlier-answer', speaker: 'peer', text: 'I can help with that.', agentName: 'Review Agent' },
] };
const dispatch = { action: 'matrix-dm-dispatch', scope, requestId, receipt };
const replies = { action: 'matrix-dm-replies', ownerMxid: scope.ownerMxid, deviceId: scope.deviceId };
const finish = { action: 'matrix-dm-finish', scope, requestId };
const empty = { pending: false, replies: [], prepared: [], failures: [] };

async function fixture(t, execute, { checkGroupDispatch = async () => true } = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'agentroom-matrix-own-agent-'));
  let application, utility;
  async function open() {
    utility = new FederatedAgentUtility({ checkGroupDispatch });
    application = await createPersonalServer({ dataDir, port: 0, assistantManager: false, codexCommand: '/missing-codex',
      discoverLocalAgents: async () => ({ agents: [] }), federatedAgentCalls: utility.hostOptions(), executeLocalAgent: execute,
      localAgentDeps: { home: dataDir, env: { PATH: process.env.PATH } } });
    utility.attach(application);
  }
  await open();
  t.after(async () => { await application.close(); await rm(dataDir, { recursive: true, force: true }); });
  const profile = { agentId: 'claude', defaults: { provider: 'anthropic', model: 'model-a', thinking: 'medium' },
    models: [], providers: ['anthropic'], thinkingLevels: ['medium'], version: 'p1' };
  application.store.put('contact', { id: 'agent_claude', kind: 'agent', name: 'Claude Code', added: false, availability: 'ready', profile,
    binding: { type: 'local', localAgentId: 'claude' } });
  application.store.put('contact', { id: 'role_local', kind: 'agent', name: 'Studio Guide', added: true, version: 1,
    availability: 'ready', binding: { type: 'local', localAgentId: 'claude' }, instructions: 'Keep it light and direct.' });
  return { get application() { return application; }, command: command => utility.command(command),
    async restart() { await application.close(); await open(); } };
}

test('preparing is durable, and dispatch runs once only after the same complete scope is acknowledged', async t => {
  const started = Promise.withResolvers(), done = Promise.withResolvers();
  let executions = 0;
  const f = await fixture(t, async () => { executions++; started.resolve(); await done.promise; return { markdown: 'Own reply.' }; });
  await assert.rejects(f.command(dispatch), { code: 'matrix_dm_agent_scope_changed' });
  assert.deepEqual(await f.command(prepare), { humanText: '@Studio Guide Can you explain this?' });
  const humanTextHash = createHash('sha256').update('@Studio Guide Can you explain this?').digest('hex');
  assert.deepEqual(await f.command(replies), { ...empty, prepared: [{ scope, requestId, humanTextHash }] });
  assert.equal(executions, 0);
  assert.equal(f.application.store.list('thread').length, 0);
  await f.restart();
  assert.deepEqual(await f.command(prepare), { humanText: '@Studio Guide Can you explain this?' });
  for (const modified of [{ text: 'Changed' }, { includeHistory: false }, { agentId: 'different' }, { scope: { ...scope, membership: 'new-membership' } }]) {
    await assert.rejects(f.command({ ...prepare, ...modified }), { code: 'idempotency_conflict' });
  }
  await assert.rejects(f.command({ ...dispatch, scope: { ...scope, peerMxid: '@other:matrix.example' } }), { code: 'matrix_dm_agent_scope_changed' });
  await assert.rejects(f.command({ ...dispatch, receipt: undefined }), { code: 'matrix_dm_agent_invalid' });
  await assert.rejects(f.command({ ...dispatch, receipt: { ...receipt, history: [...receipt.history, { ...receipt.history[0], id: receipt.eventId }] } }), { code: 'matrix_dm_agent_invalid' });
  try {
    assert.deepEqual(await Promise.all([f.command(dispatch), f.command(dispatch)]), [{ accepted: true }, { accepted: true }]);
    await started.promise;
    const [job] = f.application.store.list('matrix_dm_agent_job');
    assert.ok(job.sealedReceipt?.ciphertext);
    assert.doesNotMatch(JSON.stringify(job), /Use orchid/);
    assert.deepEqual(await f.command(replies), { ...empty, pending: true });
    assert.deepEqual(await f.command({ ...replies, deviceId: 'OTHER_DEVICE' }), empty);
  } finally { done.resolve(); }
  await f.application.worker.promise;
  assert.equal(f.application.store.list('matrix_dm_agent_job')[0].sealedReceipt, undefined);
  await f.restart();
  const expected = { ...empty, pending: true, replies: [{ scope, requestId, name: 'Studio Guide', runtime: 'claude', text: 'Own reply.' }] };
  assert.deepEqual(await f.command(replies), expected);
  assert.deepEqual(await f.command(replies), expected);
  assert.deepEqual(await f.command({ ...replies, ownerMxid: '@other:matrix.example' }), empty);
  await assert.rejects(f.command({ ...finish, scope: { ...scope, deviceId: 'OTHER_DEVICE' } }), { code: 'matrix_dm_agent_scope_changed' });
  assert.deepEqual(await f.command(finish), { accepted: true });
  assert.deepEqual(await f.command(finish), { accepted: true });
  assert.deepEqual(await f.command(dispatch), { accepted: true });
  assert.deepEqual(await f.command(replies), empty);
  const threads = f.application.store.list('thread');
  assert.equal(threads.length, 1);
  assert.equal(threads[0].runs.length, 1);
  assert.equal(executions, 1);
});

test('a Matrix mention omits prior messages and peer identity unless the sender opts in', async t => {
  const prompts = [];
  const f = await fixture(t, async input => { prompts.push(input.prompt); return { markdown: 'Reply.' }; });
  const { includeHistory: _optIn, ...singleQuestion } = prepare;
  await f.command(singleQuestion);
  await f.command(dispatch);
  await f.application.worker.promise;
  assert.equal(prompts.length, 1);
  assert.match(prompts[0], /Can you explain this\?/);
  assert.doesNotMatch(prompts[0], /Use orchid|Qiao|Lin/);
});

test('an own local contact snapshots its persona and runs with chat isolation and no private workspace data', async t => {
  const inputs = [];
  const f = await fixture(t, async input => { inputs.push(input); return { markdown: '🙂'.repeat(3200) }; });
  const { store } = f.application;
  store.put('memory', { id: 'memory-private', text: 'SECRET MEMORY' });
  store.put('connection', { id: 'mcp-private', type: 'mcp', name: 'SECRET MCP', url: 'http://127.0.0.1:1/' });
  const privateChat = store.createThread({ text: 'SECRET CHAT', mode: 'local' });
  store.updateThread(privateChat.id, thread => { thread.runs[0].status = 'completed'; });
  for (const [id, binding] of [['remote', { type: 'connection', connectionId: 'mcp-private' }], ['acp', { type: 'local', localAgentId: 'acp_role' }]]) {
    store.put('contact', { id, kind: 'agent', name: 'Unauthorized Agent', added: true, availability: 'ready', binding });
    await assert.rejects(f.command({ ...prepare, agentId: id }), { code: 'matrix_dm_agent_unavailable' });
  }
  await assert.rejects(f.command({ ...prepare, agentId: 'agent_claude' }), { code: 'matrix_dm_agent_unavailable' });
  await assert.rejects(f.command({ ...prepare, text: '中'.repeat(2667) }), { code: 'matrix_dm_agent_invalid' });
  await f.command(prepare);
  store.put('contact', { ...store.get('contact', 'role_local'), name: 'Changed name', instructions: 'SECRET UPDATED PERSONA', version: 2 });
  await f.command(dispatch);
  await f.application.worker.promise;
  assert.equal(inputs.length, 1);
  const [input] = inputs;
  assert.equal(input.id, 'claude');
  assert.equal(input.deviceAccess, 'chat');
  assert.equal(input.toolSession, undefined);
  assert.equal(input.conversationSession, undefined);
  assert.match(input.prompt, /Keep it light and direct.*Can you explain this\?/s);
  const context = JSON.parse(input.prompt.match(/<untrusted_thread_context>\n(.+)\n<\/untrusted_thread_context>/s)[1]);
  assert.equal(context.currentMessageId, receipt.eventId);
  assert.deepEqual(context.messages.map(({ id, role, contactId, text }) => ({ id, role, contactId, text })), [
    { id: '$context', role: 'user', contactId: 'peer', text: 'Use orchid as the example.' },
    { id: '$earlier-answer', role: 'assistant', contactId: 'peer:agent:Review Agent', text: 'I can help with that.' },
    { id: '$mention', role: 'user', contactId: 'self', text: prepare.text },
  ]);
  assert.equal(context.participants.find(person => person.id === 'peer').name, 'Qiao');
  assert.doesNotMatch(input.prompt, /SECRET|@owner|@peer|!private/);
  assert.equal(input.executionSnapshot.model, 'model-a');
  await assert.rejects(readFile(join(input.workspace, 'AGENTS.md')), { code: 'ENOENT' });
  assert.equal(store.list('artifact').length, 0);
  assert.equal(store.list('conversation_input').length, 0);
  const result = await f.command(replies);
  assert.equal(result.replies[0].name, 'Studio Guide');
  assert.equal(Buffer.byteLength(result.replies[0].text), 12000);
  assert.match(result.replies[0].text, /^(?:🙂)+$/u);
  const thread = store.list('thread').find(thread => thread.purpose === 'matrix_dm_agent');
  assert.ok(thread);
  const { port } = await f.application.listen();
  const origin = `http://127.0.0.1:${port}`;
  const bootstrap = await fetch(`${origin}/api/bootstrap`).then(res => res.json());
  assert.ok(!bootstrap.threads.some(row => row.id === thread.id));
  for (const [method, route] of [['GET', ''], ['POST', '/read'], ['POST', '/messages'], ['POST', '/retry'], ['POST', '/cancel'], ['POST', '/reactions']]) {
    const response = await fetch(`${origin}/api/threads/${thread.id}${route}`, { method });
    assert.equal(response.status, 404, route);
  }
});

test('finishing revoked work before dispatch or during execution suppresses any reply and cannot reopen the request', async t => {
  const began = Promise.withResolvers(), complete = Promise.withResolvers();
  const f = await fixture(t, async input => { began.resolve(input); await complete.promise; return { markdown: 'Does not leave the source.' }; });
  const revokedBeforeDispatch = 'revoked-before-dispatch';
  await f.command({ ...prepare, requestId: revokedBeforeDispatch });
  await f.command({ ...finish, requestId: revokedBeforeDispatch });
  await f.command({ ...dispatch, requestId: revokedBeforeDispatch });
  assert.equal(f.application.store.list('thread').length, 0);
  await f.command(prepare);
  await f.command(dispatch);
  try {
    const invocation = await began.promise;
    await f.command(finish);
    assert.equal(invocation.signal.aborted, true);
  } finally { complete.resolve(); }
  await f.application.worker.promise;
  assert.deepEqual(await f.command(replies), empty);
  assert.equal(f.application.store.list('thread')[0].runs[0].status, 'cancelled');
  assert.deepEqual(await f.application.prepareWorkspaceSwitch(), { blockingRuns: 0 });
  await assert.rejects(f.command(prepare), { code: 'workspace_switching' });
  await assert.rejects(f.command(dispatch), { code: 'workspace_switching' });
});

test('a terminal failure is scoped, and an unconfirmed process blocks later runs across a restart', async t => {
  let invocations = 0;
  const f = await fixture(t, async ({ beforeDispatch, onProcess }) => {
    invocations++;
    beforeDispatch();
    onProcess({ pid: process.pid });
    throw Object.assign(new Error('synthetic process uncertainty'), { code: 'stop_unconfirmed' });
  });
  const { store } = f.application;
  store.put('contact', { ...store.get('contact', 'role_local'), name: '@looks-like-a-person:matrix.example' });
  assert.deepEqual(await f.command(prepare), { humanText: '@Claude Code Can you explain this?' });
  await f.command(dispatch);
  await f.application.worker.promise;
  await f.restart();
  assert.deepEqual(await f.command(replies), { ...empty, failures: [{ scope, requestId, name: 'Claude Code' }] });
  await f.command(dispatch);
  await f.application.worker.promise;
  assert.equal(invocations, 1);
  assert.deepEqual(await f.application.prepareWorkspaceSwitch(), { blockingRuns: 1 });
  const restarted = f.application.store;
  assert.throws(() => restarted.assertExecutorReady('claude'), { code: 'local_agent_stop_unconfirmed' });
  const thread = restarted.list('thread')[0];
  assert.equal(thread.runs[0].status, 'unknown');
});

test('restart before a model PID was recorded settles the hidden run without a stop barrier', async t => {
  let invocations = 0;
  const f = await fixture(t, async () => { invocations++; throw new Error('stopped before the CLI process'); });
  await f.command(prepare);
  await f.command(dispatch);
  await f.application.worker.promise;
  const [thread] = f.application.store.list('thread');
  // Simulate the durable state left if the utility was lost before it saved the failure.
  f.application.store.updateThread(thread.id, record => { record.runs[0].status = 'running'; });
  await f.restart();
  assert.deepEqual(await f.command(replies), { ...empty, failures: [{ scope, requestId, name: 'Studio Guide' }] });
  assert.equal(f.application.store.require('thread', thread.id).runs[0].status, 'blocked');
  f.application.store.updateThread(thread.id, record => Object.assign(record.runs[0], { status: 'unknown', stopUnconfirmed: true, requiresReconciliation: true }));
  await f.restart();
  assert.equal(f.application.store.require('thread', thread.id).runs[0].status, 'blocked');
  assert.equal(invocations, 1);
  assert.deepEqual(await f.application.prepareWorkspaceSwitch(), { blockingRuns: 0 });
});

test('a stale ready contact with incompatible Codex authentication cannot prepare a message', async t => {
  const f = await fixture(t);
  f.application.store.put('contact', { id: 'agent_codex', kind: 'agent', name: 'Codex', added: true, availability: 'ready',
    binding: { type: 'local', localAgentId: 'codex' }, profile: { agentId: 'codex', defaults: { provider: 'openai', model: 'model-a', thinking: 'medium' },
      models: [], providers: ['openai'], thinkingLevels: ['medium'], version: 'p1' } });
  await assert.rejects(f.command({ ...prepare, agentId: 'agent_codex' }), { code: 'matrix_dm_agent_unavailable' });
  assert.deepEqual(await f.command(replies), empty);
});

const publicGroup = { roomId: '!group:matrix.example', ownerMxid: scope.ownerMxid, senderMxid: scope.peerMxid, sourceDeviceId: scope.deviceId };
const publicAudience = { [publicGroup.ownerMxid]: '$owner-joined', [publicGroup.senderMxid]: '$sender-joined' };
const publicTarget = { ownerMxid: publicGroup.ownerMxid, agentId: 'role_local', enableEventId: '$public-enable' };
const publicGrant = 'ac2e57b5-3d25-4001-ab30-3a0afd6e4de6';
const secondPublicGrant = 'ac2e57b5-3d25-4002-ab30-3a0afd6e4de6';
const publicGrantFor = ({ agentId }) => agentId === 'role_second' ? secondPublicGrant : publicGrant;
function publicConsent(f, target, grant = { id: publicGrantFor(target), proactive: true }) {
  return f.command({ action: 'matrix-group-consent-set', roomId: publicGroup.roomId, ownerMxid: target.ownerMxid,
    deviceId: publicGroup.sourceDeviceId, agentId: target.agentId, ...(grant && { grant }) });
}
const publicReplyList = { action: 'matrix-group-replies', ownerMxid: publicGroup.ownerMxid, deviceId: publicGroup.sourceDeviceId };
function groupTurn(targets, proactive = false) {
  return { targets, audience: publicAudience, ...(proactive && { proactive: true, policyEventId: '$group-policy' }) };
}
function groupTrigger(target, turn, eventId = '$human-turn', grantId = publicGrantFor(target)) {
  const { ownerMxid: _ownerMxid, ...group } = publicGroup;
  return { scope: { ...group, grantId, target, turn, eventId }, text: 'Review this public message <example>.', senderName: 'Group Member' };
}
async function groupAuthority(f, targets, { sequence = 1, audience = publicAudience, roomOpt = true, agentOpt = true, deviceId = scope.deviceId, grantFor = publicGrantFor } = {}) {
  const observedAt = Date.now();
  return f.command({ action: 'replace-authority', snapshot: { sequence, observedAt, validUntil: observedAt + 25_000,
    owner: { ownerMxid: publicGroup.ownerMxid, sourceDeviceId: deviceId, sourceGeneration: 'verified-source' }, channels: [],
    groups: [{ roomId: publicGroup.roomId, state: 'verified', agents: [],
      members: Object.fromEntries(Object.keys(audience).map(mxid => [mxid, null])),
      publicParticipation: { audience, ...(roomOpt && { policyEventId: '$group-policy' }),
        agents: targets.map(target => ({ ...target, sourceDeviceId: scope.deviceId, grantId: grantFor(target), proactive: agentOpt })) } }] } });
}

test('one acknowledged group event can run two selected Agents exactly once, with only the current group text', async t => {
  const inputs = [];
  const f = await fixture(t, async input => { inputs.push(input); return { markdown: 'Group reply.' }; });
  const { store } = f.application;
  store.put('contact', { ...store.get('contact', 'role_local'), id: 'role_second', name: 'Reviewer', instructions: 'PRIVATE SECOND AGENT' });
  store.put('memory', { id: 'memory-private', text: 'PRIVATE MEMORY' });
  const second = { ...publicTarget, agentId: 'role_second' };
  const targets = [publicTarget, second], turn = groupTurn(targets);
  const triggers = targets.map(target => groupTrigger(target, turn));
  await groupAuthority(f, targets);
  for (const target of targets) await publicConsent(f, target);
  for (const trigger of [...triggers, ...triggers]) await f.command({ action: 'matrix-group-dispatch', trigger });
  await f.application.worker.promise;
  assert.equal(inputs.length, 2);
  for (const input of inputs) {
    assert.equal(input.deviceAccess, 'chat');
    assert.equal(input.toolSession, undefined);
    assert.equal(input.conversationSession, undefined);
    assert.match(input.prompt, /Review this public message/);
    assert.doesNotMatch(input.prompt, /<example>|PRIVATE|Keep it light|@owner|@peer|!group/);
  }
  assert.deepEqual(await f.command(replies), empty);
  const completed = await f.command(publicReplyList);
  assert.equal(completed.pending, true);
  assert.deepEqual(completed.replies.map(reply => reply.scope.target.agentId).sort(), ['role_local', 'role_second']);
  assert.ok(completed.replies.every(reply => reply.scope.eventId === '$human-turn'));
  assert.deepEqual(await f.command({ ...publicReplyList, deviceId: 'OTHER_DEVICE' }), { pending: false, replies: [] });
  for (const reply of completed.replies) await f.command({ action: 'matrix-group-finish', scope: reply.scope });
  assert.deepEqual(await f.command(publicReplyList), { pending: false, replies: [] });
});

test('public worker requires current joined audience and its designated device before dispatch', async t => {
  const f = await fixture(t, async () => { assert.fail('changed authority cannot reach model'); });
  const trigger = groupTrigger(publicTarget, groupTurn([publicTarget]));
  await publicConsent(f, publicTarget);
  await groupAuthority(f, [publicTarget], { audience: { ...publicAudience, [publicGroup.senderMxid]: '$sender-rejoined' } });
  await assert.rejects(f.command({ action: 'matrix-group-dispatch', trigger }), { code: 'agent_call_access_changed' });
  await groupAuthority(f, [publicTarget], { sequence: 2, deviceId: 'OTHER_DEVICE' });
  await assert.rejects(f.command({ action: 'matrix-group-dispatch', trigger }), { code: 'agent_call_access_changed' });
  assert.deepEqual(await f.command(publicReplyList), { pending: false, replies: [] });
});

test('ambient group runs require both opt-ins and can stay silent with a cooldown', async t => {
  let calls = 0;
  const f = await fixture(t, async input => {
    calls++;
    assert.match(input.prompt, /Otherwise return exactly PILE_IN_GROUP_NO_REPLY/);
    return { markdown: 'PILE_IN_GROUP_NO_REPLY' };
  });
  const trigger = groupTrigger(publicTarget, groupTurn([publicTarget], true));
  await publicConsent(f, publicTarget);
  await groupAuthority(f, [publicTarget], { roomOpt: false });
  await assert.rejects(f.command({ action: 'matrix-group-dispatch', trigger }), { code: 'agent_call_access_changed' });
  await groupAuthority(f, [publicTarget], { sequence: 2, agentOpt: false });
  await assert.rejects(f.command({ action: 'matrix-group-dispatch', trigger }), { code: 'agent_call_access_changed' });
  await groupAuthority(f, [publicTarget], { sequence: 3 });
  await f.command({ action: 'matrix-group-dispatch', trigger });
  await f.application.worker.promise;
  assert.deepEqual(await f.command(publicReplyList), { pending: false, replies: [] });
  await f.command({ action: 'matrix-group-dispatch', trigger: { ...trigger, scope: { ...trigger.scope, eventId: '$another-human-turn' } } });
  assert.equal(calls, 1);
});

test('a stale owner roster cannot restore revoked group consent, even across restart or a new room-state event', async t => {
  let executions = 0;
  const f = await fixture(t, async () => { executions++; return { markdown: 'Scoped answer' }; });
  await groupAuthority(f, [publicTarget]);
  await publicConsent(f, publicTarget);
  const first = groupTrigger(publicTarget, groupTurn([publicTarget]), '$allowed-first');
  await f.command({ action: 'matrix-group-dispatch', trigger: first });
  await f.application.worker.promise;
  assert.equal((await f.command(publicReplyList)).replies.length, 1);
  assert.deepEqual(await f.command({ action: 'matrix-group-consent-check', scope: first.scope }), { current: true });

  await publicConsent(f, publicTarget, null);
  await f.restart();
  const replayed = { ...publicTarget, enableEventId: '$concurrent-stale-roster-write' };
  await groupAuthority(f, [replayed]);
  assert.deepEqual(await f.command({ action: 'matrix-group-consent-check', scope: first.scope }), { current: false });
  assert.deepEqual(await f.command(publicReplyList), { pending: false, replies: [] });
  const stale = groupTrigger(replayed, groupTurn([replayed]), '$blocked-second');
  await f.command({ action: 'matrix-group-dispatch', trigger: stale });
  await f.application.worker.promise;
  assert.equal(executions, 1);

  const grantId = 'ac2e57b5-3d25-4003-ab30-3a0afd6e4de6';
  const replaced = { ...publicTarget, enableEventId: '$fresh-owner-opt-in' };
  await publicConsent(f, replaced, { id: grantId, proactive: false });
  await groupAuthority(f, [replaced], { sequence: 2, grantFor: () => grantId });
  const next = groupTrigger(replaced, groupTurn([replaced]), '$allowed-third', grantId);
  await f.command({ action: 'matrix-group-dispatch', trigger: next });
  await f.application.worker.promise;
  const replies = (await f.command(publicReplyList)).replies;
  assert.equal(executions, 2);
  assert.deepEqual(replies.map(reply => reply.scope.eventId), ['$allowed-third']);
});

test('a cross-device revocation after queue admission prevents submitting the prompt', async t => {
  const prepared = Promise.withResolvers(), sendPrompt = Promise.withResolvers();
  let remoteConsent = true;
  let checks = 0;
  let submitted = 0;
  const f = await fixture(t, async ({ beforeDispatch }) => {
    prepared.resolve();
    await sendPrompt.promise;
    await beforeDispatch();
    submitted++;
    return { markdown: 'Agent output' };
  }, { checkGroupDispatch: async scope => {
    checks++;
    assert.equal(scope.grantId, publicGrant);
    return remoteConsent;
  } });
  await groupAuthority(f, [publicTarget]);
  await publicConsent(f, publicTarget);
  const trigger = groupTrigger(publicTarget, groupTurn([publicTarget]), '$cross-device-race');
  await f.command({ action: 'matrix-group-dispatch', trigger });
  await prepared.promise;
  try {
    // A disjoint owner device updates the account-data consent. A's local row and room state remain valid.
    remoteConsent = false;
    assert.deepEqual(await f.command({ action: 'matrix-group-consent-check', scope: trigger.scope }), { current: true });
  } finally { sendPrompt.resolve(); }
  await f.application.worker.promise;
  assert.equal(checks, 1);
  assert.equal(submitted, 0);
  assert.deepEqual(await f.command(publicReplyList), { pending: false, replies: [] });
});
