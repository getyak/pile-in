// The rail refresh button reports progress and completion instead of looking dead.
import { createRequire } from 'node:module';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createPersonalServer } from '../apps/personal/server/index.mjs';

const { chromium, expect } = createRequire(new URL('../apps/desktop/package.json', import.meta.url))('@playwright/test');
const root = resolve(process.env.AGENTROOM_EVIDENCE_DIR || 'output/playwright/refresh-feedback');
await mkdir(root, { recursive: true });
const output = await mkdtemp(join(root, 'run-'));
const server = await createPersonalServer({ dataDir: join(output, 'data'), port: 0, staticDir: resolve(process.env.AGENTROOM_PERSONAL_STATIC_DIR || 'apps/personal/dist'),
  friendsOrigin: '', friendsFetch: async () => { throw new Error('Friends network disabled in synthetic acceptance'); },
  discoverLocalAgents: async () => ({ agents: [] }), codexCommand: '/missing-refresh-acceptance-cli', assistantManager: false, autoGroupNetwork: false });
await server.listen();
const base = `http://127.0.0.1:${server.address().port}`;
await fetch(base + '/api/workspace/onboarding', { method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ action: 'complete', name: '刷新验收', clientId: 'refresh-feedback' }) });
const browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
const errors = [];
page.on('pageerror', error => errors.push(error.message));
try {
  await page.goto(base);
  await expect(page.getByTestId('im-app')).toBeVisible();
  const status = page.getByTestId('im-refresh-status');
  const refresh = page.getByTestId('im-refresh');
  const width = () => status.evaluate(element => element.getBoundingClientRect().width);
  // Idle keeps the live region mounted for screen readers but silent and off screen.
  await expect.poll(() => status.textContent()).toBe('');
  await expect.poll(width).toBeLessThanOrEqual(1);
  let release;
  const hold = new Promise(resolve => { release = resolve; });
  let requests = 0;
  await page.route('**/api/integrations/refresh', async route => {
    requests++;
    await hold;
    await route.continue();
  });
  try {
    await refresh.click();
    await expect(status).toHaveText('正在刷新联系人、Agent 和聊天…');
    await expect(status).toBeInViewport();
    await expect(refresh).toHaveAttribute('aria-disabled', 'true');
    // Activating again while the first refresh is in flight must join it. Both a pointer
    // and a keyboard activation are tried, because aria-disabled stops neither.
    await refresh.click({ force: true });
    await refresh.focus();
    await page.keyboard.press('Enter');
    // Check again after the full feedback cycle below to catch a late request.
    await expect(refresh).toBeFocused();
    await expect.poll(() => requests).toBe(1);
    await expect(status).toHaveText('正在刷新联系人、Agent 和聊天…');
  } finally {
    release();
  }
  await expect(status).toHaveText('工作区已刷新。', { timeout: 8000 });
  await expect(refresh).not.toHaveAttribute('aria-disabled', 'true');
  await page.screenshot({ path: join(output, 'refresh-done.png') });
  await expect.poll(() => status.textContent(), { timeout: 8000 }).toBe('');
  await expect.poll(width).toBeLessThanOrEqual(1);
  expect(requests).toBe(1);

  await page.route('**/api/contacts', route => route.fulfill({ status: 500, json: { error: 'contacts failed' } }));
  await refresh.click();
  await expect(status).toHaveText('工作区未能完整刷新，请重试。');
  await expect(refresh).toBeEnabled();
  await page.unroute('**/api/contacts');
  await refresh.click();
  await expect(status).toHaveText('工作区已刷新。');
  await expect(page.getByTestId('im-error')).toHaveCount(0);
  expect(requests).toBe(3);
  await page.getByTestId('im-nav-more').click();
  await page.getByTestId('im-more-plugins').click();
  await expect(page.getByTestId('im-plugins')).toBeVisible();
  await refresh.click();
  await expect.poll(() => requests).toBe(4);
  await expect(status).toHaveText('工作区已刷新。');
  await expect(status).toBeInViewport();
  expect(errors).toEqual([]);
  console.log('PASS refresh feedback: ' + output);
} finally {
  await browser.close();
  await server.close();
}
