import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPersonalServer } from './index.mjs';

const stamp = '2026-12-09T10:00:00.000Z';

function thread(id, title, extra = {}) {
  // The fixture never joins a real membership, so the queued steps stay queued instead of reaching an executor.
  return { id, kind: 'group', memberIds: ['self', 'agent_trip'], members: [], responsePolicies: {}, title, messages: [], runs: [], artifacts: [], decisions: [], events: [],
    status: 'completed', createdAt: stamp, updatedAt: stamp, ...extra };
}

function ownerMessage(id, text) {
  return { id, role: 'user', contactId: 'self', text, createdAt: stamp, recipientIds: ['self', 'agent_trip'], attachments: [] };
}

function run(id, messageId, status, extra = {}) {
  return { id, messageId, status, mode: 'local', createdAt: stamp, contactId: 'agent_trip', contactSnapshot: { id: 'agent_trip', name: '旅行助手' },
    phase: 'prepare', deliveryState: 'not_sent', actionState: 'not_started', participantMemberships: [], ...extra };
}

async function fixture(t, overrides = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'pile-in-append-'));
  const app = await createPersonalServer({ dataDir: dir, port: 0, autoGroupNetwork: false, discoverLocalAgents: async () => ({ agents: [] }), ...overrides });
  await app.listen();
  t.after(async () => { await app.close(); await rm(dir, { recursive: true, force: true }); });
  const request = async (path, body) => {
    const response = await fetch('http://127.0.0.1:' + app.address().port + '/api/' + path, body === undefined ? {} : {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  app.store.put('contact', { id: 'agent_trip', kind: 'agent', name: '旅行助手', handle: 'trip_helper', availability: 'ready', binding: { type: 'local', localAgentId: 'codex' } });
  return { app, request, store: app.store };
}

function teamWith(store, { supplement = 'queued', plan = ['completed', 'running'] } = {}) {
  const team = thread('thr_append_team', '青海过年攻略', { taskTeam: { sourceThreadId: 'thr_append_origin', runIds: ['run_step1', 'run_step2'] } });
  team.messages.push(ownerMessage('msg_task', '做一份青海过年攻略'), ownerMessage('msg_supplement', '改成三天'));
  team.runs.push(
    run('run_step1', 'msg_task', plan[0], { groupTask: { instruction: '写初稿', prerequisiteRunIds: [], step: 1, total: 2 } }),
    run('run_step2', 'msg_task', plan[1], { groupTask: { instruction: '复核', prerequisiteRunIds: ['run_step1'], step: 2, total: 2 } }),
    run('run_supplement', 'msg_supplement', supplement));
  store.put('thread', team);
  const origin = thread('thr_append_origin', '张三', { kind: 'direct' });
  origin.decisions.push({ id: 'dec_team', kind: 'chat_action', state: 'decided', createdAt: stamp,
    taskTeamDraft: { title: '青海过年攻略', text: '做一份攻略', steps: [] },
    result: { threadId: 'thr_append_team', title: '青海过年攻略', messageId: null, status: 'completed' } });
  store.put('thread', origin);
  return team;
}

test('append options name the round a supplement joins and never offer amending a running round', async t => {
  const f = await fixture(t);
  teamWith(f.store);
  const inTeam = await f.request('threads/thr_append_team/append-options');
  assert.equal(inTeam.status, 200);
  assert.equal(inTeam.body.target.threadId, 'thr_append_team');
  assert.equal(inTeam.body.target.runId, 'run_step2');
  assert.deepEqual(inTeam.body.target.handler, { contactId: 'agent_trip', name: '旅行助手', handle: 'trip_helper' });
  assert.equal(inTeam.body.queue.available, true);
  assert.equal(inTeam.body.amend.available, false);
  assert.match(inTeam.body.amend.reason, /不支持/);
  assert.deepEqual(inTeam.body.stopRedo, { available: true, runId: 'run_step2' });
  assert.deepEqual(inTeam.body.withdraw.map(item => item.messageId), ['msg_supplement']);
  const fromOrigin = await f.request('threads/thr_append_origin/append-options');
  assert.equal(fromOrigin.status, 200);
  assert.equal(fromOrigin.body.target.threadId, 'thr_append_team');
  assert.equal((await f.request('threads/thr_missing/append-options')).status, 404);
});

test('a supplement still in the queue comes back with its text, and a dispatched one cannot be taken back', async t => {
  const f = await fixture(t);
  teamWith(f.store);
  const taken = await f.request('threads/thr_append_team/withdraw', { clientId: 'withdraw-0001', messageId: 'msg_supplement' });
  assert.equal(taken.status, 200, JSON.stringify(taken.body).slice(0, 200));
  assert.equal(taken.body.withdrawn.text, '改成三天');
  const stored = f.store.require('thread', 'thr_append_team');
  assert.ok(stored.messages.find(message => message.id === 'msg_supplement').withdrawnAt);
  assert.equal(stored.runs.find(item => item.id === 'run_supplement').status, 'cancelled');
  assert.equal((await f.request('threads/thr_append_team/withdraw', { clientId: 'withdraw-0002', messageId: 'msg_supplement' })).status, 409);
  assert.deepEqual((await f.request('threads/thr_append_team/append-options')).body.withdraw, []);
});

test('a supplement that already reached an executor stays where it is', async t => {
  const f = await fixture(t);
  teamWith(f.store, { supplement: 'running' });
  const refused = await f.request('threads/thr_append_team/withdraw', { clientId: 'withdraw-0003', messageId: 'msg_supplement' });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.error.code, 'supplement_dispatched');
  const options = await f.request('threads/thr_append_team/append-options');
  assert.deepEqual(options.body.withdraw, []);
});

test('the plan of a task is not a supplement that can be taken back', async t => {
  const f = await fixture(t);
  // Both steps are still waiting, so the plan message looks like an undispatched supplement.
  teamWith(f.store, { plan: ['queued', 'queued'] });
  const options = await f.request('threads/thr_append_team/append-options');
  assert.deepEqual(options.body.withdraw.map(item => item.messageId), ['msg_supplement']);
  const refused = await f.request('threads/thr_append_team/withdraw', { clientId: 'withdraw-plan', messageId: 'msg_task' });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.error.code, 'supplement_is_plan');
  const stored = f.store.require('thread', 'thr_append_team');
  assert.deepEqual(stored.runs.filter(item => item.id === 'run_step1' || item.id === 'run_step2').map(item => item.status), ['queued', 'queued']);
  assert.ok(!stored.messages.find(message => message.id === 'msg_task').withdrawnAt);
});

test('a task the owner built by hand is found from the chat it came from', async t => {
  const f = await fixture(t);
  const team = thread('thr_hand_team', '青海过年攻略', { taskTeam: { sourceThreadId: 'thr_hand_origin', runIds: ['run_hand_step'] } });
  team.messages.push(ownerMessage('msg_hand_task', '做一份青海过年攻略'));
  team.runs.push(run('run_hand_step', 'msg_hand_task', 'queued', { groupTask: { instruction: '写初稿', prerequisiteRunIds: [], step: 1, total: 1 } }));
  f.store.put('thread', team);
  f.store.put('thread', thread('thr_hand_origin', '张三', { kind: 'direct' }));
  const options = await f.request('threads/thr_hand_origin/append-options');
  assert.equal(options.status, 200);
  assert.equal(options.body.target.threadId, 'thr_hand_team');
  assert.equal(options.body.target.runId, 'run_hand_step');
});

test('two tasks from one chat point at the newest one that is still open', async t => {
  const f = await fixture(t);
  const task = (id, title, createdAt, finishedAt) => {
    const team = thread(id, title, { createdAt, updatedAt: createdAt, taskTeam: { sourceThreadId: 'thr_two_origin', runIds: ['run_two'], ...(finishedAt ? { finishedAt } : {}) } });
    team.messages.push(ownerMessage(`msg_${id}`, title));
    team.runs.push(run('run_two', `msg_${id}`, 'queued', { groupTask: { instruction: '写初稿', prerequisiteRunIds: [], step: 1, total: 1 } }));
    f.store.put('thread', team);
  };
  task('thr_two_old', '旧任务', '2026-12-01T00:00:00.000Z');
  task('thr_two_new', '新任务', '2026-12-03T00:00:00.000Z');
  task('thr_two_finished', '已结束的任务', '2026-12-05T00:00:00.000Z', '2026-12-06T00:00:00.000Z');
  f.store.put('thread', thread('thr_two_origin', '张三', { kind: 'direct' }));
  const options = await f.request('threads/thr_two_origin/append-options');
  assert.equal(options.status, 200);
  assert.equal(options.body.target.threadId, 'thr_two_new');
});

test('a supplement with a media attachment cannot be taken back', async t => {
  const f = await fixture(t);
  teamWith(f.store);
  const team = f.store.require('thread', 'thr_append_team');
  team.messages.find(message => message.id === 'msg_supplement').attachments = [{ name: 'photo.png', text: '', media: { id: 'med_1', threadId: 'thr_append_team' } }];
  f.store.put('thread', team);
  const options = await f.request('threads/thr_append_team/append-options');
  assert.deepEqual(options.body.withdraw, []);
  const refused = await f.request('threads/thr_append_team/withdraw', { clientId: 'withdraw-media', messageId: 'msg_supplement' });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.error.code, 'supplement_has_attachment');
  const stored = f.store.require('thread', 'thr_append_team');
  assert.equal(stored.runs.find(item => item.id === 'run_supplement').status, 'queued');
});

test('a supplement is taken back from the task it belongs to, whichever chat the owner asks from', async t => {
  const f = await fixture(t);
  teamWith(f.store);
  const taken = await f.request('threads/thr_append_origin/withdraw', { clientId: 'withdraw-origin', messageId: 'msg_supplement' });
  assert.equal(taken.status, 200, JSON.stringify(taken.body).slice(0, 200));
  assert.equal(taken.body.withdrawn.text, '改成三天');
  const stored = f.store.require('thread', 'thr_append_team');
  assert.equal(stored.runs.find(item => item.id === 'run_supplement').status, 'cancelled');
});

test('a chat without a task has no supplement to take back', async t => {
  const f = await fixture(t);
  f.store.put('thread', thread('thr_plain', '普通私聊', { kind: 'direct' }));
  const refused = await f.request('threads/thr_plain/withdraw', { clientId: 'withdraw-plain', messageId: 'msg_task' });
  assert.equal(refused.status, 404);
  assert.equal(refused.body.error.code, 'not_found');
});

test('a task without a reachable handler does not offer to queue a supplement', async t => {
  const f = await fixture(t);
  const team = thread('thr_no_handler', '没有负责人的任务', { taskTeam: { sourceThreadId: 'thr_no_handler_origin', runIds: ['run_lost'] } });
  team.messages.push(ownerMessage('msg_lost_task', '做一份攻略'));
  team.runs.push(run('run_lost', 'msg_lost_task', 'queued', { contactId: 'agent_gone', contactSnapshot: { id: 'agent_gone', name: '已离开的助手' },
    groupTask: { instruction: '写初稿', prerequisiteRunIds: [], step: 1, total: 1 } }));
  f.store.put('thread', team);
  f.store.put('thread', thread('thr_no_handler_origin', '张三', { kind: 'direct' }));
  const options = await f.request('threads/thr_no_handler/append-options');
  assert.equal(options.status, 200);
  assert.equal(options.body.queue.available, false);
  assert.match(options.body.queue.reason, /负责人/);
  assert.equal(options.body.target.handler, null);
});

test('the original task is only offered when its result can really be checked', async t => {
  const f = await fixture(t);
  teamWith(f.store);
  const team = f.store.require('thread', 'thr_append_team');
  team.messages.push(ownerMessage('msg_stopped', '停一下'));
  // A remote step whose result was never confirmed can be read back from the remote task.
  team.runs.push(run('run_stopped', 'msg_stopped', 'unknown', { mode: 'connection', externalTaskId: 'task_remote_1' }));
  team.runs.push(run('run_local_unknown', 'msg_stopped', 'unknown'));
  team.runs.push(run('run_unconfirmed_stop', 'msg_stopped', 'cancelled', { stopUnconfirmed: true }));
  f.store.put('thread', team);
  const offered = await f.request('threads/thr_append_team/append-options');
  assert.deepEqual(offered.body.original, { available: true, runId: 'run_stopped' });
  // A local run with nothing to read back would be refused by the reconcile entry, so it is not offered.
  const local = f.store.require('thread', 'thr_append_team');
  local.runs.find(item => item.id === 'run_stopped').status = 'completed';
  f.store.put('thread', local);
  const refused = await f.request('threads/thr_append_team/append-options');
  assert.deepEqual(refused.body.original, { available: false });
});

test('a supplement only becomes group steps when the owner names several stages', async t => {
  const f = await fixture(t, { discoverLocalAgents: async () => ({ agents: [{ id: 'codex', name: 'Codex', installed: true, auth: { status: 'configured' }, execution: { supported: true } }] }) });
  teamWith(f.store);
  f.store.put('contact', { id: 'agent_bo', kind: 'agent', name: '复核助手', handle: 'bo', availability: 'ready', binding: { type: 'local', localAgentId: 'codex' } });
  const team = f.store.require('thread', 'thr_append_team');
  team.memberIds = ['self', 'agent_trip', 'agent_bo'];
  team.members = [{ contactId: 'agent_trip', membershipId: 'm_trip' }, { contactId: 'agent_bo', membershipId: 'm_bo' }];
  for (const item of team.runs) item.participantMemberships = team.members.filter(member => member.contactId === item.contactId);
  f.store.put('thread', team);
  const plain = await f.request('threads/thr_append_team/messages', { clientId: 'append-plain-0001', text: '@trip_helper 改成三天' });
  assert.equal(plain.status, 200, JSON.stringify(plain.body).slice(0, 300));
  assert.equal(plain.body.runs.at(-1).groupTask, undefined);
  assert.deepEqual(plain.body.taskTeam.runIds, ['run_step1', 'run_step2']);
  const staged = await f.request('threads/thr_append_team/messages', { clientId: 'append-plan-0001', text: '@trip_helper 再加一天，然后让 @bo 复核' });
  assert.equal(staged.status, 200, JSON.stringify(staged.body).slice(0, 300));
  const added = staged.body.runs.slice(-2);
  assert.deepEqual(added.map(run => run.contactId), ['agent_trip', 'agent_bo']);
  assert.deepEqual(added.map(run => run.groupTask?.instruction), ['再加一天', '复核']);
  assert.deepEqual(added.map(run => run.status), ['queued', 'queued']);
  assert.deepEqual(added[1].groupTask.prerequisiteRunIds, [added[0].id]);
  // Named stages never join the task plan, so completion still counts only the steps the task was approved with.
  assert.deepEqual(staged.body.taskTeam.runIds, ['run_step1', 'run_step2']);
});
