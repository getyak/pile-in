import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { openFriendsService } from '../apps/personal/server/friends-service.mjs';

const evidence = process.env.AGENTROOM_EVIDENCE_DIR;
assert.ok(evidence, 'Set AGENTROOM_EVIDENCE_DIR to an isolated evidence directory');
await mkdir(evidence, { recursive: true, mode: 0o700 });
const dataDir = await mkdtemp(join(evidence, 'web-live-'));
const requireDesktop = createRequire(new URL('../apps/desktop/package.json', import.meta.url));
const { chromium, expect } = requireDesktop('@playwright/test');
const codes = new Map();
const ownerEmail = 'web-owner@example.test';
const peerEmail = 'web-peer@example.test';
const isFriends = request => new URL(request.url()).pathname === '/api/friends';
const isWatch = request => isFriends(request) &&
  request.method() === 'POST' && request.postDataJSON()?.action === 'watch';
const isSnapshot = request => isFriends(request) && request.method() === 'GET';
let service, browser;
let clock = Date.now();

try {
  service = await openFriendsService({
    dataDir,
    staticDir: resolve(process.env.AGENTROOM_FRIENDS_STATIC_DIR || 'apps/personal/dist'),
    clock: () => clock,
    sendCode: async (email, code) => { codes.set(email, code); },
    webAgents: [{ id: 'test-remote', name: 'Fixture Agent', url: 'http://127.0.0.1:1', emails: [ownerEmail] }],
  });
  browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
  const owner = await browser.newContext();
  const peer = await browser.newContext();
  const act = async (client, action, fields = {}) => {
    const response = await client.request.post(service.origin + '/api/friends', {
      headers: { Origin: service.origin },
      data: { ...fields, action },
    });
    assert.equal(response.status(), 200, 'Friends fixture action ' + action);
    return response.json();
  };
  const signIn = async (client, email, name) => {
    const { challengeId } = await act(client, 'auth-start', { email });
    const { profile } = await act(client, 'auth-verify', { challengeId, code: codes.get(email), name });
    return profile.code;
  };
  const [ownerCode, peerCode] = await Promise.all([
    signIn(owner, ownerEmail, 'Owner'),
    signIn(peer, peerEmail, 'Peer'),
  ]);
  const { relationship } = await act(peer, 'request', { code: ownerCode, version: 0 });
  await act(owner, 'respond', { code: peerCode, version: relationship.version, decision: 'accept' });

  const page = await owner.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    // Defer background polling without freezing React's suspense and input timers.
    const deferPolling = schedule => (callback, delay, ...args) =>
      schedule(callback, delay >= 5000 ? 60_000 : delay, ...args);
    window.setTimeout = deferPolling(window.setTimeout.bind(window));
    window.setInterval = deferPolling(window.setInterval.bind(window));
    let hidden = false;
    Object.defineProperty(document, 'hidden', { get: () => hidden });
    document.addEventListener('fixture-visibility', event => {
      hidden = event.detail;
      document.dispatchEvent(new Event('visibilitychange'));
    });
  });
  const visibility = hidden => page.evaluate(value => {
    document.dispatchEvent(new CustomEvent('fixture-visibility', { detail: value }));
  }, hidden);
  const pendingWatches = new Set();
  let maxPending = 0;
  page.on('request', request => {
    if (!isWatch(request)) return;
    pendingWatches.add(request);
    maxPending = Math.max(maxPending, pendingWatches.size);
  });
  for (const event of ['requestfinished', 'requestfailed']) {
    page.on(event, request => pendingWatches.delete(request));
  }
  const watch = () => page.waitForRequest(isWatch, { timeout: 3500 });
  await Promise.all([watch(), page.goto(service.origin + '/app')]);
  await expect(page.getByTestId('web-workspace')).toBeVisible();

  const invite = async title => {
    const { room } = await act(peer, 'group-create', { title, people: [ownerCode], clientId: randomUUID() });
    await expect(page.getByTestId('web-group-conversation').filter({ hasText: title })).toHaveAttribute('data-group-id', room.id, { timeout: 3500 });
  };
  await Promise.all([watch(), invite('Visible from the inbox')]);
  await page.getByTestId('web-agent-conversation').click();
  await expect(page.getByTestId('web-agent-conversation')).toHaveAttribute('aria-current', 'page');
  await Promise.all([watch(), invite('Visible with an Agent open')]);

  await page.getByTestId('web-nav-contacts').click();
  await expect(page.getByTestId('web-contacts')).toBeVisible();
  await expect(page.getByTestId('friends-refresh')).toBeVisible();
  await page.getByTestId('web-nav-chats').click();
  await page.getByTestId('web-friend-conversation').click();
  await expect(page.getByTestId('friends-message-input')).toBeVisible();
  const text = 'One delivery through the shared watch';
  const [, { message }] = await Promise.all([
    watch(), act(peer, 'send', { code: ownerCode, text, clientId: randomUUID() }),
  ]);
  await expect(page.getByTestId('friends-message').filter({ hasText: text })).toBeVisible({ timeout: 3500 });
  await page.getByTestId('web-nav-chats').click();
  assert.equal(maxPending, 1, 'The embedded Friends panel must share the account watch');

  // A read-position update may just have completed the previous watch.
  // Hide the tab with a request in flight so the abort is observable.
  await expect.poll(() => pendingWatches.size, { timeout: 3500 }).toBe(1);
  await Promise.all([
    page.waitForEvent('requestfailed', { predicate: isWatch, timeout: 3500 }),
    visibility(true),
  ]);
  assert.equal(pendingWatches.size, 0);
  await Promise.all([watch(), visibility(false)]);
  await Promise.all([watch(), invite('Visible after returning to the tab')]);
  assert.equal(maxPending, 1);

  await page.getByTestId('web-nav-settings').click();
  // Logout wakes the server's watch. A 401 may finish before the browser cancels it.
  await expect.poll(() => pendingWatches.size, { timeout: 3500 }).toBe(1);
  await page.getByTestId('friends-account-logout').click();
  await expect(page.getByTestId('web-sign-in')).toBeVisible();
  await expect.poll(() => pendingWatches.size, { timeout: 3500 }).toBe(0);
  await owner.addCookies(await peer.cookies());
  await Promise.all([watch(), page.evaluate(() => window.dispatchEvent(new Event('focus')))]);
  await expect(page.getByTestId('friends-account-signed-in')).toContainText('Peer');
  await page.getByTestId('web-nav-chats').click();
  await page.getByTestId('web-friend-conversation').click();
  const privateMessage = page.getByTestId('friends-message').filter({ hasText: text });
  await expect(privateMessage).toBeVisible();

  const replacement = await browser.newContext();
  clock += 61_000;
  assert.equal(await signIn(replacement, peerEmail, 'Peer'), peerCode);
  // Opening the chat and adding a device can both advance the revision. Let
  // their snapshot reads finish before holding the post-revocation read.
  await expect.poll(async () => (await act(replacement, 'read-position', {
    actorCode: peerCode, code: ownerCode,
  })).messageId, { timeout: 3500 }).toBe(message.id);
  const { revision } = await (await replacement.request.get(service.origin + '/api/friends')).json();
  assert.ok(Number.isSafeInteger(revision));
  await expect.poll(() => [...pendingWatches].map(request => request.postDataJSON().revision),
    { timeout: 3500 }).toEqual([revision]);
  let releaseRecovery;
  const recoveryHeld = new Promise(resolve => { releaseRecovery = resolve; });
  await page.route('**/api/friends', async route => {
    if (!isSnapshot(route.request())) return route.continue();
    await recoveryHeld;
    return route.abort();
  });
  try {
    const response = page.waitForResponse(reply => isWatch(reply.request()) && reply.status() === 401, { timeout: 3500 });
    const recoveryStarted = page.waitForRequest(isSnapshot, { timeout: 3500 });
    await act(peer, 'auth-logout', { actorCode: peerCode });
    await act(replacement, 'send', { code: ownerCode, text: 'Wake the revoked watch', clientId: randomUUID() });
    const [rejected] = await Promise.all([response, recoveryStarted]);
    assert.equal((await rejected.json()).error.code, 'friend_login_required');
    await expect(page.getByTestId('web-sign-in')).toBeVisible({ timeout: 2500 });
    await expect(privateMessage).toHaveCount(0);
    await Promise.all([
      page.waitForEvent('requestfailed', { predicate: isSnapshot, timeout: 3500 }),
      releaseRecovery(),
    ]);
    await expect(privateMessage).toHaveCount(0);
  } finally {
    releaseRecovery();
    await page.unrouteAll({ behavior: 'wait' });
  }
  await owner.addCookies(await replacement.cookies());
  await Promise.all([watch(), page.evaluate(() => window.dispatchEvent(new Event('focus')))]);
  await expect(privateMessage).toBeVisible();
  await page.close();

  for (const proxyRejectsWatch of [false, true]) {
    const legacy = await owner.newPage();
    let legacyWatches = 0;
    await legacy.route('**/api/friends', async route => {
      if (isWatch(route.request())) {
        legacyWatches++;
        if (proxyRejectsWatch) return route.fulfill({ status: 405, contentType: 'text/html', body: '<p>Method not allowed</p>' });
      }
      if (proxyRejectsWatch || !isSnapshot(route.request())) return route.continue();
      const response = await route.fetch();
      const state = await response.json();
      delete state.revision;
      return route.fulfill({ response, json: state });
    });
    const reread = proxyRejectsWatch && legacy.waitForResponse(reply =>
      isSnapshot(reply.request()) && legacyWatches === 1, { timeout: 3500 });
    await legacy.goto(service.origin + '/app');
    await expect(legacy.getByTestId('web-workspace')).toBeVisible();
    if (reread) await reread;
    const title = proxyRejectsWatch ? 'HTML proxy fallback' : 'Legacy revision fallback';
    const { room } = await act(replacement, 'group-create', { title, people: [ownerCode], clientId: randomUUID() });
    const fallback = legacy.getByTestId('web-group-conversation').filter({ hasText: title });
    await expect(fallback).toHaveCount(0);
    await expect(fallback).toHaveAttribute('data-group-id', room.id, { timeout: 8000 });
    assert.equal(legacyWatches, proxyRejectsWatch ? 1 : 0, 'Unsupported watch must fall back to snapshot reads');
    await legacy.close();
  }
  // A busy subscription must not block account reads or be started again on every reload.
  const limited = await owner.newPage();
  limited.on('pageerror', error => errors.push(error.message));
  const attempts = [];
  let snapshots = 0;
  await limited.route('**/api/friends', async route => {
    if (isSnapshot(route.request())) snapshots++;
    if (isWatch(route.request())) {
      attempts.push(Date.now());
      if (attempts.length === 1) {
        return route.fulfill({ status: 429, headers: { 'Retry-After': '9' }, contentType: 'text/plain', body: 'Busy' });
      }
    }
    await route.continue();
  });
  await limited.goto(service.origin + '/app');
  await expect(limited.getByTestId('web-workspace')).toBeVisible();
  await expect.poll(() => attempts.length).toBe(1);
  await expect.poll(() => snapshots).toBeGreaterThan(1);
  await limited.reload();
  await expect(limited.getByTestId('web-workspace')).toBeVisible();
  const during = 'While live delivery is limited';
  const { room } = await act(replacement, 'group-create', { title: during, people: [ownerCode], clientId: randomUUID() });
  const row = limited.getByTestId('web-group-conversation').filter({ hasText: during });
  await expect(row).toHaveAttribute('data-group-id', room.id, { timeout: 8000 });
  assert.equal(attempts.length, 1, 'A fallback snapshot should show the invitation before retrying the watch');
  assert.ok(snapshots <= 6, 'No tight loop of snapshot requests');
  await expect.poll(() => attempts.length, { timeout: 10_000 }).toBe(2);
  assert.ok(attempts[1] - attempts[0] >= 9000, 'A reload cannot reset the server retry interval');
  await expect(row).toHaveCount(1);
  await limited.close();
  console.log('PASS a 429 survives reload, account changes arrive during backoff and only one watch resumes');
  const revoked = await owner.newPage();
  let rejectedWatches = 0;
  await revoked.route('**/api/friends', async route => {
    if (isWatch(route.request())) {
      rejectedWatches++;
      return route.fulfill({ status: 429, json: { error: { code: 'friends_busy', retryAfter: 30 } } });
    }
    await route.continue();
  });
  const confirmed = revoked.waitForResponse(reply => rejectedWatches > 0 && isSnapshot(reply.request()) && reply.ok());
  await revoked.goto(service.origin + '/app');
  await expect(revoked.getByTestId('web-workspace')).toBeVisible();
  assert.equal((await (await confirmed).json()).profile?.code, peerCode);
  const changed = revoked.waitForResponse(reply => isSnapshot(reply.request()) && reply.ok(), { timeout: 8000 });
  await act(replacement, 'auth-logout', { actorCode: peerCode });
  assert.equal((await (await changed).json()).auth.signedIn, false);
  await expect(revoked.getByTestId('web-workspace')).toHaveCount(0, { timeout: 8000 });
  await expect(revoked.getByTestId('web-sign-in')).toBeVisible();
  assert.equal(rejectedWatches, 1, 'Revocation must not have to wait for the throttled watch');
  await revoked.close();
  console.log('PASS a remote sign-out hides the private workspace while the watch is rate limited');

  // Change the browser account while the first tab is masked. Reload before
  // the tab reads the new identity, so in-memory identity comparison cannot help.
  const switching = await browser.newContext();
  const firstCode = await signIn(switching, 'watch-first@example.test', 'First reader');
  const reader = await switching.newPage();
  let readerWatches = 0;
  await reader.route('**/api/friends', async route => {
    if (isWatch(route.request()) && ++readerWatches === 1) {
      return route.fulfill({ status: 429, json: { error: { code: 'friends_busy', retryAfter: 30 } } });
    }
    await route.continue();
  });
  const firstRead = reader.waitForResponse(reply => readerWatches > 0 && isSnapshot(reply.request()) && reply.ok());
  await reader.goto(service.origin + '/app');
  assert.equal((await (await firstRead).json()).profile?.code, firstCode);
  await expect(reader.getByTestId('web-workspace')).toBeVisible();
  const canceled = randomUUID();
  const notifyAuth = (phase, id) => reader.evaluate(event => {
    const sender = new BroadcastChannel('agentroom-friends-browser-auth-v2');
    sender.postMessage(event);
    sender.close();
  }, { phase, id });
  await notifyAuth('changing', canceled);
  await expect(reader.getByTestId('web-workspace')).toHaveCount(0);
  await notifyAuth('settled', canceled);
  await expect(reader.getByTestId('web-account-profile-link')).toContainText('First reader');
  await reader.reload();
  await expect(reader.getByTestId('web-account-profile-link')).toContainText('First reader');
  assert.equal(readerWatches, 1, 'An unsuccessful sign-out must preserve backoff for the current account');
  await notifyAuth('changing', randomUUID());
  await expect(reader.getByTestId('web-workspace')).toHaveCount(0);
  await act(switching, 'auth-logout', { actorCode: firstCode });
  await signIn(switching, 'watch-next@example.test', 'Next reader');
  await Promise.all([reader.waitForRequest(isWatch, { timeout: 5000 }), reader.reload()]);
  await expect(reader.getByTestId('web-account-profile-link')).toContainText('Next reader');
  await switching.close();
  console.log('PASS an account change followed by a reload starts the new watch immediately');
  assert.deepEqual(errors, []);
  console.log('PASS Web Friends watch shares one foreground subscription, clears a revoked workspace before readback, rebinds, and supports older services');
} finally {
  await browser?.close();
  await service?.close();
  await rm(dataDir, { recursive: true, force: true });
}
