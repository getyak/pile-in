import assert from 'node:assert/strict';
import test from 'node:test';
import { controlCharacterCode, controlCharacterPattern, hasControlCharacters, stripControlCharacters } from './message-control.mjs';

test('the shared rule refuses the invisible control characters and keeps the ones a reader can see', () => {
  for (const value of ['你好\u0007世界', '你好\u0000世界', '你好\u001b[0m', '你好\u007f世界', '你好\u000b世界', '你好\u000c世界', '\u001f']) {
    assert.equal(hasControlCharacters(value), true, JSON.stringify(value));
  }
  for (const value of ['你好\t世界\n第二行\r', '你好世界', '', '👍🏽', 'a\u200bb']) {
    assert.equal(hasControlCharacters(value), false, JSON.stringify(value));
  }
  assert.equal(hasControlCharacters(undefined), false);
  assert.equal(hasControlCharacters(42), false);
});

test('stripping removes only the invisible characters', () => {
  assert.equal(stripControlCharacters('你好\u0007世界\u001b[0m'), '你好世界[0m');
  assert.equal(stripControlCharacters('第一行\n\t第二行'), '第一行\n\t第二行');
  assert.equal(stripControlCharacters(''), '');
});

test('one code names the refusal, and the shared pattern stays stateless between calls', () => {
  assert.equal(controlCharacterCode, 'invalid_message_control_characters');
  // A global pattern would carry lastIndex from one call into the next and answer the same draft differently.
  assert.equal(controlCharacterPattern.flags, 'u');
  assert.equal(hasControlCharacters('\u0007'), true);
  assert.equal(hasControlCharacters('\u0007'), true);
});
