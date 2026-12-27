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
  friendsOrigin: '', friendsFetch: async () => { throw new Error('Friends network disabled in synthetic acceptance'); },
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
  await page.clock.install({ time: new Date('2026-12-20T04:00:00Z') });
  await page.goto(base);
  await expect(page.getByTestId('im-app')).toBeVisible();
  await page.getByTestId('im-settings').click();
  await expect(page.getByTestId('personal-connections')).toBeVisible();
  const panel = page.getByTestId('personal-preference-panel');
  const scrollTop = () => panel.evaluate(element => element.scrollTop);

  const agents = page.getByTestId('personal-connections-section-add-agent');
  const tools = page.getByTestId('personal-connections-section-tools');
  await expect(agents).toHaveAttribute('aria-labelledby', 'connections-add-agent-title');
  await expect(tools).toHaveAttribute('aria-labelledby', 'connections-tools-title');
  for (const id of ['personal-node-add', 'personal-add-a2a', 'personal-own-service']) {
    const box = await page.getByTestId(id).boundingBox();
    expect(Math.min(box.width, box.height), id).toBeGreaterThanOrEqual(44);
  }
  const highlighted = /\bintegration-jump-target\b/;
  // The first target is already in view: the click must still be visible.
  await page.getByTestId('personal-jump-agents').click();
  await expect(agents).toHaveClass(highlighted);
  await page.screenshot({ path: join(output, 'jump-agents.png') });
  await page.getByTestId('personal-jump-agents').click();

  // A target further down scrolls and highlights its own section.
  const before = await scrollTop();
  await page.getByTestId('personal-jump-tools').click();
  await expect(tools).toHaveClass(highlighted);
  await expect(agents).not.toHaveClass(highlighted);
  const after = await scrollTop();
  if (!(after > before)) throw new Error('jump to tools did not scroll: ' + before + ' -> ' + after);
  await page.screenshot({ path: join(output, 'jump-tools.png') });
  await expect(tools).not.toHaveClass(highlighted);
  // A second jump resets the full interval. Advance past only the first timer.
  await page.clock.pauseAt(new Date('2026-12-20T04:01:00Z'));
  await page.getByTestId('personal-jump-tools').click();
  await page.clock.fastForward(700);
  await page.getByTestId('personal-jump-tools').click();
  await page.clock.fastForward(800);
  await expect(tools).toHaveClass(highlighted);
  await page.clock.fastForward(400);
  await expect(tools).not.toHaveClass(highlighted);
  expect(errors).toEqual([]);
  console.log('PASS connections jump feedback: ' + output);
} finally {
  await browser.close();
  await server.close();
}
