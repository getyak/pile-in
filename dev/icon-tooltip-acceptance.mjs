// Check the static icon contract and the localized titles on live controls.
import { createRequire } from 'node:module';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createPersonalServer } from '../apps/personal/server/index.mjs';
import { scanIconTooltips } from './icon-tooltip-contract.mjs';

const { chromium, expect } = createRequire(new URL('../apps/desktop/package.json', import.meta.url))('@playwright/test');
const root = resolve(process.env.AGENTROOM_EVIDENCE_DIR || 'output/playwright/icon-tooltip');
await mkdir(root, { recursive: true });
const output = await mkdtemp(join(root, 'run-'));

const server = await createPersonalServer({ dataDir: join(output, 'data'), port: 0, staticDir: resolve(process.env.AGENTROOM_PERSONAL_STATIC_DIR || 'apps/personal/dist'),
  friendsOrigin: '', friendsFetch: async () => { throw new Error('Friends network disabled in synthetic acceptance'); },
  discoverLocalAgents: async () => ({ agents: [] }), codexCommand: '/missing-icon-tooltip-cli', assistantManager: false, autoGroupNetwork: false });
await server.listen();
const base = `http://127.0.0.1:${server.address().port}`;
await fetch(base + '/api/workspace/onboarding', { method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ action: 'complete', name: '图标提示', clientId: 'icon-tooltip' }) });
server.store.put('setting', { id: 'workspace-onboarding', completed: true });

const browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
const errors = [];
page.on('pageerror', error => errors.push(error.message));

try {
  const { iconButtons, findings } = await scanIconTooltips();
  expect(iconButtons, 'icon buttons scanned').toBeGreaterThan(0);
  expect(findings, 'icon controls without a tooltip').toEqual([]);
  console.log('PASS static contract covers ' + iconButtons + ' icon controls');

  await page.goto(base);
  await expect(page.getByTestId('im-app')).toBeVisible();
  await page.getByTestId('im-nav-more').click();
  await page.getByTestId('im-more-plans').click();
  const close = page.getByTestId('personal-modal-close');
  await expect(close).toBeVisible();
  const label = await close.getAttribute('aria-label');
  expect(label, 'dialog close name').toBeTruthy();
  await expect(close).toHaveAttribute('title', label);
  await close.click();
  await expect(page.getByTestId('personal-modal')).toHaveCount(0);
  await page.getByTestId('im-nav-agents').click();
  await page.getByTestId('im-welcome-start').click();
  const refresh = page.getByTestId('im-local-refresh');
  await expect(refresh).toBeVisible();
  const name = await refresh.getAttribute('aria-label');
  expect(name, 'local directory refresh name').toBeTruthy();
  expect(await refresh.getAttribute('title'), 'local directory refresh tooltip').toBe(name);
  console.log('PASS local directory refresh tooltip: ' + name);

  expect(errors).toEqual([]);
  console.log('PASS icon tooltip acceptance: ' + output);
} finally {
  await browser.close();
  await server.close();
}
