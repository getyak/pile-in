// Request-only buttons report that they are working instead of looking dead,
// and stop reporting it once the request is done.
import { createRequire } from 'node:module';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createPersonalServer } from '../apps/personal/server/index.mjs';

const { chromium, expect } = createRequire(new URL('../apps/desktop/package.json', import.meta.url))('@playwright/test');
const root = resolve(process.env.AGENTROOM_EVIDENCE_DIR || 'output/playwright/refresh-progress');
await mkdir(root, { recursive: true });
const output = await mkdtemp(join(root, 'run-'));
const server = await createPersonalServer({ dataDir: join(output, 'data'), port: 0, staticDir: resolve(process.env.AGENTROOM_PERSONAL_STATIC_DIR || 'apps/personal/dist'),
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

// The request can finish between two polls, so watch the attribute instead of
// sampling it. Recording starts only once the test arms the watcher, so a
// control that is already busy while its panel mounts cannot pass the check,
// and the observer is released again when the check is over.
const watch = testId => page.evaluate(id => {
  const entry = (window.__busy = window.__busy || {})[id] = { armed: false, seen: false };
  const check = () => {
    if (!entry.armed) return;
    const button = document.querySelector('[data-testid="' + id + '"]');
    if (button && (button.getAttribute('aria-busy') === 'true' || button.querySelector('.working'))) entry.seen = true;
  };
  entry.observer = new MutationObserver(check);
  entry.observer.observe(document, { subtree: true, attributes: true, childList: true });
}, testId);
const arm = testId => page.evaluate(id => { window.__busy[id].armed = true; }, testId);
const sawBusy = testId => page.evaluate(id => Boolean(window.__busy?.[id]?.seen), testId);
const unwatch = testId => page.evaluate(id => { window.__busy?.[id]?.observer?.disconnect(); }, testId);

// Progress that never ends is as wrong as progress that never starts.
const progress = async (testId, label) => {
  const button = page.getByTestId(testId);
  await expect(button).toBeVisible();
  await expect(button).toBeEnabled();
  await expect(button).not.toHaveAttribute('aria-busy', 'true');
  await watch(testId);
  await arm(testId);
  await expect(button).not.toHaveAttribute('aria-busy', 'true');
  await button.click();
  await expect.poll(() => sawBusy(testId)).toBe(true);
  await expect(button).not.toHaveAttribute('aria-busy', 'true');
  await expect(button).toBeEnabled();
  await unwatch(testId);
  console.log('PASS ' + label);
};

try {
  await page.goto(base);
  await expect(page.getByTestId('im-app')).toBeVisible();
  await page.getByTestId('im-nav-plugins').click();
  await progress('im-plugins-refresh', 'integrations refresh progress');

  await page.goto(base);
  await expect(page.getByTestId('im-app')).toBeVisible();
  await page.getByTestId('im-settings').click();
  await progress('personal-mcp-access-refresh', 'MCP access refresh progress');

  expect(errors).toEqual([]);
  console.log('PASS refresh progress buttons: ' + output);
} finally {
  await browser.close();
  await server.close();
}
