// The connections jump buttons always show which section they landed on.
import { createRequire } from 'node:module';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createPersonalServer } from '../apps/personal/server/index.mjs';

const { chromium, expect } = createRequire(new URL('../apps/desktop/package.json', import.meta.url))('@playwright/test');
const root = resolve(process.env.AGENTROOM_EVIDENCE_DIR || 'output/playwright/connections-jump');
await mkdir(root, { recursive: true });
const output = await mkdtemp(join(root, 'run-'));
const server = await createPersonalServer({ dataDir: join(output, 'data'), port: 0, staticDir: resolve(process.env.AGENTROOM_PERSONAL_STATIC_DIR || 'apps/personal/dist'),
  discoverLocalAgents: async () => ({ agents: [] }), codexCommand: '/missing-jump-acceptance-cli', assistantManager: false, autoGroupNetwork: false });
await server.listen();
const base = `http://127.0.0.1:${server.address().port}`;
await fetch(base + '/api/workspace/onboarding', { method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ action: 'complete', name: '跳转验收', clientId: 'connections-jump' }) });
const browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
const errors = [];
page.on('pageerror', error => errors.push(error.message));
try {
  await page.goto(base);
  await expect(page.getByTestId('im-app')).toBeVisible();
  await page.getByTestId('im-settings').click();
  await expect(page.getByTestId('personal-connections')).toBeVisible();
  const panel = page.getByTestId('personal-preference-panel');
  const scrollTop = () => panel.evaluate(element => element.scrollTop);

  // The highlight has to land on the section the button names, not merely on some section.
  const highlighted = () => page.evaluate(() => [...document.querySelectorAll('.integration-jump-target')].map(element => element.getAttribute('aria-labelledby') || element.id));
  const expectHighlight = async id => {
    await expect(page.locator('.integration-jump-target')).toHaveCount(1);
    const ids = await highlighted();
    if (ids[0] !== id) throw new Error('highlighted ' + ids[0] + ' instead of ' + id);
  };

  // The first target is already in view: the click must still be visible.
  await page.getByTestId('personal-jump-agents').click();
  await expectHighlight('connections-add-agent-title');
  await page.screenshot({ path: join(output, 'jump-agents.png') });
  await expect(page.locator('.integration-jump-target')).toHaveCount(0, { timeout: 4000 });

  // A target further down scrolls and highlights its own section.
  const before = await scrollTop();
  await page.getByTestId('personal-jump-tools').click();
  await expectHighlight('connections-tools-title');
  const after = await scrollTop();
  if (!(after > before)) throw new Error('jump to tools did not scroll: ' + before + ' -> ' + after);
  await page.screenshot({ path: join(output, 'jump-tools.png') });
  await expect(page.locator('.integration-jump-target')).toHaveCount(0, { timeout: 4000 });

  // Jumping again before the first highlight settles must leave only the new one.
  await page.getByTestId('personal-jump-agents').click();
  await page.getByTestId('personal-jump-tools').click();
  await expectHighlight('connections-tools-title');
  await expect(page.locator('.integration-jump-target')).toHaveCount(0, { timeout: 4000 });

  // Repeating the same target restarts the highlight instead of cutting it short.
  await page.getByTestId('personal-jump-tools').click();
  await page.waitForTimeout(700);
  await page.getByTestId('personal-jump-tools').click();
  await page.waitForTimeout(800);
  await expectHighlight('connections-tools-title');
  await expect(page.locator('.integration-jump-target')).toHaveCount(0, { timeout: 4000 });
  expect(errors).toEqual([]);
  console.log('PASS connections jump feedback: ' + output);
} finally {
  await browser.close();
  await server.close();
}
