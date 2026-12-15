import assert from 'node:assert/strict';
import test from 'node:test';
import * as diagnostics from '../src/friends-diagnostics.ts';

test('an HTML gateway error retains HTTP status and safe correlation IDs', async () => {
  const response = new Response('<html>operator-only details</html>', {
    status: 502,
    headers: { 'content-type': 'text/html', 'cf-ray': 'a6491311bee99f86-SIN' },
  });
  await assert.rejects(() => diagnostics.readFriendsResponse(response), error => {
    assert.equal(error.status, 502);
    assert.equal(error.code, 'friends_service_unavailable');
    assert.equal(error.rayId, 'a6491311bee99f86-SIN');
    assert.doesNotMatch(error.message, /operator-only|JSON/);
    const report = diagnostics.friendsDiagnostic(error, '查找名片', 'https://user:pass@example.org/friends?email=personal#card=secret');
    assert.match(report, /HTTP 502/);
    assert.match(report, /https:\/\/example\.org/);
    assert.doesNotMatch(report, /user:pass|email=|secret|operator-only/);
    return true;
  });
});

test('a transient read retries once, while business errors and obsolete reads do not', async () => {
  let attempts = 0;
  const busy = new diagnostics.RequestError('稍后再试', 'friends_service_unavailable', 503);
  const result = await diagnostics.retryFriendsRead(async () => {
    if (++attempts === 1) throw busy;
    return 'ready';
  });
  assert.equal(result, 'ready');
  assert.equal(attempts, 2);
  const limited = new diagnostics.RequestError('操作频繁', 'friends_busy', 429);
  await assert.rejects(() => diagnostics.retryFriendsRead(async () => {
    attempts++;
    throw limited;
  }), limited);
  assert.equal(attempts, 3);
  await assert.rejects(() => diagnostics.retryFriendsRead(async () => {
    attempts++;
    throw busy;
  }, () => false), busy);
  assert.equal(attempts, 4);
});

test('a lost send response is reconciled without reissuing the write', async () => {
  const error = new diagnostics.RequestError('超时', 'friends_timeout', 0);
  let writes = 0;
  const write = async () => { writes++; throw error; };
  const receipt = { state: 'pending', direction: 'outgoing' };
  assert.deepEqual(await diagnostics.sendFriendRequestWithReadback(write, async () => receipt), receipt);
  assert.equal(writes, 1);
  await assert.rejects(() => diagnostics.sendFriendRequestWithReadback(write, async () => null),
    { code: 'friends_request_not_observed' });
  await assert.rejects(() => diagnostics.sendFriendRequestWithReadback(write, async () => undefined),
    { code: 'friends_request_unconfirmed' });
  assert.equal(writes, 3);
});

test('a lost request followed by a withdrawal requires a new explicit decision', () => {
  assert.throws(() => diagnostics.friendRequestReceipt({ state: 'withdrawn', version: 2 }, 0),
    { code: 'friends_request_changed' });
  assert.equal(diagnostics.friendRequestReceipt({ state: 'withdrawn', version: 2 }, 2), null);
  const received = { state: 'pending', version: 1 };
  assert.equal(diagnostics.friendRequestReceipt(received, 0), received);
});

test('JSON 503 application errors retain typed login failure details', async () => {
  const response = Response.json({ error: { code: 'friend_login_unavailable', message: '暂时无法发送验证码' } },
    { status: 503, headers: { 'x-request-id': 'login-test-request' } });
  await assert.rejects(() => diagnostics.readFriendsResponse(response), {
    code: 'friend_login_unavailable', status: 503, message: '暂时无法发送验证码', requestId: 'login-test-request',
  });
});

test('only transient transport failures collapse into the conversation connection status', async () => {
  const gateway = new Response('error code: 1033', { status: 530, headers: { 'cf-ray': 'test-ray' } });
  await assert.rejects(diagnostics.readFriendsResponse(gateway), error => {
    assert.ok(diagnostics.friendsConnectionFailure(error));
    assert.match(diagnostics.friendsDiagnostic(error, 'sync'), /HTTP 530\nCF-Ray test-ray/);
    return true;
  });
  for (const [code, status] of [['friends_unreachable', 503], ['friends_timeout', 504], ['friends_network', 0]]) {
    assert.ok(diagnostics.friendsConnectionFailure(new diagnostics.RequestError('offline', code, status)));
  }
  for (const [code, status] of [['friend_login_required', 401], ['friends_unreachable', 403],
    ['friend_state_changed', 409], ['friends_busy', 429], ['friend_login_unavailable', 503],
    ['friends_not_configured', 503], ['friends_invalid_response', 200]]) {
    assert.equal(diagnostics.friendsConnectionFailure(new diagnostics.RequestError('offline', code, status)), false);
  }
  assert.equal(diagnostics.friendsConnectionFailure(new Error('offline')), false);
});

test('untyped 408 uses timeout recovery and only matching business failures can share a notice', async () => {
  await assert.rejects(diagnostics.readFriendsResponse(new Response('', { status: 408 })),
    { status: 408, code: 'friends_timeout' });
  for (const [status, code] of [[403, 'friend_forbidden'], [429, 'friends_busy']]) {
    const account = new diagnostics.RequestError('same', code, status);
    assert.ok(diagnostics.sameFriendsFailure(account, new diagnostics.RequestError('same', code, status)));
    assert.equal(diagnostics.sameFriendsFailure(account, new diagnostics.RequestError('other', code, status)), false);
    assert.equal(diagnostics.sameFriendsFailure(account, new diagnostics.RequestError('same', 'other', status)), false);
  }
});
