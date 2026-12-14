import test from 'node:test';
import assert from 'node:assert/strict';
import { requestedTurn } from './agent-turn-control.mjs';

test('only explicit standalone instructions from owner chat select a unique turn', () => {
  const run = { contactId: 'a', status: 'running' };
  const thread = { memberIds: ['self','a','b'], runs: [run] };
  const select = (text, extra = {}) => requestedTurn(thread, { text, ...extra }, handle => ({ handle }));
  assert.equal(select('stop generating!'), run);
  for (const text of ['不要停止', '“停止”是什么意思', '> stop', 'Stop the server', '继续', '停车']) assert.equal(select(text), undefined);
  assert.equal(select('停止', { replyTo: 'm' }), undefined);
  assert.equal(select('停止', { attachments: [{}] }), undefined);
  assert.equal(select('停止', { workspaceFiles: [{ id: 'file' }] }), undefined);
  thread.runs.push({ contactId: 'b', status: 'running' });
  assert.equal(select('停止'), undefined);
  assert.equal(select('@a 停一下'), run);
  thread.memberIds.shift();
  assert.equal(select('@a 停一下'), undefined);
});
