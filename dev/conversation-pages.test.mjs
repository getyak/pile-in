import assert from 'node:assert/strict';
import test from 'node:test';
import { readCursorPages } from '../apps/personal/src/conversation-pages.ts';

const ownedCursor = index => ({ updatedAt: 1_700_000_000_000 - index, sourceId: 'source-' + index, threadId: 'thread-' + index });
const ownedKey = cursor => JSON.stringify([cursor.updatedAt, cursor.sourceId, cursor.threadId]);

function ownedReader(pages, { snapshot = 'snapshot-1', signal } = {}) {
  const requested = [];
  const result = readCursorPages({
    first: ownedCursor(1), limit: 3, signal, cursorKey: ownedKey,
    read: async cursor => {
      requested.push(ownedKey(cursor));
      return pages(cursor);
    },
    items: page => page.threads,
    next: page => page.nextCursor,
    classify: page => page.snapshot === snapshot ? 'keep' : 'stale',
  });
  return { result, requested };
}

test('a repeated continuation cursor stops paging without looping or duplicating rows', async () => {
  const { result, requested } = ownedReader(cursor => {
    const index = cursor.threadId.split('-').pop();
    return { snapshot: 'snapshot-1', threads: [{ id: 'thread-' + index }], nextCursor: cursor };
  });
  const outcome = await result;
  assert.deepEqual(outcome, { status: 'ok', items: [{ id: 'thread-1' }], next: undefined });
  assert.equal(requested.length, 1);
});

test('a second page that times out rejects without returning partial rows', async () => {
  const { result } = ownedReader(cursor => {
    if (cursor.threadId === 'thread-1') {
      return { snapshot: 'snapshot-1', threads: [{ id: 'thread-2' }], nextCursor: ownedCursor(2) };
    }
    return Promise.reject(new Error('The operation was aborted due to timeout'));
  });
  await assert.rejects(result, /timeout/);
});

test('a revoked second page rejects with its authorization error', async () => {
  const { result } = ownedReader(cursor => {
    if (cursor.threadId === 'thread-1') {
      return { snapshot: 'snapshot-1', threads: [{ id: 'thread-2' }], nextCursor: ownedCursor(2) };
    }
    const error = new Error('forbidden');
    error.code = 'friends_forbidden';
    error.status = 403;
    return Promise.reject(error);
  });
  await assert.rejects(result, error => error.status === 403 && error.code === 'friends_forbidden');
});

test('a late second page that resolves after the account switched is discarded', async () => {
  const controller = new AbortController();
  const gate = Promise.withResolvers();
  const requested = [];
  const { result } = ownedReader(async cursor => {
    requested.push(cursor.threadId);
    if (cursor.threadId === 'thread-1') return { snapshot: 'snapshot-1', threads: [{ id: 'thread-2' }], nextCursor: ownedCursor(2) };
    await gate.promise;
    return { snapshot: 'snapshot-1', threads: [{ id: 'thread-3' }], nextCursor: undefined };
  }, { signal: controller.signal });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(requested, ['thread-1', 'thread-2']);
  controller.abort();
  gate.resolve();
  assert.deepEqual(await result, { status: 'aborted' });
});

test('a page from a moved snapshot is stale and none of its rows are kept', async () => {
  const requested = [];
  const { result } = ownedReader(cursor => {
    requested.push(cursor.threadId);
    if (cursor.threadId === 'thread-1') return { snapshot: 'snapshot-1', threads: [{ id: 'thread-2' }], nextCursor: ownedCursor(2) };
    return { snapshot: 'snapshot-2', threads: [{ id: 'thread-3' }], nextCursor: ownedCursor(3) };
  });
  assert.deepEqual(await result, { status: 'stale' });
  assert.deepEqual(requested, ['thread-1', 'thread-2']);
});

test('a received page from a moved account revision is stale and its rows are dropped', async () => {
  const cursor = index => ({ createdAt: 1_700_000_000_000 - index, id: 'cursor-' + index });
  const key = value => JSON.stringify([value.createdAt, value.id]);
  const result = await readCursorPages({
    first: cursor(1), limit: 3, cursorKey: key,
    read: async before => before.id === 'cursor-1'
      ? { revision: 7, invitations: [{ id: 'card-2' }], nextCursor: cursor(2) }
      : { revision: 8, invitations: [{ id: 'card-3' }], nextCursor: cursor(3) },
    items: page => page.invitations,
    next: page => page.nextCursor,
    classify: page => page.revision === 7 ? 'keep' : 'stale',
  });
  assert.deepEqual(result, { status: 'stale' });
});

test('continuation reads stop at the requested page window', async () => {
  const requested = [];
  const { result } = ownedReader(cursor => {
    const index = Number(cursor.threadId.split('-').pop());
    requested.push(index);
    return { snapshot: 'snapshot-1', threads: [{ id: 'thread-' + (index + 1) }], nextCursor: ownedCursor(index + 1) };
  });
  const outcome = await result;
  assert.equal(requested.length, 2, 'limit 3 reads the first continuing page and one more');
  assert.deepEqual(outcome, { status: 'ok', items: [{ id: 'thread-2' }, { id: 'thread-3' }], next: ownedCursor(3) });
});
