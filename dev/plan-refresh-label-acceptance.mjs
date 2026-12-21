// The plan centre's refresh control must name what it refreshes and offer a hover
// tooltip; the rail refresh keeps its own name.
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createPersonalServer } from '../apps/personal/server/index.mjs';

const { chromium, expect } = createRequire(new URL('../apps/desktop/package.json', import.meta.url))('@playwright/test');
const root = resolve(process.env.AGENTROOM_EVIDENCE_DIR || 'output/playwright/plan-refresh-label');
await mkdir(root, { recursive: true });
const output = await mkdtemp(join(root, 'run-'));

const server = await createPersonalServer({ dataDir: join(output, 'data'), port: 0, staticDir: resolve(process.env.AGENTROOM_PERSONAL_STATIC_DIR || 'apps/personal/dist'),
  friendsOrigin: '', friendsFetch: async () => { throw new Error('Friends network disabled in synthetic acceptance'); },
  discoverLocalAgents: async () => ({ agents: [] }), codexCommand: '/missing-plan-refresh-label-cli', assistantManager: false, autoGroupNetwork: false });
await server.listen();
const base = `http://127.0.0.1:${server.address().port}`;
await fetch(base + '/api/workspace/onboarding', { method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ action: 'complete', name: '计划刷新', clientId: 'plan-refresh-label' }) });
server.store.put('setting', { id: 'workspace-onboarding', completed: true });

const browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
const errors = [];
page.on('pageerror', error => errors.push(error.message));

try {
  await page.goto(base);
  await expect(page.getByTestId('im-app')).toBeVisible();

  const railName = await page.getByTestId('im-refresh').getAttribute('aria-label');
  expect(railName, 'rail refresh name').toBeTruthy();

  await page.getByTestId('im-nav-more').click();
  await page.getByTestId('im-more-plans').click();
  const refresh = page.getByTestId('im-plan-refresh');
  await expect(refresh).toBeVisible();
  const name = await refresh.getAttribute('aria-label');
  const title = await refresh.getAttribute('title');
  expect(name, 'plan refresh name').toBeTruthy();
  expect(name, 'plan refresh must not reuse the rail refresh name').not.toBe(railName);
  expect(title, 'plan refresh tooltip').toBe(name);
  expect(await refresh.textContent(), 'plan refresh stays icon only').toBe('');
  console.log('PASS plan refresh names what it refreshes: ' + name);

  const catalog = await readFile(resolve('packages/i18n/src/catalogs/agentprofile.ts'), 'utf8');
  expect(catalog.split('"plan.refresh"').length - 1, 'plan.refresh entries').toBe(4);
  console.log('PASS plan.refresh exists in four catalogues');

  await page.keyboard.press('Escape');
  await expect(page.getByTestId('personal-modal')).toHaveCount(0);
  expect(errors).toEqual([]);
  console.log('PASS plan refresh label acceptance: ' + output);
} finally {
  await browser.close();
  await server.close();
}
