import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAuditReport, parseScoreTarget } from './button-audit-report.mjs';

const run = (controls, target = 96) => createAuditReport({
  summary: { controls: controls.length, viewport: '390x844', states: 1, clicked: 0, deadClicks: 0, expectedNoops: 0, offscreen: 0, focusRevealed: 0, pageErrors: [] },
  states: [{ index: 1, label: 'Chats & <people>', file: 'chats.png', controls: controls.map((item, index) => ({
    index: index + 1, rect: { width: 44, height: 44 }, testid: 'test-' + index, ...item,
  })) }],
  duplicates: [], issues: [],
}, target);

test('a high mean leaves the exact threshold and each weaker observation visible', () => {
  const controls = Array.from({ length: 98 }, () => ({ score: 100 }));
  controls.push({ score: 96, testid: 'shared' }, { score: 84, testid: 'shared', accessibleName: '<open> | detail' });
  const { report, markdown, html } = run(controls);
  assert.equal(report.summary.averageScore, 99.8);
  assert.equal(report.summary.minimumScore, 84);
  assert.equal(report.summary.atOrBelowTarget, 2);
  assert.equal(report.states[0].scores.atOrBelowTarget, 2);
  assert.match(markdown, /99\.80/);
  assert.match(html, /&lt;open&gt;/);
  assert.ok(!html.includes('<open>'));
  assert.match(html, /href="#control-1-100"/);
  assert.ok(html.indexOf('href="#control-1-100"') < html.indexOf('href="#control-1-99"'));
  assert.match(html, /id="control-1-100"/);
  assert.equal(run(controls, 95).report.summary.atOrBelowTarget, 1);
});

test('unmeasured values and expected no-ops cannot manufacture feedback evidence', () => {
  const { report } = run([{ score: 94, clicked: true, dims: { feedback: 4 } }, { score: 100, clicked: true, noopExpected: true }, {}, { score: null }]);
  assert.equal(report.summary.scoredControls, 2);
  assert.equal(report.summary.feedbackScored, 1);
  assert.equal(report.summary.averageScore, 97);
  assert.equal(report.summary.atOrBelowTarget, 1);
  const empty = run([]);
  assert.equal(empty.report.summary.averageScore, null);
  assert.equal(empty.report.summary.minimumScore, null);
  assert.doesNotMatch(empty.html, /NaN|Infinity|null\/100/);
});

test('the review target is a whole score below 100 and cannot change scoring', () => {
  assert.equal(parseScoreTarget(undefined), 96);
  assert.equal(parseScoreTarget('0'), 0);
  assert.equal(parseScoreTarget('98'), 98);
  for (const target of [true, '', '99.9', '-1', '100', 'NaN', ' ']) assert.throws(() => parseScoreTarget(target));
});

test('names and details cannot split duplicate and issue table rows', () => {
  const input = run([]).report;
  input.duplicates = [{ label: 'Room|agent\nlist', duplicateOf: 'List|1' }];
  input.issues = [{ severity: 1, kind: 'label', state: 'List|1', name: '<Exit>', detail: 'One|two\r\nthree' }];
  const { markdown } = createAuditReport(input, 96);
  assert.ok(markdown.includes('| Room\\|agent list | List\\|1 |'));
  assert.ok(markdown.includes('| 1 | label | List\\|1 | &lt;Exit&gt; | One\\|two three |'));
});
