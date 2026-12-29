import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RUN_STATUSES, TERMINAL_RUN_PHASES, RUN_ACTIVITY_PHASES, RUN_PROCESSING_STATUSES, RUN_ACTIVE_STATUSES, RUN_LIVE_STATUSES, RUN_OPEN_STATUSES,
  runUsage, blocksTaskTeamFinish, isRunUnresolved, isRunStatus, isTerminalRunPhase, isRunActivityPhase, isProcessingRunStatus, isActiveRunStatus, isLiveRunStatus, isOpenRunStatus } from './run-phase.mjs';

const personalRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const canonicalPhaseModule = join(personalRoot, 'server', 'run-phase.mjs');

test('run status and run activity phase vocabularies have one canonical definition', () => {
  assert.deepEqual(RUN_STATUSES, ['queued', 'running', 'verifying', 'needs_input', 'unknown', 'completed', 'failed', 'blocked', 'cancelled']);
  assert.deepEqual(TERMINAL_RUN_PHASES, ['completed', 'failed', 'blocked', 'cancelled']);
  assert.deepEqual(RUN_ACTIVITY_PHASES, ['queued', 'running', 'waiting_for_input', 'verifying', 'stopping', 'unknown', 'completed', 'failed', 'blocked', 'cancelled']);
  for (const list of [RUN_STATUSES, TERMINAL_RUN_PHASES, RUN_ACTIVITY_PHASES]) assert.equal(Object.isFrozen(list), true);
  for (const value of RUN_STATUSES) assert.equal(isRunStatus(value), true, value);
  for (const value of TERMINAL_RUN_PHASES) { assert.equal(isTerminalRunPhase(value), true, value); assert.equal(isRunActivityPhase(value), true, value); }
  for (const value of ['waiting_for_input', 'stopping']) assert.equal(isRunActivityPhase(value), true, value);
  for (const value of ['waiting_for_input', 'stopping', 'needs_input']) assert.equal(isTerminalRunPhase(value), false, value);
  for (const value of ['waiting_for_input', 'stopping']) assert.equal(isRunStatus(value), false, value);
  const rejected = [undefined, null, 1, true, {}, [], ['queued'], new String('queued'), '', ' ', '__proto__', 'constructor', 'toString', 'Queued', 'RUNNING'];
  for (const value of rejected) {
    assert.equal(isRunStatus(value), false, String(value));
    assert.equal(isTerminalRunPhase(value), false, String(value));
    assert.equal(isRunActivityPhase(value), false, String(value));
  }
});

test('iOS AgentRunPhase matches the shared run activity phase vocabulary', async () => {
  const swift = await readFile(new URL('../../ios/LiveActivityShared/AgentRunActivityAttributes.swift', import.meta.url), 'utf8');
  const block = swift.match(/enum AgentRunPhase: String[^{]*\{([\s\S]*?)\n\}/)?.[1];
  assert.ok(block, 'AgentRunPhase enum not found');
  const declaration = block.split(/\n\s*var isTerminal/)[0];
  const rawByCase = new Map();
  for (const match of declaration.matchAll(/^\s*case\s+(.+)$/gm)) {
    for (const item of match[1].split(',')) {
      const [name, quoted] = item.trim().split(/\s*=\s*/);
      const raw = quoted ? JSON.parse(quoted) : name;
      rawByCase.set(name, raw);
    }
  }
  assert.deepEqual([...rawByCase.values()].sort(), [...RUN_ACTIVITY_PHASES].sort());
  const terminalSwitch = block.match(/var isTerminal[\s\S]*?switch self \{([\s\S]*?)\n\s*\}/)?.[1];
  assert.ok(terminalSwitch, 'AgentRunPhase.isTerminal not found');
  const terminalCases = [...terminalSwitch.matchAll(/case\s+([^:]+):/g)]
    .flatMap(match => match[1].split(',').map(value => value.trim()));
  const terminalValues = terminalCases.map(value => {
    assert.match(value, /^\.[A-Za-z0-9_]+$/);
    const name = value.slice(1);
    assert.ok(rawByCase.has(name), value);
    return rawByCase.get(name);
  });
  assert.deepEqual(terminalValues.sort(), [...TERMINAL_RUN_PHASES].sort());
});

async function productionFiles(dir) {
  const files = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...await productionFiles(path));
    else if (/\.(?:mjs|ts|tsx)$/.test(entry.name) && !/\.test\.(?:mjs|ts|tsx)$/.test(entry.name) && !entry.name.endsWith('.d.mts')) files.push(path);
  }
  return files;
}

test('processing, active, live and open run status sets derive from the shared statuses', () => {
  assert.deepEqual(RUN_PROCESSING_STATUSES, ['running', 'verifying']);
  assert.deepEqual(RUN_ACTIVE_STATUSES, ['queued', 'running', 'verifying', 'needs_input']);
  assert.deepEqual(RUN_LIVE_STATUSES, ['queued', 'running', 'verifying']);
  assert.deepEqual(RUN_OPEN_STATUSES, ['queued', 'running', 'verifying', 'needs_input', 'unknown']);
  for (const list of [RUN_PROCESSING_STATUSES, RUN_ACTIVE_STATUSES, RUN_LIVE_STATUSES, RUN_OPEN_STATUSES]) assert.equal(Object.isFrozen(list), true);
  assert.deepEqual(RUN_LIVE_STATUSES, ['queued', ...RUN_PROCESSING_STATUSES]);
  assert.deepEqual(RUN_ACTIVE_STATUSES, ['queued', ...RUN_PROCESSING_STATUSES, 'needs_input']);
  assert.deepEqual(RUN_STATUSES.filter(value => !TERMINAL_RUN_PHASES.includes(value)), [...RUN_OPEN_STATUSES]);
  assert.deepEqual(RUN_OPEN_STATUSES.filter(value => value !== 'unknown'), [...RUN_ACTIVE_STATUSES]);
  assert.deepEqual(RUN_ACTIVE_STATUSES.filter(value => value !== 'needs_input'), [...RUN_LIVE_STATUSES]);
  for (const value of RUN_ACTIVE_STATUSES) {
    assert.equal(isActiveRunStatus(value), true, value);
    assert.equal(isOpenRunStatus(value), true, value);
    assert.equal(isLiveRunStatus(value), value !== 'needs_input', value);
    assert.equal(isProcessingRunStatus(value), value === 'running' || value === 'verifying', value);
  }
  assert.equal(isOpenRunStatus('unknown'), true);
  for (const guard of [isActiveRunStatus, isLiveRunStatus, isProcessingRunStatus]) assert.equal(guard('unknown'), false);
  for (const value of TERMINAL_RUN_PHASES) {
    assert.equal(isActiveRunStatus(value), false, value);
    assert.equal(isLiveRunStatus(value), false, value);
    assert.equal(isOpenRunStatus(value), false, value);
    assert.equal(isProcessingRunStatus(value), false, value);
  }
  const rejected = [undefined, null, 1, true, {}, [], ['queued'], new String('queued'), '', ' ', '__proto__', 'constructor', 'toString', 'Queued', 'RUNNING'];
  for (const value of rejected) {
    assert.equal(isActiveRunStatus(value), false, String(value));
    assert.equal(isLiveRunStatus(value), false, String(value));
    assert.equal(isOpenRunStatus(value), false, String(value));
    assert.equal(isProcessingRunStatus(value), false, String(value));
  }
});

test('production code does not hand-maintain processing, active, live or open run status sets outside run-phase.mjs', async () => {
  const targets = [RUN_PROCESSING_STATUSES, RUN_ACTIVE_STATUSES, RUN_LIVE_STATUSES, RUN_OPEN_STATUSES];
  const sameSet = (values, target) => values.length === target.length && new Set(values).size === target.length && target.every(value => values.includes(value));
  const declarationsFor = source => new Map([...source.matchAll(/\bconst\s+([A-Za-z_$][\w$]*)\s*=\s*\[([^\[\]]*)\]/g)].map(match => [match[1], match[2]]));
  // Resolve quoted array literals that may spread other same-file literal constants; anything else returns null.
  const literalValues = (inner, declarations, seen = new Set()) => {
    const clean = inner.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
    const values = [];
    for (const piece of clean.split(',')) {
      const item = piece.trim();
      if (!item) continue;
      if (item.startsWith('...')) {
        const name = item.slice(3).trim();
        const declared = declarations.get(name);
        if (!declared || seen.has(name)) return null;
        const expanded = literalValues(declared, declarations, new Set([...seen, name]));
        if (!expanded) return null;
        values.push(...expanded);
      } else if (/^(['"])[^'"\\]+\1$/.test(item)) values.push(item.slice(1, -1));
      else return null;
    }
    return values;
  };
  const offenders = [];
  for (const dir of ['server', 'src']) {
    for (const path of await productionFiles(join(personalRoot, dir))) {
      if (path === canonicalPhaseModule) continue;
      const source = await readFile(path, 'utf8');
      const declarations = declarationsFor(source);
      for (const match of source.matchAll(/\[([^\[\]]*)\]/g)) {
        const values = literalValues(match[1], declarations);
        if (values && targets.some(target => sameSet(values, target))) offenders.push(`${relative(personalRoot, path)}: ${values.join(', ')}`);
      }
    }
  }
  assert.deepEqual(offenders, []);
});

test('task finish includes all open runs and unresolved effects retained by terminal runs', () => {
  for (const status of RUN_STATUSES) {
    assert.equal(blocksTaskTeamFinish({ status }), isOpenRunStatus(status));
    assert.equal(blocksTaskTeamFinish({ status, cancelPending: true }), true);
    assert.equal(blocksTaskTeamFinish({ status, requiresReconciliation: true }), true);
  }
});

test('reconciliation in flight blocks finishing while the executor still owns the check', () => {
  for (const status of ['queued', 'running', 'verifying']) {
    const run = { status, phase: 'reconcile', requiresReconciliation: true };
    assert.equal(isRunUnresolved(run), false, status);
    assert.equal(blocksTaskTeamFinish(run), true, status);
  }
  for (const status of ['needs_input', 'unknown', ...TERMINAL_RUN_PHASES]) {
    assert.equal(isRunUnresolved({ status, requiresReconciliation: true }), true, status);
  }
});

test('unknown results and pending cancellations remain unresolved independently of reconciliation', () => {
  for (const status of RUN_STATUSES) {
    assert.equal(isRunUnresolved({ status }), status === 'unknown' ? true : undefined, status);
    assert.equal(isRunUnresolved({ status, requiresReconciliation: false }), status === 'unknown', status);
    assert.equal(isRunUnresolved({ status, cancelPending: true }), true, status);
    assert.equal(isRunUnresolved({ status, cancelPending: true, requiresReconciliation: true }), true, status);
  }
});

test('run usage only projects known numeric measurements belonging to one execution', () => {
  const record = { source: 'codex', scope: 'run', model: 'gpt-5.4', inputTokens: 128, cachedInputTokens: 64, outputTokens: 17 };
  assert.deepEqual(runUsage('codex', { ...record, message: 'private', credential: 'private' }), record);
  assert.equal(runUsage('pi', record), undefined);
  assert.equal(runUsage('codex', { ...record, scope: 'session' }), undefined);
  assert.equal(runUsage('custom', { costUsd: 5 }), undefined);
  assert.equal(runUsage('claude', { inputTokens: '1', outputTokens: -1, costUsd: Infinity }), undefined);
  assert.equal(runUsage('claude', { inputTokens: 1.1, outputTokens: 2 ** 53, costUsd: -1 }), undefined);
  assert.deepEqual(runUsage('claude', { costUsd: 0 }), { source: 'claude', scope: 'run', costUsd: 0, partial: true });
  assert.deepEqual(runUsage('pi', { inputTokens: 2, cachedInputTokens: 5, costUsd: '0' }),
    { source: 'pi', scope: 'run', inputTokens: 2, partial: true });
  for (const model of ['private message', '<html>', 'sk-invalid', 'provider/sk-invalid', 'github_pat_invalid', '/path/to/file', 'x'.repeat(129)]) {
    assert.equal(runUsage('codex', { ...record, model }).model, undefined);
  }
});
