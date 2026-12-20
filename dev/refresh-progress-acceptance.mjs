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

// The request can finish between two polls, so watch the attribute instead of sampling it.
const watch = testId => page.evaluate(id => {
  const seen = (window.__busy = window.__busy || {});
  seen[id] = false;
  const check = () => {
    const button = document.querySelector('[data-testid="' + id + '"]');
    if (button && (button.getAttribute('aria-busy') === 'true' || button.querySelector('.working'))) seen[id] = true;
  };
  new MutationObserver(check).observe(document, { subtree: true, attributes: true, childList: true });
  check();
}, testId);
const sawBusy = testId => page.evaluate(id => Boolean(window.__busy && window.__busy[id]), testId);

try {
  await page.goto(base);
  await expect(page.getByTestId('im-app')).toBeVisible();

  await page.getByTestId('im-nav-plugins').click();
  await expect(page.getByTestId('im-plugins-refresh')).toBeVisible();
  await watch('im-plugins-refresh');
  await page.getByTestId('im-plugins-refresh').click();
  await page.waitForTimeout(1200);
  if (!(await sawBusy('im-plugins-refresh'))) throw new Error('integrations refresh never reported progress');
  console.log('PASS integrations refresh progress');

  await page.goto(base);
  await expect(page.getByTestId('im-app')).toBeVisible();
  await page.getByTestId('im-settings').click();
  await expect(page.getByTestId('personal-mcp-access-refresh')).toBeVisible();
  await watch('personal-mcp-access-refresh');
  await page.getByTestId('personal-mcp-access-refresh').click();
  await page.waitForTimeout(1200);
  if (!(await sawBusy('personal-mcp-access-refresh'))) throw new Error('MCP access refresh never reported progress');
  console.log('PASS MCP access refresh progress');

  expect(errors).toEqual([]);
  console.log('PASS refresh progress buttons: ' + output);
} finally {
  await browser.close();
  await server.close();
}
