import assert from 'node:assert/strict';
import test from 'node:test';
import { abortAsCancelled, describeRoomSendFailure, isRoomSendAuthFailure, noteRoomSendResponse,
  roomSendAwaitingConfirmation, RoomSendFailure, RoomSendUnconfirmed, shouldStartEncryptionPreparation,
  toRoomSendFailure } from '../src/outbound.ts';
import { parsePendingSends, pendingStorageKey, readPendingSends, writePendingSends } from '../src/pending-sends.ts';
import { forgetWelcomeDevice, parseSavedWelcomeDevice, readWelcomeDevice, rememberWelcomeDevice } from '../src/transport.ts';

const scope = { friendsOrigin: 'https://friends.example.org', home: 'https://matrix.example.org',
  mxid: '@test:example.org', device: 'ARWEB_' + 'a'.repeat(32) };
const identity = { actorCode: 'AR-ABCD-0123-ABCD', sessionBinding: '0123456789abCDEF_456' };
const attempt = '123e4567-e89b-42d3-a456-426614174000';
const key = Array(32).fill(7);

function memoryStorage() {
  const values = new Map();
  return { getItem: name => values.get(name) ?? null, setItem: (name, value) => values.set(name, String(value)),
    removeItem: name => values.delete(name), values };
}

test('pending sends round-trip only for the exact verified browser device', () => {
  const storage = memoryStorage();
  const draft = { room: '!room:example.org', draftId: attempt, text: 'synthetic pending text', replyTo: '$original',
    retryable: true, error: '发送已暂停', errorKind: 'network' };
  assert.equal(writePendingSends(storage, scope, [draft]), true);
  assert.deepEqual(readPendingSends(storage, scope), [draft]);
  for (const change of [{ home: 'https://other.example' }, { mxid: '@other:example.org' }, { device: 'ARWEB_' + 'b'.repeat(32) },
    { friendsOrigin: 'https://other.example' }]) {
    assert.notEqual(pendingStorageKey({ ...scope, ...change }), pendingStorageKey(scope));
    assert.deepEqual(readPendingSends(storage, { ...scope, ...change }), []);
  }
  assert.equal(writePendingSends(storage, scope, []), true);
  assert.deepEqual(readPendingSends(storage, scope), []);
});

test('pending storage rejects malformed drafts and never overwrites another scope', () => {
  const storage = memoryStorage();
  const other = { ...scope, device: 'ARWEB_' + 'c'.repeat(32) };
  writePendingSends(storage, other, [{ room: '!other:example.org', draftId: '00000000-0000-4000-8000-000000000000',
    text: 'other user', retryable: true }]);
  assert.deepEqual(parsePendingSends('not-json'), []);
  assert.deepEqual(parsePendingSends(JSON.stringify([{ ...scope, room: 'room-without-bang', draftId: attempt, text: 'x' }])), []);
  assert.deepEqual(parsePendingSends(JSON.stringify([{ room: '!room:example.org', draftId: 'not-a-draft', text: 'x' }])), []);
  assert.deepEqual(parsePendingSends(JSON.stringify([{ room: '!room:example.org', draftId: attempt, text: 'x', replyTo: 'not-event' }])), []);
  const entries = parsePendingSends(JSON.stringify([
    { room: '!room:example.org', draftId: attempt, text: 'first', retryable: false },
    { room: '!room:example.org', draftId: '00000000-0000-4000-8000-000000000000', text: 'duplicate room' },
  ]));
  assert.deepEqual(entries, [{ room: '!room:example.org', draftId: attempt, text: 'first', retryable: false }]);
  writePendingSends(storage, scope, entries);
  assert.deepEqual(readPendingSends(storage, other), [{ room: '!other:example.org', draftId: '00000000-0000-4000-8000-000000000000',
    text: 'other user', retryable: true }]);

  const long = Array.from({ length: 30 }, (_, index) => ({ room: '!room' + index + ':example.org',
    draftId: '00000000-0000-4000-8000-' + String(index).padStart(12, '0'), text: '\\'.repeat(10_000), retryable: true }));
  assert.equal(writePendingSends(storage, scope, long), true);
  const restored = readPendingSends(storage, scope);
  assert.ok(restored.length > 0 && restored.length < long.length);
  assert.ok((storage.getItem(pendingStorageKey(scope)) ?? '').length <= 400_000);
});

test('send failures preserve the timeout, key, auth and server reason', () => {
  const timeout = describeRoomSendFailure(new DOMException('timed out', 'TimeoutError'), { timedOut: true, stage: 'preparing' });
  assert.equal(timeout.kind, 'timeout');
  assert.match(timeout.message, /加密密钥/);
  assert.match(describeRoomSendFailure(new DOMException('timed out', 'TimeoutError'), { timedOut: true, dispatched: true }).message, /尚未确认/);

  const limit = Object.assign(new Error('synthetic 429'), { name: 'M_LIMIT_EXCEEDED', httpStatus: 429,
    errcode: 'M_LIMIT_EXCEEDED', getRetryAfterMs: () => 120_000 });
  const described = describeRoomSendFailure(limit);
  assert.equal(described.kind, 'rate-limit');
  assert.equal(described.httpStatus, 429);
  assert.equal(described.errcode, 'M_LIMIT_EXCEEDED');
  assert.equal(described.retryAfterMs, 120_000);
  assert.match(described.message, /429 M_LIMIT_EXCEEDED/);
  assert.match(described.message, /120 秒/);

  const forbidden = Object.assign(new Error('synthetic 403'), { httpStatus: 403, errcode: 'M_FORBIDDEN' });
  assert.equal(describeRoomSendFailure(forbidden).kind, 'server');
  assert.match(describeRoomSendFailure(forbidden).message, /403 M_FORBIDDEN/);
  const expired = Object.assign(new Error('synthetic 401'), { httpStatus: 401, errcode: 'M_UNKNOWN_TOKEN' });
  assert.equal(describeRoomSendFailure(expired).kind, 'authentication');

  const keyFailure = Object.assign(new Error('synthetic key failure'), { httpStatus: 400, errcode: 'M_BAD_JSON',
    url: 'https://matrix.example.org/_matrix/client/v3/keys/claim' });
  assert.equal(describeRoomSendFailure(keyFailure).kind, 'key-distribution');
  assert.match(describeRoomSendFailure(keyFailure).message, /密钥分发/);

  assert.equal(describeRoomSendFailure(Object.assign(new Error('failed'), { name: 'AuthorityFailure' }), { stage: 'sending' }).kind,
    'authentication');
  assert.equal(describeRoomSendFailure(new TypeError('Failed to fetch')).kind, 'network');
  assert.equal(describeRoomSendFailure(new Error('synthetic aborted'), { aborted: true }).kind, 'network');
});

test('an ambiguous dispatch remains a retryable unconfirmed send with its reason', () => {
  const ambiguous = toRoomSendFailure(new TypeError('Failed to fetch'), { dispatched: true });
  assert.ok(ambiguous instanceof RoomSendUnconfirmed);
  assert.equal(ambiguous.canRetry, true);
  assert.match(ambiguous.message, /发送尚未确认/);
  assert.match(ambiguous.message, /网络连接中断/);
  const immediate = toRoomSendFailure(Object.assign(new Error('synthetic timeout'), { name: 'TimeoutError' }), { timedOut: true });
  assert.equal(immediate instanceof RoomSendFailure, true);
  assert.equal(immediate instanceof RoomSendUnconfirmed, false);
  assert.equal(immediate.retryable, true);
  const locked = new RoomSendUnconfirmed(false, '原草稿内容已经改变。');
  assert.equal(toRoomSendFailure(locked), locked);
  assert.equal(locked.canRetry, false);
});

test('a welcome browser device survives reload only for the same Friends binding', () => {
  const storage = memoryStorage();
  const session = { ...identity, friendsOrigin: scope.friendsOrigin, home: scope.home, mxid: scope.mxid,
    device: scope.device, token: 'short-lived-token', key, welcome: { roomId: '!room:example.org',
      via: ['example.org'], attempt, expiresAt: Date.now() + 120_000 } };
  assert.equal(rememberWelcomeDevice(storage, session), true);
  const raw = storage.getItem('agentroom-matrix-web-welcome-device-v1');
  const saved = parseSavedWelcomeDevice(raw);
  assert.deepEqual(saved?.key, key);
  assert.equal(JSON.stringify(saved).includes('short-lived-token'), false);
  assert.deepEqual(readWelcomeDevice(storage, identity), saved);
  assert.equal(readWelcomeDevice(storage, { ...identity, sessionBinding: 'another-session-binding' }), null);
  assert.equal(parseSavedWelcomeDevice(JSON.stringify({ ...saved, key: [1] })), null);
  forgetWelcomeDevice(storage, { ...session, device: 'ARWEB_' + 'b'.repeat(32) });
  assert.ok(readWelcomeDevice(storage, identity));
  forgetWelcomeDevice(storage, session);
  assert.equal(readWelcomeDevice(storage, identity), null);
});

test('a definitive server rejection keeps the receipt and records its status', () => {
  const receipt = { scope: 'scope', fingerprint: 'fingerprint', transaction: 'tx' };
  assert.equal(roomSendAwaitingConfirmation(receipt), true);
  assert.equal(noteRoomSendResponse(receipt, 403), receipt);
  assert.equal(receipt.rejectedStatus, 403);
  assert.equal(roomSendAwaitingConfirmation(receipt), false);
  // A definitive rejection stays a plain failure, not an ambiguous unconfirmed send.
  const failure = toRoomSendFailure(Object.assign(new Error('synthetic 403'), { httpStatus: 403, errcode: 'M_FORBIDDEN' }),
    { dispatched: roomSendAwaitingConfirmation(receipt) });
  assert.equal(failure instanceof RoomSendUnconfirmed, false);
  assert.equal(failure.kind, 'server');
  // Transient statuses do not mark the receipt rejected.
  const transient = { scope: 'scope', fingerprint: 'fingerprint', transaction: 'tx' };
  noteRoomSendResponse(transient, 502);
  assert.equal(transient.rejectedStatus, undefined);
  assert.equal(roomSendAwaitingConfirmation(transient), true);
  assert.equal(roomSendAwaitingConfirmation(undefined), false);
});

test('auth failures are recognised for the one refresh-and-retry', () => {
  assert.equal(isRoomSendAuthFailure(Object.assign(new Error('x'), { httpStatus: 401 })), true);
  assert.equal(isRoomSendAuthFailure(Object.assign(new Error('x'), { errcode: 'M_UNKNOWN_TOKEN' })), true);
  const wrapped = new Error('token refresh failed', { cause: Object.assign(new Error('x'), { errcode: 'M_UNKNOWN_TOKEN' }) });
  wrapped.name = 'TokenRefreshError';
  assert.equal(isRoomSendAuthFailure(wrapped), true);
  assert.equal(isRoomSendAuthFailure(Object.assign(new Error('x'), { httpStatus: 403, errcode: 'M_FORBIDDEN' })), false);
  assert.equal(isRoomSendAuthFailure(new TypeError('Failed to fetch')), false);
  assert.equal(isRoomSendAuthFailure(undefined), false);
});

test('encryption preparation starts once per room generation and retries only on demand', () => {
  assert.equal(shouldStartEncryptionPreparation(undefined, 'room-a'), true);
  const ready = { key: 'room-a', failed: false };
  assert.equal(shouldStartEncryptionPreparation(ready, 'room-a'), false);
  assert.equal(shouldStartEncryptionPreparation(ready, 'room-a', true), false);
  assert.equal(shouldStartEncryptionPreparation(ready, 'room-b'), true);
  const failed = { key: 'room-a', failed: true };
  assert.equal(shouldStartEncryptionPreparation(failed, 'room-a'), false);
  assert.equal(shouldStartEncryptionPreparation(failed, 'room-a', true), true);
});

test('scope expiry is visible to the SDK as AbortError, not a retryable timeout', async () => {
  const source = new AbortController();
  const scoped = abortAsCancelled([source.signal]);
  source.abort(new DOMException('synthetic deadline', 'TimeoutError'));
  assert.equal(scoped.aborted, true);
  assert.equal(scoped.reason.name, 'AbortError');
  const already = abortAsCancelled([source.signal]);
  assert.equal(already.aborted, true);
  assert.equal(already.reason.name, 'AbortError');
});
