import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import { PersonalStore } from './store.mjs';
import { Messenger } from './messenger.mjs';
import { AgentScheduler, nextDailyRun, parseGoalDecision } from './agent-scheduler.mjs';

const profile = { agentId: 'codex', defaults: { provider: 'openai', model: 'fixture-model', thinking: 'low' }, providers: ['openai'], models: [], thinkingLevels: ['low'], version: 'fixture-v1' };
const detected = { agents: [{ id: 'codex', name: 'Codex', installed: true, auth: { status: 'configured' }, execution: { supported: true }, profile }] };
async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), 'agentstudio-scheduler-'));
  let store = new PersonalStore(dir), clock = new Date('2026-11-11T01:00:00.000Z');
  const construct = () => { const messenger = new Messenger(store); messenger.sync(detected); return new AgentScheduler(store, messenger, { clock: () => clock, validateInput: body => ({ ...body, attachments: [], memoryIds: [] }), notify() {}, kick() {} }); };
  let service = construct();
  t.after(async () => { store.close(); await rm(dir, { recursive: true, force: true }); });
  return { get store() { return store; }, get service() { return service; }, at(value) { clock = new Date(value); }, advance(minutes) { clock = new Date(+clock + minutes * 60000); }, restart() { store.close(); store = new PersonalStore(dir); store.recover(); service = construct(); service.recover(); } };
}
const save = (f, overrides = {}) => { const previous = f.service.get('agent_codex'); return f.service.save('agent_codex', { version: previous.version, goal: { text: '整理自己的目标进展', status: 'active' }, scheduler: { ...previous.scheduler, enabled: true, ...overrides } }); };

test('goals are per contact, scheduling defaults off and unsupported backends cannot be enabled', async t => {
  const f = await setup(t), initial = f.service.get('agent_codex');
  assert.equal(initial.scheduler.enabled, false); assert.equal(initial.nextRunAt, null);
  f.store.put('contact', { id: 'human', kind: 'human', name: '朋友', version: 1 });
  assert.equal(f.service.get('human').supported, false);
  assert.throws(() => f.service.save('human', { version: 0, goal: { text: 'hello', status: 'active' }, scheduler: { ...initial.scheduler, enabled: true } }), /调度|支持/);
  f.service.save('human', { version: 0, goal: { text: '待办', status: 'paused' }, scheduler: initial.scheduler });
  assert.equal(f.service.get('agent_codex').goal.text, '');
  save(f); assert.throws(() => f.service.save('agent_codex', { version: 0, goal: initial.goal, scheduler: initial.scheduler }), /更新/);
});

test('missed interval slots coalesce, persist across restart and never overlap unresolved work', async t => {
  const f = await setup(t); save(f); f.advance(180);
  await f.service.tick(); await f.service.tick();
  let threads = f.store.list('thread'); assert.equal(threads.length, 1); assert.equal(threads[0].runs.length, 1);
  const first = threads[0].runs[0]; assert.equal(first.agentSchedule.goal.text, '整理自己的目标进展');
  assert.equal(threads[0].messages[0].role, 'system'); assert.notEqual(threads[0].messages[0].contactId, 'self');
  f.restart(); f.advance(240); await f.service.tick();
  assert.equal(f.store.list('thread')[0].runs.length, 1);
  f.store.updateThread(threads[0].id, thread => { thread.runs[0].status = 'unknown'; });
  f.service.afterRun(threads[0].id, first.id); await f.service.tick();
  assert.equal(f.service.get('agent_codex').state, 'blocked'); assert.equal(f.service.get('agent_codex').nextRunAt, null);
  assert.throws(() => f.service.runNow('agent_codex', { version: 1 }), /核查|正在/);
});

test('editing or pausing invalidates queued scheduling without changing immutable accepted input', async t => {
  const f = await setup(t); save(f); f.advance(60); await f.service.tick();
  const thread = f.store.list('thread')[0], run = thread.runs[0];
  const current = f.service.get('agent_codex');
  f.service.save('agent_codex', { version: current.version, goal: { text: '新目标', status: 'paused' }, scheduler: { ...current.scheduler, enabled: false } });
  assert.equal(f.service.beforeRun(thread, run), false);
  assert.equal(f.store.require('thread', thread.id).runs[0].status, 'cancelled');
  assert.equal(f.store.require('thread', thread.id).runs[0].agentSchedule.goal.text, '整理自己的目标进展');
  assert.equal(f.service.get('agent_codex').state, 'paused');
});

test('autonomous completion and bounded continuation are durable; malformed output cannot schedule', async t => {
  const f = await setup(t); save(f, { mode: 'autonomous', intervalMinutes: 15 });
  let accepted = f.service.runNow('agent_codex', { version: 1 });
  f.store.updateThread(accepted.threadId, thread => { Object.assign(thread.runs[0], { status: 'completed', goalDecision: parseGoalDecision(JSON.stringify({ reply: '已完成第一步', goalStatus: 'continue', nextRunMinutes: 30, reason: '等待下一次检查' })) }); });
  f.service.afterRun(accepted.threadId, accepted.runId);
  assert.equal(f.service.get('agent_codex').nextRunAt, '2026-11-11T01:30:00.000Z');
  f.restart(); assert.equal(f.service.get('agent_codex').nextRunAt, '2026-11-11T01:30:00.000Z');
  f.advance(30); await f.service.tick();
  const thread = f.store.require('thread', accepted.threadId), run = thread.runs.at(-1);
  f.store.updateThread(thread.id, item => { Object.assign(item.runs.at(-1), { status: 'completed', goalDecision: parseGoalDecision(JSON.stringify({ reply: '目标完成', goalStatus: 'completed', nextRunMinutes: null, reason: '结果已保存' })) }); });
  f.service.afterRun(thread.id, run.id); f.advance(60); await f.service.tick();
  assert.equal(f.service.get('agent_codex').goal.status, 'completed'); assert.equal(f.store.require('thread', thread.id).runs.length, 2);
  for (const value of ['plain text', '{"goalStatus":"continue"}', JSON.stringify({ reply: 'x', goalStatus: 'continue', nextRunMinutes: 0, reason: 'x' }), JSON.stringify({ reply: 'x', goalStatus: 'continue', nextRunMinutes: 30, reason: 'x', enabled: true })]) assert.throws(() => parseGoalDecision(value), /有效/);
});

test('daily local times handle DST gaps and repeats without double slots', () => {
  assert.equal(nextDailyRun(new Date('2026-11-11T01:00:00Z'), '09:00', 'Asia/Shanghai'), '2026-11-12T01:00:00.000Z');
  assert.equal(nextDailyRun(new Date('2026-03-08T06:00:00Z'), '02:30', 'America/New_York'), '2026-03-09T06:30:00.000Z');
  assert.equal(nextDailyRun(new Date('2026-11-01T05:30:00Z'), '01:30', 'America/New_York'), '2026-11-02T06:30:00.000Z');
});

test('daily budget includes manual triggers and model continuation cannot lift it', async t => {
  const f = await setup(t); save(f, { mode: 'autonomous', intervalMinutes: 15, maxRunsPerDay: 1 });
  const accepted = f.service.runNow('agent_codex', { version: 1 });
  f.store.updateThread(accepted.threadId, thread => { Object.assign(thread.runs[0], { status: 'completed', goalDecision: { reply: '继续', goalStatus: 'continue', nextRunMinutes: 15, reason: '继续检查' } }); });
  f.service.afterRun(accepted.threadId, accepted.runId);
  assert.equal(f.service.get('agent_codex').nextRunAt, '2026-11-11T16:00:00.000Z');
  assert.throws(() => f.service.runNow('agent_codex', { version: 1 }), /每日/);
  f.advance(15); await f.service.tick(); assert.equal(f.store.list('thread')[0].runs.length, 1);
  f.advance(24 * 60); await f.service.tick(); assert.equal(f.store.list('thread')[0].runs.length, 2);
});

test('enabling again cannot hide unknown runs behind a scheduled state', async t => {
  const f = await setup(t); save(f); const accepted = f.service.runNow('agent_codex', { version: 1 });
  f.store.updateThread(accepted.threadId, thread => { thread.runs[0].status = 'unknown'; });
  f.service.afterRun(accepted.threadId, accepted.runId);
  assert.throws(() => save(f), /核查/);
});

test('a queued goal crossing midnight consumes its actual execution day budget', async t => {
  const f = await setup(t); save(f, { maxRunsPerDay: 1, intervalMinutes: 15 });
  const accepted = f.service.runNow('agent_codex', { version: 1 }); f.advance(15 * 60);
  let thread = f.store.require('thread', accepted.threadId);
  assert.equal(f.service.get('agent_codex').runsToday, 0);
  assert.equal(f.service.beforeRun(thread, thread.runs[0]), true);
  assert.equal(f.service.get('agent_codex').runsToday, 1);
  f.store.updateThread(thread.id, item => { item.runs[0].status = 'completed'; });
  f.service.afterRun(thread.id, accepted.runId); f.advance(15); await f.service.tick();
  assert.equal(f.store.require('thread', thread.id).runs.length, 1);
  assert.equal(f.service.get('agent_codex').nextRunAt, '2026-11-12T16:00:00.000Z');
});

test('owner messages pass a queued goal but never unknown executions, and daily DST completion skips repeated slot', async t => {
  const f = await setup(t); f.at('2026-11-01T05:00:00Z'); save(f, { mode: 'daily', time: '01:30', timeZone: 'America/New_York' });
  f.advance(30); await f.service.tick();
  const thread = f.store.list('thread')[0], scheduled = thread.runs[0];
  f.store.appendRun(thread, { text: 'Owner priority', mode: 'local', contactId: 'agent_codex' }); f.store.put('thread', thread);
  assert.equal(f.store.nextQueuedRun(thread).id, thread.runs[1].id);
  f.store.updateThread(thread.id, item => { item.runs[1].status = 'unknown'; });
  assert.equal(f.service.beforeRun(f.store.require('thread', thread.id), scheduled), false);
  const newer = f.service.get('agent_codex');
  f.store.updateThread(thread.id, item => { item.runs[1].status = 'completed'; });
  f.service.save('agent_codex', { version: newer.version, goal: newer.goal, scheduler: newer.scheduler });
  f.advance(40); const accepted = f.service.runNow('agent_codex', { version: 2 });
  f.store.updateThread(thread.id, item => { item.runs.at(-1).status = 'completed'; });
  f.service.afterRun(thread.id, accepted.runId);
  assert.equal(f.service.get('agent_codex').nextRunAt, '2026-11-02T06:30:00.000Z');
});

test('remote schedules bind the accepted account and never claim structured autonomous support', async t => {
  const f = await setup(t);
  f.store.put('connection', { id: 'con_remote', type: 'a2a', name: 'Remote', url: 'http://127.0.0.1:1/rpc', credentialVersion: 1 });
  f.store.put('contact', { id: 'remote', kind: 'agent', name: 'Remote', handle: 'remote', version: 1, binding: { type: 'connection', connectionId: 'con_remote' } });
  const initial = f.service.get('remote'); assert.equal(initial.supported, true); assert.equal(initial.autonomousSupported, false);
  const body = { version: 0, goal: { text: '固定目标', status: 'active' }, scheduler: { ...initial.scheduler, enabled: true } };
  assert.throws(() => f.service.save('remote', { ...body, scheduler: { ...body.scheduler, mode: 'autonomous' } }), /不支持自主/);
  f.service.save('remote', body);
  f.store.put('connection', { ...f.store.require('connection', 'con_remote'), credentialVersion: 2 });
  assert.throws(() => f.service.runNow('remote', { version: 1 }), /身份已变化/);
  assert.equal(f.store.list('thread').length, 0);
});

test('queued cancel stops the policy, retries obey current controls, and paused remote receipts can still reconcile', async t => {
  const { createPersonalServer } = await import('./index.mjs');
  const dir = await mkdtemp(join(tmpdir(), 'agentstudio-goal-cancel-'));
  const app = await createPersonalServer({ dataDir: dir, port: 0, schedulerTickMs: 0, codexCommand: process.execPath, discoverLocalAgents: async () => detected });
  app.worker.closed = true; await app.listen();
  t.after(async () => { await app.close(); await rm(dir, { recursive: true, force: true }); });
  const api = async (path, body) => { const response = await fetch(`http://127.0.0.1:${app.address().port}/api${path}`, { method: body ? 'POST' : 'GET', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined }); return { status: response.status, body: await response.json() }; };
  const control = (await api('/contacts/agent_codex/control')).body;
  await api('/contacts/agent_codex/control', { version: 0, clientId: 'queued-save-key', goal: { text: '检查', status: 'active' }, scheduler: { ...control.scheduler, enabled: true } });
  const accepted = (await api('/contacts/agent_codex/run', { version: 1, clientId: 'queued-run-key' })).body;
  await api(`/threads/${accepted.threadId}/cancel`, { runId: accepted.runId, clientId: 'queued-cancel-key' });
  assert.equal(app.scheduler.get('agent_codex').state, 'blocked'); assert.equal(app.scheduler.get('agent_codex').nextRunAt, null);
  const retry = await api(`/threads/${accepted.threadId}/retry`, { runId: accepted.runId, clientId: 'queued-retry-key' });
  assert.equal(retry.status, 409); assert.equal(retry.body.error.code, 'goal_retry_policy');
  const saved = app.scheduler.get('agent_codex');
  await api('/contacts/agent_codex/control', { version: 1, clientId: 'queued-pause-key', goal: { ...saved.goal, status: 'paused' }, scheduler: { ...saved.scheduler, enabled: false } });
  const thread = app.store.require('thread', accepted.threadId), run = thread.runs[0];
  Object.assign(run, { phase: 'reconcile', externalTaskId: 'receipt-to-read' });
  assert.equal(app.scheduler.beforeRun(thread, run), true);
});

test('native API uses the shared worker, idempotent run receipts and validated autonomous output', async t => {
  const { createPersonalServer } = await import('./index.mjs');
  const dir = await mkdtemp(join(tmpdir(), 'agentstudio-goal-http-')), changes = new EventEmitter(), calls = [], seenProgress = [];
  const app = await createPersonalServer({ dataDir: dir, port: 0, schedulerTickMs: 0, schedulerNow: () => new Date('2026-11-11T01:00:00Z'), codexCommand: process.execPath,
    discoverLocalAgents: async () => ({ ...detected, checkedAt: '2026-11-11T01:00:00Z' }), executeLocalAgent: async request => {
      calls.push(request); request.onEvent?.({ type: 'progress', phase: 'reply', text: '{"reply":"PRIVATE_ENVELOPE"' });
      return { markdown: JSON.stringify({ reply: '本次目标已完成', goalStatus: 'completed', nextRunMinutes: null, reason: '已经保存结果' }) };
    }, onChange: () => { seenProgress.push(...(app?.store.list('thread') || []).flatMap(thread => thread.runs.map(run => run.progress?.text || ''))); changes.emit('change'); } });
  await app.listen(); t.after(async () => { await app.close(); await rm(dir, { recursive: true, force: true }); });
  let sequence = 0;
  const api = async (path, body) => { const response = await fetch(`http://127.0.0.1:${app.address().port}/api${path}`, { method: body ? 'POST' : 'GET', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined }); return { status: response.status, body: await response.json() }; };
  const previous = (await api('/contacts/agent_codex/control')).body;
  const input = { version: previous.version, clientId: `goal-save-${++sequence}`, goal: { text: '仅处理这个目标', status: 'active' }, scheduler: { ...previous.scheduler, mode: 'autonomous', enabled: true } };
  const saved = await api('/contacts/agent_codex/control', input); assert.equal(saved.status, 200);
  assert.deepEqual((await api('/contacts/agent_codex/control', input)).body, saved.body);
  assert.equal((await api('/contacts/agent_codex/control', { ...input, clientId: 'stale-request' })).status, 409);
  const trigger = { version: saved.body.version, clientId: 'manual-trigger-unique' };
  const accepted = await api('/contacts/agent_codex/run', trigger); assert.equal(accepted.status, 202);
  assert.deepEqual((await api('/contacts/agent_codex/run', trigger)).body, accepted.body);
  await new Promise((resolve, reject) => {
    const check = () => { if (app.scheduler.get('agent_codex').goal.status === 'completed') { clearTimeout(timer); changes.off('change', check); resolve(); } };
    const timer = setTimeout(() => { changes.off('change', check); reject(new Error('Goal did not complete')); }, 3000); changes.on('change', check); check();
  });
  assert.equal(calls.length, 1); assert.ok(calls[0].prompt.includes('仅处理这个目标'));
  assert.ok(!seenProgress.some(text => text.includes('PRIVATE_ENVELOPE')));
  const thread = app.store.require('thread', accepted.body.threadId);
  assert.equal(thread.messages.at(-1).text, '本次目标已完成'); assert.equal(thread.decisions.length, 0);
  assert.equal(app.scheduler.get('agent_codex').scheduler.enabled, false);
  assert.equal((await api('/host/discovery')).body.readyContacts[0].contactId, 'agent_codex');
});

test('a goal that carries a control character is refused before a timer can send it', async t => {
  const f = await setup(t), previous = f.service.get('agent_codex');
  assert.throws(() => f.service.save('agent_codex', {
    version: previous.version, goal: { text: '整理\u0007进展', status: 'active' }, scheduler: { ...previous.scheduler, enabled: true },
  }), { code: 'invalid_message_control_characters' });
  assert.equal(f.service.get('agent_codex').goal.text, previous.goal.text);
});

test('independent plans survive restart, weekdays skip weekends, and one-shot work finishes once', async t => {
  const f = await setup(t), contact = 'agent_codex';
  f.at('2026-11-13T10:00:00Z');
  const weekdays = save(f, { mode: 'weekdays', timeZone: 'UTC', time: '09:00' });
  assert.equal(weekdays.nextRunAt, '2026-11-16T09:00:00.000Z');
  const planId = 'plan_once';
  const input = { planId, version: 0, goal: { text: 'Check one time', status: 'active' },
    scheduler: { ...weekdays.scheduler, mode: 'once', at: '2026-11-13T10:20:00Z', allowTools: true } };
  assert.throws(() => f.service.save(contact, { ...input, planId: '../other' }));
  f.service.save(contact, input);
  f.restart();
  f.advance(30);
  await f.service.tick();
  const thread = f.store.list('thread')[0], run = thread.runs[0];
  assert.equal(run.agentSchedule.planId, planId);
  assert.equal(f.service.toolsAllowed(thread, run), true);
  assert.equal(f.service.toolsAllowed({ ...thread, sharedAgent: true }, run), false);
  f.store.updateThread(thread.id, t => { t.runs[0].status = 'completed'; });
  f.service.afterRun(thread.id, run.id);
  f.restart();
  await f.service.tick();
  const catalog = f.service.catalog(contact);
  assert.equal(catalog.plans.length, 1);
  assert.equal(catalog.plans[0].state, 'completed');
  assert.equal(catalog.plans[0].recentRuns.length, 1);
  assert.equal(catalog.recentRuns.length, 0);
  assert.equal(catalog.nextRunAt, weekdays.nextRunAt);
  assert.equal(f.service.toolsAllowed(thread, run), false);
  assert.throws(() => f.service.save(contact, { ...input, version: 2 }));
});

test('recovered scheduled DSH parent reclaims its slot before its queued MCP child', async t => {
  const f = await setup(t);
  const parent = { id: 'parent', status: 'queued', mode: 'codex', localAgentId: 'dsh', dshWaitingFor: 'child', agentSchedule: { trigger: 'timer' } };
  const child = { id: 'child', status: 'queued', mode: 'connection' };
  const thread = { kind: 'direct', runs: [parent, child] };
  assert.equal(f.store.nextQueuedRun(thread)?.id, parent.id);
  assert.equal(f.store.nextQueuedRun(thread, run => run.id === child.id), null);
});

test('changing to an incompatible backend still allows owner to pause and revoke background tools', async t => {
  const f = await setup(t);
  const active = save(f, { allowTools: true });
  f.store.put('connection', { id: 'remote', type: 'a2a', url: 'http://127.0.0.1:1/rpc', name: 'Remote' });
  const contact = f.store.require('contact', 'agent_codex');
  f.store.put('contact', { ...contact, binding: { type: 'connection', connectionId: 'remote' } });
  assert.throws(() => f.service.save(contact.id, active));
  const paused = f.service.save(contact.id, { version: active.version, goal: { ...active.goal, status: 'paused' },
    scheduler: { ...active.scheduler, enabled: false } });
  assert.equal(paused.state, 'paused');
  assert.equal(paused.scheduler.allowTools, false);
});

for (const mode of ['daily', 'once', 'weekdays', 'interval', 'autonomous']) {
  test('preview preserves ' + mode + ' schedule, quota and recovery', async t => {
    const f = await setup(t);
    f.at('2026-12-21T00:00:00Z');
    save(f, { mode, timeZone: 'Asia/Singapore', time: '08:30', at: '2026-12-21T00:30:00Z', intervalMinutes: 30, maxRunsPerDay: 1, allowTools: true });
    const initial = f.service.get('agent_codex');
    const result = f.service.runNow('agent_codex', { version: initial.version, preview: true });
    const { threadId, runId } = result;
    const thread = f.store.require('thread', threadId), run = thread.runs.at(-1);
    assert.equal(run.agentSchedule.allowTools, false);
    assert.equal(f.service.beforeRun(thread, run), true);
    assert.equal(result.control.nextRunAt, initial.nextRunAt);
    f.store.updateThread(threadId, item => { item.runs.at(-1).status = mode === 'interval' ? 'failed' : 'completed'; });
    f.service.afterRun(threadId, runId);
    f.restart();
    const [plan] = f.service.overview();
    assert.equal(plan.nextRunAt, initial.nextRunAt);
    assert.equal(plan.state, 'scheduled');
    assert.equal(plan.runsToday, 0);
    assert.equal(plan.recentRuns[0].trigger, 'preview');
    assert.throws(() => f.service.runNow('agent_codex', { version: initial.version, preview: true }), e => e.code === 'daily_limit');
    f.advance(30);
    await f.service.tick();
    assert.equal(f.store.require('thread', threadId).runs.at(-1).agentSchedule.trigger, 'timer');
  });
}

test('plan title, stale approvals and cross-plan isolation', async t => {
  const f = await setup(t);
  const initial = f.service.get('agent_codex');
  const add = (planId, title) => f.service.save('agent_codex', { planId, version: 0,
    goal: { text: 'Read', title, status: 'paused' }, scheduler: initial.scheduler }, true);
  const a = add('plan_one', 'Read notes');
  add('plan_two', 'Discuss notes');
  assert.throws(() => add('plan_long', 'X'.repeat(81)));
  const approval = { ...a, goal: { ...a.goal, status: 'active' }, scheduler: { ...a.scheduler, enabled: true } };
  f.service.save('agent_codex', approval);
  assert.throws(() => f.service.save('agent_codex', approval), e => e.code === 'version_conflict');
  assert.deepEqual(f.service.overview().map(item => [item.goal.title, item.draft]).sort(), [['Discuss notes', true], ['Read notes', false]]);
});

test('renaming preserves an autonomous checkpoint or blocked state and cannot invalidate a live turn', async t => {
  const f = await setup(t);
  save(f, { mode: 'autonomous', intervalMinutes: 15 });
  const rename = title => {
    const plan = f.service.get('agent_codex');
    return f.service.save('agent_codex', { ...plan, goal: { ...plan.goal, title } });
  };
  for (const status of ['continue', 'needs_input']) {
    const version = f.service.get('agent_codex').version;
    const turn = f.service.runNow('agent_codex', { version });
    assert.throws(() => rename('Busy'), e => e.code === 'agent_busy');
    f.store.updateThread(turn.threadId, thread => Object.assign(thread.runs.at(-1), { status: 'completed',
      goalDecision: { goalStatus: status, nextRunMinutes: status === 'continue' ? 180 : null, reason: status } }));
    f.service.afterRun(turn.threadId, turn.runId);
    const before = f.service.get('agent_codex');
    f.advance(1);
    const after = rename(status);
    assert.equal(after.goal.title, status);
    assert.equal(after.nextRunAt, before.nextRunAt);
    assert.equal(after.state, before.state);
    assert.equal(after.lastReason, status);
  }
});

test('a delayed older callback cannot move the next slot or replace a newer decision', async t => {
  const f = await setup(t);
  save(f, { mode: 'autonomous' });
  const complete = minutes => {
    const turn = f.service.runNow('agent_codex', { version: 1 });
    f.store.updateThread(turn.threadId, thread => Object.assign(thread.runs.at(-1), {
      status: 'completed', goalDecision: { goalStatus: 'continue', nextRunMinutes: minutes, reason: String(minutes) },
    }));
    f.service.afterRun(turn.threadId, turn.runId);
    return turn;
  };
  const first = complete(15);
  f.advance(1);
  complete(120);
  const expected = f.service.get('agent_codex');
  f.advance(5);
  f.service.afterRun(first.threadId, first.runId);
  assert.deepEqual(f.service.get('agent_codex'), expected);
  f.restart();
  assert.deepEqual(f.service.get('agent_codex'), expected);
});

test('a daily turn queued overnight consumes the day it starts even with spare quota', async t => {
  const f = await setup(t);
  save(f, { mode: 'daily', time: '10:00', maxRunsPerDay: 4 });
  f.advance(60);
  await f.service.tick();
  const thread = f.store.list('thread')[0];
  f.at('2026-11-12T00:30:00Z');
  assert.equal(f.service.beforeRun(thread, thread.runs[0]), true);
  f.store.updateThread(thread.id, item => { item.runs[0].status = 'completed'; });
  f.service.afterRun(thread.id, thread.runs[0].id);
  assert.equal(f.service.get('agent_codex').nextRunAt, '2026-11-13T02:00:00.000Z');
});

test('90 daily slots across DST and restarts keep one admission per local date', async t => {
  const f = await setup(t);
  f.at('2026-09-15T04:01:00Z');
  save(f, { mode: 'daily', time: '01:30', timeZone: 'America/New_York' });
  const days = new Set();
  for (let index = 0; index < 90; index++) {
    if (index % 11 === 0) f.restart();
    const instant = f.service.get('agent_codex').nextRunAt;
    const day = new Date(instant).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
    assert.equal(day, new Date(Date.UTC(2026, 8, 15 + index)).toISOString().slice(0, 10));
    assert.ok(!days.has(day));
    days.add(day);
    f.at(instant);
    await Promise.all([f.service.tick(), f.service.tick()]);
    const thread = f.store.list('thread')[0], current = thread.runs.at(-1);
    assert.equal(thread.runs.length, index + 1);
    assert.equal(current.agentSchedule.slot, instant);
    assert.equal(f.service.beforeRun(thread, current), true);
    f.store.updateThread(thread.id, item => { item.runs.at(-1).status = 'completed'; });
    f.service.afterRun(thread.id, current.id);
  }
  assert.equal(days.size, 90);
});

async function documentWorkspace(t, reply) {
  const { createPersonalServer } = await import('./index.mjs');
  const dir = await mkdtemp(join(tmpdir(), 'plan-document-'));
  const changes = new EventEmitter(), prompts = [];
  let app, clock = Date.parse('2026-12-20T01:00:00Z');
  const open = async () => {
    app = await createPersonalServer({ dataDir: dir, port: 0, schedulerTickMs: 0, schedulerNow: () => new Date(clock),
      codexCommand: process.execPath, discoverLocalAgents: async () => detected, onChange: () => changes.emit('change'),
      executeLocalAgent: async ({ prompt }) => {
        prompts.push(prompt);
        return { markdown: await reply(prompts.length, prompt) };
      } });
    await app.listen();
    const response = await fetch('http://127.0.0.1:' + app.address().port + '/api/contacts/agent_codex/control');
    assert.equal(response.status, 200);
    await response.json();
  };
  await open();
  t.after(async () => { await app.close(); await rm(dir, { recursive: true, force: true }); });
  const current = (planId = 'default') => app.scheduler.get('agent_codex', planId);
  const enable = (planId, mode = 'daily') => {
    const plan = current(planId);
    return app.scheduler.save('agent_codex', { planId, version: plan.version,
      goal: { status: 'active', text: 'Maintain the release checklist.' },
      scheduler: { ...plan.scheduler, enabled: true, mode, maintainDocument: true } });
  };
  const settle = async (planId = 'default') => {
    await new Promise((resolve, reject) => {
      const done = error => { clearTimeout(timer); changes.off('change', check); error ? reject(error) : resolve(); };
      const check = () => { if (!['queued', 'running'].includes(current(planId).state) && !app.scheduler.busy('agent_codex')) done(); };
      const timer = setTimeout(() => done(new Error('Plan did not settle')), 8000);
      changes.on('change', check);
      check();
    });
    return current(planId);
  };
  return { current, enable, prompts, get app() { return app; },
    async restart() { await app.close(); await open(); },
    async tick() { clock += 86400000; await app.scheduler.tick(); return settle(); },
    async run(planId = 'default', preview = false) {
      clock += 60000;
      app.scheduler.runNow('agent_codex', { planId, version: current(planId).version, preview });
      app.worker.kick();
      return settle(planId);
    } };
}

test('document: a month of worker ticks updates one Markdown head and keeps every verified revision', async t => {
  const f = await documentWorkspace(t, n => '# Checklist\n\n' + Array.from({ length: n }, (_, i) => '- [x] milestone ' + (i + 1)).join('\n'));
  f.enable();
  const receipts = [];
  for (let n = 1; n <= 31; n++) {
    if (n === 8 || n === 22) await f.restart();
    const { document } = await f.tick();
    assert.equal(document?.revision, n);
    assert.ok(document.id && (n === 1 || receipts[0].id === document.id));
    const context = JSON.parse(f.prompts.at(-1).split('<untrusted_thread_context>')[1].split('</untrusted_thread_context>')[0]);
    assert.equal(context.taskDocument.revision, n - 1);
    assert.equal(context.taskDocument.markdown, n > 1 ? receipts.at(-1).body : '');
    assert.equal(context.messages.length, 1);
    const result = await fetch('http://127.0.0.1:' + f.app.address().port + '/api/artifacts/' + document.artifact.id);
    assert.equal(result.status, 200);
    const artifact = await result.json();
    assert.equal(artifact.sha256, document.artifact.sha256);
    assert.ok(artifact.body.endsWith('milestone ' + n));
    receipts.push({ id: document.id, artifactId: artifact.id, body: artifact.body });
  }
  assert.equal(new Set(receipts.map(r => r.artifactId)).size, 31);
  for (const receipt of receipts) assert.equal(f.app.store.require('artifact', receipt.artifactId).body, receipt.body);
  assert.equal(f.current().recentRuns.length, 10);
});

test('document: two plans, preview and renaming never mix content or replace the wrong head', async t => {
  const f = await documentWorkspace(t, n => ['# Alpha private', '# Beta private', '# Preview', '# Alpha revised'][n - 1]);
  f.enable(); f.enable('plan_beta');
  const a = await f.run(), b = await f.run('plan_beta');
  assert.ok(a.document && b.document && a.document.id !== b.document.id);
  assert.ok(!f.prompts[1].includes('Alpha private'));
  await f.run('default', true);
  assert.match(f.prompts[2], /Alpha private/);
  assert.doesNotMatch(f.prompts[2], /Beta private/);
  assert.deepEqual(f.current().document, a.document);
  f.app.scheduler.save('agent_codex', { ...a, goal: { ...a.goal, title: 'New name' } });
  const updated = await f.run();
  assert.equal(updated.document.id, a.document.id);
  assert.equal(updated.document.revision, 2);
  assert.ok(f.prompts[3].includes('Alpha private'));
  assert.doesNotMatch(f.prompts[3], /Beta private|# Preview/);
  assert.deepEqual(f.current('plan_beta').document, b.document);
});

test('document: autonomous needs_input, malformed output and replay retain the last good version', async t => {
  const f = await documentWorkspace(t, n => n === 3 ? 'bad json' : JSON.stringify({
    reply: n === 1 ? '# Accepted' : 'Missing dates', reason: 'Verify dates',
    goalStatus: n === 1 ? 'continue' : 'needs_input', nextRunMinutes: n === 1 ? 30 : null }));
  f.enable('default', 'autonomous');
  const first = await f.run();
  assert.equal(first.document?.revision, 1);
  for (const trigger of [() => f.tick(), () => f.run()]) {
    const blocked = await trigger();
    assert.equal(blocked.state, 'blocked');
    assert.equal(blocked.nextRunAt, null);
    assert.deepEqual(blocked.document, first.document);
    await f.restart();
    assert.deepEqual(f.current().document, first.document);
  }
});

test('document: lost or altered prior content blocks continuation before dispatch', async t => {
  const f = await documentWorkspace(t, () => '# Original');
  f.enable();
  const { document } = await f.run();
  assert.ok(document);
  const artifact = f.app.store.require('artifact', document.artifact.id);
  f.app.store.put('artifact', { ...artifact, body: '# Unverified' });
  const result = await f.tick();
  assert.equal(result.state, 'blocked');
  assert.equal(result.nextRunAt, null);
  assert.deepEqual(result.document, document);
  assert.equal(f.prompts.length, 1);
});

test('document: lost new artifact during recovery cannot displace a verified head', async t => {
  const f = await documentWorkspace(t, n => '# Revision ' + n);
  f.enable();
  const first = await f.run();
  const previous = f.app.scheduler.record('agent_codex');
  const second = await f.run();
  const candidate = second.document.artifact;
  // Simulate a crash after committing the reply but before processing its receipt.
  const pending = { ...previous, state: 'queued', nextRunAt: null, lastAcceptedRunId: candidate.runId };
  const artifact = f.app.store.require('artifact', candidate.id);
  for (const failure of ['missing', 'corrupted']) {
    f.app.store.put('agent_control', pending);
    if (failure === 'missing') f.app.store.delete('artifact', candidate.id);
    else f.app.store.put('artifact', { ...artifact, body: '# Damaged' });
    await f.restart();
    assert.equal(f.current().state, 'blocked');
    assert.equal(f.current().nextRunAt, null);
    assert.deepEqual(f.current().document, first.document);
  }
  f.app.store.put('artifact', artifact);
  f.app.store.put('agent_control', pending);
  await f.restart();
  assert.deepEqual(f.current().document, second.document);
  await f.restart();
  assert.deepEqual(f.current().document, second.document);
  assert.equal(f.prompts.length, 2);
});
