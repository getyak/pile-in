// The coverage report must separate what an audit measured from what it could not match.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./audit-source-coverage.mjs', import.meta.url));

const SOURCES = {
  'exact.tsx': 'export const A = () => <button type="button" data-testid="im-save">Save</button>;',
  'prefix.tsx': 'export const B = () => <button type="button" data-testid={`im-row-${id}`}>Row</button>;',
  'missing.tsx': 'export const C = () => <button type="button" data-testid="im-ghost">Ghost</button>;',
  'dynamic.tsx': 'export const D = () => <button type="button" data-testid={testId}>Dynamic</button>;',
  'none.tsx': 'export const E = () => <button type="button">Plain</button>;',
};

const REPORT = {
  states: [{ index: 1, controls: [
    { testid: 'im-save' }, { testid: 'im-row-1' }, { testid: 'im-row-2' }, { testid: '' },
  ] }],
};

test('reports which source buttons an audit never measured', async t => {
  const root = await mkdtemp(join(tmpdir(), 'audit-source-coverage-'));
  const evidence = await mkdtemp(join(tmpdir(), 'audit-source-coverage-evidence-'));
  t.after(() => Promise.all([rm(root, { recursive: true, force: true }), rm(evidence, { recursive: true, force: true })]));
  for (const [file, source] of Object.entries(SOURCES)) await writeFile(join(root, file), source);
  const reportPath = join(root, 'report.json');
  await writeFile(reportPath, JSON.stringify(REPORT));
  execFileSync(process.execPath, [script, '--report=' + reportPath], {
    encoding: 'utf8',
    env: { ...process.env, AGENTROOM_SOURCE_ROOTS: root, AGENTROOM_EVIDENCE_DIR: evidence },
  });
  const result = JSON.parse(await readFile(join(evidence, 'audit-source-coverage.json'), 'utf8'));
  assert.deepEqual(result.counts, { buttons: 5, exact: 2, prefix: 1, dynamic: 1, none: 1, observed: 2, unobserved: 1 });
  assert.equal(result.measuredTestIds, 3);
  assert.deepEqual(result.unobserved.map(entry => entry.match), ['im-ghost']);
});
