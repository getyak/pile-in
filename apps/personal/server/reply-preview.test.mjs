import test from 'node:test';
import assert from 'node:assert/strict';
import { replyPreview } from './reply-preview.mjs';

test('only complete characters in a reply text are shown, including across escape boundaries', () => {
  const expected = '你好 "朋友"\n下一步 \\ 🌱';
  const snapshot = JSON.stringify({ action: 'reply', text: expected, replyTo: 'msg_hidden' }).replace('🌱', '\\ud83c\\udf31');
  let previous = '';
  for (let i = 0; i <= snapshot.length; i++) {
    const visible = replyPreview(snapshot.slice(0, i));
    assert.ok(visible.startsWith(previous) && expected.startsWith(visible) && visible.isWellFormed());
    previous = visible;
  }
  assert.equal(previous, expected);
});

test('other participation choices, raw text, nested or malformed objects cannot become previews', () => {
  for (const snapshot of ['raw text', '{"action":"silence","reason":"hidden', '{"action":"reaction","emoji":"👍',
    '{"tool":{"action":"reply","text":"hidden"}}', '{"text":"hidden","action":"reply"}',
    '{"action":"reply","text":"invalid\\q', '{"action":"reply","text":"hidden","action":"silence"}',
    '{"action":"reply","text":"hidden"} extra']) assert.equal(replyPreview(snapshot), '');
});
