import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, chmod, copyFile, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { executeLocalAgent, discoverLocalAgents } from './local-agents.mjs';

async function fixture(t, mode = 'success') {
  const home = await mkdtemp(join(tmpdir(), 'live-pi-')); t.after(() => rm(home, { recursive: true, force: true }));
  const command = join(home, 'pi'), trace = join(home, 'trace.json'), work = join(home, 'work'); await mkdir(work);
  await mkdir(join(home, '.pi/agent'), { recursive: true });
  const settings = model => writeFile(join(home, '.pi/agent/settings.json'), JSON.stringify({ defaultProvider: 'fixture', defaultModel: model, defaultThinkingLevel: 'high' }));
  await settings('model-a');
  await copyFile(new URL('../../../dev/fixtures/live-local-pi.cjs', import.meta.url), command);
  await chmod(command, 0o700);
  const deps = { home, env: { ...process.env, FIXTURE_MODE: mode, PATH: '/usr/bin:/bin' }, commands: { pi: command, codex: '/missing-codex', claude: '/missing-claude', gemini: '/missing-gemini', opencode: '/missing-opencode' }, spawn: (cmd, args, options) => spawn(process.execPath, [cmd, ...args], options) };
  return { home, trace, work, deps, settings };
}

test('Pi emits actual UTF-8 progress before completion and pins model/thinking with no tools or extensions', async t => {
  const f = await fixture(t); const events = []; let finished = false;
  const result = await executeLocalAgent({ id: 'pi', prompt: 'synthetic only', workspace: f.work, deps: f.deps,
    executionSnapshot: { agentId: 'pi', provider: 'fixture', model: 'model-a', thinking: 'high' },
    onEvent: event => { events.push(event); if (event.text) assert.equal(finished, false); } });
  finished = true;
  assert.equal(result.markdown, 'authoritative final reply');
  assert.ok(events.some(event => event.text === 'hello 🌿'));
  assert.ok(!JSON.stringify(events).includes('PRIVATE_REASONING_NOT_FOR_UI'));
  const { args } = JSON.parse(await readFile(f.trace, 'utf8'));
  for (const flag of ['--no-tools', '--no-extensions', '--no-skills', '--no-session', '--no-context-files', '--no-approve', '--offline']) assert.ok(args.includes(flag));
  assert.equal(args[args.indexOf('--provider') + 1], 'fixture');
  assert.equal(args[args.indexOf('--model') + 1], 'model-a');
  assert.equal(args[args.indexOf('--thinking') + 1], 'high');
  assert.match(args[args.indexOf('--system-prompt') + 1], /^You are a Pile In personal assistant\./);
  assert.equal(args[args.indexOf('--append-system-prompt') + 1], '');
});

test('Pi JSON error with exit code zero never becomes a successful answer', async t => {
  const f = await fixture(t, 'error');
  await assert.rejects(executeLocalAgent({ id: 'pi', prompt: 'synthetic only', workspace: f.work, deps: f.deps,
    executionSnapshot: { agentId: 'pi', provider: 'fixture', model: 'model-a', thinking: 'high' } }), error => error.code === 'execution_failed');
});

test('Pi provider authentication failure is actionable without exposing its raw response', async t => {
  const f = await fixture(t, 'auth');
  await assert.rejects(executeLocalAgent({ id: 'pi', prompt: 'synthetic only', workspace: f.work, deps: f.deps,
    executionSnapshot: { agentId: 'pi', provider: 'fixture', model: 'model-a', thinking: 'high' } }), error => error.code === 'provider_authentication_failed' && !error.message.includes('SYNTHETIC_PRIVATE_VALUE'));
});

test('discovery immediately observes a changed Pi default without restarting the server', async t => {
  const f = await fixture(t);
  const first = (await discoverLocalAgents({ deps: f.deps })).agents.find(a => a.id === 'pi');
  assert.equal(first.profile.defaults.model, 'model-a'); assert.equal(first.execution.supported, true);
  await f.settings('model-b');
  const next = (await discoverLocalAgents({ deps: f.deps })).agents.find(a => a.id === 'pi');
  assert.equal(next.profile.defaults.model, 'model-b');
  assert.deepEqual(next.profile.models[0].thinkingLevels, ['off', 'low', 'medium', 'high', 'xhigh']);
  assert.ok(!JSON.stringify(next).includes('SYNTHETIC_SECRET'));
  assert.ok(!JSON.stringify(next).includes('Authorization'));
});

test('Pi metadata supports a large provider catalog without exporting transport configuration', async t => {
  const f = await fixture(t, 'catalog');
  const pi = (await discoverLocalAgents({ deps: f.deps })).agents.find(agent => agent.id === 'pi');
  assert.equal(pi.auth.status, 'configured'); assert.equal(pi.profile.models.length, 502);
  assert.ok(!JSON.stringify(pi).includes('SYNTHETIC_SECRET')); assert.ok(!JSON.stringify(pi).includes('transportPadding'));
});


test('Pi lifecycle/tool-result duplication does not consume the final answer memory budget', async t => {
  const f = await fixture(t, 'lifecycle-noise'), events = [];
  const result = await executeLocalAgent({ id: 'pi', prompt: 'synthetic only', workspace: f.work, deps: f.deps, executionSnapshot: { agentId: 'pi', provider: 'fixture', model: 'model-a', thinking: 'high' }, onEvent: event => events.push(event) });
  assert.equal(result.markdown, 'authoritative final reply'); assert.ok(!JSON.stringify({ result, events }).includes('PRIVATE_TOOL_RESULT'));
});

test('Pi still rejects an oversized final message with bounded streaming capture', async t => {
  const f = await fixture(t, 'oversized-final');
  await assert.rejects(executeLocalAgent({ id: 'pi', prompt: 'synthetic only', workspace: f.work, deps: { ...f.deps, maxOutputBytes: 4096 }, executionSnapshot: { agentId: 'pi', provider: 'fixture', model: 'model-a', thinking: 'high' } }), error => error.code === 'output_limit');
});
