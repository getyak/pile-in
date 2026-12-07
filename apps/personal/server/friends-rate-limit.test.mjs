import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openFriendsService } from './friends-service.mjs';

test('a rate-limited request states its wait and an invisible message is refused', async t => {
  const root = await mkdtemp(join(tmpdir(), 'agentroom-friends-rate-'));
  const codes = new Map();
  const service = await openFriendsService({
    dataDir: join(root, 'data'), staticDir: root, proxyIpHeader: 'x-real-ip',
    sendCode: async (email, code) => { codes.set(email, code); },
  });
  t.after(async () => { await service.close(); await rm(root, { recursive: true, force: true }); });
  // Each signed-in account keeps the session cookie its verification issued.
  const post = async (action, fields = {}, ip = '10.60.0.1', cookie = '') => {
    const response = await fetch(service.origin + '/api/friends', {
      method: 'POST',
      headers: { 'content-type': 'application/json', Origin: service.origin, 'x-real-ip': ip, ...(cookie ? { cookie } : {}) },
      body: JSON.stringify({ action, ...fields }),
    });
    const issued = (response.headers.getSetCookie?.() ?? []).map(entry => entry.split(';')[0]).join('; ');
    return { status: response.status, headers: response.headers, body: await response.json().catch(() => null), cookie: issued || cookie };
  };

  // Twelve verification codes a minute from one address, so the thirteenth is limited.
  let limited;
  for (let index = 0; index < 13; index += 1) {
    const result = await post('auth-start', { email: `rate-${index}@example.test` });
    if (index < 12) assert.equal(result.status, 200, `request ${index} is accepted`);
    else limited = result;
  }
  assert.equal(limited.status, 429);
  assert.equal(limited.body.error.code, 'friends_busy');
  const wait = limited.body.error.retryAfter;
  assert.ok(Number.isInteger(wait) && wait >= 1 && wait <= 60, `the wait is a whole number of seconds: ${wait}`);
  assert.equal(limited.headers.get('retry-after'), String(wait));
  assert.match(limited.body.error.message, new RegExp(wait + ' 秒'));

  const signIn = async (name, email, ip) => {
    const start = await post('auth-start', { email }, ip);
    assert.equal(start.status, 200);
    const verify = await post('auth-verify', { challengeId: start.body.challengeId, code: codes.get(email), name }, ip, start.cookie);
    assert.equal(verify.status, 200);
    return { code: verify.body.profile.code, cookie: verify.cookie };
  };
  const owner = await signIn('林深', 'owner@example.test', '10.60.1.1');
  const peer = await signIn('Mira', 'peer@example.test', '10.60.1.2');
  const requested = await post('request', { code: peer.code, version: 0 }, '10.60.1.1', owner.cookie);
  assert.equal(requested.status, 200);
  const accepted = await post('respond', { code: owner.code, decision: 'accept', version: requested.body.relationship.version }, '10.60.1.2', peer.cookie);
  assert.equal(accepted.status, 200);

  const send = text => post('send', { code: peer.code, text, clientId: randomUUID(), actorCode: owner.code }, '10.60.1.1', owner.cookie);
  assert.equal((await send('一条正常的消息')).status, 200);
  // Whitespace, zero-width and bidi format characters all render as nothing, so none of them may become a message.
  for (const invisible of ['\u200b', '\u200c\u200d', '\u2060\ufeff', '\u200f\u202e', ' \u00a0 ']) {
    const refused = await send(invisible);
    assert.equal(refused.status, 400, `refused: ${JSON.stringify(invisible)}`);
  }
  // The same characters inside a message that also carries visible text still go through.
  assert.equal((await send('\u200b可见内容')).status, 200);
});
