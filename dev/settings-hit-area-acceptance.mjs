// Measure preference targets through their labels, as the button audit does.
// A native checkbox keeps its smaller visible glyph inside the full target.
import { createRequire } from 'node:module';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createPersonalServer } from '../apps/personal/server/index.mjs';

const { chromium, expect } = createRequire(new URL('../apps/desktop/package.json', import.meta.url))('@playwright/test');
const root = resolve(process.env.AGENTROOM_EVIDENCE_DIR || 'output/playwright/settings-hit-area');
await mkdir(root, { recursive: true });
const output = await mkdtemp(join(root, 'run-'));

const server = await createPersonalServer({ dataDir: join(output, 'data'), port: 0, staticDir: resolve(process.env.AGENTROOM_PERSONAL_STATIC_DIR || 'apps/personal/dist'),
  friendsOrigin: '', friendsFetch: async () => { throw new Error('Friends network disabled in synthetic acceptance'); },
  integrationFetch: async () => { throw new Error('Integration network disabled in synthetic acceptance'); },
  discoverLocalAgents: async () => ({ agents: [] }), codexCommand: '/missing-settings-hit-area-cli', assistantManager: false, autoGroupNetwork: false,
  mobileCompanion: null, playNetwork: { spawn: () => { throw new Error('Tunnels disabled in synthetic acceptance'); } } });
await server.listen();
const base = 'http://127.0.0.1:' + server.address().port;
await fetch(base + '/api/workspace/onboarding', { method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ action: 'complete', name: '命中面积', clientId: 'settings-hit-area' }) });
server.store.put('setting', { id: 'workspace-onboarding', completed: true });
server.store.put('contact', { id: 'self', kind: 'human', name: '命中面积', handle: 'self', color: 'teal', version: 1, availability: 'self', added: true, discovered: false, description: '', instructions: '' });

const browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
const errors = [];
page.on('pageerror', error => errors.push(error.message));

const measure = testid => page.getByTestId(testid).evaluate(element => {
  const label = element.closest('label') || element;
  const shortest = node => { const rect = node.getBoundingClientRect(); return Math.round(Math.min(rect.width, rect.height) * 10) / 10; };
  return { control: shortest(element), label: shortest(label) };
});
const expectAtLeast = async (label, testid, key, minimum) => {
  const value = (await measure(testid))[key];
  expect(value, label).toBeGreaterThanOrEqual(minimum);
  console.log('PASS ' + label + ' ' + value + 'px');
};

try {
  await page.goto(base);
  await expect(page.getByTestId('im-app')).toBeVisible();
  await page.getByTestId('im-settings').click();

  await page.getByTestId('personal-tab-language').click();
  await expect(page.getByTestId('personal-language-settings')).toBeVisible();
  await expectAtLeast('language select', 'personal-language-select', 'control', 24);
  await expectAtLeast('language select label', 'personal-language-select', 'label', 24);

  for (const [width, height] of [[1440, 900], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await page.getByTestId('personal-tab-im').click();
    await expect(page.getByTestId('im-preferences')).toBeVisible();
    await expectAtLeast('silence toggle label', 'im-allow-silence', 'label', 44);
    await expectAtLeast('silence checkbox', 'im-allow-silence', 'control', 16);
    await page.getByTestId('personal-tab-memory').click();
    await expectAtLeast('save memory', 'personal-memory-save', 'control', 44);
    await page.getByTestId('personal-tab-testing').click();
    await expectAtLeast('reopen guide', 'workspace-reopen-welcome', 'control', 44);
    await page.getByTestId('personal-tab-connections').click();
    await page.getByTestId('personal-add-mcp').click();
    const save = page.getByTestId('personal-connection-save');
    await save.scrollIntoViewIfNeeded();
    await expect(save).toBeInViewport({ ratio: 1 });
    await expectAtLeast('save MCP tool', 'personal-connection-save', 'control', 44);
    await page.screenshot({ path: join(output, 'mcp-' + width + '.png') });
    await page.getByTestId('personal-connection-cancel').click();
    await expect(save).toHaveCount(0);
  }

  expect(errors).toEqual([]);
  console.log('PASS settings hit area acceptance: ' + output);
} finally {
  await browser.close();
  await server.close();
}
