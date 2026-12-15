import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { openFriendsService } from '../apps/personal/server/friends-service.mjs';

const evidence = process.env.AGENTROOM_EVIDENCE_DIR;
assert.ok(evidence, 'Give this acceptance an isolated evidence directory');
await mkdir(evidence, { recursive: true, mode: 0o700 });
const dataDir = await mkdtemp(join(evidence, 'friend-thread-'));
const requireDesktop = createRequire(new URL('../apps/desktop/package.json', import.meta.url));
const { chromium, expect } = requireDesktop('@playwright/test');
const codes = new Map();
let clock = new Date('2026-11-21T09:00:00Z').getTime();
let service, browser;

try {
  service = await openFriendsService({
    dataDir, clock: () => clock,
    staticDir: resolve(process.env.AGENTROOM_FRIENDS_STATIC_DIR || 'apps/personal/dist'),
    sendCode: async (recipient, code) => { codes.set(recipient, code); },
  });
  browser = await chromium.launch({ headless: true });

  const act = async (context, action, fields) => {
    const result = await context.request.post(service.origin + '/api/friends', {
      headers: { Origin: service.origin }, data: { action, ...fields },
    });
    assert.equal(result.status(), 200, 'fixture action ' + action);
    return result.json();
  };
  const signIn = async (name, email) => {
    const context = await browser.newContext({ viewport: { width: name === "Phone" ? 390 : 1440, height: 900 } });
    const { challengeId } = await act(context, 'auth-start', { email });
    const { profile } = await act(context, 'auth-verify', { challengeId, code: codes.get(email), name });
    return { code: profile.code, context };
  };
  const one = await signIn('Kai', 'device-owner@example.test');
  clock += 65000;
  const two = await signIn('Phone', 'device-owner@example.test');
  const pages = await Promise.all([one, two].map(async ({ context }, index) => {
    const page = await context.newPage();
    const response = await context.request.get(service.origin + '/api/friends');
    const { devicePeers } = await response.json();
    assert.equal(devicePeers.length, 1);
    await page.goto(service.origin + '/app');
    await page.getByTestId('my-devices').click({ timeout: 10000 });
    await expect(page.getByTestId('my-device-current')).toBeVisible();
    if (index === 0) {
      await page.getByTestId('my-device-current').click();
      await page.getByTestId('device-name').fill('Travel Mac');
      await page.getByTestId('device-save').click();
      await expect(page.getByTestId('my-device-current')).toContainText('Travel Mac');
      await page.getByTestId('my-device-rename-' + devicePeers[0].code).click();
      await page.getByTestId('device-name').fill('Pocket');
      await page.getByTestId('device-save').click();
      await expect(page.getByTestId('my-device-' + devicePeers[0].code)).toContainText('Pocket');
      await page.screenshot({ path: join(evidence, 'directory.png') });
      await page.getByTestId('my-device-' + devicePeers[0].code).click();
      await expect(page.getByTestId('friends-chat')).toBeVisible();
    }
    return page;
  }));
  await expect(pages[1].getByTestId('my-device-current')).toContainText('Pocket', { timeout: 15000 });
  await pages[1].getByTestId('my-devices').click();
  await expect(pages[1].getByTestId('web-friend-conversation')).toHaveCount(0);
  await pages[0].getByTestId('friends-message-input').fill('First delivery');
  await pages[0].getByTestId('friends-send').click();
  const received = pages[1].getByTestId('web-friend-conversation');
  await expect(received).toContainText('Travel Mac', { timeout: 15000 });
  await expect(received.getByTestId('web-conversation-preview')).toContainText('First delivery');
  await expect(received.getByTestId('web-conversation-time')).toBeVisible();
  await expect(received.getByTestId('web-friends-unread')).toBeVisible();
  await pages[1].screenshot({ path: join(evidence, 'first-delivery.png') });
  await received.click();
  await expect(pages[1].getByTestId('friends-chat')).toContainText('First delivery');
  await expect(received.getByTestId('web-friends-unread')).toHaveCount(0, { timeout: 15000 });
  for (const [from, to, text] of [[0, 1, 'Device hello'], [1, 0, 'Device reply']]) {
    await pages[from].getByTestId('friends-message-input').fill(text);
    await pages[from].getByTestId('friends-send').click();
    await expect(pages[to].getByTestId('friends-chat')).toContainText(text, { timeout: 15000 });
  }
  const file = { name: '设备传输.txt', mimeType: 'text/plain', buffer: Buffer.from('跨设备传输'.repeat(4500)) };
  await pages[1].getByTestId('friends-media-input').setInputFiles(file, { timeout: 8000 });
  await pages[1].getByTestId('friends-send').click();
  await expect(pages[0].getByTestId('friends-media-open')).toBeVisible({ timeout: 15000 });
  const [desktop, phone] = pages;
  const photo = { name: 'Photo.jpg', mimeType: 'image/jpeg', buffer: await readFile(process.env.PILE_TEST_PHOTO || 'docs/media/hero.jpg') };
  const blocked = Promise.withResolvers();
  const resume = Promise.withResolvers();
  const handlesChunk = request => request.method() === 'POST' && request.postDataJSON()?.action === 'media-append';
  let held = false, failNextChunk = false, holdWhileNavigating = false;
  const away = Promise.withResolvers();
  const continueAway = Promise.withResolvers();
  const retried = [];
  let senderReads = 0;
  await phone.route('**/api/friends', async route => {
    const request = route.request();
    if (request.method() === 'POST' && request.postDataJSON()?.action === 'media-read') senderReads++;
    if (holdWhileNavigating && handlesChunk(request)) {
      holdWhileNavigating = false;
      away.resolve();
      await continueAway.promise;
    }
    if (failNextChunk && handlesChunk(request)) {
      retried.push(request.postDataJSON().id);
      failNextChunk = false;
      await route.fulfill({ status: 503, json: { error: 'unavailable' } });
      return;
    }
    if (retried.length === 1 && handlesChunk(request)) retried.push(request.postDataJSON().id);
    if (!held && handlesChunk(request)) {
      held = true;
      blocked.resolve();
      await resume.promise;
    }
    await route.continue();
  });
  const input = phone.getByTestId('friends-message-input');
  const pending = phone.getByTestId('friends-pending-message');
  const image = page => page.getByTestId('friends-message').getByTestId('chat-inline-image');
  const decoded = async locator => {
    await expect(locator).toBeVisible({ timeout: 15_000 });
    await expect.poll(() => locator.evaluate(el => el.naturalWidth)).toBeGreaterThan(0);
    const ratio = await locator.evaluate(el => el.clientWidth * el.naturalHeight / el.clientHeight / el.naturalWidth);
    assert.ok(Math.abs(ratio - 1) < 0.025, 'Full image is shown without cropping or distortion');
  };
  await phone.getByTestId('friends-media-input').setInputFiles(photo);
  await input.fill('留一张给你');
  await phone.getByTestId('friends-send').click();
  try {
    await expect(pending.getByTestId('friends-upload-progress')).toBeVisible();
    await blocked.promise;
    await expect(input).toHaveValue('');
    await decoded(pending.getByTestId('chat-inline-image'));
    await expect(image(desktop)).toHaveCount(0);
    await input.fill('下一条还在写');
    await phone.screenshot({ path: join(evidence, 'phone-upload.png') });
  } finally { resume.resolve(); }
  await decoded(image(desktop));
  await decoded(image(phone));
  await expect(pending).toHaveCount(0);
  assert.equal(senderReads, 0, 'Use original bytes on confirmation');
  await expect(input).toHaveValue('下一条还在写');
  await input.fill('');
  await phone.getByTestId('friends-media-input').setInputFiles({
    name: 'index-legacy-DXXg_ACN.js', mimeType: 'text/javascript', buffer: Buffer.from('// sample\n'.repeat(700)),
  });
  await phone.getByTestId('friends-send').click();
  await expect(desktop.getByTestId('friends-media-open')).toHaveCount(3, { timeout: 15_000 });
  await expect(desktop.getByTestId('friends-chat')).not.toContainText('[附件]');
  await expect(desktop.getByTestId('friends-chat')).toContainText('留一张给你');
  await expect(phone.getByTestId('friends-media-open')).toHaveCount(3);
  await phone.screenshot({ path: join(evidence, 'phone-sent.png') });
  await desktop.screenshot({ path: join(evidence, 'devices-web.png') });
  await desktop.getByTestId('friends-media-open').nth(1).click();
  await expect(desktop.getByTestId('friends-media-viewer').nth(1)).toBeVisible();
  await desktop.keyboard.press('Escape');
  await expect(desktop.getByTestId('friends-media-viewer').nth(1)).toBeHidden();
  await desktop.getByTestId('friends-media-open').nth(2).click();
  await expect(desktop.getByTestId('friends-file-text')).toContainText('// sample');
  await desktop.keyboard.press('Escape');
  failNextChunk = true;
  await phone.getByTestId('friends-media-input').setInputFiles(photo);
  await phone.getByTestId('friends-send').click();
  await expect(pending.getByTestId('friends-pending-retry')).toBeVisible();
  await expect(pending).toContainText('好友服务暂时不可用');
  await expect(phone.getByTestId('friends-chat-error')).toHaveCount(0);
  await decoded(pending.getByTestId('chat-inline-image'));
  await input.fill('https://maps.apple.com/?q=Marina+Bay');
  await phone.getByTestId('friends-send').click();
  await expect(pending).toHaveCount(2);
  await pending.getByTestId('friends-pending-retry').first().click();
  await expect(pending).toHaveCount(0, { timeout: 15000 });
  await expect(desktop.getByTestId('im-web-link-card')).toContainText('Marina Bay', { timeout: 15000 });
  await expect(image(desktop)).toHaveCount(2);
  assert.equal(retried.length, 2);
  assert.equal(retried[0], retried[1]);
  console.log('PASS interrupted upload retries the same file before the queued place, without duplicating the photo');
  console.log('PASS blocked upload gives a local image, preserves the next draft and reconciles both timelines');
  const readStarted = Promise.withResolvers(), releaseRead = Promise.withResolvers();
  let lateRead = false;
  await desktop.route('**/api/friends', async route => {
    const request = route.request();
    if (request.method() === 'POST' && request.postDataJSON()?.action === 'media-read') {
      const response = await route.fetch();
      assert.equal(response.status(), 200);
      readStarted.resolve();
      await releaseRead.promise;
      lateRead = true;
      return route.fulfill({ response });
    }
    return route.continue();
  });
  holdWhileNavigating = true;
  const smallPhoto = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aS5kAAAAASUVORK5CYII=', 'base64');
  await phone.getByTestId('friends-media-input').setInputFiles({ name: 'delayed.png', mimeType: 'image/png', buffer: smallPhoto });
  await phone.getByTestId('friends-send').click();
  try {
    await away.promise;
    await input.fill('Sent while away');
    await phone.getByTestId('friends-send').click();
    await expect(pending).toHaveCount(2);
    await phone.getByTestId('friends-chat-back').click();
    await expect(phone.getByTestId('friends-chat')).toHaveCount(0);
  } finally { continueAway.resolve(); }
  await expect(desktop.getByTestId('friends-chat')).toContainText('Sent while away', { timeout: 15000 });
  console.log('PASS the queued text follows the photo even after navigating away');
  await readStarted.promise;
  const prev = await one.context.cookies(service.origin);
  const access = desktop.waitForResponse(r => lateRead && r.request().method() === 'GET' && new URL(r.url()).pathname === '/api/friends');
  try {
    await one.context.addCookies(await two.context.cookies(service.origin));
    releaseRead.resolve();
    assert.equal((await access).status(), 200);
    await expect(desktop.getByTestId('friends-media-open').filter({ hasText: 'delayed.png' })).toHaveCount(0);
    await expect(image(desktop)).toHaveCount(2);
  } finally { await one.context.addCookies(prev); }
  console.log('PASS a late authenticated media chunk never becomes an image after switching device sessions');
  console.log('PASS two independent sign-ins exchange device messages in the normal friend composer');
} finally {
  await browser?.close();
  await service?.close();
  await rm(dataDir, { recursive: true, force: true });
}
