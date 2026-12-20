// The retry of the roster of Agents shared with a contact reports progress for exactly as
// long as its read runs: no fixed timer, no second read while the first one is open, and the
// keyboard user keeps a place to stand when the control leaves with its error — without
// taking focus back from someone who has already moved on.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { openFriendsService } from '../apps/personal/server/friends-service.mjs';

const require = createRequire(new URL('../apps/desktop/package.json', import.meta.url));
const { chromium, expect } = require('@playwright/test');
const root = resolve(process.env.AGENTROOM_EVIDENCE_DIR || 'output/playwright/contact-shared-retry');
await mkdir(root, { recursive: true });
const output = await mkdtemp(join(root, 'run-'));
const codes = new Map();
const errors = [];
let timeOffset = 0;
const service = await openFriendsService({
  clock: () => Date.now() + timeOffset,
  dataDir: join(output, 'data'),
  staticDir: resolve(process.env.AGENTROOM_FRIENDS_STATIC_DIR || process.env.AGENTROOM_PERSONAL_STATIC_DIR || 'apps/personal/dist'),
  sendCode: async (email, code) => { codes.set(email, code); },
});
const browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });

const actIn = async (context, action, fields = {}) => {
  const response = await context.request.post(service.origin + '/api/friends', {
    headers: { Origin: service.origin }, data: { action, ...fields },
  });
  assert.equal(response.status(), 200, action);
  return response.json();
};
// Sharing an Agent is a native action: it needs the account's own session token.
const native = async (token, action, fields = {}) => {
  const response = await fetch(service.origin + '/api/friends', { method: 'POST', headers: {
    Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', Origin: service.origin,
  }, body: JSON.stringify({ action, ...fields }) });
  assert.equal(response.status, 200, action);
  return response.json();
};
const signInBrowser = async (email, name) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'zh-CN' });
  const { challengeId } = await actIn(context, 'auth-start', { email });
  const verified = await actIn(context, 'auth-verify', { challengeId, code: codes.get(email), name });
  assert.equal(verified.auth.signedIn, true);
  return { context, code: verified.profile.code };
};
// Sharing an Agent is a native action, so the sharing account signs in with its own token
// instead of a second browser session.
const signInNative = async (email, name) => {
  let token = randomBytes(32).toString('base64url');
  const { challengeId } = await native(token, 'auth-start', { email });
  const verified = await native(token, 'auth-verify', { challengeId, code: codes.get(email), name });
  token = verified.sessionToken;
  assert.ok(token, 'the native session must expose its own token');
  return { token, code: verified.profile.code };
};

let page;
let releaseRead;
try {
  // The page is the sharing account: the roster it reads is the one it shared with the peer.
  const sharer = await signInBrowser('shared-retry-sharer@example.test', '重试分享者');
  const peer = await signInNative('shared-retry-peer@example.test', '重试接收者');
  const request = await actIn(sharer.context, 'request', { code: peer.code, version: 0 });
  await native(peer.token, 'respond', { code: sharer.code, version: request.relationship.version, decision: 'accept' });
  // Advance only the synthetic service clock past the resend interval.
  timeOffset += 60_001;
  const sharing = await signInNative('shared-retry-sharer@example.test', '重试分享者');
  assert.equal(sharing.code, sharer.code);
  await native(sharing.token, 'card-create', {
    clientId: randomUUID(), localAgentId: 'fixture-shared-agent', name: '直接共享的 Agent', audience: 'friend', recipient: peer.code,
  });

  page = await sharer.context.newPage();
  page.on('pageerror', error => errors.push(error.message));

  let reads = 0;
  let mode = 'fail';
  let gate = null;
  const hold = () => { gate = new Promise(done => { releaseRead = done; }); };
  const release = () => { const open = releaseRead; gate = null; mode = 'serve'; open?.(); };
  await page.route('**/api/friends', async route => {
    const request = route.request();
    if (request.method() !== 'POST') return route.fallback();
    const body = request.postDataJSON?.() ?? {};
    if (body.action !== 'card-owned-shares' || body.actorCode !== sharer.code || body.recipientCode !== peer.code) return route.fallback();
    reads++;
    if (mode === 'fail') return route.fulfill({ status: 500, contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'friends_http_error', message: '验收：共享 Agent 读取失败' } }) });
    if (mode === 'hold' && gate) await gate;
    return route.continue();
  });

  const openProfile = async () => {
    await page.goto(service.origin + '/app?person=' + peer.code);
    await page.getByTestId('friends-chat-contact').getByTestId('im-avatar').click();
    await expect(page.getByTestId('friends-profile-agents-shared')).toBeVisible();
  };

  // The retry, with the user still standing on the control.
  mode = 'fail';
  await openProfile();
  const retry = page.getByTestId('friends-profile-shared-retry');
  await expect(retry).toBeVisible();
  await expect(retry).not.toHaveAttribute('aria-busy', 'true');
  const before = reads;
  await page.clock.install();
  mode = 'hold';
  hold();
  await retry.click();
  await expect.poll(() => reads).toBe(before + 1);
  await expect(retry).toHaveAttribute('aria-busy', 'true');
  await expect(retry).toHaveAttribute('aria-disabled', 'true');
  await page.clock.fastForward(3000);
  await expect(retry).toHaveAttribute('aria-busy', 'true');
  await retry.click({ force: true });
  await retry.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  expect(reads).toBe(before + 1);
  release();
  await page.clock.resume();
  await expect(retry).toHaveCount(0);
  // The control leaves with the error, so the keyboard user lands on the section heading.
  await expect(page.getByTestId('friends-profile-agents-shared-heading')).toBeFocused();
  await expect(page.getByTestId('friends-profile-targeted-shared-agent')).toHaveText('直接共享的 Agent');
  await page.screenshot({ path: join(output, 'shared-recovered.png') });
  console.log('PASS the shared Agent retry follows its read and hands over focus');

  // The same retry, with the user already somewhere else when the read lands.
  mode = 'fail';
  await openProfile();
  const retryAway = page.getByTestId('friends-profile-shared-retry');
  await expect(retryAway).toBeVisible();
  await page.clock.install();
  mode = 'hold';
  hold();
  const awayBefore = reads;
  await retryAway.click();
  await expect.poll(() => reads).toBe(awayBefore + 1);
  await expect(retryAway).toHaveAttribute('aria-busy', 'true');
  const back = page.getByTestId('friends-peer-profile-back');
  await back.focus();
  await expect(back).toBeFocused();
  release();
  await page.clock.resume();
  await expect(retryAway).toHaveCount(0);
  await expect(back).toBeFocused();
  await expect(page.getByTestId('friends-profile-agents-shared-heading')).not.toBeFocused();
  await page.screenshot({ path: join(output, 'shared-focus-kept.png') });
  console.log('PASS a user who moved on keeps their own focus');

  // A deliberate blur leaves focus on the document, not on the disappearing retry.
  mode = 'fail';
  await openProfile();
  await expect(retry).toBeVisible();
  const beforeBlur = reads;
  mode = 'hold';
  hold();
  await retry.click();
  await expect.poll(() => reads).toBe(beforeBlur + 1);
  await retry.focus();
  await retry.blur();
  await expect(retry).not.toBeFocused();
  release();
  await expect(retry).toHaveCount(0);
  await expect(page.getByTestId('friends-profile-targeted-shared-agent')).toHaveText('直接共享的 Agent');
  await expect(page.getByTestId('friends-profile-agents-shared-heading')).not.toBeFocused();
  console.log('PASS an intentional blur does not trigger a late focus transfer');
  // Model an IPC call that cannot be cancelled. A newer account revision starts
  // its own roster read and can fail before the old call even returns page one.
  mode = 'fail';
  await openProfile();
  await expect(retry).toBeVisible();
  await page.evaluate(({ actor, recipient }) => {
    const fetch = window.fetch.bind(window);
    const probe = window.rosterProbe = { reads: 0, extraPages: 0, newer: false };
    window.fetch = async (input, init) => {
      if (input !== '/api/friends') return fetch(input, init);
      if (init.method === 'GET' && probe.newer) {
        const response = await fetch(input, init);
        const data = await response.json();
        return Response.json({ ...data, revision: data.revision + 1 });
      }
      const body = init.body && JSON.parse(init.body);
      if (body?.action !== 'card-owned-shares' || body.actorCode !== actor || body.recipientCode !== recipient) {
        return fetch(input, init);
      }
      if (body.before) probe.extraPages++;
      probe.reads++;
      if (probe.reads === 1) {
        await new Promise(done => { probe.release = done; });
        return Response.json({ shares: [], revision: 1, nextCursor: { createdAt: Date.now(), id: 'older' } });
      }
      if (probe.reads === 2) return Response.json({ error: { code: 'unavailable' } }, { status: 500 });
      return Response.json({ shares: [{ agentId: 'current', name: '最新共享' }], revision: 2 });
    };
  }, { actor: sharer.code, recipient: peer.code });
  const probeReads = () => page.evaluate(() => window.rosterProbe.reads);
  await retry.click();
  await expect.poll(probeReads).toBe(1);
  await expect(retry).toHaveAttribute('aria-busy', 'true');
  await page.evaluate(() => {
    window.rosterProbe.newer = true;
    window.dispatchEvent(new Event('online'));
  });
  await expect.poll(probeReads).toBe(2);
  await expect(retry).not.toHaveAttribute('aria-busy', 'true');
  await retry.click();
  const current = page.getByTestId('friends-profile-targeted-shared-agent');
  await expect(current).toHaveText('最新共享');
  await page.evaluate(() => {
    window.rosterProbe.release();
    return new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done())));
  });
  expect(await page.evaluate(() => window.rosterProbe.extraPages)).toBe(0);
  await expect(current).toHaveText('最新共享');
  console.log('PASS a superseded read cannot block the next retry or fetch another page');
  expect(errors).toEqual([]);
  console.log('PASS contact shared retry acceptance: ' + output);
} finally {
  releaseRead?.();
  await browser.close();
  await service.close?.();
}
