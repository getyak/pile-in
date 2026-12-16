import test from 'node:test';
import assert from 'node:assert/strict';
import { desktopRows, publishDesktopRows } from './desktop-directory.mjs';

test('only owner-facing desktop labels and counters can enter the metadata index', () => {
  const chat = { kind: 'direct', memberIds: ['self', 'agent'], title: 'secret title', updatedAt: '2026-12-16',
    messages: [{ role: 'assistant', id: 'a', text: 'secret body' }, { role: 'user', text: 'secret prompt' }] };
  const data = {
    contact: [{ id: 'self', kind: 'human', name: 'secret owner' }, { id: 'agent', kind: 'agent', name: 'a'.repeat(79) + ' b', instructions: 'secret' },
      { id: 'visitor', name: 'secret guest', externalGuest: true, kind: 'human' }],
    connection: [{ id: 'c', name: 'https://secret.test', type: 'mcp', url: 'https://secret.test', credentialRef: 'secret' }],
    thread: [{ ...chat, id: 't' }, { ...chat, id: 'routed' }, { ...chat, id: 'system', purpose: 'agent_onboarding' },
      { ...chat, id: 'guest', sharedAgent: true }, { ...chat, id: 'task', kind: undefined }],
  };
  const rows = desktopRows({ list: kind => data[kind], get: () => ({ messageId: 'a' }) }, new Set(['routed']));
  assert.equal(rows.length, 3);
  assert.equal(rows.find(row => row.kind === 'direct').peerKind, 'agent');
  assert.equal(rows.find(row => row.kind === 'agent').name, 'a'.repeat(79));
  assert.equal(rows.find(row => row.kind === 'direct').readBaseline, 1);
  assert.ok(!JSON.stringify(rows).includes('secret'));
});

test('the publisher completes empty and multi-batch replacements without dropping older entries', async () => {
  for (const length of [0, 100, 231]) {
    const rows = Array.from({ length }, (_, i) => ({ id: String(i) }));
    const calls = [];
    const next = await publishDesktopRows(rows, 'prior', input => calls.push(input));
    assert.deepEqual(calls.flatMap(call => call.rows), rows);
    assert.ok(calls.every((call, i) => call.batch === i && call.previous === 'prior' && call.generation === next));
    assert.deepEqual(calls.filter(call => call.complete), [calls.at(-1)]);
  }
});

test('an auto-generated hostname stays out of connection, contact and direct chat labels', () => {
  for (const host of ['internal.example.test', '192.168.1.9', 'private-node']) {
    const connection = { type: 'mcp', id: 'c', name: host + ' 的工具', url: 'https://' + host + '/rpc' };
    const data = { connection: [connection], contact: [{ id: 'a', name: host, kind: 'agent',
      binding: { type: 'connection', connectionId: 'c' } }],
      thread: [{ id: 't', kind: 'direct', memberIds: ['self', 'a'], title: host }] };
    const rows = desktopRows({ list: key => data[key], get: key => key === 'connection' ? connection : undefined }, new Set());
    assert.equal(rows.length, 3);
    assert.ok(rows.every(row => row.name === 'MCP'));
  }
});
