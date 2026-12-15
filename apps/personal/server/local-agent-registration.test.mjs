import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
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
  return { app, agents, contacts, add, post, dataDir };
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
  assert.equal((await add()).status, 200);
  mode = 'error';
  const failure = await add();
  assert.equal(failure.error.code, 'local_check_gemini');
  assert.doesNotMatch(JSON.stringify(failure), /SECRET_MUST/);
  const saved = (await f.contacts()).find(c => c.id === 'agent_codex');
  assert.ok(saved.added && !saved.replyCheck);
  assert.equal(saved.presence.state, 'attention');
  mode = 'empty';
  assert.equal((await add()).error.code, 'local_check_invalid');
  mode = 'success';
  assert.equal((await add()).contacts[0].presence.state, 'online');
});
