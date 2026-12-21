// The coverage report must separate what an audit measured from what it could not match.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./audit-source-coverage.mjs', import.meta.url));

// Two source roots, so the per-area grouping has something to separate.
const MAIN_SOURCES = {
  'binary.tsx': 'export const B = () => <button type="button" data-testid={' + "'im-bin-'" + ' + id}>Bin</button>;',
  'collide.tsx': [
    'export const F = () => (<div>',
    '  <input data-testid="im-plan-search" />',
    '  <button type="button" data-testid="im-plan-refresh">Refresh</button>',
    '  <button type="button" data-testid={`im-plan-${plan.planId}`}>Plan</button>',
    '</div>);',
  ].join('\n'),
  'dynamic.tsx': 'export const D = () => <button type="button" data-testid={testId}>Dynamic</button>;',
  'exact.tsx': 'export const A = () => <button type="button" data-testid="im-save">Save</button>;',
  'fixed.tsx': 'export const H = () => <button type="button" data-testid={`fixed`}>Fixed</button>;',
  'joined.tsx': 'export const J = () => <button type="button" data-testid={"im-" + "joined"}>Joined</button>;',
  'missing.tsx': 'export const C = () => <button type="button" data-testid="im-ghost">Ghost</button>;',
  'none.tsx': 'export const E = () => <button type="button">Plain</button>;',
  'prefix.tsx': 'export const X = () => <button type="button" data-testid={`im-row-${id}`}>Row</button>;',
  'shared-a.tsx': 'export const X = () => <button type="button" data-testid={`im-shared-${a}`}>A</button>;',
  'shared-b.tsx': 'export const X = () => <button type="button" data-testid={`im-shared-${b}`}>B</button>;',
};
const NESTED_SOURCES = {
  'nested/deep.tsx': 'export const G = () => <button type="button" data-testid="im-nested">Nested</button>;',
};

const REPORT = {
  states: [{ index: 1, controls: [
    { testid: 'im-save', tag: 'button' },
    { testid: 'fixed', tag: 'button' },
    { testid: 'im-row-1', tag: 'button' },
    { testid: 'im-row-2', tag: 'button' },
    { testid: 'im-bin-1', tag: 'button' },
    { testid: 'im-nested', tag: 'button' },
    { testid: 'im-plan-search', tag: 'input' },
    { testid: 'im-plan-refresh', tag: 'button' },
    { testid: 'im-shared-x', tag: 'button' },
    { testid: 'im-runtime-id', tag: 'summary' },
    { testid: 'im-runtime-button', tag: 'button' },
    { testid: '', tag: 'button' },
  ] }],
};

test('reports which source buttons an audit never measured', async t => {
  const base = await mkdtemp(join(tmpdir(), 'audit-source-coverage-'));
  const evidence = await mkdtemp(join(tmpdir(), 'audit-source-coverage-evidence-'));
  t.after(() => Promise.all([rm(base, { recursive: true, force: true }), rm(evidence, { recursive: true, force: true })]));
  const mainRoot = join(base, 'main');
  const nestedRoot = join(base, 'nested-root');
  for (const [root, sources] of [[mainRoot, MAIN_SOURCES], [nestedRoot, NESTED_SOURCES]]) {
    for (const [file, source] of Object.entries(sources)) {
      await mkdir(join(root, file, '..'), { recursive: true });
      await writeFile(join(root, file), source);
    }
  }
  const reportPath = join(base, 'report.json');
  await writeFile(reportPath, JSON.stringify(REPORT));
  const stdout = execFileSync(process.execPath, [script, '--report=' + reportPath], {
    encoding: 'utf8',
    env: { ...process.env, AGENTROOM_SOURCE_ROOTS: mainRoot + ',' + nestedRoot, AGENTROOM_EVIDENCE_DIR: evidence },
  });
  const result = JSON.parse(await readFile(join(evidence, 'audit-source-coverage.json'), 'utf8'));

  // A source <button> is only counted as measured when the report holds an id it can produce.
  assert.deepEqual(result.counts, { buttons: 13, exact: 6, prefix: 5, dynamic: 1, none: 1, observed: 6, unobserved: 3, ambiguous: 2 });
  assert.equal(result.counts.exact + result.counts.prefix, result.counts.observed + result.counts.unobserved + result.counts.ambiguous);
  assert.equal(result.counts.buttons, result.counts.exact + result.counts.prefix + result.counts.dynamic + result.counts.none);

  // Measured ids are classified from the tags the report recorded, not from what the scan matched.
  assert.equal(result.measuredTestIds, 11);
  assert.equal(result.measuredButtonIds, 9);
  assert.equal(result.measuredNonButtonIds, 2);
  assert.equal(result.measuredUnattributedIds, 2);
  assert.equal(result.observedTestIds, 7);

  // A static id that merely starts with a template head belongs to that static control, so the
  // template stays unmeasured; a head two templates share cannot be credited to either.
  assert.deepEqual(result.unobserved.map(entry => entry.match).sort(), ['im-ghost', 'im-joined', 'im-plan-']);
  const plan = result.unobserved.find(entry => entry.match === 'im-plan-');
  assert.equal(plan.kind, 'prefix');
  assert.match(plan.where, /collide\.tsx:4$/);
  assert.deepEqual(result.ambiguous.map(entry => entry.match), ['im-shared-', 'im-shared-']);
  for (const entry of result.ambiguous) assert.deepEqual(entry.ids, ['im-shared-x']);
  for (const entry of [...result.unobserved, ...result.ambiguous]) assert.match(entry.where, /:\d+$/);

  // Each source root is reported on its own.
  const areas = Object.values(result.areas);
  assert.equal(areas.length, 2);
  assert.deepEqual(areas.find(area => area.buttons === 1), { buttons: 1, observed: 1, unobserved: 0, ambiguous: 0, dynamic: 0, none: 0 });
  assert.deepEqual(areas.find(area => area.buttons === 12), { buttons: 12, observed: 5, unobserved: 3, ambiguous: 2, dynamic: 1, none: 1 });

  // The console list is a preview; the JSON keeps every entry.
  assert.match(stdout, /unobserved\t.*collide\.tsx:4\tprefix\tim-plan-/);
  assert.match(stdout, /ambiguous\t.*shared-a\.tsx:\d+\tim-shared-\tim-shared-x/);
});

test('an id no source can produce is counted as unattributed', async t => {
  const root = await mkdtemp(join(tmpdir(), 'audit-source-coverage-'));
  const evidence = await mkdtemp(join(tmpdir(), 'audit-source-coverage-evidence-'));
  t.after(() => Promise.all([rm(root, { recursive: true, force: true }), rm(evidence, { recursive: true, force: true })]));
  await writeFile(join(root, 'only.tsx'), 'export const A = () => <button type="button" data-testid={' + "'im-open-'" + ' + id}>Open</button>;');
  const reportPath = join(root, 'report.json');
  await writeFile(reportPath, JSON.stringify({ states: [{ index: 1, controls: [{ testid: 'im-open-1', tag: 'button' }, { testid: 'im-other-1', tag: 'button' }] }] }));
  execFileSync(process.execPath, [script, '--report=' + reportPath], {
    encoding: 'utf8',
    env: { ...process.env, AGENTROOM_SOURCE_ROOTS: root, AGENTROOM_EVIDENCE_DIR: evidence },
  });
  const result = JSON.parse(await readFile(join(evidence, 'audit-source-coverage.json'), 'utf8'));
  assert.deepEqual(result.counts, { buttons: 1, exact: 0, prefix: 1, dynamic: 0, none: 0, observed: 1, unobserved: 0, ambiguous: 0 });
  assert.equal(result.measuredUnattributedIds, 1);
  assert.equal(result.observedTestIds, 1);
});

test('a report without a path is rejected', () => {
  assert.throws(() => execFileSync(process.execPath, [script], { encoding: 'utf8', stdio: 'pipe' }), /Expected --report/);
});

test('a runtime expression that can build the same id keeps a template uncredited', async t => {
  const root = await mkdtemp(join(tmpdir(), 'audit-source-coverage-'));
  const evidence = await mkdtemp(join(tmpdir(), 'audit-source-coverage-evidence-'));
  t.after(() => Promise.all([rm(root, { recursive: true, force: true }), rm(evidence, { recursive: true, force: true })]));
  await writeFile(join(root, 'template.tsx'), 'export const A = () => <button type="button" data-testid={`im-filter-${id}`}>Filter</button>;');
  await writeFile(join(root, 'runtime.tsx'), 'export const B = () => <button type="button" data-testid={id === "pending" ? "im-approval-pending" : `im-filter-${id}`}>Runtime</button>;');
  const reportPath = join(root, 'report.json');
  await writeFile(reportPath, JSON.stringify({ states: [{ index: 1, controls: [{ testid: 'im-filter-outgoing', tag: 'button' }] }] }));
  execFileSync(process.execPath, [script, '--report=' + reportPath], {
    encoding: 'utf8',
    env: { ...process.env, AGENTROOM_SOURCE_ROOTS: root, AGENTROOM_EVIDENCE_DIR: evidence },
  });
  const result = JSON.parse(await readFile(join(evidence, 'audit-source-coverage.json'), 'utf8'));
  assert.deepEqual(result.counts, { buttons: 2, exact: 0, prefix: 1, dynamic: 1, none: 0, observed: 0, unobserved: 0, ambiguous: 1 });
  assert.deepEqual(result.ambiguous.map(entry => entry.match), ['im-filter-']);
  assert.deepEqual(result.ambiguous[0].ids, ['im-filter-outgoing']);
  assert.equal(result.measuredUnattributedIds, 0);
  assert.equal(result.observedTestIds, 0);
});

test('identical static IDs stay ambiguous and non-button tags never cover buttons', async t => {
  const root = await mkdtemp(join(tmpdir(), 'audit-duplicate-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'controls.tsx'), [
    'export const F = <div>',
    '  <button data-testid="retry">Retry</button>',
    '  <button data-testid="retry">Again</button>',
    '  <button data-testid="account">Account</button>',
    '  <button data-testid={`row-${id}`}>Row</button>',
    '</div>;',
  ].join('\n'));
  const reportPath = join(root, 'report.json');
  await writeFile(reportPath, JSON.stringify({ states: [{ controls: [
    { testid: 'retry', tag: 'button' }, { testid: 'account', tag: 'a' }, { testid: 'row-7', tag: 'input' },
  ] }] }));
  execFileSync(process.execPath, [script, '--report=' + reportPath], {
    env: { ...process.env, AGENTROOM_SOURCE_ROOTS: root, AGENTROOM_EVIDENCE_DIR: root },
  });
  const result = JSON.parse(await readFile(join(root, 'audit-source-coverage.json'), 'utf8'));
  assert.equal(result.counts.observed, 0);
  assert.equal(result.observedTestIds, 0);
  assert.deepEqual(result.ambiguous.map(entry => entry.match), ['retry', 'retry']);
  assert.deepEqual(result.unobserved.map(entry => entry.match), ['account', 'row-']);
  assert.equal(result.measuredButtonIds, 1);
  assert.equal(result.measuredNonButtonIds, 2);
  assert.equal(Object.values(result.areas)[0].ambiguous, 2);
});

test('the longest fixed head wins a contested id', async t => {
  const root = await mkdtemp(join(tmpdir(), 'audit-source-coverage-'));
  const evidence = await mkdtemp(join(tmpdir(), 'audit-source-coverage-evidence-'));
  t.after(() => Promise.all([rm(root, { recursive: true, force: true }), rm(evidence, { recursive: true, force: true })]));
  await writeFile(join(root, 'short.tsx'), 'export const A = () => <button type="button" data-testid={`im-plan-${y}`}>Short</button>;');
  await writeFile(join(root, 'long.tsx'), 'export const B = () => <button type="button" data-testid={`im-plan-filter-${x}`}>Long</button>;');
  const reportPath = join(root, 'report.json');
  await writeFile(reportPath, JSON.stringify({ states: [{ index: 1, controls: [{ testid: 'im-plan-filter-all', tag: 'button' }] }] }));
  execFileSync(process.execPath, [script, '--report=' + reportPath], {
    encoding: 'utf8',
    env: { ...process.env, AGENTROOM_SOURCE_ROOTS: root, AGENTROOM_EVIDENCE_DIR: evidence },
  });
  const result = JSON.parse(await readFile(join(evidence, 'audit-source-coverage.json'), 'utf8'));
  assert.deepEqual(result.counts, { buttons: 2, exact: 0, prefix: 2, dynamic: 0, none: 0, observed: 1, unobserved: 1, ambiguous: 0 });
  assert.deepEqual(result.unobserved.map(entry => entry.match), ['im-plan-']);
  assert.equal(result.observedTestIds, 1);
});

test('the console preview says how many entries it hides', async t => {
  const root = await mkdtemp(join(tmpdir(), 'audit-source-coverage-'));
  const evidence = await mkdtemp(join(tmpdir(), 'audit-source-coverage-evidence-'));
  t.after(() => Promise.all([rm(root, { recursive: true, force: true }), rm(evidence, { recursive: true, force: true })]));
  const many = Array.from({ length: 85 }, (unused, index) => '<button type="button" data-testid="im-many-' + index + '">Many</button>').join('');
  await writeFile(join(root, 'many.tsx'), 'export const M = () => (<div>' + many + '</div>);');
  const reportPath = join(root, 'report.json');
  await writeFile(reportPath, JSON.stringify({ states: [{ index: 1, controls: [] }] }));
  const stdout = execFileSync(process.execPath, [script, '--report=' + reportPath], {
    encoding: 'utf8',
    env: { ...process.env, AGENTROOM_SOURCE_ROOTS: root, AGENTROOM_EVIDENCE_DIR: evidence },
  });
  const result = JSON.parse(await readFile(join(evidence, 'audit-source-coverage.json'), 'utf8'));
  assert.equal(result.unobserved.length, 85);
  assert.equal(stdout.split('\n').filter(line => line.startsWith('unobserved\t')).length, 80);
  assert.match(stdout, /\.\.\. 80 of 85 unobserved buttons shown/);
});

test('a report path that contains an equals sign is read whole', async t => {
  const root = await mkdtemp(join(tmpdir(), 'audit-source-coverage-'));
  const evidence = await mkdtemp(join(tmpdir(), 'audit-source-coverage-evidence-'));
  t.after(() => Promise.all([rm(root, { recursive: true, force: true }), rm(evidence, { recursive: true, force: true })]));
  await writeFile(join(root, 'only.tsx'), 'export const A = () => <button type="button" data-testid="im-save">Save</button>;');
  const odd = join(root, 'we=ird');
  await mkdir(odd, { recursive: true });
  const reportPath = join(odd, 'report.json');
  await writeFile(reportPath, JSON.stringify({ states: [{ index: 1, controls: [{ testid: 'im-save', tag: 'button' }] }] }));
  execFileSync(process.execPath, [script, '--report=' + reportPath], {
    encoding: 'utf8',
    env: { ...process.env, AGENTROOM_SOURCE_ROOTS: root, AGENTROOM_EVIDENCE_DIR: evidence },
  });
  const result = JSON.parse(await readFile(join(evidence, 'audit-source-coverage.json'), 'utf8'));
  assert.equal(result.report, reportPath);
  assert.equal(result.counts.observed, 1);
});

test('the scan order follows the file names, not the file system', async t => {
  const root = await mkdtemp(join(tmpdir(), 'audit-source-coverage-'));
  const evidence = await mkdtemp(join(tmpdir(), 'audit-source-coverage-evidence-'));
  t.after(() => Promise.all([rm(root, { recursive: true, force: true }), rm(evidence, { recursive: true, force: true })]));
  await writeFile(join(root, 'b.tsx'), 'export const B = () => <button type="button" data-testid="im-b">B</button>;');
  await writeFile(join(root, 'a.tsx'), 'export const A = () => <button type="button" data-testid="im-a">A</button>;');
  const reportPath = join(root, 'report.json');
  await writeFile(reportPath, JSON.stringify({ states: [{ index: 1, controls: [] }] }));
  execFileSync(process.execPath, [script, '--report=' + reportPath], {
    encoding: 'utf8',
    env: { ...process.env, AGENTROOM_SOURCE_ROOTS: root, AGENTROOM_EVIDENCE_DIR: evidence },
  });
  const result = JSON.parse(await readFile(join(evidence, 'audit-source-coverage.json'), 'utf8'));
  assert.deepEqual(result.unobserved.map(entry => entry.where.replace(/^.*\//, '')), ['a.tsx:1', 'b.tsx:1']);
});
