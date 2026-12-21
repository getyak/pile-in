// Isolated Web + Electron + Friends. Deliver the exact link via Electron's
// open-url event without changing macOS's registered handler or a daily profile.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { nativeCodexFixture } from './fixtures/native-codex.mjs';
import { launchDesktopTest } from './desktop-test-env.mjs';
import { openFriendsService } from '../apps/personal/server/friends-service.mjs';

const { _electron, chromium, expect } = createRequire(new URL('../apps/desktop/package.json', import.meta.url))('@playwright/test');
const evidence = process.env.AGENTROOM_EVIDENCE_DIR;
assert.ok(evidence, 'Set AGENTROOM_EVIDENCE_DIR to an isolated evidence directory');
const root = await mkdtemp(join(evidence, 'mac-connect-'));
const email = 'connect@example.test';
let code, app, service, browser, mac, web, offset = 0;
try {
  service = await openFriendsService({ dataDir: join(root, 'service'), staticDir: resolve('apps/personal/dist'), clock: () => Date.now() + offset,
    sendCode: async (address, value) => { assert.equal(address, email); code = value; } });
  const signIn = async page => {
    await page.getByTestId('friends-account-email').fill(email);
    await page.getByTestId('friends-account-start').click();
    await expect(page.getByTestId('friends-account-code')).toBeVisible();
    await page.getByTestId('friends-account-code').fill(code);
    await page.getByTestId('friends-account-verify').click();
  };
  browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' && { channel: 'chrome' }) });
  web = await browser.newPage({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X)' });
  await web.goto(service.origin + '/app?view=agents&setup=computer');
  await signIn(web);
  const link = await web.getByTestId('web-mac-open').getAttribute('href');
  assert.equal(link, 'agentroom://connect');
  offset = 61000; // Expire the email resend cooldown before signing in on Mac.
  const env = await nativeCodexFixture(root, { model: 'test-model', expectedText: 'connect-check', reply: 'connected-reply' });
  app = await launchDesktopTest(_electron, { args: [resolve('apps/desktop')],
    env: { ...env, AGENTSTUDIO_USER_DATA_DIR: join(root, 'profile'), AGENTSTUDIO_MOCK_KEYCHAIN: '1',
      AGENTROOM_FRIENDS_URL: service.origin, AGENTSTUDIO_WORKSPACE: 'personal', TMPDIR: root } });
  mac = await app.firstWindow();
  const open = url => app.evaluate(({ app }, target) => app.emit('open-url', { preventDefault() {} }, target), url);
  await expect(mac.getByTestId('im-app')).toBeVisible({ timeout: 20000 });
  await open(link + '?agent=codex');
  await expect(mac.getByTestId('im-computer-sign-in')).toHaveCount(0);
  await open(link);
  await expect(mac.getByTestId('im-computer-sign-in')).toBeVisible();
  await signIn(mac);
  await expect(mac.getByTestId('im-computer-account')).toBeVisible({ timeout: 15000 });
  const choose = mac.getByTestId('im-local-action-codex');
  await expect(choose).toBeEnabled({ timeout: 20000 });
  await mac.screenshot({ path: join(evidence, 'mac-detected.png') });
  await choose.click();
  await expect(mac.getByTestId('im-local-picker')).toHaveCount(0, { timeout: 30000 });
  await mac.getByTestId('im-settings').click();
  await expect(mac.getByTestId('personal-modal')).toBeVisible();
  await open(link);
  await expect(mac.getByTestId('im-local-picker')).toHaveCount(0);
  await mac.getByTestId('personal-modal-close').click();
  await expect(choose).toBeEnabled({ timeout: 15000 });
  await mac.getByTestId('personal-modal-close').click();
  await web.evaluate(() => window.dispatchEvent(new Event('focus')));
  const agent = web.getByTestId('web-owned-agent').filter({ hasText: 'Codex' });
  await expect(agent.getByTestId('web-owned-agent-open')).toBeVisible({ timeout: 35000 });
  await expect(web.getByTestId('web-owned-agent-source').filter({ has: agent }).getByTestId('web-device-status')).toHaveText(/在线|Online/, { timeout: 25000 });
  await web.screenshot({ path: join(evidence, 'web-connected.png') });
  await agent.getByTestId('web-owned-agent-open').click();
  const chat = web.getByTestId('web-owned-workspace-chat');
  await expect(chat.getByTestId('web-owned-chat-input')).toBeEditable({ timeout: 25000 });
  await chat.getByTestId('web-owned-chat-input').fill('connect-check');
  await chat.getByTestId('web-owned-chat-send').click();
  await expect(chat.getByTestId('web-owned-chat-message').filter({ hasText: 'connected-reply' })).toHaveCount(1, { timeout: 30000 });
  console.log('PASS Web link, native login, local detection, explicit add, warm open, Web round trip via synthetic Codex');
} catch (error) {
  await web?.screenshot({ path: join(evidence, 'web-failure.png') }).catch(() => {});
  await mac?.screenshot({ path: join(evidence, 'mac-failure.png') }).catch(() => {});
  throw error;
} finally {
  await app?.close();
  await browser?.close();
  await service?.close();
  await rm(root, { recursive: true, force: true });
}
