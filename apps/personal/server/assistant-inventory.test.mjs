import test from 'node:test';
import assert from 'node:assert/strict';
import { AgentRegistry, assistantInventory } from './assistant-inventory.mjs';
import { resolveExecution } from './agent-profiles.mjs';
const runtime = { command: '/owned/versions/1/assistant', args: ['acp'], protocol: 'acp', version: '1.0.0', agentId: 'acp_test' };
const manager = { snapshot: async () => ({ entries: [{ localAgentId: 'acp_test', id: 'acp_test', kind: 'acp', installed: true, name: 'Test', installedVersion: '1.0.0' }] }), launch: async () => structuredClone(runtime) };
test('no manager preserves synthetic discovery exactly', async () => { const value = { agents: [], marker: true }; assert.equal(await assistantInventory({ discover: async () => value })(), value); });
test('installed registry assistants expose unknown auth and immutable execution coordinates', async () => {
 const result = await assistantInventory({ manager, discover: async () => ({ agents: [], checkedAt: 'now' }) })();
 assert.equal(result.agents.length, 1); const agent = result.agents[0];
 assert.equal(agent.auth.status, 'unknown'); assert.equal(agent.execution.protocol, 'acp');
 const snapshot = resolveExecution(agent.profile);
 runtime.version = '2.0.0'; assert.equal(snapshot.runtime.version, '1.0.0'); runtime.version = '1.0.0';
 assert.throws(() => resolveExecution(agent.profile, { modelMode: 'fixed', provider: 'x', model: 'y' }), /原助手管理/);
});
test('native ACP support preserves existing identity instead of adding a duplicate', async () => {
 const source = { ...manager, snapshot: async () => ({ entries: [{ localAgentId: 'gemini', kind: 'native', installed: true }] }) };
 const found = await assistantInventory({ manager: source, discover: async () => ({ agents: [{ id: 'gemini', name: 'Gemini CLI', installed: true, auth: { status: 'unsupported' }, execution: { supported: false } }] }) })();
 assert.equal(found.agents.length, 1); assert.equal(found.agents[0].id, 'gemini'); assert.equal(found.agents[0].auth.status, 'unknown'); assert.equal(found.agents[0].execution.supported, true);
});

function registryFixture(delay = async () => {}) {
  const saved = new Map(), calls = [], published = [];
  const store = { list: () => [...saved.values()], get: (_, id) => saved.get(id),
    put: (_, value) => saved.set(value.id, value), delete: (_, id) => saved.delete(id) };
  let account = 'private-account-A';
  const create = () => new AgentRegistry({
    store, publish: row => published.push(row),
    scope: async id => ({ key: id + account, account }),
    discover: async ({ ids: [id], includeQuota, force }) => {
      calls.push({ id, includeQuota, force });
      const name = account.endsWith('A') ? 'old' : 'current';
      await delay(id);
      return { agents: [{ id, name, profile: { version: 'default' }, quota: { binding: 'quota-private' } }] };
    },
  });
  return { registry: create(), create, calls, published, switch: () => { account = 'private-account-B'; } };
}

test('slow login does not block other rows or snapshots, duplicate checks coalesce, quota is on demand', async () => {
  const slow = Promise.withResolvers();
  const { registry, calls, published } = registryFixture(id => id === 'pi' && slow.promise);
  registry.refresh();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(registry.snapshot().refreshing, true);
  assert.equal(registry.snapshot().agents.length, 4);
  assert.ok(published.every(row => row.partial));
  const joined = registry.check(false, false, ['pi']);
  slow.resolve();
  await joined;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(registry.snapshot().refreshing, false);
  assert.equal(published.at(-1).agents.length, 5);
  for (let i = 0; i < 20; i++) registry.snapshot();
  assert.equal(calls.length, 5);
  assert.ok(calls.every(call => !call.includeQuota));
  const result = await registry.check(true, true, ['codex']);
  assert.equal(result.partial, true);
  assert.deepEqual(calls.slice(5), [{ id: 'codex', includeQuota: true, force: true }]);
});

test('credentials changing mid-flight discard the old result, isolate proof and persist only safe metadata', async () => {
  const slow = Promise.withResolvers();
  const f = registryFixture(() => slow.promise);
  const task = f.registry.check(true, false, ['codex']);
  await new Promise(resolve => setImmediate(resolve));
  f.switch();
  slow.resolve();
  const result = await task;
  assert.equal(result.agents[0].name, 'current');
  assert.equal(f.published.length, 1);
  assert.equal(f.calls.length, 2);
  const reopened = f.create();
  const cached = reopened.snapshot();
  assert.doesNotMatch(JSON.stringify(cached), /private/);
  assert.notEqual(cached.agents[0].profile.version, 'default');
  assert.equal(reopened.current('codex'), undefined);
  const other = registryFixture();
  const first = await other.registry.check(false, false, ['codex']);
  other.switch();
  const next = await other.registry.check(false, false, ['codex']);
  assert.notEqual(next.agents[0].profile.version, first.agents[0].profile.version);
  assert.equal(other.create().snapshot().agents[0].profile.version, next.agents[0].profile.version);
});

test('close drains outstanding work without publishing into a closed workspace', async () => {
  const slow = Promise.withResolvers();
  const { registry, published } = registryFixture(() => slow.promise);
  registry.refresh();
  await new Promise(resolve => setImmediate(resolve));
  const done = registry.close();
  slow.resolve();
  await done;
  assert.deepEqual(published, []);
});
