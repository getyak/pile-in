import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPersonalServer } from './index.mjs';

const stamp = '2026-12-09T10:00:00.000Z';

function thread(id, title, extra = {}) {
  return { id, kind: 'group', memberIds: ['self', 'agent_trip'], title, messages: [], runs: [], artifacts: [], decisions: [], events: [],
    status: 'completed', createdAt: stamp, updatedAt: stamp, ...extra };
}

function ownerMessage(id, text) {
  return { id, role: 'user', contactId: 'self', text, createdAt: stamp, recipientIds: ['self', 'agent_trip'], attachments: [] };
}

function run(id, messageId, status, extra = {}) {
  return { id, messageId, status, mode: 'local', createdAt: stamp, contactId: 'agent_trip', contactSnapshot: { id: 'agent_trip', name: '旅行助手' },
    phase: 'prepare', deliveryState: 'not_sent', actionState: 'not_started', ...extra };
}

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'pile-in-append-'));
  const app = await createPersonalServer({ dataDir: dir, port: 0, autoGroupNetwork: false, discoverLocalAgents: async () => ({ agents: [] }) });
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

function teamWith(store, { supplement = 'queued' } = {}) {
  const team = thread('thr_append_team', '青海过年攻略', { taskTeam: { sourceThreadId: 'thr_append_origin', runIds: ['run_step1', 'run_step2'] } });
  team.messages.push(ownerMessage('msg_task', '做一份青海过年攻略'), ownerMessage('msg_supplement', '改成三天'));
  team.runs.push(
    run('run_step1', 'msg_task', 'completed', { groupTask: { instruction: '写初稿', prerequisiteRunIds: [], step: 1, total: 2 } }),
    run('run_step2', 'msg_task', 'running', { groupTask: { instruction: '复核', prerequisiteRunIds: ['run_step1'], step: 2, total: 2 } }),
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
