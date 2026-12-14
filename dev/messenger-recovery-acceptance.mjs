// Build personal first. Only synthetic data and the loopback workspace are used.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createPersonalServer } from '../apps/personal/server/index.mjs';

const { chromium, expect } = createRequire(new URL('../apps/desktop/package.json', import.meta.url))('@playwright/test');
const dataDir = await mkdtemp(join(tmpdir(), 'pile-in-recovery-'));
let server, browser;
try {
  server = await createPersonalServer({
    dataDir, port: 0, discoverLocalAgents: async () => ({ agents: [] }), codexCommand: '/missing-synthetic',
    staticDir: resolve(process.env.AGENTSTUDIO_AGENT_PROFILE_DIST_DIR || 'apps/personal/dist'),
  });
  const address = await server.listen();
  browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
  const page = await browser.newPage({ viewport: { width: 1200, height: 780 } });
  const by = id => page.getByTestId(id);
  const errors = [];
  page.on('pageerror', error => errors.push(error.name));
  let breakPanel = false;
  // Simulate the old wire format, then a different render failure in the very same panel.
  const agents = ['custom_b', 'custom_a'].map(id => ({ id, availability: 'withdrawn', connectionId: 'con_' + id }));
  await page.route('**/api/integrations', route => route.fulfill({ json: {
    nodes: [{ id: 'node_demo', name: 'Demo', origin: 'https://example.test', agents: breakPanel ? null : agents }],
  } }));
  await page.goto(`http://127.0.0.1:${address.port}`);
  await expect(by('workspace-guide-pin')).toBeVisible({ timeout: 20000 });
  await by('im-new').click();
  await by('im-new-notes').click();
  await by('im-message-input').fill('unsent draft');
  await by('im-settings').click();
  await expect(by('personal-node-agent-remove')).toHaveCount(2);
  await expect(by('personal-node-agent-remove').first()).toHaveAccessibleName(/custom_a/);
  await by('personal-modal-close').click();

  breakPanel = true;
  await by('im-settings').click();
  await expect(by('im-preference-error')).toBeVisible();
  await expect(by('im-preference-error')).toHaveAttribute('role', 'alert');
  await expect(by('im-app')).toBeVisible();
  await by('personal-tab-about').click();
  await expect(by('im-preference-error')).toHaveCount(0);
  await by('personal-tab-connections').click();
  await expect(by('im-preference-error')).toBeVisible();
  if (process.env.AGENTROOM_EVIDENCE_DIR) await page.screenshot({ path: join(process.env.AGENTROOM_EVIDENCE_DIR, 'settings-retry.png') });
  breakPanel = false;
  await by('im-preference-error-retry').click();
  await expect(by('personal-node-agent-remove')).toHaveCount(2);
  await by('personal-modal-close').click();
  await expect(by('im-message-input')).toHaveValue('unsent draft');
  await by('im-nav-contacts').click();
  await expect(by('im-nav-contacts')).toHaveAttribute('aria-current', 'page');

  // A persistent bad cache must not force a reload loop. Inject independent, one-load
  // faults at the exact UI elements being created, without any production test hooks.
  await page.addInitScript(() => {
    localStorage.setItem('agentstudio.messenger.contacts', '{}');
    const target = sessionStorage.getItem('fail-on-mount');
    sessionStorage.removeItem('fail-on-mount');
    const original = Element.prototype.setAttribute;
    Element.prototype.setAttribute = function (name, value) {
      if (name === 'data-testid' && value === target && !sessionStorage.getItem('allow-retry')) {
        throw new Error('Synthetic render failure');
      }
      return original.call(this, name, value);
    };
  });
  const failOnMount = async testId => {
    await page.evaluate(id => {
      sessionStorage.removeItem('allow-retry');
      sessionStorage.setItem('fail-on-mount', id);
    }, testId);
    await page.reload();
  };
  await failOnMount('im-timeline');
  await expect(by('im-detail-error')).toBeVisible();
  await expect(by('im-list-panel')).toBeVisible();
  await page.evaluate(() => sessionStorage.setItem('allow-retry', '1'));
  await by('im-detail-error-retry').click();
  await expect(by('im-timeline')).toBeVisible();
  await failOnMount('im-timeline');
  await expect(by('im-detail-error')).toBeVisible();
  await by('im-nav-contacts').click();
  await expect(by('im-detail-error')).toHaveCount(0);
  await failOnMount('im-rail');
  await expect(by('im-workspace-error')).toHaveAttribute('role', 'alert');
  await by('im-workspace-error-reload').click();
  await expect(by('im-rail')).toBeVisible();
  assert.deepEqual(errors, []);
  console.log('PASS withdrawn names, panel retry, tab switching, draft, navigation and workspace reload');
} finally {
  await browser?.close();
  await server?.close();
  await rm(dataDir, { recursive: true, force: true });
}
