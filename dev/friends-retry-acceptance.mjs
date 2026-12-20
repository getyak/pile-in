// A retry reports progress for exactly as long as its request runs: no fixed
// timer, no second request while the first one is still open, and no lost focus.
import { createRequire } from 'node:module';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createPersonalServer } from '../apps/personal/server/index.mjs';

const { chromium, expect } = createRequire(new URL('../apps/desktop/package.json', import.meta.url))('@playwright/test');
const root = resolve(process.env.AGENTROOM_EVIDENCE_DIR || 'output/playwright/friends-retry');
await mkdir(root, { recursive: true });
const output = await mkdtemp(join(root, 'run-'));
const server = await createPersonalServer({ dataDir: join(output, 'data'), port: 0, staticDir: resolve(process.env.AGENTROOM_PERSONAL_STATIC_DIR || 'apps/personal/dist'),
  friendsOrigin: '', friendsFetch: async () => { throw new Error('Friends network disabled in synthetic acceptance'); },
  discoverLocalAgents: async () => ({ agents: [] }), codexCommand: '/missing-friends-retry-cli', assistantManager: false, autoGroupNetwork: false });
await server.listen();
const base = `http://127.0.0.1:${server.address().port}`;
await fetch(base + '/api/workspace/onboarding', { method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ action: 'complete', name: '重试验收', clientId: 'friends-retry' }) });
const browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, locale: 'zh-CN' });
const errors = [];
page.on('pageerror', error => errors.push(error.message));

// A 400 carrying a business code is not retried inside the client, so one
// refresh is exactly one request. Holding the response keeps the read open.
let reads = 0;
let hold = false;
let release;
const held = new Promise(resolve => { release = resolve; });
await page.route(url => new URL(url).pathname === '/api/friends', async route => {
  if (route.request().method() !== 'GET') return route.fallback();
  reads++;
  if (hold) await held;
  return route.fulfill({ status: 400, contentType: 'application/json',
    body: JSON.stringify({ error: { code: 'friends_http_error', message: '验收：好友服务拒绝了这次读取' } }) });
});

try {
  await page.clock.install();
  await page.goto(base + '/web.html');
  const panel = page.getByTestId('friends-error');
  await expect(panel).toBeVisible();
  const retry = panel.getByTestId('friends-retry');
  await expect(retry).toBeVisible();
  await expect(retry).not.toHaveAttribute('aria-busy', 'true');
  await expect(retry).not.toHaveAttribute('aria-disabled', 'true');
  const before = reads;

  hold = true;
  await retry.click();
  await expect.poll(() => reads).toBeGreaterThan(before);
  const during = reads;
  await expect(retry).toHaveAttribute('aria-busy', 'true');
  await page.screenshot({ path: join(output, 'retry-pending.png') });

  // A fixed 600 ms timer would report the retry as finished while the request
  // is still open, so wait past it and require the progress to still be there.
  await page.clock.fastForward(900);
  await expect(retry).toHaveAttribute('aria-busy', 'true');
  await expect(retry).toHaveAttribute('aria-disabled', 'true');

  // A second activation while the first request is open must not open another.
  await retry.click({ force: true });
  await retry.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  expect(reads).toBe(during);

  hold = false;
  release();
  await expect(retry).not.toHaveAttribute('aria-busy', 'true');
  await expect(retry).not.toHaveAttribute('aria-disabled', 'true');
  // The control is usable again, and the keyboard user keeps their place.
  await expect(retry).toBeFocused();
  expect(reads).toBe(during);
  const afterRelease = reads;
  await retry.click();
  await expect.poll(() => reads).toBeGreaterThan(afterRelease);
  await expect(panel).toBeVisible();

  expect(errors).toEqual([]);
  console.log('PASS friends retry progress follows the request: ' + output);
} finally {
  release();
  await browser.close();
  await server.close();
}
