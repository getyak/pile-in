import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPersonalServer } from './index.mjs';
import { AgentWork } from './agent-work.mjs';
import { bindChatAttachments, stageChatAttachment } from './chat-attachments.mjs';
import { PersonalStore, digest } from './store.mjs';

const stamp = '2026-10-09T10:00:00.000Z';
const mime = 'text/plain';

function thread(id, title, extra = {}) {
  return { id, kind: 'direct', memberIds: ['self', 'agent_example'], title, messages: [], runs: [], artifacts: [], decisions: [], events: [],
    status: 'completed', createdAt: stamp, updatedAt: stamp, ...extra };
}

function message(id, attachments, extra = {}) {
  return { id, role: 'user', contactId: 'self', text: 'Ordinary chat body', createdAt: stamp, recipientIds: ['self', 'agent_example'], attachments, ...extra };
}

function savedReply(store, chat, { source = 'codex', title = 'Ordinary Markdown copy', text = 'Ordinary generated body', runId = 'run_reply' } = {}) {
  const artifact = store.saveArtifact(chat.id, runId, title, text, source);
  chat.artifacts.push(artifact);
  chat.runs.push({ id: runId, status: 'completed' });
  chat.messages.push(message('msg_' + runId, [], { role: 'assistant', contactId: 'agent_example', text,
    contactSnapshot: { name: '示例助手' }, runId, artifactId: artifact.id }));
  store.put('thread', chat);
  return artifact;
}

async function fixture(t, legacy) {
  const dir = await mkdtemp(join(tmpdir(), 'pile-in-materials-'));
  if (legacy) {
    const store = new PersonalStore(dir);
    try { legacy(store); } finally { store.close(); }
  }
  let app;
  const start = async () => {
    app = await createPersonalServer({ dataDir: dir, port: 0, autoGroupNetwork: false, discoverLocalAgents: async () => ({ agents: [] }) });
    await app.listen();
  };
  t.after(async () => { await app?.close(); await rm(dir, { recursive: true, force: true }); });
  const request = async (path, body, headers = {}) => {
    const response = await fetch('http://127.0.0.1:' + app.address().port + '/api/' + path, body === undefined ? {} : {
      method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  await start();
  return { get app() { return app; }, request, api: (action, body) => request('library/materials/' + action, body),
    async restart() { await app.close(); app = null; await start(); } };
}

test('committed attachments are searchable by source and date while drafts and reply copies stay out', async t => {
  let explicit;
  const f = await fixture(t, store => {
    const chat = thread('thr_old', '旅行小组');
    chat.messages.push(message('msg_old', [{ name: '路线.md', text: '第一站' + '甲'.repeat(1500) + '超出前缀' }]));
    const generated = savedReply(store, chat);
    assert.ok(generated.id);
    explicit = savedReply(store, chat, { source: 'local', title: '本地整理报告', text: '已保存的明确成果', runId: 'run_explicit' });
    const team = thread('thr_team', '临时组队');
    savedReply(store, team, { title: '上一步草稿', text: 'intermediate draft', runId: 'run_first' });
    savedReply(store, team, { title: '最后成果', text: 'selected final report', runId: 'run_last' });
    team.taskTeam = { sourceThreadId: chat.id, runIds: ['run_first', 'run_last'], finishedAt: stamp };
    store.put('thread', team);
    stageChatAttachment(store, chat.id, { name: '尚未提交.txt', mime, data: 'YQ==' });
    // Reopen an existing pre-library database so the backfill reads these sources.
    store.db.exec('PRAGMA user_version=1');
  });
  const result = await f.api('search', { threadId: 'thr_old', after: stamp, limit: 1 });
  assert.equal(result.status, 200);
  assert.equal(result.body.total, 2);
  assert.equal(result.body.hasMore, true);
  assert.deepEqual(new Set(result.body.threads.map(item => item.id)), new Set(['thr_old', 'thr_team']));
  const found = await f.api('search', { query: '旅行 路线', kind: 'document' });
  assert.equal(found.body.total, 1);
  assert.deepEqual(found.body.items[0].source, { threadId: 'thr_old', messageId: 'msg_old', threadTitle: '旅行小组' });
  assert.equal(found.body.items[0].id, 'file:thr_old:msg_old:0');
  assert.equal((await f.api('search', { query: '第一站' })).body.items[0].id, found.body.items[0].id);
  assert.equal((await f.api('search', { query: '明确成果' })).body.items[0].type, 'report');
  assert.equal((await f.api('search', { query: '超出前缀' })).body.total, 0);
  assert.equal((await f.api('search', { query: 'Ordinary generated body' })).body.total, 0);
  const all = (await f.api('search', {})).body;
  assert.deepEqual(new Set(all.items.map(item => item.title)), new Set(['路线.md', '本地整理报告', '最后成果']));
  const opened = await f.api('open', { id: 'report:thr_old:' + explicit.id });
  assert.equal(opened.body.item.type, 'report');
  assert.equal(opened.body.report.body, '已保存的明确成果');
  assert.equal((await f.api('search', { before: stamp })).body.total, 0);
});

test('favorites and open stay owner scoped even with forged ids, changes to the audience and restart', async t => {
  const f = await fixture(t);
  const store = f.app.store;
  for (const [threadId, scope] of [['own', {}], ['device', { purpose: 'device_request' }], ['federated', { federatedAgentScope: { jobId: 'hidden' } }],
    ['guest', { sharedAgent: true }], ['other', { memberIds: ['other', 'agent_example'] }]]) {
    store.put('thread', thread(threadId, threadId, { ...scope, messages: [message('msg', [{ name: 'alpha.txt', text: 'needle' }])] }));
  }
  const own = 'file:own:msg:0';
  assert.equal((await f.api('search', { query: 'alpha' })).body.total, 1);
  for (const threadId of ['device', 'federated', 'guest', 'other']) {
    for (const action of ['open', 'favorite', 'promote']) {
      const result = await f.api(action, { id: 'file:' + threadId + ':msg:0', ...(action === 'favorite' && { favorite: true }) });
      assert.equal(result.status, 404, action + ' must verify the owner boundary');
    }
  }
  assert.equal((await f.request('library/materials/search', {}, { origin: 'https://foreign.example' })).status, 403);
  assert.deepEqual((await f.api('favorite', { id: own, favorite: true })).body, { favorite: true });
  await f.restart();
  assert.equal((await f.api('search', { scope: 'favorites' })).body.items[0].id, own);
  f.app.store.updateThread('own', chat => { chat.messages[0].recipientIds = ['agent_example']; });
  assert.equal((await f.api('search', { scope: 'favorites' })).body.total, 0);
  assert.equal((await f.api('open', { id: own })).status, 404);
});

test('promotion keeps the committed UTF-8 bytes in editable v1 and converges on one work across retries', async t => {
  const f = await fixture(t);
  const store = f.app.store;
  const chat = thread('thr_files', '原件');
  const original = Buffer.from('\ufeff# 原文\r\n\r\n尾部空白  \r\n');
  const staged = stageChatAttachment(store, chat.id, { name: '原件.md', mime: 'text/markdown', data: original.toString('base64') });
  const binary = stageChatAttachment(store, chat.id, { name: '二进制.txt', mime, data: '/wA=' });
  const input = message('msg_files', [staged, binary]);
  bindChatAttachments(store, chat.id, input);
  chat.messages.push(input);
  store.put('thread', chat);
  const sourceId = 'file:thr_files:msg_files:0';
  const unsupportedId = 'file:thr_files:msg_files:1';
  const search = (await f.api('search', {})).body;
  assert.equal(search.items.find(item => item.id === unsupportedId).canPromote, false);
  assert.equal((await f.api('search', { query: '尾部空白' })).body.items[0].id, sourceId);
  assert.equal((await f.api('open', { id: unsupportedId })).body.attachment.media.id, binary.media.id);
  assert.equal((await f.api('promote', { id: unsupportedId })).status, 415);
  const [first, second] = await Promise.all([f.api('promote', { id: sourceId }), f.api('promote', { id: sourceId })]);
  assert.equal(first.status, 200);
  assert.deepEqual(second, first);
  const { artifactId, revisionId } = first.body;
  const detail = (await f.request('library/artifacts/' + artifactId)).body;
  assert.equal(detail.revisions.length, 1);
  assert.equal(detail.revisions[0].parentRevisionId, null);
  assert.equal(detail.artifact.headRevisionId, revisionId);
  assert.deepEqual(detail.artifact.origin, { threadId: 'thr_files', messageId: 'msg_files', threadTitle: '原件' });
  assert.deepEqual(detail.links, []);
  const files = (await f.request('library/artifacts/' + artifactId + '/files', { revisionId })).body.files;
  assert.equal(files[0].sha256, digest(original));
  assert.deepEqual(Buffer.from(files[0].text), original);
  // The data and v1 were committed, but the owner reply can still be lost.
  const operation = store.require('library_material_promotion', sourceId);
  store.put('library_material_promotion', { ...operation, state: 'pending', revisionId: undefined });
  assert.equal((await f.api('search', { scope: 'works' })).body.total, 0);
  assert.equal((await f.request('library/artifacts')).body.artifacts.length, 0);
  assert.equal((await f.request('library/artifacts/' + artifactId)).status, 404);
  await f.restart();
  assert.deepEqual((await f.api('promote', { id: sourceId })).body, first.body);
  assert.equal((await f.api('open', { id: sourceId })).body.item.promotedArtifactId, artifactId);
  const works = (await f.api('search', { scope: 'works', threadId: chat.id })).body;
  assert.equal(works.total, 1);
  assert.equal(works.items[0].id, 'artifact:' + artifactId);
  assert.equal((await f.api('search', { scope: 'works', query: '尾部空白' })).body.items[0].id, 'artifact:' + artifactId);
});

test('a guarded work handoff verifies the reviewed group version before writing a link', async t => {
  const f = await fixture(t);
  const store = f.app.store;
  for (const id of ['peer', 'other_peer']) store.put('contact', { id, name: id, handle: id, kind: 'human', version: 1 });
  store.put('thread', thread('owner', '原始资料', { messages: [message('msg', [{ name: 'source.txt', text: 'exact' }])] }));
  const { artifactId, revisionId } = (await f.api('promote', { id: 'file:owner:msg:0' })).body;
  const group = (await f.request('chats', { kind: 'group', title: '审阅范围', memberIds: ['peer', 'other_peer'], clientId: 'create-reviewed-group' })).body;
  const path = 'library/artifacts/' + artifactId + '/share';
  const body = { threadId: group.id, revisionId, follow: false, expectedThreadVersion: group.version };
  store.updateThread(group.id, value => { value.version++; });
  assert.equal((await f.request(path, { ...body, clientId: 'review-stale-audience' })).status, 409);
  assert.equal(store.list('artifact_link').length, 0);
  const shared = await f.request(path, { ...body, expectedThreadVersion: group.version + 1, clientId: 'review-current-audience' });
  assert.equal(shared.status, 200);
  assert.equal(shared.body.revisionId, revisionId);
  assert.equal(shared.body.follow, false);
  assert.deepEqual(new Set(shared.body.audienceIds), new Set(['self', 'peer', 'other_peer']));
  store.put('collaboration', { id: 'running', threadId: group.id, artifactId, status: 'running', steps: [] });
  const replay = await f.request(path, { ...body, expectedThreadVersion: group.version + 1, clientId: 'review-same-audience' });
  assert.deepEqual(replay, shared);
  assert.equal(store.require('collaboration', 'running').publishRevoked, undefined);
  const change = await f.request(path, { ...body, expectedThreadVersion: group.version + 1, follow: true, clientId: 'review-changed-audience' });
  assert.equal(change.status, 409);
  assert.equal(change.body.error.code, 'artifact_share_in_use');
  assert.equal(store.require('artifact_link', shared.body.id).follow, false);
  assert.equal(store.require('collaboration', 'running').publishRevoked, undefined);
});

test('a guarded work handoff supports an ordinary private chat and rejects temporary team scope', async t => {
  const f = await fixture(t);
  const store = f.app.store;
  store.put('contact', { id: 'agent_codex', kind: 'agent', availability: 'ready', version: 1 });
  store.put('contact', { id: 'agent_example', name: '合成测试伙伴', kind: 'agent', binding: { type: 'local', localAgentId: 'codex' }, version: 2 });
  store.put('thread', thread('private', '私聊', { version: 1, messages: [message('msg', [{ name: 'private.txt', text: 'source' }])] }));
  const { artifactId, revisionId } = (await f.api('promote', { id: 'file:private:msg:0' })).body;
  const path = 'library/artifacts/' + artifactId + '/share';
  const reviewed = { threadId: 'private', revisionId, expectedThreadVersion: 1 };
  const changedAgent = await f.request(path, { ...reviewed, handoffAgent: { id: 'agent_example', version: 1 }, clientId: 'stale-reviewed-agent' });
  assert.equal(changedAgent.status, 409);
  assert.equal(store.list('artifact_link').length, 0);
  const direct = await f.request(path, { ...reviewed, handoffAgent: { id: 'agent_example', version: 2 }, clientId: 'with-private-version' });
  assert.equal(direct.status, 200);
  assert.deepEqual(direct.body.audienceIds, ['self', 'agent_example']);
  store.put('thread', thread('team', '临时组队', { kind: 'group', version: 1, taskTeam: { runIds: [] } }));
  const temporary = await f.request(path, { threadId: 'team', revisionId, expectedThreadVersion: 1, clientId: 'with-team-version' });
  assert.equal(temporary.status, 403);
});

test('a prepared chat draft sends only to the selected Agent and fences changes to its fixed revision', async t => {
  const f = await fixture(t), { store, worker, creation } = f.app;
  worker.kick = () => {};
  for (const [id, runner] of [['agent_codex', 'codex'], ['agent_pi', 'pi']]) {
    store.put('contact', { id, name: runner, handle: runner, kind: 'agent', binding: { type: 'local', localAgentId: runner },
      availability: 'ready', version: 1 });
  }
  store.put('thread', thread('origin', '原件', { messages: [message('msg', [{ name: 'source.txt', text: 'v1' }])] }));
  const { artifactId, revisionId } = (await f.api('promote', { id: 'file:origin:msg:0' })).body;
  const group = (await f.request('chats', { kind: 'group', title: '请一位 Agent 修改', memberIds: ['agent_codex', 'agent_pi'], clientId: 'create-agent-target' })).body;
  const sharePath = 'library/artifacts/' + artifactId + '/share', messagePath = 'threads/' + group.id + '/messages';
  const approved = await f.request(sharePath, { threadId: group.id, revisionId, expectedThreadVersion: group.version,
    handoffAgent: { id: 'agent_codex', version: 1 }, clientId: 'agent-draft-prepare' });
  assert.equal(approved.status, 200);
  const draft = { artifactHandoff: { artifactId, revisionId, agentId: 'agent_codex' }, text: '@all 请修改原件', clientId: 'send-agent-draft' };
  for (const artifactHandoff of [{ ...draft.artifactHandoff, revisionId: 'rev_wrong' }, { ...draft.artifactHandoff, agentId: 'agent_pi' }]) {
    const result = await f.request(messagePath, { ...draft, artifactHandoff });
    assert.equal(result.status, 409);
    assert.equal(store.require('thread', group.id).messages.length, 0);
    assert.equal(store.require('thread', group.id).runs.length, 0);
  }
  const send = await f.request(messagePath, draft);
  assert.equal(send.status, 200);
  const [run] = store.require('thread', group.id).runs;
  assert.equal(store.require('thread', group.id).runs.length, 1);
  assert.equal(run.contactId, 'agent_codex');
  assert.equal(run.artifactHandoff.revisionId, revisionId);
  const changed = await f.request(sharePath, { threadId: group.id, revisionId, expectedThreadVersion: group.version,
    handoffAgent: { id: 'agent_codex', version: 1 }, follow: true, clientId: 'change-queued-draft' });
  assert.equal(changed.status, 409);
  assert.equal(store.require('artifact_link', approved.body.id).follow, false);
  store.updateThread(group.id, thread => { thread.runs[0].status = 'running'; });
  assert.equal(creation.context(group.id, run.id).artifactHandoff.revisionId, revisionId);
  store.put('artifact_link', { ...store.require('artifact_link', approved.body.id), state: 'revoked' });
  assert.throws(() => creation.context(group.id, run.id), { status: 409, code: 'artifact_handoff_changed' });
});

test('revoking a fixed handoff before approval prevents a grant even without an explicit tool read', async t => {
  const f = await fixture(t), { store, worker, creation } = f.app;
  worker.kick = () => {};
  store.put('contact', { id: 'agent_codex', kind: 'agent', name: 'Codex', handle: 'codex', version: 1,
    availability: 'ready', binding: { type: 'local', localAgentId: 'codex' } });
  store.put('thread', thread('origin', '原件', { messages: [message('msg', [{ name: 'source.txt', text: 'v1' }])] }));
  const { artifactId, revisionId } = (await f.api('promote', { id: 'file:origin:msg:0' })).body;
  const created = await f.request('chats', { kind: 'direct', memberIds: ['agent_codex'], clientId: 'create-proposal-chat' });
  assert.equal(created.status, 201);
  const chat = created.body, sharePath = 'library/artifacts/' + artifactId + '/share';
  const share = await f.request(sharePath, { threadId: chat.id, revisionId, expectedThreadVersion: chat.version,
    handoffAgent: { id: 'agent_codex', version: 1 }, clientId: 'share-proposal-source' });
  assert.equal(share.status, 200);
  const sent = await f.request('threads/' + chat.id + '/messages', { artifactHandoff: { artifactId, revisionId, agentId: 'agent_codex' },
    text: '请修改原件', clientId: 'send-proposal-source' });
  assert.equal(sent.status, 200);
  const run = sent.body.runs[0], threadId = chat.id;
  store.updateThread(threadId, thread => { thread.runs[0].status = 'running'; });
  const { proposalId } = await creation.call({ threadId, runId: run.id }, 'creation_propose', {
    artifactId, title: '原件', kind: 'document', goal: '更新原件', task: '修订措辞', writePaths: ['source.txt'],
  }, 'propose-with-known-id');
  assert.equal(store.require('thread', threadId).runs[0].artifactReads?.length || 0, 0);
  store.updateThread(threadId, thread => { thread.runs[0].status = 'completed'; });
  const proposal = creation.seal(threadId, run.messageId);
  assert.equal(proposal.state, 'ready');
  const revoke = await f.request(sharePath, { threadId, revoke: true, expectedVersion: share.body.version, clientId: 'revoke-proposal-source' });
  assert.equal(revoke.status, 200);
  const cards = await f.request('threads/' + threadId + '/creation');
  assert.equal(cards.body.proposals[0].state, 'restricted');
  const denied = await f.request('creation-proposals/' + proposalId + '/decision', { choice: 'approve', version: proposal.version, clientId: 'approve-after-revoke' });
  assert.equal(denied.status, 403);
  const rebound = await f.request(sharePath, { threadId, revisionId, follow: false, clientId: 'rebind-proposal-source' });
  assert.equal(rebound.status, 200);
  assert.equal((await f.request('creation-proposals/' + proposalId + '/decision', {
    choice: 'approve', version: proposal.version, clientId: 'approve-after-rebind',
  })).status, 403);
  assert.equal(store.list('collaboration').length, 0);
  assert.equal(store.list('capability_grant').length, 0);
});

test('a pinned team delivery stays readable and promotable while its task is still running', async t => {
  const f = await fixture(t);
  const store = f.app.store;
  const team = thread('thr_team_live', '青海过年攻略', { kind: 'group', memberIds: ['self', 'agent_example'] });
  const draft = savedReply(store, team, { title: '未固定的中间稿', text: 'intermediate draft', runId: 'run_first' });
  const pinned = savedReply(store, team, { title: '初稿', text: '第一天 抵达西宁', runId: 'run_second' });
  team.taskTeam = { sourceThreadId: 'thr_source', runIds: ['run_first', 'run_second'],
    deliveries: [{ runId: 'run_second', step: 2, artifactId: pinned.id, messageId: 'msg_run_second', at: stamp }] };
  store.put('thread', team);
  const id = 'report:thr_team_live:' + pinned.id;
  const opened = await f.api('open', { id });
  assert.equal(opened.status, 200, JSON.stringify(opened.body));
  assert.equal(opened.body.report.body, '第一天 抵达西宁');
  assert.equal((await f.api('open', { id: 'report:thr_team_live:' + draft.id })).status, 404);
  const promoted = await f.api('promote', { id });
  assert.equal(promoted.status, 200, JSON.stringify(promoted.body));
  assert.deepEqual((await f.api('promote', { id })).body, promoted.body);
});

test('agent work lists each task once, keeps unseen deliveries and records a viewed one', async t => {
  const f = await fixture(t);
  const store = f.app.store;
  const team = thread('thr_work_team', '青海过年攻略', { kind: 'group', memberIds: ['self', 'agent_example'] });
  const delivery = savedReply(store, team, { title: '初稿', text: '第一天 抵达西宁', runId: 'run_first' });
  team.taskTeam = { sourceThreadId: 'thr_work_source', runIds: ['run_first'],
    deliveries: [{ runId: 'run_first', step: 1, artifactId: delivery.id, messageId: 'msg_run_first', at: stamp }] };
  store.put('thread', team);
  const hidden = thread('thr_work_hidden', '别人的任务', { kind: 'group', memberIds: ['agent_example'] });
  hidden.taskTeam = { sourceThreadId: 'thr_work_source', runIds: [] };
  store.put('thread', hidden);
  // An unpinned intermediate draft and ordinary chat stay out of the list, and cannot be marked as seen.
  const draft = savedReply(store, team, { title: '未固定的中间稿', text: 'intermediate draft', runId: 'run_draft' });
  team.messages.push(message('msg_plain_chat', [], { text: '普通聊天正文' }));
  store.put('thread', team);
  // An ordinary chat action that happens to target the team thread is not this task's origin decision.
  const source = thread('thr_work_source', '原聊天');
  source.decisions.push(
    { id: 'dec_ordinary', kind: 'chat_action', state: 'decided', createdAt: stamp, result: { threadId: 'thr_work_team', title: '青海过年攻略', messageId: null, status: 'completed' } },
    { id: 'dec_team', kind: 'chat_action', state: 'decided', createdAt: stamp, taskTeamDraft: { title: '青海过年攻略', text: '做一份攻略', steps: [] },
      result: { threadId: 'thr_work_team', title: '青海过年攻略', messageId: null, status: 'completed' } });
  store.put('thread', source);
  const listed = await f.request('agent-work');
  assert.equal(listed.status, 200);
  assert.deepEqual(listed.body.tasks.map(task => task.team.id), ['thr_work_team']);
  assert.equal(listed.body.tasks[0].origin.decisionId, 'dec_team');
  assert.deepEqual(listed.body.tasks[0].team.messages.map(item => item.id), ['msg_run_first']);
  assert.deepEqual(listed.body.tasks[0].team.artifacts.map(item => item.id), [delivery.id]);
  assert.equal(listed.body.tasks[0].team.messages[0].text, '第一天 抵达西宁');
  assert.deepEqual(listed.body.seen, []);
  assert.equal((await f.request('agent-work/seen', { artifactId: 'art_missing' })).status, 404);
  assert.equal((await f.request('agent-work/seen', { artifactId: draft.id })).status, 404);
  assert.equal((await f.request('agent-work/seen', { artifactId: delivery.id })).status, 200);
  assert.deepEqual((await f.request('agent-work')).body.seen, [delivery.id]);
});

test('agent work keeps a proposal the owner already built on its task, and projects only what a card reads', async t => {
  const f = await fixture(t);
  const store = f.app.store;
  const plan = [{ contactId: 'agent_example', instruction: '写初稿' }, { contactId: 'agent_other', instruction: '复核' }];
  const source = thread('thr_dup_source', '原聊天');
  source.decisions.push({ id: 'dec_dup', kind: 'chat_action', state: 'pending', createdAt: stamp, title: '张三申请临时组队并开始',
    taskTeamDraft: { title: '青海过年攻略', text: '做一份攻略', steps: plan }, preview: 'x'.repeat(6000), payload: { secret: true } });
  store.put('thread', source);
  const team = thread('thr_dup_team', '青海过年攻略', { kind: 'group' });
  team.taskTeam = { sourceThreadId: 'thr_dup_source', runIds: ['run_a', 'run_b'] };
  team.runs.push(
    { id: 'run_a', status: 'completed', contactId: 'agent_example', groupTask: { instruction: '写初稿', step: 1, total: 2, prerequisiteRunIds: [] } },
    { id: 'run_b', status: 'completed', contactId: 'agent_other', groupTask: { instruction: '复核', step: 2, total: 2, prerequisiteRunIds: ['run_a'] } });
  team.decisions.push({ id: 'dec_team_pending', kind: 'chat_action', state: 'pending', createdAt: stamp, title: '选择路线范围', payload: { secret: true }, preview: 'y'.repeat(6000) });
  store.put('thread', team);
  // A team built before the proposal is another task, so that proposal keeps its own row.
  const olderSource = thread('thr_old_source', '旧聊天');
  const olderTeam = thread('thr_old_team', '旧攻略', { kind: 'group', createdAt: '2026-10-01T00:00:00.000Z' });
  olderTeam.taskTeam = { sourceThreadId: 'thr_old_source', runIds: ['run_old'] };
  olderTeam.runs.push({ id: 'run_old', status: 'completed', contactId: 'agent_example', groupTask: { instruction: '写初稿', step: 1, total: 1, prerequisiteRunIds: [] } });
  store.put('thread', olderTeam);
  olderSource.decisions.push({ id: 'dec_old', kind: 'chat_action', state: 'pending', createdAt: stamp, title: '张三申请临时组队并开始',
    taskTeamDraft: { title: '旧攻略', text: '再写一份', steps: [{ contactId: 'agent_example', instruction: '写初稿' }] } });
  store.put('thread', olderSource);
  // A team saved before runIds existed keeps that absence, so the list filters its steps the way the card does.
  const legacy = thread('thr_legacy_team', '老任务', { kind: 'group' });
  legacy.taskTeam = { sourceThreadId: 'thr_dup_source' };
  legacy.runs.push({ id: 'run_legacy', status: 'completed', contactId: 'agent_example', groupTask: { instruction: '继续', step: 1, total: 1, prerequisiteRunIds: [] } });
  store.put('thread', legacy);

  const listed = await f.request('agent-work');
  assert.equal(listed.status, 200);
  const key = task => task.team ? task.team.id : 'proposal:' + task.origin.decisionId;
  assert.deepEqual(listed.body.tasks.map(key).sort(), ['proposal:dec_old', 'thr_dup_team', 'thr_legacy_team', 'thr_old_team']);
  const merged = listed.body.tasks.find(task => task.team?.id === 'thr_dup_team');
  assert.equal(merged.origin.supersededProposalId, 'dec_dup');
  assert.equal(listed.body.tasks.some(task => task.team === null && task.origin.decisionId === 'dec_dup'), false);
  assert.deepEqual(merged.team.decisions, [{ id: 'dec_team_pending', state: 'pending', title: '选择路线范围', createdAt: stamp }]);
  const proposal = listed.body.tasks.find(task => task.team === null);
  assert.deepEqual(proposal.decision, { id: 'dec_old', state: 'pending', title: '张三申请临时组队并开始', createdAt: stamp, decision: null,
    taskTeamDraft: { title: '旧攻略', steps: [{ contactId: 'agent_example', instruction: '写初稿' }] } });
  const payload = JSON.stringify(listed.body);
  assert.equal(payload.includes('xxxx'), false);
  assert.equal(payload.includes('secret'), false);
  const legacyTask = listed.body.tasks.find(task => task.team?.id === 'thr_legacy_team');
  assert.equal('runIds' in legacyTask.team.taskTeam, false);
  // An unknown delivery is still not found; a missing, empty or unsupported field is a bad request.
  assert.equal((await f.request('agent-work/seen', { artifactId: 'art_missing' })).status, 404);
  assert.equal((await f.request('agent-work/seen', {})).status, 400);
  assert.equal((await f.request('agent-work/seen', { artifactId: '' })).status, 400);
  assert.equal((await f.request('agent-work/seen', { artifactId: 'art_missing', seen: true })).status, 400);
});

test('agent work keeps a proposal apart from a team that is not the same task', async t => {
  const f = await fixture(t);
  const store = f.app.store;
  const draft = (title, instruction) => ({ title, text: '做一份攻略', steps: [{ contactId: 'agent_example', instruction }] });
  const proposal = (id, title, instruction) => ({ id, kind: 'chat_action', state: 'pending', createdAt: stamp, title: '张三申请临时组队并开始',
    taskTeamDraft: draft(title, instruction) });
  const teamThread = (id, title, instruction) => {
    const team = thread(id, title, { kind: 'group' });
    team.taskTeam = { sourceThreadId: 'thr_neg_source', runIds: ['run_' + id] };
    team.runs.push({ id: 'run_' + id, status: 'completed', contactId: 'agent_example', groupTask: { instruction, step: 1, total: 1, prerequisiteRunIds: [] } });
    store.put('thread', team);
    return team;
  };
  const source = thread('thr_neg_source', '原聊天');
  // A team whose name differs, and one whose step instruction differs, are other tasks.
  teamThread('thr_neg_name', '别的群名', '写初稿');
  teamThread('thr_neg_step', '青海过年攻略', '按新的范围整理');
  // A team an approved proposal created belongs to that proposal.
  const approved = teamThread('thr_neg_approved', '已批准的任务', '写初稿');
  source.decisions.push({ id: 'dec_neg_approved', kind: 'chat_action', state: 'decided', createdAt: stamp, title: '张三申请临时组队并开始',
    taskTeamDraft: draft('已批准的任务', '写初稿'), result: { threadId: approved.id, title: approved.title, messageId: null, status: 'completed' } });
  source.decisions.push(proposal('dec_neg_name', '青海过年攻略', '写初稿'), proposal('dec_neg_step', '青海过年攻略', '写初稿'),
    proposal('dec_neg_approved2', '已批准的任务', '写初稿'));
  // Two proposals for one team the owner built by hand: the first joins that task, the other keeps its own row.
  teamThread('thr_neg_twin', '双提案任务', '写初稿');
  source.decisions.push(proposal('dec_twin_a', '双提案任务', '写初稿'), proposal('dec_twin_b', '双提案任务', '写初稿'));
  store.put('thread', source);

  const listed = await f.request('agent-work');
  assert.equal(listed.status, 200);
  const key = task => task.team ? task.team.id : 'proposal:' + task.origin.decisionId;
  assert.deepEqual(listed.body.tasks.map(key).sort(), ['proposal:dec_neg_approved2', 'proposal:dec_neg_name', 'proposal:dec_neg_step',
    'proposal:dec_twin_b', 'thr_neg_approved', 'thr_neg_name', 'thr_neg_step', 'thr_neg_twin']);
  assert.equal(listed.body.tasks.find(task => task.team?.id === 'thr_neg_twin').origin.supersededProposalId, 'dec_twin_a');
  assert.equal(listed.body.tasks.filter(task => task.origin.supersededProposalId).length, 1);
});

test('unchanged polls reuse a projection but honor late secrets, transactions and external revocations', async t => {
  const f = await fixture(t);
  const store = f.app.store;
  const work = new AgentWork(store);
  const team = thread('thr_poll', 'private-example', { kind: 'group', taskTeam: { sourceThreadId: 'source', runIds: [] } });
  store.put('thread', team);
  t.after(() => work.clearProjection());
  let projections = 0;
  const list = work.list.bind(work);
  work.list = () => { projections++; return list(); };
  const first = work.responseJSON();
  assert.equal(work.responseJSON(), first);
  if (store.db.isTransaction === false) assert.equal(projections, 1);
  const poll = async () => (await f.request('agent-work')).body.tasks;
  assert.equal((await poll())[0].team.title, 'private-example');
  store.vault.secrets.add('private-example');
  assert.equal((await poll())[0].team.title, '[REDACTED]');

  assert.throws(() => store.transaction(() => {
    store.put('thread', { ...team, title: 'uncommitted' });
    assert.equal(JSON.parse(work.responseJSON()).tasks[0].team.title, 'uncommitted');
    throw new Error('rollback');
  }), /rollback/);
  assert.equal(JSON.parse(work.responseJSON()).tasks[0].team.title, '[REDACTED]');
  store.put('thread', { ...team, title: 'new' });
  assert.equal((await poll())[0].team.title, 'new');
  const other = new DatabaseSync(store.databasePath);
  try {
    other.prepare("UPDATE documents SET body=json_set(body,'$.memberIds',json('[]')) WHERE kind='thread' AND id=?").run(team.id);
  } finally { other.close(); }
  assert.deepEqual(await poll(), []);
});

test('agent work publishes only matching local run measurements and strips untrusted fields', async t => {
  const f = await fixture(t);
  const team = thread('thr_cost_team', 'Review', { kind: 'group', version: 1 });
  team.taskTeam = { sourceThreadId: 'thr_cost_source', runIds: ['run_cost'] };
  const usage = { source: 'claude', scope: 'run', inputTokens: 14, outputTokens: 2, costUsd: 0.025 };
  const run = { id: 'run_cost', mode: 'codex', localAgentId: 'claude', status: 'completed',
    groupTask: { step: 1, total: 1 }, usage: { ...usage, model: 'private text', transcript: 'secret', cachedInputTokens: 20 } };
  const read = async overrides => {
    team.runs = [{ ...run, ...overrides }];
    f.app.store.put('thread', team);
    return (await f.request('agent-work')).body.tasks[0].team.runs[0].usage;
  };
  assert.deepEqual(await read({}), usage);
  assert.equal(await read({ mode: 'connection' }), undefined);
  assert.equal(await read({ localAgentId: 'pi' }), undefined);
  assert.equal(await read({ usage: { ...usage, scope: 'session' } }), undefined);
});

test('agent work exposes follow-up blockers without turning extra turns into steps or revealing their content', async t => {
  const f = await fixture(t);
  const store = f.app.store;
  const source = thread('thr_append_source', 'Source');
  const team = thread('thr_append_team', 'Review', { kind: 'group', version: 1 });
  store.put('thread', source);
  const delivery = savedReply(store, team, { runId: 'run_plan' });
  team.runs[0].groupTask = { instruction: 'Outline', step: 1, total: 1, prerequisiteRunIds: [] };
  team.taskTeam = { sourceThreadId: source.id, runIds: ['run_plan'],
    deliveries: [{ runId: 'run_plan', step: 1, artifactId: delivery.id, messageId: 'msg_run_plan', at: stamp }] };
  team.runs.push({ id: 'run_settled', status: 'completed' });
  const followUp = { id: 'run_extra', contactId: 'private-contact', contactSnapshot: { name: 'private-name' },
    progress: { text: 'private-progress' }, error: 'private-error', externalTaskId: 'private-task' };
  const finish = () => f.request('chats/' + team.id + '/finish-task-team', { clientId: 'finish-append' });
  for (const state of [
    { status: 'needs_input' },
    { status: 'unknown' },
    { status: 'cancelled', cancelPending: true },
    { status: 'blocked', stopUnconfirmed: true, requiresReconciliation: true },
  ]) {
    team.runs[2] = { ...followUp, ...state };
    store.put('thread', team);
    const listed = await f.request('agent-work');
    const projected = listed.body.tasks[0].team;
    assert.deepEqual(projected.taskTeam.runIds, ['run_plan']);
    assert.deepEqual(projected.runs[0].groupTask, team.runs[0].groupTask);
    assert.deepEqual(projected.runs.slice(1), [{ id: 'run_extra', ...state }]);
    assert.equal((await finish()).status, 409);
  }
  team.runs[2].requiresReconciliation = false;
  team.runs[2].stopUnconfirmed = false;
  store.put('thread', team);
  assert.equal((await f.request('agent-work')).body.tasks[0].team.runs.length, 1);
  const finished = await finish();
  assert.equal(finished.status, 200);
  assert.equal(finished.body.taskTeam.outcome, 'completed');
});

test('agent work read receipts stay scoped to the visible pinned report and its original audience', async t => {
  const f = await fixture(t);
  const store = f.app.store;
  const team = thread('thr_scope_team', 'Review', { kind: 'group' });
  const source = thread('thr_scope_source', 'Source', { memberIds: ['agent_example'] });
  source.decisions.push({ id: 'dec_removed', state: 'decided', title: 'private-source', taskTeamDraft: {}, result: { threadId: team.id } });
  store.put('thread', source);
  const delivery = savedReply(store, team, { runId: 'run_scope' });
  const pin = { runId: 'run_scope', step: 1, artifactId: delivery.id, messageId: 'msg_run_scope', at: stamp };
  team.taskTeam = { sourceThreadId: source.id, runIds: ['run_scope'], deliveries: [pin] };
  store.put('thread', team);
  const mark = () => f.request('agent-work/seen', { artifactId: delivery.id });
  assert.equal((await mark()).status, 200);
  assert.equal((await mark()).status, 200);
  const listed = (await f.request('agent-work')).body;
  assert.deepEqual(listed.seen, [delivery.id]);
  assert.deepEqual(listed.tasks[0].origin, { threadId: source.id });
  assert.equal(listed.tasks[0].decision, undefined);

  const hidden = async () => {
    const list = (await f.request('agent-work')).body;
    assert.deepEqual(list.seen, []);
    assert.deepEqual(list.tasks[0].team.taskTeam.deliveries, []);
    assert.deepEqual(list.tasks[0].team.messages, []);
    assert.deepEqual(list.tasks[0].team.artifacts, []);
    assert.equal((await mark()).status, 404);
  };
  // The canonical report can disagree with an older copy on the thread.
  const report = store.get('artifact', delivery.id);
  store.put('artifact', { ...report, runId: 'other_author' });
  await hidden();
  store.put('artifact', report);
  pin.runId = 'other_author';
  store.put('thread', team);
  await hidden();
  pin.runId = 'run_scope';
  pin.messageId = 'other_message';
  store.put('thread', team);
  await hidden();
  pin.messageId = 'msg_run_scope';
  team.messages[0].recipientIds = ['agent_example'];
  store.put('thread', team);
  await hidden();
  team.messages[0].recipientIds = ['self'];
  store.put('thread', team);
  store.put('contact', { id: 'agent_example', externalGuest: true });
  await hidden();
  store.put('contact', { id: 'agent_example', externalGuest: false });
  assert.deepEqual((await f.request('agent-work')).body.seen, [delivery.id]);
  team.memberIds = ['agent_example'];
  store.put('thread', team);
  assert.deepEqual((await f.request('agent-work')).body, { tasks: [], seen: [] });
  assert.equal((await mark()).status, 404);
});

test('finishing a legacy team uses staged runs and links one receipt without inventing runIds', async t => {
  const f = await fixture(t);
  const store = f.app.store;
  const source = thread('thr_old_plan_source', 'Source');
  const team = thread('thr_old_plan_team', 'Review', { kind: 'group', version: 1 });
  store.put('thread', source);
  const delivery = savedReply(store, team, { runId: 'run_old_plan' });
  team.runs[0].groupTask = { instruction: 'Outline', step: 1, total: 1, prerequisiteRunIds: [] };
  team.runs.push({ id: 'run_extra', status: 'failed' });
  team.taskTeam = { sourceThreadId: source.id, deliveries: [{ runId: 'run_old_plan', step: 1, artifactId: delivery.id, at: stamp }] };
  store.put('thread', team);
  const finish = () => f.request('chats/' + team.id + '/finish-task-team', { clientId: 'finish-legacy' });
  const finished = await finish();
  assert.equal(finished.status, 200);
  assert.equal(finished.body.taskTeam.outcome, 'completed');
  assert.equal((await finish()).status, 200);
  const [task] = (await f.request('agent-work')).body.tasks;
  assert.equal('runIds' in task.team.taskTeam, false);
  assert.equal(task.team.messages[0].id, 'msg_run_old_plan');
  const messages = store.get('thread', source.id).messages;
  assert.equal(messages.length, 1);
  assert.equal(task.origin.receiptMessageId, messages[0].id);
  assert.equal(messages[0].taskTeamReceipt.artifactId, delivery.id);
});

test('agent work indexes existing task candidates and tracks later changes without treating text as a task', async t => {
  const source = thread('thr_index_source', 'Source');
  const proposal = { id: 'dec_index', state: 'pending', title: 'Plan', taskTeamDraft: { title: 'Review', steps: [] } };
  source.decisions.push(proposal);
  const f = await fixture(t, store => {
    store.put('thread', source);
    const unrelated = thread('thr_index_other', 'Unrelated');
    unrelated.messages.push(message('msg_index', [], { text: 'A quoted "taskTeam" property' }));
    store.put('thread', unrelated);
  });
  const store = f.app.store;
  const work = new AgentWork(store);
  const plan = store.db.prepare('EXPLAIN QUERY PLAN ' + work.candidates.sourceSQL).all();
  assert.ok(plan.some(row => row.detail.includes('documents_agent_work')), JSON.stringify(plan));
  const proposals = () => work.list().tasks.map(task => task.origin.decisionId);
  assert.deepEqual(proposals(), [proposal.id]);
  source.decisions = [];
  store.put('thread', source);
  assert.deepEqual(proposals(), []);
  source.decisions.push(proposal);
  store.put('thread', source);
  assert.deepEqual(proposals(), [proposal.id]);
  store.delete('thread', source.id);
  assert.deepEqual(proposals(), []);
});
