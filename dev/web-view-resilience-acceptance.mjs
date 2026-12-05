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

let service, browser;
try {
  service = await openFriendsService({
    dataDir,
    staticDir: resolve(process.env.AGENTROOM_FRIENDS_STATIC_DIR || 'apps/personal/dist'),
    sendCode: async (recipient, code) => { codes.set(recipient, code); },
    webAgents: [{ id: 'resilience-agent', name: '韧性 Agent', url: 'http://127.0.0.1:1', emails: [email] }],
  });
  browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(service.origin + '/app');
  await expect(page.getByTestId('web-sign-in')).toBeVisible();
  const emailOption = page.getByTestId('friends-account-email-option');
  if (await emailOption.count()) await emailOption.click();
  await page.getByTestId('friends-account-email').fill(email);
  await page.getByTestId('friends-account-start').click();
  await expect(page.getByTestId('friends-account-code')).toBeVisible();
  await page.getByTestId('friends-account-code').fill(codes.get(email));
  await page.getByTestId('friends-account-name').fill('韧性验收');
  await page.getByTestId('friends-account-verify').click();
  await expect(page.getByTestId('web-workspace')).toBeVisible();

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
  assert.deepEqual(errors, [], 'the refused chunk raised no uncaught page error');
  console.log('PASS resilience: a view whose chunk fails keeps the shell usable and offers one recovery action');
} finally {
  await browser?.close();
  await service?.close();
  await rm(dataDir, { recursive: true, force: true });
}
