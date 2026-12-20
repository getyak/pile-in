// The retry on the official group row reports its progress and its failure. The row
// only appears when the community room is not joined yet, so the press has to read the
// Friends account and the room status before it can say anything new; a browser bridge
// stands in for Electron IPC and answers both, and no model or network runs.
import { createRequire } from 'node:module';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createPersonalServer } from '../apps/personal/server/index.mjs';

const { chromium, expect } = createRequire(new URL('../apps/desktop/package.json', import.meta.url))('@playwright/test');
const root = resolve(process.env.AGENTROOM_EVIDENCE_DIR || 'output/playwright/group-connection-retry');
await mkdir(root, { recursive: true });
const output = await mkdtemp(join(root, 'run-'));

const server = await createPersonalServer({ dataDir: join(output, 'data'), port: 0,
  staticDir: resolve(process.env.AGENTROOM_PERSONAL_STATIC_DIR || 'apps/personal/dist'),
  friendsOrigin: '', friendsFetch: async () => { throw new Error('Friends network disabled in synthetic acceptance'); },
  integrationFetch: async () => { throw new Error('Integration network disabled in synthetic acceptance'); },
  discoverLocalAgents: async () => ({ agents: [] }), codexCommand: '/missing-group-retry-cli', assistantManager: false, autoGroupNetwork: false,
  mobileCompanion: null, playNetwork: { spawn: () => { throw new Error('Tunnels disabled in synthetic acceptance'); } } });
await server.listen();
const base = 'http://127.0.0.1:' + server.address().port;

const browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
const errors = [];
page.on('pageerror', error => errors.push(error.message));

try {
  await page.addInitScript(() => {
    // The room status is polled every ten seconds while the window is visible. A hidden
    // document keeps that timer out of the counts this acceptance reads.
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    const fixture = window.groupRetryFixture = { statusCalls: 0, armed: false, hold: null, release: null, fail: false };
    const account = { mxid: '@owner:example.test', deviceId: 'DEVICE1', managed: false, homeserver: 'https://example.test', displayName: '小雨', identityReady: true };
    const snapshot = { state: 'ready', account, rooms: [], notice: '' };
    const friends = { enabled: true, relationships: [], origin: 'https://app.pilein.im', profile: { code: 'owner', name: '小雨' },
      auth: { signedIn: true }, communityRoomId: '!community:example.test', communityUserId: '@owner:example.test' };
    window.agentStudioPersonal = {
      platform: 'darwin', version: 'fixture',
      matrix: async command => {
        if (command.action === 'status') {
          fixture.statusCalls += 1;
          if (fixture.armed && fixture.hold) await fixture.hold;
          if (fixture.fail) throw new Error('the room status is unavailable');
        }
        return snapshot;
      },
      request: async ({ path }) => {
        if (path === '/api/friends') return { status: 200, body: friends };
        if (path.startsWith('/api/bootstrap')) return { status: 200, body: { threads: [], connections: [], memories: [], settings: { defaultMode: 'local' }, workspace: { onboardingCompleted: true } } };
        if (path === '/api/contacts') return { status: 200, body: { contacts: [] } };
        if (path === '/api/approvals') return { status: 200, body: { approvals: [] } };
        if (path === '/api/agent-work') return { status: 200, body: { tasks: [], seen: [] } };
        if (path === '/api/contact-labels') return { status: 200, body: { revision: 0, labels: [], assignments: {} } };
        return { status: 200, body: { enabled: false, relationships: [] } };
      },
      onCommand: () => () => {},
      onChanged: () => () => {},
      onMatrixChanged: () => () => {},
    };
  });

  await page.goto(base);
  await expect(page.getByTestId('im-app')).toBeVisible();
  await page.getByTestId('im-community').click();
  const row = page.getByTestId('im-group-connection');
  const retry = page.getByTestId('im-group-retry');
  await expect(row).toBeVisible();
  await expect(row).toHaveAttribute('data-state', 'idle');
  const idleText = (await row.innerText()).trim();
  expect(await retry.getAttribute('aria-busy')).toBeNull();

  // Hold the room status so the press can be observed while it runs. The mount read is
  // already counted, so this press is the one call above the baseline.
  const baseline = await page.evaluate(() => window.groupRetryFixture.statusCalls);
  await page.evaluate(() => {
    const fixture = window.groupRetryFixture;
    fixture.armed = true;
    fixture.hold = new Promise(release => { fixture.release = release; });
  });
  await retry.click();
  await expect(row).toHaveAttribute('data-state', 'busy');
  await expect(retry).toHaveAttribute('aria-busy', 'true');
  await expect(row.locator('.working')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.groupRetryFixture.statusCalls)).toBe(baseline + 1);

  // A second press while the first one runs starts nothing new. The button only declares
  // itself unavailable, so the press is forced past the actionability check a pointer
  // user would still be able to make.
  await retry.click({ force: true });
  await expect(row).toHaveAttribute('data-state', 'busy');
  await page.evaluate(() => { window.groupRetryFixture.release(); });
  await expect(row).not.toHaveAttribute('data-state', 'busy', { timeout: 5000 });
  expect(await page.evaluate(() => window.groupRetryFixture.statusCalls), 'a second press started a second request').toBe(baseline + 1);
  expect(await retry.getAttribute('aria-busy')).toBeNull();
  await expect(row).toHaveAttribute('data-state', 'idle', { timeout: 5000 });

  // A failure is reported in the row instead of disappearing.
  await page.evaluate(() => {
    const fixture = window.groupRetryFixture;
    fixture.hold = null;
    fixture.fail = true;
  });
  await retry.click();
  await expect(row).toHaveAttribute('data-state', 'failed');
  await expect(retry).not.toHaveAttribute('aria-busy', 'true');
  const failedText = (await row.innerText()).trim();
  expect(failedText, 'the row still reads as if nothing happened').not.toBe(idleText);

  expect(errors).toEqual([]);
  console.log('PASS group connection retry reports progress, ignores a second press and shows a failure: ' + output);
} finally {
  await browser.close();
  await server.close();
}
