import assert from 'node:assert/strict';
import test from 'node:test';

test('restored views hold reads until a real touch or explicit release', async () => {
  const target = new EventTarget();
  globalThis.window = target;
  const mod = await import('../apps/personal/src/restored-view.ts?test=' + Date.now());
  let touched = 0;
  target.addEventListener(mod.restoredViewTouched, () => { touched++; });
  assert.equal(mod.restoredReadsHeld(), false);
  mod.releaseRestoredReads();
  assert.equal(touched, 0, 'releasing without a hold must not emit a wake-up');
  mod.holdRestoredReads();
  assert.equal(mod.restoredReadsHeld(), true);
  target.dispatchEvent(new Event('pointerdown'));
  assert.equal(mod.restoredReadsHeld(), false);
  assert.equal(touched, 1);
  assert.equal(target.dispatchEvent(new Event('keydown')), true);
  assert.equal(touched, 1, 'later input does not keep waking restored views');
  mod.holdRestoredReads();
  mod.releaseRestoredReads();
  assert.equal(touched, 2);
  assert.equal(mod.restoredReadsHeld(), false);
  delete globalThis.window;
});
