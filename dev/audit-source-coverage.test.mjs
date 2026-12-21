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
    { tag: 'button', testid: 'im-save' }, { tag: 'button', testid: 'im-row-1' }, { tag: 'button', testid: 'im-row-2' }, { tag: 'button', testid: '' },
  ] }],
};

async function scan(t, sources, report) {
  const root = await mkdtemp(join(tmpdir(), 'audit-source-coverage-'));
  const evidence = await mkdtemp(join(tmpdir(), 'audit-source-coverage-evidence-'));
  t.after(() => Promise.all([rm(root, { recursive: true, force: true }), rm(evidence, { recursive: true, force: true })]));
  for (const [file, source] of Object.entries(sources)) await writeFile(join(root, file), source);
  const reportPath = join(root, 'report.json');
  await writeFile(reportPath, JSON.stringify(report));
  execFileSync(process.execPath, [script, '--report=' + reportPath], {
    encoding: 'utf8',
    env: { ...process.env, AGENTROOM_SOURCE_ROOTS: root, AGENTROOM_EVIDENCE_DIR: evidence },
  });
  return JSON.parse(await readFile(join(evidence, 'audit-source-coverage.json'), 'utf8'));
}

test('reports which source buttons an audit never measured', async t => {
  const result = await scan(t, SOURCES, REPORT);
  assert.deepEqual(result.counts, { buttons: 5, exact: 2, prefix: 1, dynamic: 1, none: 1, observed: 2, unobserved: 1, ambiguous: 0 });
  assert.equal(result.measuredTestIds, 3);
  assert.deepEqual(result.unobserved.map(entry => entry.match), ['im-ghost']);
});

test('a link or an ambiguous id does not prove a source button was measured', async t => {
  const result = await scan(t, {
    ...SOURCES,
    'duplicate.tsx': SOURCES['exact.tsx'],
    'overlap.tsx': 'export const X = <button data-testid="im-row-1" />;',
    'link.tsx': 'export const L = <button data-testid="im-link" />;',
    'fixed.tsx': 'export const F = <button data-testid={`fixed`} />;',
  }, { states: [{ controls: [
    { tag: 'a', testid: 'im-link' }, { tag: 'button', testid: 'im-save' },
    { tag: 'button', testid: 'im-row-1' }, { tag: 'button', testid: 'fixed-extra' },
  ] }] });
  assert.equal(result.counts.observed, 0);
  assert.equal(result.counts.ambiguous, 4);
  assert.equal(result.measuredWithoutButton, 2);
  assert.deepEqual(result.unobserved.map(b => b.match).sort(), ['fixed', 'im-ghost', 'im-link']);
  assert.equal(result.ambiguous.length, 4);
});

test('another unique match can establish coverage of an overlapping prefix', async t => {
  const result = await scan(t, {
    ...SOURCES, 'row.tsx': 'export const X = <button data-testid="im-row-1" />;',
  }, REPORT);
  assert.equal(result.counts.observed, 2);
  assert.deepEqual(result.ambiguous.map(b => b.match), ['im-row-1']);
});
