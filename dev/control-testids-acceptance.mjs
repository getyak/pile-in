// Controls a user can reach carry a stable data-testid, so a test can select them
// without guessing at markup.
import { createRequire } from 'node:module';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createPersonalServer } from '../apps/personal/server/index.mjs';

const { chromium, expect } = createRequire(new URL('../apps/desktop/package.json', import.meta.url))('@playwright/test');
const root = resolve(process.env.AGENTROOM_EVIDENCE_DIR || 'output/playwright/control-testids');
await mkdir(root, { recursive: true });
const output = await mkdtemp(join(root, 'run-'));
const server = await createPersonalServer({ dataDir: join(output, 'data'), port: 0, staticDir: resolve(process.env.AGENTROOM_PERSONAL_STATIC_DIR || 'apps/personal/dist'),
  friendsOrigin: '', friendsFetch: async () => { throw new Error('Friends network disabled in synthetic acceptance'); },
  discoverLocalAgents: async () => ({ agents: [] }), codexCommand: '/missing-control-testids-cli', assistantManager: false, autoGroupNetwork: false });
await server.listen();
const base = `http://127.0.0.1:${server.address().port}`;
await fetch(base + '/api/workspace/onboarding', { method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ action: 'complete', name: '契约验收', clientId: 'control-testids' }) });
server.store.put('connection', { id: 'synthetic_custom', type: 'mcp', name: '合成连接', url: 'http://127.0.0.1:1/mcp' });
const browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
const errors = [];
page.on('pageerror', error => errors.push(error.message));
try {
  await page.goto(base);
  await expect(page.getByTestId('im-app')).toBeVisible();

  await page.getByTestId('im-nav-more').click();
  await page.getByTestId('im-more-discover').click();
  for (const id of ['catalog.image', 'catalog.web', 'catalog.flights']) {
    const shortcut = page.getByTestId('discovery-shortcut-' + id);
    await expect(shortcut).toBeVisible();
    const query = (await shortcut.innerText()).trim();
    expect(query).not.toBe('');
    await shortcut.focus();
    await expect(shortcut).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('discovery-search')).toHaveValue(query);
    await page.getByTestId('discovery-search').fill('');
  }

  await page.getByTestId('im-settings').click();
  await page.getByTestId('personal-tab-connections').click();
  const details = page.getByTestId('personal-connection-details-synthetic_custom');
  await expect(details).toBeVisible();
  const expanded = () => details.evaluate(summary => summary.parentElement.open);
  await expect.poll(expanded).toBe(false);
  await details.focus();
  await expect(details).toBeFocused();
  await page.keyboard.press('Space');
  await expect.poll(expanded).toBe(true);
  await page.screenshot({ path: join(output, 'connection-details.png') });

  await details.click();
  await expect.poll(expanded).toBe(false);
  expect(errors).toEqual([]);
  console.log('PASS every reachable control in this check carries a data-testid: ' + output);
} finally {
  await browser.close();
  await server.close();
}
