import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createPersonalServer } from './index.mjs';
import { syntheticLocalProbe } from '../../../dev/fixtures/local-reply.mjs';

async function fixture(t, execute) {
  const dataDir = await mkdtemp(join(tmpdir(), 'local-check-'));
  const agents = ['codex', 'pi'].map(id => ({ id, name: id, installed: true, auth: { status: 'configured' },
    execution: { supported: true }, profile: { agentId: id, agentManaged: true, version: 'v1' } }));
  const app = await createPersonalServer({ dataDir, autoGroupNetwork: false, port: 0,
    discoverLocalAgents: async () => ({ agents }), executeLocalProbe: execute });
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const url = 'http://127.0.0.1:' + (await app.listen()).port + '/api/contacts';
  const contacts = async () => (await (await fetch(url)).json()).contacts.filter(c => ['agent_codex', 'agent_pi'].includes(c.id));
  const post = async body => {
    const res = await fetch(url + '/local', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, ...(await res.json()) };
  };
  const add = async body => {
    let result;
    do { result = await post(body); } while (result.pending);
    return result;
  };
  return { app, agents, contacts, add, post, dataDir, url };
}

test('only the explicit action probes, coalesces concurrent requests and persists no test conversation', async t => {
  const calls = [];
  const f = await fixture(t, async input => {
    calls.push({ ...input, files: await readdir(input.workspace) });
    return syntheticLocalProbe(input);
  });
  const candidates = await f.contacts();
  assert.ok(candidates.every(c => !c.added && c.presence.state === 'unknown'));
  assert.equal(calls.length, 0);
  const original = f.app.store.list('thread').map(t => t.id);
  const body = { agentIds: ['codex', 'codex'], clientId: randomUUID() };
  const results = await Promise.all([f.add(body), f.add(body)]);
  assert.deepEqual(results[0], results[1]);
  assert.equal(results[0].status, 200);
  const [saved] = results[0].contacts;
  assert.ok(saved.added && saved.replyCheck.testedAt);
  assert.equal(saved.replyCheck.example, 'code');
  assert.equal(saved.presence.state, 'online');
  assert.equal(saved.lastReplyAt, saved.replyCheck.testedAt);
  assert.equal(saved.localReplyCheck, undefined);
  assert.deepEqual(await f.add(body), results[0]);
  await f.add({ ...body, clientId: randomUUID() });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].files, []);
  assert.equal(calls[0].toolSession, undefined);
  assert.equal(calls[0].deviceAccess, 'chat');
  assert.doesNotMatch(calls[0].prompt, /thread_context|memory|contactId/);
  assert.deepEqual(f.app.store.list('thread').map(t => t.id), original);
  assert.ok(!(await readdir(f.dataDir)).some(name => name.startsWith('reply-check-')));
  f.agents[0].profile.version = 'v2';
  const changed = (await f.contacts()).find(c => c.id === saved.id);
  assert.equal(changed.replyCheck, undefined);
  assert.equal(changed.lastReplyAt, undefined);
  assert.equal(changed.presence.state, 'unknown');
});

test('stale, empty or malformed replies cannot add any part of a batch', async t => {
  let calls = 0, previous;
  const f = await fixture(t, async input => {
    calls++;
    if (input.id === 'codex') return previous = await syntheticLocalProbe(input);
    return previous;
  });
  const body = { agentIds: ['codex', 'pi'], clientId: randomUUID() };
  const failed = await f.add(body);
  assert.equal(failed.error.code, 'local_check_invalid');
  assert.deepEqual(await f.add(body), failed);
  assert.equal(calls, 2);
  assert.ok((await f.contacts()).every(c => !c.added && !c.replyCheck));
});

test('pending requests can be cancelled without a duplicate dispatch or late adoption', async t => {
  const waiting = Promise.withResolvers();
  let count = 0;
  const f = await fixture(t, async input => {
    count++;
    waiting.resolve();
    await new Promise(resolve => input.signal.addEventListener('abort', resolve, { once: true }));
    return syntheticLocalProbe(input);
  });
  const body = { agentIds: ['codex'], clientId: randomUUID() };
  const started = f.post(body);
  await waiting.promise;
  assert.equal((await started).status, 202);
  assert.equal((await f.add({ ...body, clientId: randomUUID() })).error.code, 'local_check_busy');
  assert.equal((await f.add({ ...body, agentIds: ['pi'] })).status, 409);
  const replay = f.add(body);
  assert.equal((await f.add({ ...body, cancel: true })).error.code, 'local_check_cancelled');
  assert.equal((await replay).error.code, 'local_check_cancelled');
  assert.equal(count, 1);
  assert.ok((await f.contacts()).every(c => !c.added));
});

test('a configuration change during a probe invalidates the result', async t => {
  const f = await fixture(t, async input => {
    f.agents[0].profile.version = 'v2';
    return syntheticLocalProbe(input);
  });
  const result = await f.add({ agentIds: ['codex'], clientId: randomUUID() });
  assert.equal(result.error.code, 'local_check_changed');
  assert.ok((await f.contacts()).every(c => !c.added));
});

test('a failed recheck removes the green badge and preserves the contact, without leaking provider text', async t => {
  let mode = 'success';
  const f = await fixture(t, async input => {
    if (mode === 'error') throw Object.assign(new Error('SECRET_MUST_STAY_PRIVATE'), { code: 'gemini_consumer_access_ended' });
    if (mode === 'empty') return { markdown: '' };
    return syntheticLocalProbe(input);
  });
  const add = () => f.add({ agentIds: ['codex'], clientId: randomUUID(), recheck: true });
  const initial = await add();
  assert.equal(initial.status, 200);
  const checkedAt = initial.contacts[0].replyCheck.testedAt;
  mode = 'error';
  const failure = await add();
  assert.equal(failure.error.code, 'local_check_gemini');
  assert.doesNotMatch(JSON.stringify(failure), /SECRET_MUST/);
  const saved = (await f.contacts()).find(c => c.id === 'agent_codex');
  assert.ok(saved.added && !saved.replyCheck);
  assert.equal(saved.lastReplyAt, checkedAt);
  assert.equal(saved.presence.state, 'attention');
  const run = { contactId: saved.id, localAgentId: 'codex', status: 'completed', finishedAt: '2099-01-01T00:00:00.000Z' };
  const thread = { id: 'late-reply', decisions: [], messages: [], runs: [{ ...run, executionSnapshot: { version: 'outdated' } }] };
  f.app.store.put('thread', thread);
  const presence = async () => (await f.contacts()).find(c => c.id === saved.id).presence.state;
  assert.equal(await presence(), 'attention', 'an old configuration completing late cannot clear a failure');
  const current = async () => (await f.contacts()).find(c => c.id === saved.id);
  assert.equal((await current()).lastReplyAt, checkedAt);
  thread.runs.push({ ...run, executionSnapshot: saved.execution });
  f.app.store.put('thread', thread);
  assert.equal(await presence(), 'online', 'a real reply from the current configuration clears the warning');
  assert.equal((await current()).lastReplyAt, run.finishedAt);
  thread.runs.push({ ...run, executionSnapshot: saved.execution, status: 'failed', finishedAt: '2099-01-02T00:00:00.000Z' });
  f.app.store.put('thread', thread);
  assert.equal(await presence(), 'attention');
  assert.equal((await current()).lastReplyAt, run.finishedAt);
  f.app.store.delete('thread', thread.id);
  mode = 'empty';
  assert.equal((await add()).error.code, 'local_check_invalid');
  mode = 'success';
  assert.equal((await add()).contacts[0].presence.state, 'online');
});

test('unconfirmed cancellation preserves the process record and blocks reuse and switching until exit', async t => {
  const child = spawn(process.execPath, ['-e', 'process.stdin.resume()'], { stdio: ['pipe', 'ignore', 'ignore'] });
  t.after(() => child.stdin.end());
  await once(child, 'spawn');
  const ready = Promise.withResolvers();
  let calls = 0;
  const f = await fixture(t, async input => {
    if (++calls > 1) return syntheticLocalProbe(input);
    input.onProcess({ pid: child.pid });
    ready.resolve();
    await new Promise(resolve => input.signal.addEventListener('abort', resolve, { once: true }));
    throw Object.assign(new Error('unconfirmed'), { code: 'stop_unconfirmed' });
  });
  const body = { agentIds: ['codex'], clientId: randomUUID() };
  const run = f.add(body);
  await ready.promise;
  await f.add({ ...body, cancel: true });
  assert.equal((await run).error.code, 'local_check_stop');
  assert.throws(() => f.app.store.assertExecutorReady('codex'), { code: 'local_agent_stop_unconfirmed' });
  assert.ok((await f.app.prepareWorkspaceSwitch()).blockingRuns > 0);
  assert.equal((await f.add({ ...body, clientId: randomUUID() })).error.code, 'local_check_stop');
  assert.equal(calls, 1);
  assert.ok((await readdir(f.dataDir)).some(name => name.startsWith('reply-check-')));
  const stopped = once(child, 'exit');
  child.stdin.end();
  await stopped;
  assert.equal((await f.add({ ...body, clientId: randomUUID() })).status, 200);
  assert.equal(f.app.store.list('local_reply_process').length, 0);
  assert.doesNotThrow(() => f.app.store.assertExecutorReady('codex'));
});

test('an interrupted startup with no launcher PID recovers only after its ACP child exits', async t => {
  const child = spawn(process.execPath, ['-e', 'process.stdin.resume()'], { stdio: ['pipe', 'ignore', 'ignore'] });
  t.after(() => child.stdin.end());
  await once(child, 'spawn');
  const f = await fixture(t, syntheticLocalProbe);
  const directory = await mkdtemp(join(f.dataDir, 'reply-check-'));
  await writeFile(join(directory, 'acpx-processes'), child.pid + '\n');
  f.app.store.put('local_reply_process', { id: directory.slice(f.dataDir.length + 1), agentId: 'codex', pids: [], uncertain: true });
  assert.ok((await f.app.prepareWorkspaceSwitch()).blockingRuns > 0);
  assert.throws(() => f.app.store.assertExecutorReady('codex'), { code: 'local_agent_stop_unconfirmed' });
  const stopped = once(child, 'exit');
  child.stdin.end();
  await stopped;
  assert.equal((await f.app.prepareWorkspaceSwitch()).blockingRuns, 0);
  assert.doesNotThrow(() => f.app.store.assertExecutorReady('codex'));
  assert.equal(f.app.store.list('local_reply_process').length, 0);
  f.app.cancelWorkspaceSwitch();
});

test('a play job waiting for an earlier stop prevents a new probe', async t => {
  let calls = 0;
  const f = await fixture(t, async () => { calls++; });
  f.app.store.put('play_job', { id: 'hold', backend: 'codex', status: 'unknown' });
  assert.equal((await f.add({ agentIds: ['codex'], clientId: randomUUID() })).error.code, 'local_check_stop');
  assert.equal(calls, 0);
  f.app.store.delete('play_job', 'hold');
});

test('failed candidates keep only an actionable category until the model changes or a real test passes', async t => {
  let code = 'model_unavailable';
  const f = await fixture(t, async input => {
    if (code) throw Object.assign(new Error('SECRET_DO_NOT_RETURN'), { code });
    return syntheticLocalProbe(input);
  });
  const current = async () => (await f.contacts()).find(c => c.id === 'agent_codex');
  for (const [cause, reason] of [['model_unavailable','model'], ['provider_authentication_failed','credentials'],
    ['provider_limit','limit'], ['provider_rate','rate'], ['provider_quota','quota'], ['provider_unreachable','network'], ['timeout','timeout']]) {
    code = cause;
    const result = await f.add({ agentIds: ['codex'], clientId: randomUUID() });
    assert.equal(result.error.code, 'local_check_' + reason);
    const saved = await current();
    assert.equal(saved.added, false);
    assert.equal(saved.presence.state, 'attention');
    assert.equal(saved.replyIssue, result.error.message);
    assert.doesNotMatch(JSON.stringify(saved), /SECRET_DO_NOT_RETURN/);
  }
  f.agents[0].profile.version = 'v2';
  assert.equal((await current()).replyIssue, undefined);
  code = undefined;
  assert.equal((await f.add({ agentIds: ['codex'], clientId: randomUUID() })).status, 200);
  assert.equal((await current()).replyIssue, undefined);
});

test('different assistants can finish checks independently', async t => {
  const busy = Promise.withResolvers(), resume = Promise.withResolvers();
  const f = await fixture(t, async input => {
    if (input.id === 'codex') { busy.resolve(); await resume.promise; }
    return syntheticLocalProbe(input);
  });
  const body = { agentIds: ['codex'], clientId: randomUUID() };
  const first = f.add(body);
  await busy.promise;
  try {
    const second = await f.add({ agentIds: ['pi'], clientId: randomUUID() });
    assert.equal(second.contacts[0].replyCheck.example, 'code');
  } finally { resume.resolve(); }
  assert.equal((await first).status, 200);
});

test('a cancellation delivered before the first request prevents a late paid probe', async t => {
  let calls = 0;
  const f = await fixture(t, async input => { calls++; return syntheticLocalProbe(input); });
  const body = { agentIds: ['codex'], clientId: randomUUID() };
  const stopped = await f.add({ ...body, cancel: true });
  assert.equal(stopped.error.code, 'local_check_cancelled');
  assert.deepEqual(await f.add(body), stopped);
  assert.deepEqual(await f.add({ ...body, cancel: true }), stopped);
  assert.equal(calls, 0);
  assert.ok((await f.contacts()).every(c => !c.added));
  assert.equal((await f.add({ ...body, clientId: randomUUID() })).contacts[0].added, true);
  assert.equal(calls, 1);
});

test('a stale model choice is rejected before changing the discovered contact', async t => {
  const f = await fixture(t, syntheticLocalProbe);
  f.agents[1].profile = {
    agentId: 'pi', version: 'v2', defaults: { provider: 'vendor', model: 'live', thinking: 'low' },
    providers: ['vendor'], models: [{ provider: 'vendor', id: 'live', thinkingLevels: ['low'] }], thinkingLevels: ['low'],
  };
  const pi = (await f.contacts()).find(c => c.id === 'agent_pi');
  const save = (model, thinking) => fetch(f.url + '/' + pi.id, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ clientId: randomUUID(), version: pi.version, configuration: { modelMode: 'fixed', provider: 'vendor', model, thinking } }),
  });
  for (const args of [['removed', 'low'], ['live', 'high']]) {
    const invalid = await save(...args);
    assert.equal(invalid.status, 400);
    assert.equal((await invalid.json()).error.code, 'invalid_local_configuration');
    assert.equal(f.app.store.require('contact', pi.id).version, pi.version);
  }
  const saved = await save('live', 'low');
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).added, false);
});
