import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { SHARED_AGENT_HARNESSES, isSharedAgentHarness } from './local-harness.mjs';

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

test('production code does not hand-maintain the codex/pi harness set outside local-harness.mjs', async () => {
  const listPattern = /\[\s*(['"])codex\1\s*,\s*(['"])pi\2\s*\]|\[\s*(['"])pi\3\s*,\s*(['"])codex\4\s*\]/;
  const offenders = [];
  for (const dir of ['server', 'src']) {
    for (const path of await productionFiles(join(personalRoot, dir))) {
      const rel = relative(personalRoot, path);
      if (path === canonicalHarnessModule) continue;
      if (listPattern.test(await readFile(path, 'utf8'))) offenders.push(rel);
    }
  }
  assert.deepEqual(offenders, []);
});
