import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPersonalServer } from './index.mjs';

let sequence = 0;
const key = () => `chat-tools-integration-${++sequence}`;
const inventory = ['codex', 'claude', 'pi'].map(id => ({ id, name: id, installed: true, auth: { status: 'configured' }, execution: { supported: true } }));
async function fixture(t, { agent = 'codex', profile, execute, codexArgs, remoteHandler, localUI, remoteNode = true } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'agentroom-chat-integration-')), changes = new EventEmitter();
  let remote, app;
  if (remoteHandler) {
    remote = http.createServer(async (req, res) => {
      let raw = ''; for await (const chunk of req) raw += chunk;
      const rpc = JSON.parse(raw), result = await remoteHandler(rpc, res);
      if (res.destroyed) return;
      res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result }));
    });
    await new Promise(resolve => remote.listen(0, '127.0.0.1', resolve));
  }
  const start = async () => {
    app = await createPersonalServer({ dataDir: dir, port: 0, codexCommand: process.execPath, codexArgs, discoverLocalAgents: async () => ({ agents: profile ? inventory.map(row => row.id === agent ? { ...row, profile } : row) : inventory }),
      executeLocalAgent: execute, localUI, onChange: () => changes.emit('change'), remotePollMs: 1 });
    await app.listen();
  };
  await start();
  t.after(async () => { await app.close(); if (remote) { remote.closeAllConnections(); await new Promise(resolve => remote.close(resolve)); } await rm(dir, { recursive: true, force: true }); });
  const api = async (path, body) => {
    const task = path.endsWith('/task-team') ? body : body?.taskTeam;
    if (task?.steps?.some(step => !step.expectedIdentity)) {
      const { body: { contacts } } = await api('/contacts');
      const updated = { ...task, steps: task.steps.map(step => ({ expectedIdentity: contacts.find(contact => contact.id === step.contactId)?.taskTeamIdentity, ...step })) };
      body = task === body ? updated : { ...body, taskTeam: updated };
    }
    const response = await fetch(`http://127.0.0.1:${app.server.address().port}/api${path}`, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  const wait = (threadId, predicate) => new Promise((resolve, reject) => {
    const check = () => { const thread = app.store.get('thread', threadId); if (thread && predicate(thread)) { clearTimeout(timer); changes.off('change', check); resolve(thread); } };
    const timer = setTimeout(() => { changes.off('change', check); reject(new Error(`Expected chat transition: ${JSON.stringify(app.store.get('thread', threadId)?.runs)}`)); }, 5000);
    changes.on('change', check); check();
  });
  await api('/contacts');
  let binding = { type: 'local', localAgentId: agent };
  if (remote) {
    const connection = { id: 'remote_chat', type: 'a2a', name: 'Synthetic remote', url: `http://127.0.0.1:${remote.address().port}/a2a`,
      ...(remoteNode ? { node: { id: 'synthetic_node', agentId: 'codex', taskIdScheme: 'messageId' } } : {}) };
    app.store.put('connection', connection); binding = { type: 'connection', connectionId: connection.id };
  }
  const actor = (await api('/contacts', { kind: 'agent', name: '旅行规划师', handle: 'trip_planner', binding, clientId: key() })).body;
  const peer = (await api('/contacts', { kind: 'agent', name: '研究员', handle: 'researcher', binding: { type: 'local', localAgentId: 'codex' }, clientId: key() })).body;
  const chat = (await api('/chats', { kind: 'direct', memberIds: [actor.id], clientId: key() })).body;
  assert.ok(chat.id, JSON.stringify(chat));
  return { api, actor, peer, chat, wait, get app() { return app; }, restart: async () => { await app.close(); await start(); } };
}

for (const agent of ['codex', 'claude', 'pi']) test(`${agent}: owner friend tools resume after restart without another invitation`, async t => {
  let receipt;
  const f = await fixture(t, { agent, execute: async request => {
    assert.ok(request.toolSession.toolNames.includes('request_friend'));
    const response = await fetch(request.toolSession.endpoint, { method: 'POST',
      headers: { authorization: `Bearer ${request.toolSession.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'request_friend', arguments: { reference: '@peer:example.test' }, callId: key() }) });
    receipt = (await response.json()).result;
    return { markdown: 'Please confirm', identity: { id: agent, synthetic: true } };
  } });
  const identity = () => ({ ownerMxid: '@owner:example.test', sourceDeviceId: 'A', sourceGeneration: 'verified' });
  f.app.friendOperations.bindMatrix({ identity, lookup: () => null });
  await f.api(`/threads/${f.chat.id}/messages`, { text: 'Add @peer:example.test', clientId: key() });
  await f.wait(f.chat.id, thread => thread.runs.at(-1)?.status === 'completed');
  assert.equal(receipt.status, 'pending_approval');
  const path = `/chats/${f.chat.id}/friend-operations`;
  const command = { action: 'approve', operationId: receipt.operationId };
  assert.equal((await f.api(path, command)).body.request.mxid, '@peer:example.test');
  await f.restart();
  f.app.friendOperations.bindMatrix({ identity, lookup: () => ({ key: 'verified-edge', cards: [], names: ['Researcher'] }) });
  assert.equal((await f.api(path, command)).status, 409);
  assert.deepEqual((await f.api(path)).body.operations[0].displayNames, ['Researcher']);
  assert.equal((await f.api(path, { ...command, action: 'dismiss' })).status, 200);
  assert.deepEqual((await f.api(path)).body.operations, []);
});

for (const agent of ['codex', 'claude', 'pi']) test(`${agent}: native catalog can create a group through an owner decision and survives restart`, async t => {
  let receipt, peer;
  const f = await fixture(t, { agent, execute: async request => {
    assert.ok(request.toolSession.toolNames.includes('create_room'));
    assert.ok(request.toolSession.toolNames.includes('web_search'));
    assert.ok(request.toolSession.toolNames.includes('web_fetch'));
    const call = async (name, args, callId) => {
      const response = await fetch(request.toolSession.endpoint, { method: 'POST', headers: { authorization: `Bearer ${request.toolSession.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ name, arguments: args, callId }) });
      const body = await response.json(); assert.equal(response.status, 200, JSON.stringify(body)); return body.result;
    };
    const contacts = await call('list_contacts', {}, 'directory'); assert.ok(contacts.contacts.find(c => c.id === peer));
    receipt = await call('create_room', { name: '合成旅行群', memberIds: [peer], text: '我们来讨论路线' }, 'group-once');
    return { markdown: '已提交建群确认卡，等待你批准。', identity: { agent } };
  } }); peer = f.peer.id;
  await f.api(`/threads/${f.chat.id}/messages`, { text: '帮我建旅行群', clientId: key() });
  const completed = await f.wait(f.chat.id, thread => thread.runs.at(-1)?.status === 'completed');
  assert.equal(receipt.status, 'pending_approval'); assert.equal(completed.decisions[0].kind, 'chat_action');
  assert.equal(f.app.store.list('thread').filter(t => t.title === '合成旅行群').length, 0);
  await f.restart();
  const command = { clientId: key(), version: 1, choice: 'approve' };
  assert.equal((await f.api(`/decisions/${receipt.decisionId}`, command)).status, 200);
  assert.equal((await f.api(`/decisions/${receipt.decisionId}`, command)).status, 200);
  const groups = f.app.store.list('thread').filter(t => t.title === '合成旅行群');
  assert.equal(groups.length, 1); assert.equal(groups[0].messages[0].contactId, f.actor.id);
});

test('local Agent stages files for its own reply and publishes the exact bytes only on completion', async t => {
  let interruptReply = false;
  const args = { files: [{ name: '路线.md', text: '# 路线\n从这里出发' }, { name: 'stops.csv', text: 'stop\nKathmandu' }] };
  const f = await fixture(t, { execute: async request => {
    assert.ok(request.toolSession.toolNames.includes('reply_with_files'));
    const call = async (callId, arguments_) => {
      const response = await fetch(request.toolSession.endpoint, { method: 'POST', headers: {
        authorization: `Bearer ${request.toolSession.token}`, 'content-type': 'application/json',
      }, body: JSON.stringify({ name: 'reply_with_files', arguments: arguments_, callId }) });
      return { status: response.status, ...(await response.json()) };
    };
    assert.equal((await call('empty', { files: [] })).status, 400);
    assert.equal((await call('wrong-type', { files: [{ name: 'fake.pdf', text: 'not a PDF' }] })).status, 400);
    const receipt = await call('stage', args);
    assert.deepEqual(receipt, { status: 200, result: { status: 'staged', files: ['路线.md', 'stops.csv'] } });
    assert.deepEqual(await call('repeat', args), receipt);
    const pending = (await f.api(`/threads/${f.chat.id}`)).body;
    assert.equal(pending.messages.some(message => message.runId === pending.runs.at(-1).id), false);
    assert.equal(pending.decisions.length, 0);
    if (interruptReply) throw new Error('synthetic interrupted reply');
    return { markdown: '路线和停靠点整理好了。', identity: { agent: 'codex' } };
  } });
  await f.api(`/threads/${f.chat.id}/messages`, { text: '把路线整理成文件', clientId: key() });
  const completed = await f.wait(f.chat.id, thread => thread.runs.at(-1)?.status === 'completed');
  const message = completed.messages.at(-1);
  assert.equal(message.text, '路线和停靠点整理好了。');
  assert.deepEqual(message.attachments.map(file => [file.name, file.media.mime]), [
    ['路线.md', 'text/markdown'], ['stops.csv', 'text/csv'],
  ]);
  await f.restart();
  for (const [index, file] of message.attachments.entries()) {
    const { status, body } = await f.api(`/threads/${f.chat.id}/attachments/${file.media.id}`);
    assert.equal(status, 200);
    assert.equal(Buffer.from(body.data, 'base64').toString('utf8'), args.files[index].text);
  }
  interruptReply = true;
  await f.api(`/threads/${f.chat.id}/messages`, { text: '补发一次路线文件', clientId: key() });
  const blocked = await f.wait(f.chat.id, thread => thread.runs.at(-1)?.status === 'blocked');
  assert.equal(blocked.runs.at(-1).error, 'synthetic interrupted reply');
  assert.equal(blocked.messages.filter(entry => entry.role === 'assistant').length, 1);
  assert.equal(f.app.store.get('chat_reply_files', blocked.runs.at(-1).id), null);
});

test('owner-approved Agent file message is delivered through the ordinary attachment endpoint after restart', async t => {
  const inputReady = Promise.withResolvers();
  let requested;
  const f = await fixture(t, { execute: async request => {
    const args = await inputReady.promise;
    const response = await fetch(request.toolSession.endpoint, { method: 'POST', headers: {
      authorization: `Bearer ${request.toolSession.token}`, 'content-type': 'application/json',
    }, body: JSON.stringify({ name: 'send_message', arguments: args, callId: 'share-approved-files' }) });
    const result = await response.json();
    assert.equal(response.status, 200, JSON.stringify(result));
    requested = result.result;
    return { markdown: '已提交文件发送申请。', identity: { agent: 'codex' } };
  } });
  const target = (await f.api('/chats', { kind: 'group', title: '合成行程群', memberIds: [f.actor.id, f.peer.id], clientId: key() })).body;
  const payloads = [
    { name: 'itinerary.md', mime: 'text/markdown', data: Buffer.from('Synthetic itinerary').toString('base64') },
    { name: 'map.json', mime: 'application/json', data: Buffer.from('{"synthetic":true}').toString('base64') },
  ];
  const files = [];
  for (const payload of payloads) {
    const staged = await f.api(`/threads/${f.chat.id}/attachments`, { ...payload, uploadId: key() });
    assert.equal(staged.status, 201, JSON.stringify(staged.body));
    files.push(staged.body.media.id);
  }
  const accepted = await f.api(`/threads/${f.chat.id}/messages`, {
    text: '请分享本轮的资料', attachments: files.map(mediaId => ({ mediaId })), clientId: key(),
  });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
  const input = accepted.body.messages.findLast(message => message.role === 'user');
  inputReady.resolve({ roomId: target.id, text: '行程附件', attachmentIds: input.attachments.map(file => file.id) });
  await f.wait(f.chat.id, thread => thread.runs.at(-1)?.status === 'completed');
  assert.equal(requested.status, 'pending_approval');
  assert.equal((await f.api(`/threads/${target.id}`)).body.messages.length, 0);

  await f.restart();
  const approval = { clientId: key(), version: 1, choice: 'approve' };
  assert.equal((await f.api(`/decisions/${requested.decisionId}`, approval)).status, 200);
  assert.equal((await f.api(`/decisions/${requested.decisionId}`, approval)).status, 200);
  const delivered = (await f.api(`/threads/${target.id}`)).body;
  assert.equal(delivered.messages.length, 1);
  assert.equal(delivered.runs.length, 0);
  const message = delivered.messages[0];
  assert.equal(message.contactId, f.actor.id);
  assert.equal(message.text, '行程附件');
  assert.deepEqual(message.attachments.map(file => file.name), payloads.map(file => file.name));
  for (const [index, file] of message.attachments.entries()) {
    const received = await f.api(`/threads/${target.id}/attachments/${file.media.id}`);
    assert.equal(received.status, 200);
    assert.equal(received.body.data, payloads[index].data);
    assert.equal(received.body.media.mime, payloads[index].mime);
    assert.equal((await f.api(`/threads/${f.chat.id}/attachments/${file.media.id}`)).status, 404);
  }
});

test('A2A uses bounded JSON tool rounds without bearer callbacks and keeps chat approvals separate from dispatch', async t => {
  const sends = [], tasks = new Map(); let peer;
  const f = await fixture(t, { remoteHandler: async rpc => {
    if (rpc.method === 'tasks/get') return tasks.get(rpc.params.id);
    const message = rpc.params.message, content = JSON.parse(message.parts[0].text); sends.push({ id: message.messageId, content });
    assert.ok(content.agentroomTools.tools.some(t => t.name === 'create_room'));
    assert.doesNotMatch(JSON.stringify(content.agentroomTools), /Bearer|127\.0\.0\.1/);
    const round = content.toolResults.length;
    const output = round === 0 ? { action: 'tool_call', name: 'list_contacts', arguments: {}, callId: 'directory' }
      : round === 1 ? { action: 'tool_call', name: 'create_room', arguments: { name: '远端旅行群', memberIds: [peer] }, callId: 'create' }
        : { action: 'reply', text: '建群申请已经提交，请查看确认卡。' };
    const task = { kind: 'task', id: message.messageId, status: { state: 'completed', message: { parts: [{ kind: 'text', text: JSON.stringify(output) }] } } }; tasks.set(task.id, task); return task;
  } }); peer = f.peer.id;
  await f.api(`/threads/${f.chat.id}/messages`, { text: '帮我创建旅行群', clientId: key() });
  const completed = await f.wait(f.chat.id, thread => ['completed', 'failed', 'unknown'].includes(thread.runs.at(-1)?.status));
  assert.equal(completed.runs.at(-1).status, 'completed', JSON.stringify(completed.runs));
  assert.equal(sends.length, 3); assert.equal(new Set(sends.map(s => s.id)).size, 3);
  assert.match(sends[1].id, /_tools_1$/); assert.equal(completed.runs.at(-1).remoteRounds.length, 2);
  assert.equal(completed.decisions.length, 1); assert.equal(completed.decisions[0].kind, 'chat_action');
  assert.equal((await f.api(`/decisions/${completed.decisions[0].id}`, { clientId: key(), choice: 'approve', version: 1 })).status, 200);
  assert.equal(f.app.store.list('thread').filter(t => t.title === '远端旅行群').length, 1);
});

test('a lost second-round A2A receipt is reconciled by its own ID, without replaying either send', async t => {
  const sends = [], tasks = new Map();
  const f = await fixture(t, { remoteHandler: async (rpc, response) => {
    if (rpc.method === 'tasks/get') return tasks.get(rpc.params.id);
    const message = rpc.params.message; sends.push(message.messageId);
    const output = sends.length === 1 ? { action: 'tool_call', name: 'list_contacts', arguments: {}, callId: 'directory' } : { action: 'reply', text: '已查询联系人。' };
    const task = { kind: 'task', id: message.messageId, status: { state: 'completed', message: { parts: [{ kind: 'text', text: JSON.stringify(output) }] } } }; tasks.set(task.id, task);
    if (sends.length === 2) response.destroy(); return task;
  } });
  await f.api(`/threads/${f.chat.id}/messages`, { text: '看看联系人', clientId: key() });
  const uncertain = await f.wait(f.chat.id, thread => thread.runs.at(-1)?.status === 'unknown');
  const run = uncertain.runs.at(-1); assert.equal(run.externalTaskId, sends[1]); assert.equal(run.remoteRounds[0].messageId, sends[0]);
  await f.restart();
  const result = await f.api(`/threads/${f.chat.id}/reconcile`, { runId: run.id, clientId: key() });
  assert.equal(result.status, 200, JSON.stringify(result));
  const completed = await f.wait(f.chat.id, thread => thread.runs.at(-1)?.status === 'completed');
  assert.equal(sends.length, 2); assert.equal(completed.runs.at(-1).externalTaskId, sends[1]);
});

test('a temporary team hands an A2A result to a local Agent and closes back to its source chat', async t => {
  const sent = [], local = [], tools = [];
  let delivered = false, broken = false;
  const reads = [];
  const f = await fixture(t, { execute: async request => {
    local.push(request.prompt);
    tools.push(...request.toolSession.toolNames);
    return { markdown: '复核：已采用远端确认的结果。', identity: { agent: 'codex' } };
  }, remoteHandler: async (rpc, response) => {
    if (rpc.method === 'tasks/get') {
      reads.push(rpc.params.id);
      if (broken) { response.destroy(); return; }
      return { kind: 'task', id: rpc.params.id, status: { state: delivered ? 'completed' : 'working' },
        ...(delivered ? { artifacts: [{ parts: [{ kind: 'text', text: '已核对 42 条笔记。[测试笔记](https://app.tormie.com/?record=aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee&version=1)' }] }] } : {}) };
    }
    const message = rpc.params.message;
    sent.push(JSON.parse(message.parts[0].text));
    return { kind: 'task', id: message.messageId, status: { state: 'submitted' } };
  } });
  await f.api(`/threads/${f.chat.id}/messages`, { text: '留在原私聊的内容', clientId: key() });
  await f.wait(f.chat.id, thread => thread.runs.at(-1)?.status === 'running' && thread.runs.at(-1)?.externalTaskId);
  delivered = true;
  await f.wait(f.chat.id, thread => thread.runs.at(-1)?.status === 'completed');
  delivered = false;
  sent.length = 0;

  const command = { clientId: key(), title: '临时核对', text: '整理笔记统计', steps: [
    { contactId: f.actor.id, instruction: '查询有效笔记数量' },
    { contactId: f.peer.id, instruction: '根据查询结果核对结论' },
  ] };
  const created = await f.api(`/chats/${f.chat.id}/task-team`, command);
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const team = created.body;
  assert.equal((await f.api(`/chats/${f.chat.id}/task-team`, command)).body.id, team.id);
  await f.wait(team.id, thread => thread.runs[0]?.externalTaskId);
  assert.equal(f.app.store.require('thread', team.id).runs[1].status, 'queued');
  assert.equal(local.length, 0);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].request, '查询有效笔记数量');
  assert.doesNotMatch(JSON.stringify(sent[0]), /留在原私聊的内容|根据查询结果核对结论/);
  assert.equal((await f.api(`/chats/${team.id}/finish-task-team`, { clientId: key() })).status, 409);

  broken = true;
  const unknown = await f.wait(team.id, thread => thread.runs[0]?.status === 'unknown');
  assert.equal(unknown.runs[1].status, 'queued');
  const originalTaskId = unknown.runs[0].externalTaskId;
  await f.restart();
  delivered = true;
  broken = false;
  assert.equal((await f.api(`/threads/${team.id}/reconcile`, { runId: unknown.runs[0].id, clientId: key() })).status, 200);
  await f.wait(team.id, thread => thread.runs.every(run => run.status === 'completed'));
  const pinned = f.app.store.require('thread', team.id).taskTeam.deliveries;
  assert.ok(pinned.length >= 1, '每个已完成的步骤都固定一次交付');
  assert.ok(pinned.every(delivery => delivery.artifactId && delivery.messageId && Number.isInteger(delivery.step)));
  assert.equal(sent.length, 1);
  assert.equal(reads.at(-1), originalTaskId);
  assert.equal(local.length, 1);
  assert.ok(tools.includes('list_rooms'));
  assert.equal(tools.includes('permission_request'), false);
  assert.match(local[0], /已核对 42 条笔记/);
  assert.match(f.app.store.require('thread', team.id).messages.at(-1).text, /https:\/\/app\.tormie\.com/);
  const finish = { clientId: key() };
  const finished = await f.api(`/chats/${team.id}/finish-task-team`, finish);
  assert.equal(finished.status, 200, JSON.stringify(finished.body));
  await f.api(`/chats/${team.id}/finish-task-team`, finish);
  assert.ok(finished.body.taskTeam.finishedAt);
  assert.throws(() => f.app.store.appendRun(finished.body, { text: '已结束任务不可入队' }), { code: 'task_team_finished' });
  const source = (await f.api(`/threads/${f.chat.id}`)).body;
  assert.equal(source.messages.filter(message => message.taskTeamReceipt?.threadId === team.id).length, 1);
});

test('an Agent proposes a task team that starts only after approval', async t => {
  let actorId, peerId, decisionId, executions = 0;
  const f = await fixture(t, { execute: async request => {
    if (!request.prompt.includes('创建一项临时任务')) {
      return { markdown: '已交付本步结果。', identity: { agent: 'codex' },
        usage: { scope: 'run', source: 'codex', inputTokens: 20 * ++executions, outputTokens: 5, extra: 'private' } };
    }
    const response = await fetch(request.toolSession.endpoint, { method: 'POST',
      headers: { authorization: `Bearer ${request.toolSession.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'create_room', callId: 'team-once', arguments: {
        name: '组队审批', text: '计划摘要', memberIds: [peerId],
        taskSteps: [{ contactId: actorId, instruction: '整理' }, { contactId: peerId, instruction: '复核' }],
      } }) });
    assert.equal(response.status, 200);
    decisionId = (await response.json()).result.decisionId;
    return { markdown: '已提交分工。', identity: { agent: 'codex' } };
  } });
  actorId = f.actor.id;
  peerId = f.peer.id;
  await f.api(`/threads/${f.chat.id}/messages`, { text: '创建一项临时任务', clientId: key() });
  const source = await f.wait(f.chat.id, thread => ['completed', 'failed'].includes(thread.runs.at(-1)?.status));
  assert.equal(source.runs.at(-1).status, 'completed');
  assert.equal(f.app.store.list('thread').some(thread => thread.title === '组队审批'), false);
  const approval = { version: 1, choice: 'approve', clientId: key(), taskTeam: {
    title: '组队审批', text: '主人修改后的摘要',
    steps: [{ contactId: actorId, instruction: '按新的范围整理' }, { contactId: peerId, instruction: '复核' }],
  } };
  const approved = await f.api(`/decisions/${decisionId}`, approval);
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  await f.api(`/decisions/${decisionId}`, approval);
  const teams = f.app.store.list('thread').filter(thread => thread.title === '组队审批');
  assert.equal(teams.length, 1);
  assert.equal(teams[0].messages[0].contactId, actorId);
  assert.equal(teams[0].messages[0].text, '主人修改后的摘要');
  assert.equal(teams[0].runs[0].groupTask.instruction, '按新的范围整理');
  await f.wait(teams[0].id, thread => thread.runs.length === 2 && thread.runs.every(run => run.status === 'completed'));
  await f.restart();
  const persisted = f.app.store.require('thread', teams[0].id);
  assert.deepEqual(persisted.runs.map(run => run.usage), [20, 40].map(inputTokens =>
    ({ source: 'codex', scope: 'run', inputTokens, outputTokens: 5 })));
  assert.equal(f.app.store.require('thread', f.chat.id).runs.at(-1).usage, undefined);
  assert.equal(executions, 2);
});

test('a later A2A step receives only the approved preceding result and selected text material', async t => {
  const sent = [];
  const f = await fixture(t, { execute: async () => ({ markdown: '前序可见结果', identity: { agent: 'codex' } }),
    remoteHandler: async rpc => {
      if (rpc.method === 'tasks/get') return { kind: 'task', id: rpc.params.id, status: { state: 'completed' },
        artifacts: [{ parts: [{ kind: 'text', text: '远端已复核' }] }] };
      const message = rpc.params.message;
      sent.push(JSON.parse(message.parts[0].text));
      return { kind: 'task', id: message.messageId, status: { state: 'submitted' } };
    } });
  const source = (await f.api('/chats', { kind: 'direct', memberIds: [f.peer.id], clientId: key() })).body;
  await f.api(`/threads/${source.id}/messages`, { text: '留在原私聊', clientId: key(), attachments: [
    { name: 'chosen.md', text: '获准转交的文本' }, { name: 'private.md', text: '保留在原私聊的附件' },
  ] });
  const original = await f.wait(source.id, thread => thread.runs.at(-1)?.status === 'completed');
  const request = original.messages[0];
  const steps = remoteSharing => [
    { contactId: f.peer.id, instruction: '本机私有指令' },
    { contactId: f.actor.id, instruction: '远端复核', sharePrevious: remoteSharing, shareAttachments: remoteSharing },
  ];
  for (const remoteSharing of [false, true]) {
    const created = await f.api(`/chats/${source.id}/task-team`, { clientId: key(), title: '资料范围', text: '公开给组队的摘要',
      sourceMessageId: request.id, attachmentIds: [request.attachments[0].id], steps: steps(remoteSharing) });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    await f.wait(created.body.id, thread => thread.runs.every(run => run.status === 'completed'));
    const outbound = sent.at(-1);
    assert.equal(outbound.request, '远端复核');
    assert.equal(outbound.context.task, '公开给组队的摘要');
    assert.deepEqual(outbound.sources, remoteSharing ? [{ name: 'chosen.md', text: '获准转交的文本' }] : []);
    assert.deepEqual(outbound.context.previousResults, remoteSharing ? [{ text: '前序可见结果' }] : undefined);
    assert.doesNotMatch(JSON.stringify(outbound), /本机私有指令|保留在原私聊的附件|留在原私聊|agentroomTools/);
    if (!remoteSharing) {
      const followup = await f.api(`/threads/${created.body.id}/messages`, { text: `@${f.actor.handle} 请补充复核`, clientId: key() });
      assert.equal(followup.status, 200);
      await f.wait(created.body.id, thread => thread.runs.length === 3 && thread.runs.every(run => run.status === 'completed'));
      assert.match(sent.at(-1).request, /请补充复核/);
      assert.doesNotMatch(JSON.stringify(sent.at(-1)), /前序可见结果|获准转交的文本|agentroomTools/);
    }

  }
});

for (const snapshot of ['current', 'legacy', 'legacy with previously paused participant']) test(`a task team resumes an unsent follow-up after restart (${snapshot})`, async t => {
  const localCalls = [], remoteCalls = [];
  const reminders = new Map();
  const f = await fixture(t, {
    execute: async request => {
      const isReview = request.prompt.includes('核对跟进回执');
      localCalls.push(isReview ? 'review' : 'save');
      return { markdown: isReview ? '已核对：跟进提醒已创建。' : '会议纪要已保存到隔离项目。', identity: { agent: 'codex' } };
    },
    remoteHandler: async rpc => {
      if (rpc.method === 'tasks/get') {
        const reminder = reminders.get(rpc.params.id);
        assert.ok(reminder, 'read back the original reminder');
        return reminder;
      }
      assert.equal(rpc.method, 'message/send');
      const received = JSON.parse(rpc.params.message.parts[0].text);
      assert.equal(received.request, '创建一次跟进提醒');
      assert.match(JSON.stringify(received.context.previousResults), /会议纪要已保存到隔离项目/);
      remoteCalls.push(rpc.params.message.messageId);
      const reminder = { kind: 'task', id: rpc.params.message.messageId, status: { state: 'completed' },
        artifacts: [{ parts: [{ kind: 'text', text: '跟进提醒已创建。' }] }] };
      reminders.set(reminder.id, reminder);
      return { kind: 'task', id: reminder.id, status: { state: 'submitted' } };
    },
  });
  const originalAuthorization = f.app.store.vault.authorization.bind(f.app.store.vault);
  f.app.store.vault.authorization = connection => {
    if (connection.id === f.actor.binding.connectionId) throw new Error('The reminder account is temporarily unavailable.');
    return originalAuthorization(connection);
  };
  const created = await f.api(`/chats/${f.chat.id}/task-team`, { clientId: key(), title: '会议跟进', text: '整理会议记录、保存到项目，再创建跟进提醒。',
    steps: [{ contactId: f.peer.id, instruction: '保存会议纪要' },
      { contactId: f.actor.id, instruction: '创建一次跟进提醒', sharePrevious: true },
      { contactId: f.peer.id, instruction: '核对跟进回执' }] });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const partial = await f.wait(created.body.id, thread => thread.runs[2]?.status === 'blocked');
  assert.deepEqual(partial.runs.map(run => run.status), ['completed', 'blocked', 'blocked']);
  assert.equal(partial.runs[1].deliveryState, 'not_sent');
  assert.deepEqual(localCalls, ['save']);
  assert.equal(remoteCalls.length, 0);
  const saved = partial.artifacts.find(artifact => artifact.runId === partial.runs[0].id);
  assert.ok(saved?.verifiedAt);
  assert.equal(partial.runs[2].taskTeamBlock, 'missing_result');
  const paused = snapshot === 'legacy with previously paused participant';
  if (snapshot !== 'current') f.app.store.updateThread(partial.id, thread => {
    delete thread.runs[2].taskTeamBlock;
    if (paused) thread.runs[2].error = '伙伴已离开群聊、重新加入或暂停回应，这一步没有执行。';
  });

  await f.restart();
  const binding = f.app.store.require('connection', f.actor.binding.connectionId);
  f.app.store.put('connection', { ...binding, credentialVersion: 1 });
  const changed = await f.api(`/threads/${partial.id}/retry`, { clientId: key(), runId: partial.runs[1].id });
  assert.equal(changed.status, 409);
  assert.equal(changed.body.error.code, 'approval_identity_changed');
  assert.equal(remoteCalls.length, 0);
  f.app.store.put('connection', binding);
  const retry = { clientId: key(), runId: partial.runs[1].id };
  const repeated = await f.api(`/threads/${partial.id}/retry`, retry);
  assert.equal(repeated.status, 200, JSON.stringify(repeated.body));
  assert.equal((await f.api(`/threads/${partial.id}/retry`, retry)).status, 200);
  const recovered = await f.wait(partial.id, thread =>
    thread.runs[1].status === 'completed' && thread.runs[2].status === (paused ? 'blocked' : 'completed'));
  assert.deepEqual(recovered.runs.map(run => run.id), partial.runs.map(run => run.id));
  assert.deepEqual(recovered.artifacts.filter(artifact => artifact.runId === partial.runs[0].id), [saved]);
  assert.deepEqual(localCalls, paused ? ['save'] : ['save', 'review']);
  assert.equal(remoteCalls.length, 1);
  assert.equal(reminders.size, 1);
  assert.equal((await f.api(`/threads/${partial.id}/retry`, { ...retry, clientId: key() })).status, 409);
  const closed = await f.api(`/chats/${partial.id}/finish-task-team`, { clientId: key() });
  assert.equal(closed.body.taskTeam.outcome, paused ? 'partial' : 'completed');
});

test('an uninvited Agent cannot discover another task team', async t => {
  let roomId, observed;
  const f = await fixture(t, { execute: async request => {
    if (request.prompt.includes('检查私有任务目录')) {
      const call = async (name, args) => {
        const response = await fetch(request.toolSession.endpoint, { method: 'POST',
          headers: { authorization: `Bearer ${request.toolSession.token}`, 'content-type': 'application/json' },
          body: JSON.stringify({ name, arguments: args, callId: `directory-${name}` }) });
        return { status: response.status, body: await response.json() };
      };
      observed = [await call('list_rooms', {}), await call('get_room_members', { roomId })];
    }
    return { markdown: '已处理', identity: { agent: 'codex' } };
  } });
  const team = (await f.api(`/chats/${f.chat.id}/task-team`, { clientId: key(), title: '仅组队成员可见',
    text: '任务摘要', steps: [{ contactId: f.actor.id, instruction: '分析' }, { contactId: f.peer.id, instruction: '复核' }] })).body;
  roomId = team.id;
  await f.wait(roomId, thread => thread.runs.every(run => run.status === 'completed'));
  const outsider = (await f.api('/contacts', { kind: 'agent', name: '其他助手', handle: 'outsider',
    binding: { type: 'local', localAgentId: 'codex' }, clientId: key() })).body;
  const chat = (await f.api('/chats', { kind: 'direct', memberIds: [outsider.id], clientId: key() })).body;
  await f.api(`/threads/${chat.id}/messages`, { text: '检查私有任务目录', clientId: key() });
  await f.wait(chat.id, thread => thread.runs.at(-1)?.status === 'completed');
  assert.equal(observed[0].status, 200);
  assert.equal(observed[0].body.result.rooms.some(room => room.id === roomId), false);
  assert.equal(observed[1].status, 403);
});

for (const remoteNode of [false, true]) test(`a lost A2A receipt (${remoteNode ? 'known ID' : 'no ID'}) requires verified stop to close`, async t => {
  let sends = 0;
  const f = await fixture(t, { remoteNode, remoteHandler: async (rpc, response) => {
    if (rpc.method === 'message/send') sends++;
    response.destroy();
  }, execute: async () => { throw new Error('the dependent Agent must not run'); } });
  const created = await f.api(`/chats/${f.chat.id}/task-team`, { clientId: key(), title: '无回执', text: '任务摘要',
    steps: [{ contactId: f.actor.id, instruction: '只读查询' }, { contactId: f.peer.id, instruction: '复核' }] });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const team = await f.wait(created.body.id, thread => thread.runs[0]?.status === 'unknown');
  assert.equal(team.runs[1].status, 'queued');
  assert.equal(Boolean(team.runs[0].externalTaskId), remoteNode);
  const replay = await f.api(`/threads/${team.id}/retry`, { runId: team.runs[0].id, clientId: key() });
  assert.equal(replay.status, 409);
  assert.equal(replay.body.error.code, 'task_team_retry_unavailable');
  assert.equal((await f.api(`/threads/${team.id}/reconcile`, { runId: team.runs[0].id, clientId: key() })).status, remoteNode ? 200 : 409);
  if (remoteNode) await f.wait(team.id, thread => ['unknown', 'blocked'].includes(thread.runs[0]?.status) && thread.runs[0]?.phase === 'reconcile');
  assert.equal((await f.api(`/chats/${team.id}/finish-task-team`, { clientId: key() })).status, 409);
  const stopped = { runId: team.runs[0].id, clientId: key() };
  assert.equal((await f.api(`/chats/${team.id}/acknowledge-task-team-stop`, stopped)).status, 200);
  assert.equal((await f.api(`/chats/${team.id}/acknowledge-task-team-stop`, stopped)).status, 200);
  const finished = await f.api(`/chats/${team.id}/finish-task-team`, { clientId: key() });
  assert.equal(finished.body.taskTeam.outcome, 'partial');
  assert.equal(finished.body.runs[1].status, 'blocked');
  assert.ok(finished.body.runs[0].ownerConfirmedRemoteStopAt);
  assert.equal(finished.body.runs[0].externalTaskId, team.runs[0].externalTaskId);
  const disconnected = await fetch(`http://127.0.0.1:${f.app.server.address().port}/api/connections/${f.actor.binding.connectionId}`, { method: 'DELETE' });
  assert.equal(disconnected.status, 200);
  assert.equal(sends, 1);
});

test('an interrupted A2A task-team run with a saved task ID recovers without sending again', async t => {
  let sent = 0, complete = false;
  const f = await fixture(t, { execute: async () => ({ markdown: '已复核前序。', identity: { agent: 'codex' } }),
    remoteHandler: async rpc => {
      if (rpc.method === 'tasks/get') return { kind: 'task', id: rpc.params.id, status: { state: complete ? 'completed' : 'working' },
        ...(complete ? { artifacts: [{ parts: [{ kind: 'text', text: '已完成原任务。' }] }] } : {}) };
      sent++;
      return { kind: 'task', id: rpc.params.message.messageId, status: { state: 'submitted' } };
    } });
  const created = await f.api(`/chats/${f.chat.id}/task-team`, { clientId: key(), title: '重启恢复', text: '任务摘要',
    steps: [{ contactId: f.actor.id, instruction: '只读查询' }, { contactId: f.peer.id, instruction: '复核' }] });
  assert.equal(created.status, 201);
  const team = await f.wait(created.body.id, thread => Boolean(thread.runs[0]?.remoteReceipt));
  const [remote] = team.runs;
  await f.app.worker?.close?.();
  // Model the durable rows left when the process exits before marking its run terminal.
  f.app.store.updateThread(team.id, thread => {
    Object.assign(thread.runs[0], { status: 'running', phase: 'reconcile', deliveryState: 'delivered',
      externalTaskId: remote.externalTaskId, requiresReconciliation: false, stopUnconfirmed: false, cancelPending: false });
  });
  complete = true;
  await f.restart();
  const finished = await f.wait(team.id, thread => thread.runs.every(run => run.status === 'completed'));
  assert.equal(finished.runs[0].externalTaskId, remote.externalTaskId);
  assert.equal(sent, 1);
  assert.equal((await f.api(`/threads/${team.id}/reconcile`, { runId: remote.id, clientId: key() })).status, 409);
});

test('confirming a team with a stale reviewed destination cannot dispatch either binding', async t => {
  let sent = 0;
  const f = await fixture(t, { remoteHandler: async () => { sent++; throw new Error('no dispatch'); } });
  const { body: { contacts } } = await f.api('/contacts');
  const reviewed = contacts.find(contact => contact.id === f.actor.id);
  const old = f.app.store.require('connection', f.actor.binding.connectionId);
  f.app.store.put('connection', { ...old, url: old.url + '/different-destination' });
  const result = await f.api(`/chats/${f.chat.id}/task-team`, { clientId: key(), title: '过期的组队确认', text: '原确认摘要',
    steps: [{ contactId: f.actor.id, instruction: '查询', expectedIdentity: reviewed.taskTeamIdentity || 'stale' },
      { contactId: f.peer.id, instruction: '复核' }] });
  assert.equal(result.status, 409);
  assert.equal(result.body.error.code, 'task_team_agent_changed');
  assert.equal(f.app.store.list('thread').some(thread => thread.taskTeam), false);
  assert.equal(sent, 0);
});

test('approving a proposal the owner already built by hand does not start the same task twice', async t => {
  let actorId, peerId, decisionId;
  const f = await fixture(t, { execute: async request => {
    if (!request.prompt.includes('创建一项临时任务')) return { markdown: '已交付本步结果。', identity: { agent: 'codex' } };
    const response = await fetch(request.toolSession.endpoint, { method: 'POST',
      headers: { authorization: `Bearer ${request.toolSession.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'create_room', callId: 'team-duplicate', arguments: {
        name: '重复组队', text: '计划摘要', memberIds: [peerId],
        taskSteps: [{ contactId: actorId, instruction: '整理' }, { contactId: peerId, instruction: '复核' }],
      } }) });
    assert.equal(response.status, 200);
    decisionId = (await response.json()).result.decisionId;
    return { markdown: '已提交分工。', identity: { agent: 'codex' } };
  } });
  actorId = f.actor.id;
  peerId = f.peer.id;
  await f.api(`/threads/${f.chat.id}/messages`, { text: '创建一项临时任务', clientId: key() });
  await f.wait(f.chat.id, thread => ['completed', 'failed'].includes(thread.runs.at(-1)?.status));
  const steps = [{ contactId: actorId, instruction: '整理' }, { contactId: peerId, instruction: '复核' }];
  const built = await f.api(`/chats/${f.chat.id}/task-team`, { clientId: key(), title: '重复组队', text: '计划摘要', steps });
  assert.equal(built.status, 201, JSON.stringify(built.body));
  const blocked = await f.api(`/decisions/${decisionId}`, { version: 1, choice: 'approve', clientId: key() });
  assert.equal(blocked.status, 409, JSON.stringify(blocked.body));
  assert.match(JSON.stringify(blocked.body), /同样的分工/);
  assert.equal(f.app.store.list('thread').filter(thread => thread.title === '重复组队').length, 1);
  // A plan the owner changed is another task and may still be approved.
  const edited = await f.api(`/decisions/${decisionId}`, { version: 1, choice: 'approve', clientId: key(), taskTeam: {
    title: '重复组队', text: '调整后的摘要', steps: [{ contactId: actorId, instruction: '按新的范围整理' }, { contactId: peerId, instruction: '复核' }] } });
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  const teams = f.app.store.list('thread').filter(thread => thread.title === '重复组队');
  assert.equal(teams.length, 2);
  await f.wait(teams[1].id, thread => thread.runs.length === 2 && thread.runs.every(run => run.status === 'completed'));
});

for (const agent of ['codex', 'claude', 'pi']) test(`${agent}: chat drafts a plan, only owner can enable it, scheduled catalog is isolated`, async t => {
  const f = await fixture(t, { agent, execute: async ({ toolSession, prompt }) => {
    const call = async (name, args, callId = name) => {
      const response = await fetch(toolSession.endpoint, { method: 'POST',
        headers: { authorization: `Bearer ${toolSession.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ name, arguments: args, callId }) });
      const body = await response.json();
      assert.equal(response.status, 200, JSON.stringify(body));
      return body.result;
    };
    if (toolSession.toolNames.includes('schedule_propose')) {
      const proposal = { mode: 'weekdays', time: '09:00', timeZone: 'Asia/Shanghai', goal: 'Review open tasks' };
      const draft = await call('schedule_propose', proposal);
      assert.deepEqual(await call('schedule_propose', proposal), draft);
      const { planId, version } = draft;
      assert.equal((await call('schedule_get', { planId })).draft, true);
      await call('schedule_update', { ...proposal, mode: 'autonomous', intervalMinutes: 15, planId, version });
      assert.equal((await call('schedule_list', {})).plans.length, 1);
      return { markdown: 'Ready for review' };
    }
    assert.match(prompt, /Review open tasks/);
    assert(!toolSession.toolNames.includes('send_direct_message'));
    assert(!toolSession.toolNames.includes('schedule_update'));
    assert(toolSession.toolNames.includes('web_search'));
    await call('mcp_search', {});
    const receipt = await call('schedule_checkpoint', { goalStatus: 'completed', reason: 'Done' });
    assert.equal(receipt.status, 'staged');
    return { markdown: 'No open tasks' };
  } });
  const path = '/contacts/' + f.actor.id;
  await f.api('/threads/' + f.chat.id + '/messages', { text: 'Set up the task review', clientId: key() });
  const finished = await f.wait(f.chat.id, thread => thread.runs[0].finishedAt);
  assert.equal(finished.runs[0].status, 'completed', finished.runs[0].error);
  const [draft] = (await f.api(path + '/control')).body.plans;
  assert.equal(draft.version, 2);
  assert.equal(draft.scheduler.enabled, false);
  assert.equal(draft.scheduler.mode, 'autonomous');
  assert.equal(finished.runs[0].scheduleDraftId, draft.planId);
  assert.deepEqual((await f.api('/approvals')).body.planDrafts.map(item => item.planId), [draft.planId]);
  const { planId, version } = draft;
  assert.equal((await f.api(path + '/run', { clientId: key(), version, planId })).status, 400);
  const approved = await f.api(path + '/control', { clientId: key(), version, planId,
    goal: { ...draft.goal, status: 'active' }, scheduler: { ...draft.scheduler, enabled: true, allowTools: true } });
  assert.deepEqual((await f.api('/approvals')).body.planDrafts, []);
  const run = await f.api(path + '/run', { clientId: key(), planId, version: approved.body.version });
  assert.equal(run.status, 202);
  const result = await f.wait(f.chat.id, thread => thread.runs[1]?.finishedAt);
  assert.equal(result.runs[1].status, 'completed', result.runs[1].error);
  assert.equal(result.messages.at(-1).text, 'No open tasks');
  assert.equal((await f.api(path + '/control')).body.plans[0].state, 'completed');
});

for (const agent of ['codex', 'claude', 'pi']) test(agent + ': UI actions wait for exact approval and return results to the same turn', async t => {
  let invoked = 0;
  const steps = [{ action: 'click', role: 'button', name: 'Open' }];
  const args = { url: 'https://example.com/', steps };
  const f = await fixture(t, { agent, localUI: {
    browser_use: async input => { invoked++; assert.deepEqual(input, args); return { snapshot: 'new button' }; },
    computer_use: async () => { throw new Error('denied actions must not run'); },
  }, execute: async ({ toolSession }) => {
    const call = async (name, args, callId) => {
      const response = await fetch(toolSession.endpoint, { method: 'POST',
        headers: { authorization: 'Bearer ' + toolSession.token, 'content-type': 'application/json' },
        body: JSON.stringify({ name, arguments: args, callId }) });
      return (await response.json()).result;
    };
    assert(toolSession.toolNames.includes('browser_use') && toolSession.toolNames.includes('computer_use'));
    const receipt = await call('browser_use', args, 'first');
    assert.equal(receipt.status, 'succeeded');
    assert.match(receipt.result.content[0].text, /new button/);
    assert.deepEqual(await call('browser_use', args, 'first'), receipt);
    const denied = await call('computer_use', { bundleId: 'com.apple.TextEdit', window: 'Sample', steps: [{ action: 'read', role: 'AXTextArea' }] }, 'second');
    assert.notEqual(denied.status, 'succeeded');
    return { markdown: 'checked', identity: { agent } };
  } });
  await f.api('/threads/' + f.chat.id + '/messages', { text: 'Test actions', clientId: key() });
  const pending = async () => (await f.wait(f.chat.id, thread => thread.decisions.some(d => d.state === 'pending'))).decisions.find(d => d.state === 'pending');
  const card = await pending();
  assert.equal(invoked, 0);
  assert.equal(card.localUI, true);
  assert.deepEqual(card.payload.arguments, args);
  assert.deepEqual(JSON.parse(card.preview), { endpoint: args.url, params: { name: 'browser_use', arguments: args } });
  assert.equal(card.exactOnly, true);
  assert.equal(card.webPermission, undefined);
  const decide = (item, choice, extra) => f.api('/decisions/' + item.id, { version: item.version, clientId: key(), choice, ...extra });
  assert.equal((await decide(card, 'approve', { grantDuration: 'conversation_exact' })).status, 400);
  assert.equal((await decide(card, 'approve')).status, 200);
  const second = await pending();
  assert.equal(second.payload.toolName, 'computer_use');
  assert.equal((await decide(second, 'reject')).status, 200);
  const done = await f.wait(f.chat.id, thread => thread.runs[0].status === 'completed');
  assert.equal(done.runs.length, 3);
  assert(!done.messages.some(message => message.text.includes('new button')));
  assert.equal(invoked, 1);
  assert.equal(f.app.store.list('decision_attempt').length, 1);
});

test('cancelling a dispatched desktop action preserves uncertainty without locking the DM', async t => {
  let outcome;
  const f = await fixture(t, { localUI: {
    computer_use: (_args, signal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })),
  }, execute: async ({ toolSession }) => {
    const response = await fetch(toolSession.endpoint, { method: 'POST',
      headers: { authorization: 'Bearer ' + toolSession.token, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'computer_use', arguments: { bundleId: 'com.apple.TextEdit', window: 'Sample',
        steps: [{ action: 'fill', role: 'AXTextArea', text: 'Test' }] }, callId: 'dispatch' }) });
    outcome = (await response.json()).result;
    return { markdown: 'stopped', identity: { agent: 'codex' } };
  } });
  await f.api('/threads/' + f.chat.id + '/messages', { text: 'Test stop', clientId: key() });
  const { decisions: [card] } = await f.wait(f.chat.id, thread => thread.decisions.length);
  assert.equal((await f.api('/decisions/' + card.id, { version: card.version, choice: 'approve', clientId: key() })).status, 200);
  await f.wait(f.chat.id, thread => thread.runs[1]?.deliveryState === 'sending');
  assert.equal((await f.api('/threads/' + f.chat.id + '/cancel', { runId: card.runId, clientId: key() })).status, 200);
  const done = await f.wait(f.chat.id, thread => thread.runs[0].status === 'completed');
  assert.equal(outcome.status, 'unknown');
  assert.equal(done.runs[1].actionState, 'unknown');
  assert.equal(f.app.store.unresolved(done.runs[1]), false);
  assert.equal(f.app.store.require('decision_attempt', card.runId).state, 'unknown');
});

test('smart UI is per chat, independent of web auto and reversible without approving pending actions', async t => {
  const calls = [];
  const url = 'https://example.com/guide.html';
  const f = await fixture(t, { localUI: {
    browser_use: async (_args, _signal, options) => { calls.push(options); return { snapshot: 'example' }; },
    computer_use: async (_args, _signal, options) => { calls.push(options); return { fillChecks: [true] }; },
  }, execute: async ({ toolSession }) => {
    const call = async (name, args) => {
      const response = await fetch(toolSession.endpoint, { method: 'POST',
        headers: { authorization: 'Bearer ' + toolSession.token, 'content-type': 'application/json' },
        body: JSON.stringify({ name, arguments: args, callId: key() }) });
      return (await response.json()).result;
    };
    await call('browser_use', { url, steps: [] });
    await call('computer_use', { bundleId: 'com.apple.TextEdit', window: 'Sample',
      steps: [{ action: 'fill', role: 'AXTextArea', text: 'test' }] });
    await call('browser_use', { url, steps: [] });
    return { markdown: 'done', identity: { agent: 'codex' } };
  } });
  const path = '/threads/' + f.chat.id + '/web-permissions';
  let policy = (await f.api(path)).body;
  assert.equal(policy.uiMode, 'smart');
  const change = async settings => {
    const r = await f.api(path, { ...settings, revision: policy.revision, clientId: key() });
    assert.equal(r.status, 200);
    policy = r.body;
  };
  assert.equal((await f.api(path, { uiMode: 'auto', revision: policy.revision, clientId: key() })).status, 400);
  await change({ mode: 'auto' });
  await f.api('/threads/' + f.chat.id + '/messages', { text: 'Read ' + url, clientId: key() });
  const pending = () => f.wait(f.chat.id, thread => thread.decisions.some(d => d.state === 'pending'));
  const first = await pending();
  assert.equal(first.decisions[0].decision?.basis, 'ui_smart');
  assert.equal(first.decisions[0].webPermission, undefined);
  assert.deepEqual(calls, [{ staticOnly: true, verifyFill: false }]);
  const edit = first.decisions[1];
  assert.equal(edit.verifyFill, true);
  await change({ uiMode: 'ask' });
  assert.equal(policy.mode, 'auto');
  const decide = (card, choice) => f.api('/decisions/' + card.id, { version: card.version, choice, clientId: key() });
  await decide(edit, 'approve');
  const second = await pending();
  assert.deepEqual(calls[1], { staticOnly: false, verifyFill: true });
  assert.equal(second.decisions[2].state, 'pending');
  await change({ uiMode: 'smart' });
  await decide(second.decisions[2], 'reject');
  await f.wait(f.chat.id, thread => thread.runs[0].status === 'completed');
  assert.equal(calls.length, 2);
  await change({ uiMode: 'ask' });
  await f.restart();
  assert.equal((await f.api(path)).body.uiMode, 'ask');
});

test('smart Mac verification failures do not report a completed edit or retry it', async t => {
  let calls = 0;
  const f = await fixture(t, { localUI: {
    computer_use: async () => { calls++; return { fillChecks: [false] }; },
  }, execute: async ({ toolSession }) => {
    const response = await fetch(toolSession.endpoint, { method: 'POST',
      headers: { authorization: 'Bearer ' + toolSession.token, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'computer_use', arguments: { bundleId: 'com.apple.TextEdit', window: 'Sample',
        steps: [{ action: 'fill', role: 'AXTextArea', text: 'test' }] }, callId: key() }) });
    assert.equal((await response.json()).result.status, 'failed');
    return { markdown: 'stopped', identity: { agent: 'codex' } };
  } });
  await f.api('/threads/' + f.chat.id + '/messages', { text: 'Test mismatch', clientId: key() });
  const { decisions: [card] } = await f.wait(f.chat.id, thread => thread.decisions.length);
  assert.equal(card.verifyFill, true);
  await f.api('/decisions/' + card.id, { version: card.version, choice: 'approve', clientId: key() });
  const done = await f.wait(f.chat.id, thread => thread.runs[0].status === 'completed');
  assert.equal(done.runs[1].actionState, 'failed');
  assert.equal(calls, 1);
});

test('legacy Codex exec records only terminal token counts and ignores unrelated or duplicate frames', async t => {
  const frames = [
    { type: 'item.completed', item: { type: 'agent_message', text: 'Synthetic reply' } },
    { type: 'turn.completed', usage: { input_tokens: 29, cached_input_tokens: 12, output_tokens: 6, raw: 'ignored' } },
    { type: 'turn.completed', usage: { input_tokens: 600, output_tokens: 999 } },
  ];
  const f = await fixture(t, { codexArgs: ['-e', 'process.stdin.resume();console.log(' +
    JSON.stringify(frames.map(frame => JSON.stringify(frame)).join('\n')) + ')'] });
  const response = await f.api('/threads', { mode: 'codex', localAgentId: 'codex', text: 'One reply', clientId: key() });
  const settled = await f.wait(response.body.id, thread => thread.runs[0]?.status === 'completed');
  assert.deepEqual(settled.runs[0].usage, { source: 'codex', scope: 'run', inputTokens: 29, cachedInputTokens: 12, outputTokens: 6 });
});

test('the runtime rejects misattributed agent and session usage without dropping the answer', async t => {
  const base = { source: 'codex', scope: 'run', inputTokens: 9, outputTokens: 10 };
  const results = [
    { usage: { ...base, source: 'claude' } },
    { usage: { ...base, scope: 'session' } },
    { usage: base, identity: { id: 'pi' } },
  ];
  const f = await fixture(t, { execute: async () => ({ markdown: 'Success', identity: { id: 'codex' }, ...results.shift() }) });
  for (let index = 0; index < 3; index++) {
    await f.api(`/threads/${f.chat.id}/messages`, { text: 'Step ' + index, clientId: key() });
    const thread = await f.wait(f.chat.id, item => item.runs[index]?.status === 'completed');
    assert.equal(thread.runs[index].usage, undefined);
  }
  assert.equal(results.length, 0);
});

for (const runtime of [undefined, { protocol: 'cli', agentId: 'claude', command: process.execPath, version: '2.1.273', args: [] }]) {
  test(`Claude ${runtime ? 'with a registered CLI' : 'without a manager'} honors a one-turn tool opt-out`, async t => {
    const requests = [];
    const profile = runtime && { agentId: 'claude', version: 'test', runtime,
      defaults: { provider: null, model: null, thinking: null }, models: [], providers: [], thinkingLevels: [] };
    const f = await fixture(t, { agent: 'claude', profile, execute: async request => {
      requests.push({ textOnly: !!request.textOnly, tools: Boolean(request.toolSession), runtime: request.executionSnapshot?.runtime });
      return { markdown: 'OK', identity: { id: 'claude' } };
    } });
    for (const [text, textOnly] of [
      ['请算一下总数。不要调用工具、访问文件。', true],
      ['帮我查询网页', false],
      ['“不要调用工具”是什么意思？', false],
      ['Explain this. Do not use any tools.', true],
      ['Summarize the last exchange.', false],
    ]) {
      const count = requests.length + 1;
      await f.api(`/threads/${f.chat.id}/messages`, { text, clientId: key() });
      await f.wait(f.chat.id, thread => thread.runs.length === count && thread.runs.at(-1).status === 'completed');
      assert.deepEqual(requests.at(-1), { textOnly, tools: !textOnly, runtime });
    }
  });
}
