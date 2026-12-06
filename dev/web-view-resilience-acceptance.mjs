import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { openFriendsService } from '../apps/personal/server/friends-service.mjs';

// A view whose chunk cannot be fetched must not blank the workspace: the shell stays usable, the reader gets one
// clear recovery action, and another view still opens. This is what a stale index.html shows after a deploy.
const evidence = process.env.AGENTROOM_EVIDENCE_DIR;
assert.ok(evidence, 'Set AGENTROOM_EVIDENCE_DIR to an isolated evidence directory');
await mkdir(evidence, { recursive: true, mode: 0o700 });
const dataDir = await mkdtemp(join(evidence, 'web-view-resilience-'));
const requireDesktop = createRequire(new URL('../apps/desktop/package.json', import.meta.url));
const { chromium, expect } = requireDesktop('@playwright/test');
const codes = new Map();
const email = 'view-resilience@example.test';
const narrowEmail = 'view-narrow@example.test';
const failedEmail = 'view-failed@example.test';

const signIn = async (page, address, name) => {
  await page.goto(service.origin + '/app');
  await expect(page.getByTestId('web-sign-in')).toBeVisible();
  const emailOption = page.getByTestId('friends-account-email-option');
  if (await emailOption.count()) await emailOption.click();
  await page.getByTestId('friends-account-email').fill(address);
  await page.getByTestId('friends-account-start').click();
  await expect(page.getByTestId('friends-account-code')).toBeVisible();
  await page.getByTestId('friends-account-code').fill(codes.get(address));
  const nameField = page.getByTestId('friends-account-name');
  if (await nameField.count()) await nameField.fill(name);
  await page.getByTestId('friends-account-verify').click();
  await expect(page.getByTestId('web-workspace')).toBeVisible();
};

let service, browser;
try {
  service = await openFriendsService({
    dataDir,
    staticDir: resolve(process.env.AGENTROOM_FRIENDS_STATIC_DIR || 'apps/personal/dist'),
    sendCode: async (recipient, code) => { codes.set(recipient, code); },
    webAgents: [
      { id: 'resilience-agent', name: '韧性 Agent', url: 'http://127.0.0.1:1', emails: [email] },
      { id: 'narrow-agent', name: '窄屏 Agent', url: 'http://127.0.0.1:1', emails: [narrowEmail] },
    ],
  });
  browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await signIn(page, email, '韧性验收');

  // An Agent conversation loads its chat from its own chunk, which the workspace never prefetches, so refusing that
  // chunk stands in for a stale index.html.
  let blocked = 0;
  await page.route('**/assets/*WebAgentChat*.js', route => { blocked += 1; return route.abort(); });
  await page.goto(service.origin + '/app?agent=resilience-agent');
  await expect(page.getByTestId('web-workspace')).toBeVisible();
  const failure = page.getByTestId('web-view-error');
  await expect(failure).toBeVisible();
  await expect(failure).toHaveAttribute('role', 'alert');
  await expect(page.getByTestId('web-view-error-reload')).toBeVisible();
  await expect(page.getByTestId('web-workspace')).toBeVisible();
  await expect(page.getByTestId('web-nav-chats')).toBeVisible();
  // The failure belongs to the conversation, so the list stays usable beside it.
  await expect(page.locator('.web-conversation-detail [data-testid="web-view-error"]')).toBeVisible();
  await expect(page.getByTestId('web-agent-conversation')).toBeVisible();
  assert.ok(blocked > 0, 'the acceptance refused the Agent chat chunk');
  await page.screenshot({ path: join(evidence, 'view-chunk-failure.png') });

  // The shell keeps working: another view opens and clears the failure.
  await page.getByTestId('web-nav-chats').click();
  await expect(page.getByTestId('web-conversations')).toBeVisible();
  await expect(failure).toHaveCount(0);
  // A workspace that cannot load at all still names the failure instead of leaving a blank page.
  let refusedWorkspace = 0;
  await page.route('**/assets/*WebSignedWorkspace*.js', route => { refusedWorkspace += 1; return route.abort(); });
  await page.reload();
  await expect(page.getByTestId('web-load-error')).toBeVisible();
  await expect(page.getByTestId('web-load-error-reload')).toBeVisible();
  assert.ok(refusedWorkspace > 0, 'the acceptance refused the workspace chunk');
  await page.screenshot({ path: join(evidence, 'workspace-chunk-failure.png') });

  // A view that arrives late still hands focus to its heading once it renders, so a slow connection does not leave
  // a keyboard reader parked on the navigation link.
  const slow = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  await slow.addInitScript(() => {
    window.__frames = 0;
    const frame = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = callback => frame(time => { window.__frames += 1; callback(time); });
  });
  await signIn(slow, 'view-focus@example.test', '焦点验收');
  let delayed = 0;
  await slow.route('**/assets/*WebFriendRequests*.js', async route => {
    delayed += 1;
    await new Promise(done => setTimeout(done, 2600));
    return route.continue();
  });
  await slow.getByTestId('web-nav-requests').click();
  await expect(slow.getByTestId('web-requests')).toBeVisible();
  assert.ok(delayed > 0, 'the acceptance delayed the requests chunk');
  await expect.poll(() => slow.evaluate(() => `${document.activeElement?.tagName}:${document.activeElement?.textContent}`), { timeout: 4000 })
    .toBe('H1:请求');
  await slow.screenshot({ path: join(evidence, 'view-slow-chunk-focus.png') });

  // A view that fails instead stops waiting for a heading that will never render.
  let refusedSettings = 0;
  await slow.route('**/assets/*WebAccountSessions*.js', route => { refusedSettings += 1; return route.abort(); });
  await slow.getByTestId('web-nav-settings').click();
  await expect(slow.getByTestId('web-view-error')).toBeVisible();
  assert.ok(refusedSettings > 0, 'the acceptance refused the settings chunk');

  // A view whose own chunk fails has no heading to wait for: the wait stops as soon as the failure is reported.
  const failed = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  await failed.addInitScript(() => {
    window.__frames = 0;
    const frame = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = callback => frame(time => { window.__frames += 1; callback(time); });
  });
  await signIn(failed, failedEmail, '失败验收');
  let refusedRequests = 0;
  await failed.route('**/assets/*WebFriendRequests*.js', route => { refusedRequests += 1; return route.abort(); });
  await failed.getByTestId('web-nav-requests').click();
  await expect(failed.getByTestId('web-view-error')).toBeVisible();
  assert.ok(refusedRequests > 0, 'the acceptance refused the requests chunk');
  await failed.waitForTimeout(1200);
  const settled = await failed.evaluate(() => window.__frames);
  await failed.waitForTimeout(1000);
  const later = await failed.evaluate(() => window.__frames);
  assert.equal(later, settled, `a failed view stops waiting for its heading: ${settled} frames then ${later}`);
  // A view whose panels arrive late still renders its own heading: the page appears at once, focus lands on that
  // heading, and only the panel waits for its chunk.
  const late = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  await signIn(late, 'view-panels@example.test', '面板验收');
  let held = 0;
  let release;
  const gate = new Promise(done => { release = done; });
  await late.route('**/assets/*WebAccountSessions*.js', async route => {
    held += 1;
    await gate;
    return route.continue();
  });
  await late.getByTestId('web-nav-settings').click();
  await expect(late.getByTestId('web-settings')).toBeVisible({ timeout: 2000 });
  await expect.poll(() => held, { message: 'the settings panel chunk is being held' }).toBeGreaterThan(0);
  await expect(late.getByTestId('web-sessions')).toHaveCount(0);
  assert.equal(await late.evaluate(() => `${document.activeElement?.tagName}:${document.activeElement?.textContent}`), 'H1:账号设置',
    'the view heading keeps focus while the panel chunk is held');
  await late.screenshot({ path: join(evidence, 'view-panel-loading.png') });
  release();
  await expect(late.getByTestId('web-sessions')).toBeVisible();

  // A narrow layout with a conversation open hides the list, so the view has no visible heading to wait for: the wait
  // stops as soon as the conversation renders instead of polling for the rest of the window.
  const narrow = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await narrow.addInitScript(() => {
    window.__frames = 0;
    const frame = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = callback => frame(time => { window.__frames += 1; callback(time); });
  });
  await signIn(narrow, narrowEmail, '窄屏验收');
  await narrow.getByTestId('web-nav-agents').click();
  await expect(narrow.getByTestId('web-agent-open')).toBeVisible();
  await narrow.getByTestId('web-agent-open').click();
  await expect(narrow.getByTestId('web-agent-chat')).toBeVisible();
  await narrow.waitForTimeout(1200);
  const settledNarrow = await narrow.evaluate(() => window.__frames);
  await narrow.waitForTimeout(1000);
  const laterNarrow = await narrow.evaluate(() => window.__frames);
  assert.equal(laterNarrow, settledNarrow, `a hidden list heading stops the wait: ${settledNarrow} frames then ${laterNarrow}`);
  assert.deepEqual(errors, [], 'the refused chunk raised no uncaught page error');
  console.log('PASS resilience: a view whose chunk fails keeps the shell usable and offers one recovery action');
} finally {
  await browser?.close();
  await service?.close();
  await rm(dataDir, { recursive: true, force: true });
}
