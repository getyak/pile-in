// Request-only buttons report that they are working instead of looking dead.
import { createRequire } from 'node:module';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createPersonalServer } from '../apps/personal/server/index.mjs';

const { chromium, expect } = createRequire(new URL('../apps/desktop/package.json', import.meta.url))('@playwright/test');
const root = resolve(process.env.AGENTROOM_EVIDENCE_DIR || 'output/playwright/refresh-progress');
await mkdir(root, { recursive: true });
const output = await mkdtemp(join(root, 'run-'));
const server = await createPersonalServer({ dataDir: join(output, 'data'), port: 0, staticDir: resolve(process.env.AGENTROOM_PERSONAL_STATIC_DIR || 'apps/personal/dist'),
  friendsOrigin: '', friendsFetch: async () => { throw new Error('Friends network disabled in synthetic acceptance'); },
  discoverLocalAgents: async () => ({ agents: [] }), codexCommand: '/missing-refresh-progress-cli', assistantManager: false, autoGroupNetwork: false });
await server.listen();
const base = `http://127.0.0.1:${server.address().port}`;
await fetch(base + '/api/workspace/onboarding', { method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ action: 'complete', name: '进度验收', clientId: 'refresh-progress' }) });
server.store.put('connection', { id: 'synthetic_tools', type: 'mcp', name: '合成笔记工具', url: 'http://127.0.0.1:1/mcp' });
const browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
const errors = [];
page.on('pageerror', error => errors.push(error.message));

// Hold the actual request so initial loading cannot satisfy the progress check.
const checkProgress = async (testId, pattern) => {
  const button = page.getByTestId(testId);
  await expect(button).toBeVisible();
  await expect(button).toBeEnabled();
  await expect(button).not.toHaveAttribute('aria-busy', 'true');
  let release;
  const hold = new Promise(resolve => { release = resolve; });
  let requests = 0;
  await button.evaluate(button => button.addEventListener('click', () => {
    window.progressClicked = true;
  }, { capture: true, once: true }));
  await page.route(pattern, async route => {
    if (!await page.evaluate(() => window.progressClicked)) return route.continue();
    requests++;
    await hold;
    await route.continue();
  });
  try {
    await button.click();
    await expect.poll(() => requests).toBeGreaterThan(0);
    await expect(button).toHaveAttribute('aria-busy', 'true');
    await expect(button).toBeDisabled();
    if (testId === 'friends-retry') {
      await page.clock.fastForward(1000);
      await expect(button).toBeDisabled();
    }
  } finally {
    release();
  }
  await expect(button).toBeEnabled();
  await expect(button).not.toHaveAttribute('aria-busy', 'true');
  await page.unroute(pattern);
  console.log('PASS ' + testId);
};
try {
  await page.goto(base);
  await expect(page.getByTestId('im-app')).toBeVisible();
  await page.getByTestId('im-nav-more').click();
  await page.getByTestId('im-more-plugins').click();
  await checkProgress('im-plugins-refresh', '**/api/integrations/refresh');

  await page.goto(base);
  await page.getByTestId('im-settings').click();
  await checkProgress('personal-mcp-access-refresh', '**/api/mcp/access');

  // A change during an older read needs one fresh read. A click joins both.
  await page.goto(base);
  let planReads = 0, releaseFirst, releaseSecond;
  const first = new Promise(resolve => { releaseFirst = resolve; });
  const second = new Promise(resolve => { releaseSecond = resolve; });
  await page.route('**/api/agent-plans', async route => {
    const request = ++planReads;
    await (request === 1 ? first : second);
    return route.fulfill({ json: { plans: [] } });
  });
  const planRefresh = page.getByTestId('im-plan-refresh');
  try {
    await page.getByTestId('im-nav-more').click();
    await page.getByTestId('im-more-plans').click();
    await expect.poll(() => planReads).toBe(1);
    await planRefresh.click();
    await page.evaluate(() => {
      window.dispatchEvent(new Event('pile-plan-change'));
      window.dispatchEvent(new Event('pile-plan-change'));
    });
    releaseFirst();
    await expect.poll(() => planReads).toBe(2);
    await expect(planRefresh).toHaveAttribute('aria-busy', 'true');
  } finally { releaseFirst(); releaseSecond(); }
  await expect(planRefresh).toBeEnabled();
  expect(planReads).toBe(2);
  console.log('PASS pending plan change gets one fresh read');

  await page.clock.install();
  await page.goto(base + '/web.html');
  await expect(page.getByTestId('web-sign-in')).toBeVisible();
  await checkProgress('friends-retry', '**/api/friends');

  expect(errors).toEqual([]);
  console.log('PASS refresh progress buttons: ' + output);
} finally {
  await browser.close();
  await server.close();
}
