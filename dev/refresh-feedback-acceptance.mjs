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
  await expect(status).toHaveCount(0);
  await page.getByTestId('im-refresh').click();
  await expect(status).toBeVisible();
  await expect(status).toHaveText('已是最新。', { timeout: 8000 });
  await page.screenshot({ path: join(output, 'refresh-done.png') });
  await expect(status).toHaveCount(0, { timeout: 8000 });
  expect(errors).toEqual([]);
  console.log('PASS refresh feedback: ' + output);
} finally {
  await browser.close();
  await server.close();
}
