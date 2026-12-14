import assert from 'node:assert/strict';
import test from 'node:test';
import { quotedText, resolveQuotes } from '../src/agent-quote.ts';

test('iPhone-style agent quotes keep paragraphs and resolve only unique preceding messages', () => {
  const reply = 'One\n\nTwo';
  const text = quotedText(' follow up ', { text: reply });
  assert.equal(text, '> One\n> \n> Two\n\nfollow up');
  const quotes = resolveQuotes([{ id: 'a', text: 'first', reply }, { id: 'b', text, reply },
    { id: 'c', text }, { id: 'd', text: '> follow up\n\nsecond follow up' }]);
  assert.deepEqual(quotes.get('b/question'), { id: 'a/reply', text: reply, body: 'follow up' });
  assert.equal(quotes.has('c/question'), false);
  assert.equal(quotes.get('d/question').id, 'b/question');
  assert.equal(resolveQuotes([{ id: 'x', text }]).size, 0);
  assert.equal(quotedText(' ', { text: reply }), '');
});
