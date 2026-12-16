import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { PersonalStore } from './store.mjs';

test('Core worker rejects restored native bindings before recovery and releases the lock', async t => {
  const root = await mkdtemp(join(tmpdir(), 'native-binding-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = new PersonalStore(root, { connectorFree: true });
  store.put('connection', { id: 'prior', type: 'a2a', url: 'http://127.0.0.1:1234/a2a/local' });
  store.put('native_approval_source', { id: 'prior' });
  store.close();
  assert.throws(() => new PersonalStore(root, { connectorFree: true }), /compatibility workspace/);
  const original = new PersonalStore(root);
  try {
    assert.equal(original.get('native_approval_source', 'prior').id, 'prior');
    original.delete('connection', 'prior');
  } finally { original.close(); }
  // Old audit records alone must not divert a disconnected user to an empty workspace.
  new PersonalStore(root, { connectorFree: true }).close();
});
