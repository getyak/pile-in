// A reload reports progress for exactly as long as its own read runs, and a
// second activation while that read is open starts no second request.
import { createRequire } from 'node:module';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createPersonalServer } from '../apps/personal/server/index.mjs';

const { chromium, expect } = createRequire(new URL('../apps/desktop/package.json', import.meta.url))('@playwright/test');
const root = resolve(process.env.AGENTROOM_EVIDENCE_DIR || 'output/playwright/web-settings-reload');
await mkdir(root, { recursive: true });
const output = await mkdtemp(join(root, 'run-'));
const server = await createPersonalServer({ dataDir: join(output, 'data'), port: 0, staticDir: resolve(process.env.AGENTROOM_PERSONAL_STATIC_DIR || 'apps/personal/dist'),
  friendsOrigin: '', friendsFetch: async () => { throw new Error('Friends network disabled in synthetic acceptance'); },
  discoverLocalAgents: async () => ({ agents: [] }), codexCommand: '/missing-web-settings-reload-cli', assistantManager: false, autoGroupNetwork: false });
await server.listen();
const base = `http://127.0.0.1:${server.address().port}`;
await fetch(base + '/api/workspace/onboarding', { method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ action: 'complete', name: '重载验收', clientId: 'web-settings-reload' }) });
const browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
const errors = [];
page.on('pageerror', error => errors.push(error.message));

// Every read fails, so the panel keeps its reload control. The read that the
// click starts is held open so the progress can be observed.
let reads = 0;
let hold = false;
let release;
const held = new Promise(resolve => { release = resolve; });
await page.route(url => new URL(url).pathname === '/api/web-settings', async route => {
  if (route.request().method() !== 'GET') return route.fallback();
  reads++;
  if (hold) await held;
  return route.fulfill({ status: 500, contentType: 'application/json',
    body: JSON.stringify({ error: { code: 'internal_error', message: '验收：读取失败' } }) });
});

try {
  await page.goto(base);
  await expect(page.getByTestId('im-app')).toBeVisible();
  await page.getByTestId('im-settings').click();
  await page.getByTestId('personal-tab-web').click();
  const reload = page.getByTestId('web-settings-reload');
  await expect(reload).toBeVisible();
  await expect(reload).not.toHaveAttribute('aria-busy', 'true');
  await expect(reload).not.toHaveAttribute('aria-disabled', 'true');
  const before = reads;

  hold = true;
  await reload.click();
  await expect.poll(() => reads).toBeGreaterThan(before);
  const during = reads;
  await expect(reload).toHaveAttribute('aria-busy', 'true');
  await expect(reload).toHaveAttribute('aria-disabled', 'true');
  await page.screenshot({ path: join(output, 'reload-pending.png') });

  // A second activation while the read is open must not start another one.
  await reload.click({ force: true });
  await reload.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  expect(reads).toBe(during);

  hold = false;
  release();
  await expect(reload).not.toHaveAttribute('aria-busy', 'true');
  await expect(reload).not.toHaveAttribute('aria-disabled', 'true');
  // The control is usable again, and the keyboard user keeps their place.
  await expect(reload).toBeFocused();
  const afterRelease = reads;
  await reload.click();
  await expect.poll(() => reads).toBeGreaterThan(afterRelease);

  expect(errors).toEqual([]);
  console.log('PASS web settings reload progress follows the read: ' + output);
} finally {
  release();
  await browser.close();
  await server.close();
}
