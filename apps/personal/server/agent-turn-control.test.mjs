import test from 'node:test';
import assert from 'node:assert/strict';
import { requestedTurn } from './agent-turn-control.mjs';

test('only explicit standalone instructions from owner chat select a unique turn', () => {
  const run = { contactId: 'a', status: 'running' };
  const thread = { memberIds: ['self','a','b'], runs: [run] };
  const select = (text, extra = {}) => requestedTurn(thread, { text, ...extra }, handle => ({ handle }));
  assert.equal(select('/stop'), run);
  for (const text of ['stop', '先停一下', '停一下', '停止', '解释 /stop', '> /stop', '不要停止', '“停止”是什么意思', '> stop', 'Stop the server', '继续', '停车']) assert.equal(select(text), undefined);
  assert.equal(select('/stop', { replyTo: 'm' }), undefined);
  assert.equal(select('/stop', { attachments: [{}] }), undefined);
  assert.equal(select('/stop', { workspaceFiles: [{ id: 'file' }] }), undefined);
  thread.runs.push({ contactId: 'b', status: 'running' });
  assert.equal(select('/stop'), undefined);
  assert.equal(select('@a /stop'), run);
  thread.memberIds.shift();
  assert.equal(select('@a /stop'), undefined);
});
