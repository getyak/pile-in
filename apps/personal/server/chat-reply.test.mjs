import test from 'node:test';
import assert from 'node:assert/strict';
import { chatBubbles, conversational } from './chat-reply.mjs';

test('short conversational paragraphs split at blank lines, never at token or inline punctuation boundaries', () => {
  assert.deepEqual(chatBubbles('可以。周五见！\r\n\r\n要我带咖啡吗？'), ['可以。周五见！', '要我带咖啡吗？']);
  assert.deepEqual(chatBubbles('Yes.\n\nWhat time?'), ['Yes.', 'What time?']);
  for (const text of ['你好。你呢？', '一行。\n下一行。', '标题\n\n正文。', '可以。\n\n## 结论',
    'Here.\n\n```js\nfn()\n\n```', 'See below.\n\n| a | b |', 'Here.\n\n- first',
    'Yes.\n\n[one](https://example.org)', 'Yes.\n\n' + 'a'.repeat(300), 'Yes.\n\n'.repeat(5)]) {
    assert.deepEqual(chatBubbles(text), [text]);
  }
});

test('ordinary local direct chats opt in, groups, remote calls, scheduled and shared work retain their own protocols', () => {
  const thread = { kind: 'direct', memberIds: ['self', 'agent'] };
  const run = { mode: 'codex', contactId: 'agent' };
  assert.equal(conversational(thread, run), true);
  for (const extra of [{ kind: 'group' }, { purpose: 'device_request' }, { friendAgentGrant: {} }, { sharedAgent: {} }]) {
    assert.equal(conversational({ ...thread, ...extra }, run), false);
  }
  for (const extra of [{ mode: 'connection' }, { artifactHandoff: {} }, { workspaceTrigger: {} }, { agentSchedule: {} }]) {
    assert.equal(conversational(thread, { ...run, ...extra }), false);
  }
});

test('progress and answers precede the next queued turn and keep their order across accepted supplements', async () => {
  const { messagesForRun } = await import('./runtime.mjs');
  const user = id => ({ role: 'user', id });
  const update = id => ({ role: 'assistant', id, agentUpdate: true, runId: 'first' });
  const steer = id => ({ ...user(id), steering: { runId: 'first', state: 'accepted' } });
  const answer = { role: 'assistant', id: 'answer', runId: 'first' };
  const first = { id: 'first', messageId: 'start' }, next = { id: 'next', messageId: 'later' };
  const ids = (messages, run = next) => messagesForRun({ messages, runs: [first, next] }, run).map(message => message.id);
  assert.deepEqual(ids([user('start'), user('later'), update('update'), answer]), ['start', 'update', 'answer', 'later']);
  const transcript = [user('start'), update('one'), steer('two'), update('three'), steer('four'), user('later'), answer];
  assert.deepEqual(ids(transcript), ['start', 'one', 'two', 'three', 'four', 'answer', 'later']);
  assert.deepEqual(ids(transcript, first), ['start', 'two', 'four']);
});
