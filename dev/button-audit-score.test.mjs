import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scoreControl } from './button-audit-score.mjs';

// A large, clearly hit, named, keyboard-reachable control that was never clicked.
const control = (overrides = {}) => ({
  rect: { width: 120, height: 44 },
  hit: 'clear',
  accessibleName: '连接与设置',
  nameSource: 'text',
  iconOnly: false,
  focusable: true,
  focusRing: true,
  disabled: false,
  ...overrides,
});

test('a fully usable control scores 100', () => {
  assert.deepEqual(scoreControl(control(), false), { dims: { size: 5, hit: 5, name: 5, keyboard: 5 }, score: 100 });
});

test('an offscreen or unmeasured control has no hit dimension to score', () => {
  assert.equal(scoreControl(control({ hit: 'offscreen' }), false).dims.hit, undefined);
  assert.equal(scoreControl(control({ hit: 'unmeasured' }), false).dims.hit, undefined);
});

test('a name announced from aria, an associated label or the control text is fully credited', () => {
  for (const nameSource of ['aria', 'label', 'text']) {
    assert.equal(scoreControl(control({ nameSource }), false).dims.name, 5, nameSource);
  }
});

test('a fallback name from alt, title, placeholder or value stays one step lower', () => {
  for (const nameSource of ['alt', 'title', 'placeholder', 'value']) {
    assert.equal(scoreControl(control({ nameSource }), false).dims.name, 4, nameSource);
  }
});

test('a missing, one-character or icon-only text name is penalised', () => {
  assert.equal(scoreControl(control({ accessibleName: '' }), false).dims.name, 1);
  assert.equal(scoreControl(control({ accessibleName: '我' }), false).dims.name, 2);
  assert.equal(scoreControl(control({ iconOnly: true, nameSource: 'text' }), false).dims.name, 3);
});

test('a disabled control that cannot take focus is not scored for keyboard reachability', () => {
  const scored = scoreControl(control({ disabled: true, focusable: false, focusRing: null }), false);
  assert.equal(scored.dims.keyboard, undefined);
  assert.equal(scored.score, 100);
});

test('an enabled control that cannot take focus is still a keyboard defect', () => {
  const scored = scoreControl(control({ focusable: false, focusRing: null }), false);
  assert.equal(scored.dims.keyboard, 1);
  assert.ok(scored.score < 100);
});

test('a control that only declares itself disabled but still takes focus keeps its keyboard score', () => {
  assert.equal(scoreControl(control({ disabled: true }), false).dims.keyboard, 5);
  assert.equal(scoreControl(control({ disabled: true, focusRing: false }), false).dims.keyboard, 3);
});

test('a focusable control without a measured focus ring has no keyboard dimension', () => {
  assert.equal(scoreControl(control({ focusRing: null }), false).dims.keyboard, undefined);
});

test('a click with no visible change is a feedback failure, unless the no-op was expected', () => {
  const clicked = control({ outcome: 'none', latency: null });
  assert.equal(scoreControl(clicked, true).dims.feedback, 1);
  assert.equal(scoreControl({ ...clicked, noopExpected: true }, true).dims.feedback, undefined);
});

test('feedback latency is graded by how soon the first change arrives', () => {
  const at = latency => scoreControl(control({ outcome: 'dom', latency }), true).dims.feedback;
  assert.equal(at(80), 5);
  assert.equal(at(300), 4);
  assert.equal(at(900), 3);
  assert.equal(at(1500), 2);
  assert.equal(at(null), 3);
});
