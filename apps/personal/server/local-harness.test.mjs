import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { SHARED_AGENT_HARNESSES, SCOPED_TOOL_AGENT_IDS, isSharedAgentHarness, isScopedToolAgent } from './local-harness.mjs';

const personalRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const canonicalHarnessModule = join(personalRoot, 'server', 'local-harness.mjs');

test('shared agent harnesses have one canonical set and reject non-harnesses', () => {
  assert.deepEqual(SHARED_AGENT_HARNESSES, ['codex', 'pi']);
  assert.equal(Object.isFrozen(SHARED_AGENT_HARNESSES), true);
  for (const id of ['codex', 'pi']) assert.equal(isSharedAgentHarness(id), true);
  for (const id of ['claude', 'gemini', 'opencode', 'dsh', 'acp_codex', 'Codex', '', ' ', '__proto__', 'constructor', 'toString']) {
    assert.equal(isSharedAgentHarness(id), false, String(id));
  }
  for (const id of [null, undefined, 1, true, {}, [], ['codex'], new String('codex')]) {
    assert.equal(isSharedAgentHarness(id), false, String(id));
  }
  assert.deepEqual(SCOPED_TOOL_AGENT_IDS, ['codex', 'pi', 'dsh']);
  assert.deepEqual(SCOPED_TOOL_AGENT_IDS, [...SHARED_AGENT_HARNESSES, 'dsh']);
  assert.equal(Object.isFrozen(SCOPED_TOOL_AGENT_IDS), true);
  for (const id of ['codex', 'pi', 'dsh']) assert.equal(isScopedToolAgent(id), true);
  for (const id of ['claude', 'gemini', 'opencode', 'dsh ', 'acp_codex', 'Codex', '', ' ', '__proto__', 'constructor', 'toString']) {
    assert.equal(isScopedToolAgent(id), false, String(id));
  }
  for (const id of [null, undefined, 1, true, {}, [], ['codex'], new String('codex')]) {
    assert.equal(isScopedToolAgent(id), false, String(id));
  }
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

const canonicalSets = [SHARED_AGENT_HARNESSES, SCOPED_TOOL_AGENT_IDS];
const sameSet = (values, target) => values.length === target.length && new Set(values).size === target.length && target.every(value => values.includes(value));
const literalValues = inner => {
  const values = [];
  for (const piece of inner.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '').split(',')) {
    const item = piece.trim();
    if (!item) continue;
    if (!/^(['"])[^'"\\]+\1$/.test(item)) return null;
    values.push(item.slice(1, -1));
  }
  return values;
};

const matchedSets = source => [...source.matchAll(/\[([^\[\]]*)\]/g)]
  .map(match => literalValues(match[1]))
  .filter(values => values && canonicalSets.some(target => sameSet(values, target)));

test('production code does not hand-maintain the shared harness or scoped tool sets outside local-harness.mjs', async () => {
  for (const source of [
    "x(['codex', 'pi', 'dsh'])",
    'x(["dsh", "pi", "codex",])',
    "x([\n  'codex', // harness\n  'pi', /* api */ 'dsh'\n])",
    "x(['pi', 'codex'])",
  ]) assert.equal(matchedSets(source).length, 1, source);
  for (const source of [
    "x(['codex', 'claude', 'pi'])",
    "x(['codex', 'pi', 'dsh', 'claude'])",
    "x(['codex'])",
    "x(['dsh', 'pi'])",
  ]) assert.equal(matchedSets(source).length, 0, source);
  const offenders = [];
  for (const dir of ['server', 'src']) {
    for (const path of await productionFiles(join(personalRoot, dir))) {
      if (path === canonicalHarnessModule) continue;
      const rel = relative(personalRoot, path);
      for (const values of matchedSets(await readFile(path, 'utf8'))) offenders.push(rel + ': ' + values.join(', '));
    }
  }
  assert.deepEqual(offenders, []);
});
