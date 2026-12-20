import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RUN_STATUSES, TERMINAL_RUN_PHASES, RUN_ACTIVITY_PHASES, isRunStatus, isTerminalRunPhase, isRunActivityPhase } from './run-phase.mjs';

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

test('production code does not hand-maintain run phase sets outside run-phase.mjs', async () => {
  const literalPattern = /new Set\(\[[^\]]*['"]queued['"][^\]]*['"]running['"][^\]]*\]\)/;
  const offenders = [];
  for (const dir of ['server', 'src']) {
    for (const path of await productionFiles(join(personalRoot, dir))) {
      if (path === canonicalPhaseModule) continue;
      const source = await readFile(path, 'utf8');
      if (literalPattern.test(source)) offenders.push(relative(personalRoot, path));
    }
  }
  assert.deepEqual(offenders, []);
});
