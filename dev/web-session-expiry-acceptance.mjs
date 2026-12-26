import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { openFriendsService } from '../apps/personal/server/friends-service.mjs';

// Another device can end this browser's session. The workspace must leave at once, name the reason, keep no private
// content on screen, and after signing in again restore the same conversation with the unsent draft intact.
const evidence = process.env.AGENTROOM_EVIDENCE_DIR;
assert.ok(evidence, 'Set AGENTROOM_EVIDENCE_DIR to an isolated evidence directory');
process.umask(0o077);
await mkdir(evidence, { recursive: true, mode: 0o700 });
const dataDir = await mkdtemp(join(evidence, 'web-session-expiry-'));
const requireDesktop = createRequire(new URL('../apps/desktop/package.json', import.meta.url));
const { chromium, expect } = requireDesktop('@playwright/test');
const codes = new Map();
const email = 'session-expiry@example.test';
const peerEmail = 'session-expiry-peer@example.test';
let clock = Date.now(), service, browser;

try {
  service = await openFriendsService({
    dataDir, clock: () => clock,
    staticDir: resolve(process.env.AGENTROOM_FRIENDS_STATIC_DIR || 'apps/personal/dist'),
    sendCode: async (recipient, code) => { codes.set(recipient, code); },
  });
  browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' && { channel: 'chrome' }) });
  const act = async (context, action, fields) => {
    const response = await context.request.post(service.origin + '/api/friends', {
      headers: { Origin: service.origin }, data: { action, ...fields },
    });
    assert.equal(response.status(), 200, action);
    return response.json();
  };
  const signIn = async (address, name) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    clock += 61_000;
    const { challengeId } = await act(context, 'auth-start', { email: address });
    const state = await act(context, 'auth-verify', { challengeId, code: codes.get(address), name });
    return { context, code: state.profile.code };
  };

  const owner = await signIn(email, 'Expiry Owner');
  const second = await signIn(email, 'Expiry Owner');
  const peer = await signIn(peerEmail, 'Expiry Peer');
  assert.equal(owner.code, second.code);
  const { relationship } = await act(owner.context, 'request', { code: peer.code, version: 0 });
  await act(peer.context, 'respond', { code: owner.code, decision: 'accept', version: relationship.version });
  const peerMessage = 'A message the revoked browser must stop showing';
  await act(peer.context, 'send', { code: owner.code, text: peerMessage, clientId: randomUUID() });

  const page = await owner.context.newPage();
  const errors = [];
  let deviceStoreRequests = 0;
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/local-first/')) deviceStoreRequests++;
  });
  page.on('pageerror', error => errors.push(error.name));
  let watching = 0;
  const isWatch = request => {
    if (request.method() !== 'POST' || !request.url().endsWith('/api/friends')) return false;
    try { return request.postDataJSON()?.action === 'watch'; } catch { return false; }
  };
  page.on('request', request => { if (isWatch(request)) watching += 1; });
  page.on('requestfinished', request => { if (isWatch(request)) watching -= 1; });
  page.on('requestfailed', request => { if (isWatch(request)) watching -= 1; });

  // Keep the account read pending across a resize. Returning readers must not be
  // shown the public introduction, a login form or the private thread in between.
  const accountURL = service.origin + '/api/friends';
  await page.addInitScript(() => {
    const frames = window.__openingFrames = { entry: 0, status: 0, complete: false };
    const visible = id => {
      const node = document.querySelector(`[data-testid="${id}"]`);
      return Boolean(node?.getClientRects().length && getComputedStyle(node).visibility !== 'hidden');
    };
    function observe() {
      if (visible('web-sign-in') || visible('friends-account-email')) frames.entry++;
      if (visible('web-opening')) frames.status++;
      if (frames.entry || visible('web-workspace') || visible('friends-error')) {
        frames.complete = true;
        return;
      }
      requestAnimationFrame(observe);
    }
    requestAnimationFrame(observe);
  });
  const release = Promise.withResolvers();
  let waiting = 0;
  const hold = async route => {
    if (route.request().method() === 'GET') { waiting++; await release.promise; }
    await route.continue();
  };
  await page.route(accountURL, hold);
  const opening = page.getByTestId('web-opening');
  try {
    await page.goto(service.origin + '/app?person=' + peer.code);
    await expect.poll(() => waiting).toBeGreaterThan(0);
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await expect(opening).toBeVisible();
      await expect(opening).toHaveAttribute('role', 'status');
      await expect(opening).toBeInViewport({ ratio: 1 });
      await expect(page.getByTestId('web-sign-in')).toHaveCount(0);
      await expect(page.getByTestId('friends-account-email')).toHaveCount(0);
      await expect(page.getByTestId('web-workspace')).toHaveCount(0);
      await expect(page.getByTestId('web-peer-bubble')).toHaveCount(0);
      await page.screenshot({ path: join(evidence, `opening-${width}.png`) });
    }
    await page.setViewportSize({ width: 1280, height: 860 });
  } finally {
    release.resolve();
    await page.unrouteAll({ behavior: 'wait' });
  }
  await expect(page.getByTestId('friends-message-input')).toBeVisible();
  await page.waitForFunction(() => window.__openingFrames.complete);
  const frames = await page.evaluate(() => window.__openingFrames);
  assert.ok(frames.status > 0, 'The status should be painted while the session is unknown');
  assert.equal(frames.entry, 0, 'The public introduction or login form flashed before the requested conversation');
  await expect(opening).toHaveCount(0);
  await expect(page).toHaveURL(service.origin + '/app?person=' + peer.code);
  assert.equal(deviceStoreRequests, 0, 'A returning web reader must not wait for a desktop store probe');
  console.log('PASS a pending account read shows only the opening status and preserves the conversation link');
  // The inbox row now previews the same text, so scope the thread assertion to the message bubble.
  await expect(page.getByTestId('web-peer-bubble').getByText(peerMessage)).toBeVisible();
  const draft = 'An unsent draft that must survive the revoked session';
  await page.getByTestId('friends-message-input').fill(draft);
  const draftOf = async () => (await act(second.context, 'conversation-draft', { actorCode: owner.code, key: 'direct/' + peer.code })).draft.text;
  await expect.poll(draftOf).toBe(draft);

  // A failed account read on a cold tab must stay recoverable, never revealing the
  // known account or its saved draft until the browser can verify this session.
  const unavailable = route => route.request().method() === 'GET'
    ? route.fulfill({ status: 503, json: { error: { code: 'friends_unreachable', message: 'Temporarily offline' } } })
    : route.continue();
  await page.route(accountURL, unavailable);
  await page.reload();
  await expect(page.getByTestId('friends-retry')).toBeVisible();
  await expect(page.getByTestId('web-workspace')).toHaveCount(0);
  await expect(page.getByTestId('friends-message-input')).toHaveCount(0);
  await expect(page.getByTestId('friends-account-email')).toHaveCount(0);
  await expect(page.getByTestId('web-session-expired')).toHaveCount(0);
  await page.unroute(accountURL, unavailable);
  await page.getByTestId('friends-retry').click();
  await expect(page.getByTestId('friends-message-input')).toHaveValue(draft);
  await expect(page.getByTestId('web-peer-bubble').getByText(peerMessage)).toBeVisible();
  await expect(page).toHaveURL(service.origin + '/app?person=' + peer.code);
  console.log('PASS account failure hides private history and retry restores the requested thread and draft');

  // Revoke while this browser holds a long poll, so only waking that poll can end the session promptly.
  await expect.poll(() => watching > 0, { timeout: 20_000 }).toBe(true);
  const own = (await act(owner.context, 'auth-sessions', { actorCode: owner.code })).sessions.find(item => item.current);
  const other = (await act(second.context, 'auth-sessions', { actorCode: owner.code })).sessions.find(item => item.current);
  assert.ok(own && other && own.id !== other.id, 'the two browsers hold separate sessions');
  const revokedAt = Date.now();
  await act(second.context, 'auth-revoke-session', { actorCode: owner.code, sessionId: own.id, expectedCurrentSessionId: other.id });

  const expired = page.getByTestId('web-session-expired');
  await expect(expired).toBeVisible({ timeout: 15_000 });
  const elapsed = Date.now() - revokedAt;
  assert.ok(elapsed < 5000, `a revoked browser with an open long poll must leave at once, took ${elapsed} ms`);
  await expect(expired).toHaveAttribute('role', 'status');
  await expect(page.getByTestId('web-sign-in')).toBeVisible();
  await expect(page.getByTestId('web-workspace')).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText(draft);
  await expect(page.locator('body')).not.toContainText(peerMessage);
  await page.screenshot({ path: join(evidence, 'session-expired.png') });
  console.log(`PASS a revoked browser leaves the workspace in ${elapsed} ms, names the expired session and shows no private content`);

  // Reopening the page with the dead cookie still has to explain itself instead of showing a bare sign-in form.
  await page.reload();
  await expect(expired).toBeVisible();
  await expect(page.getByTestId('web-workspace')).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText(peerMessage);
  console.log('PASS a reload with the revoked cookie still names the expired session');

  clock += 61_000;
  const emailOption = page.getByTestId('friends-account-email-option');
  if (await emailOption.count()) await emailOption.click();
  await page.getByTestId('friends-account-email').fill(email);
  await page.getByTestId('friends-account-start').click();
  await expect(page.getByTestId('friends-account-code')).toBeVisible();
  await page.getByTestId('friends-account-code').fill(codes.get(email));
  await page.getByTestId('friends-account-verify').click();
  await expect(page.getByTestId('web-workspace')).toBeVisible();
  await expect(expired).toHaveCount(0);
  await expect(page.getByTestId('friends-message-input')).toHaveValue(draft);
  assert.equal(deviceStoreRequests, 0, 'Renewing a web session must not probe the desktop store');
  // The inbox row now previews the same text, so scope the thread assertion to the message bubble.
  await expect(page.getByTestId('web-peer-bubble').getByText(peerMessage)).toBeVisible();
  console.log('PASS signing in again reopens the same conversation with the unsent draft and no leftover expiry notice');

  // An older service never names the expiry; the browser itself must still explain why the workspace closed.
  await page.route('**/api/friends', async route => {
    if (route.request().method() !== 'GET') return route.fallback();
    const response = await route.fetch();
    const body = await response.json();
    delete body.sessionExpired;
    await route.fulfill({ response, json: body });
  });
  await expect.poll(() => watching > 0, { timeout: 20_000 }).toBe(true);
  const renewed = (await act(owner.context, 'auth-sessions', { actorCode: owner.code })).sessions.find(item => item.current);
  assert.ok(renewed && renewed.id !== own.id, 'signing in again created a new session');
  await act(second.context, 'auth-revoke-session', { actorCode: owner.code, sessionId: renewed.id, expectedCurrentSessionId: other.id });
  await expect(expired).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('web-workspace')).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText(draft);
  // The explanation has to outlive the account read that follows it, not flash for one frame.
  await page.waitForTimeout(2000);
  await expect(expired).toBeVisible();
  await expect(page.getByTestId('web-workspace')).toHaveCount(0);
  assert.deepEqual(errors, []);
  console.log('PASS a service that never names the expiry still leaves the browser explaining the revoked session');
} finally {
  await browser?.close();
  await service?.close();
  await rm(dataDir, { force: true, recursive: true });
}
