import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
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
  await pages[0].screenshot({ path: join(evidence, 'devices-web.png') });
  console.log('PASS two independent sign-ins exchange device messages in the normal friend composer');
} finally {
  await browser?.close();
  await service?.close();
  await rm(dataDir, { recursive: true, force: true });
}
