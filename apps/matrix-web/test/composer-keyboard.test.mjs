import assert from 'node:assert/strict';
import test from 'node:test';
import { composerShortcut } from '../src/composer-keyboard.ts';

test('the send shortcut keeps regular newlines and IME confirmation local', () => {
  const enter = { key: 'Enter' };
  assert.equal(composerShortcut(enter, true), undefined);
  for (const modifier of [{ ctrlKey: true }, { metaKey: true }]) {
    const send = { ...enter, ...modifier };
    assert.equal(composerShortcut(send, false), 'send');
    assert.equal(composerShortcut({ ...send, repeat: true }, true), 'consume');
    for (const guard of [{ isComposing: true }, { keyCode: 229 }, { shiftKey: true }, { altKey: true }, { defaultPrevented: true }]) {
      assert.equal(composerShortcut({ ...send, ...guard }, true), undefined);
    }
  }
});

test('plain Escape only dismisses an active quote outside text composition', () => {
  const escape = { key: 'Escape' };
  assert.equal(composerShortcut(escape, true), 'remove-reply');
  assert.equal(composerShortcut(escape, false), undefined);
  assert.equal(composerShortcut({ ...escape, isComposing: true }, true), undefined);
  assert.equal(composerShortcut({ ...escape, metaKey: true }, true), undefined);
});

test('the embedded desktop composer sends once on Enter and respects composition and line breaks', () => {
  const enter = { key: 'Enter' };
  assert.equal(composerShortcut(enter, false, true), 'send');
  assert.equal(composerShortcut({ ...enter, repeat: true }, true, true), 'consume');
  for (const guard of [{ isComposing: true }, { keyCode: 229 }, { shiftKey: true }, { altKey: true }, { defaultPrevented: true }]) {
    assert.equal(composerShortcut({ ...enter, ...guard }, true, true), undefined);
  }
});
