// Exercise the personal renderer against a loopback workspace and a controllable Electron bridge.
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createPersonalServer } from '../apps/personal/server/index.mjs';

const { chromium, expect } = createRequire(new URL('../apps/desktop/package.json', import.meta.url))('@playwright/test');
async function checkRecoveryAction(control) {
  await expect(control).toBeInViewport({ ratio: 1 });
  const box = await control.boundingBox();
  expect(Math.min(box.width, box.height), control.toString()).toBeGreaterThanOrEqual(44);
  expect(await control.evaluate(element => {
    const box = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
  }), control.toString()).toBe(true);
}

const root = resolve(process.env.AGENTROOM_EVIDENCE_DIR || 'output/playwright/workspace-feedback');
await mkdir(root, { recursive: true });
const output = await mkdtemp(join(root, 'feedback-'));
const dataDir = await mkdtemp(join(tmpdir(), 'pile-in-feedback-'));
let browser, server;
try {
  server = await createPersonalServer({ dataDir, port: 0, assistantManager: false, autoGroupNetwork: false,
    staticDir: resolve(process.env.AGENTROOM_PERSONAL_STATIC_DIR || 'apps/personal/dist'),
    discoverLocalAgents: async () => ({ agents: [] }), friendsOrigin: '' });
  const base = 'http://127.0.0.1:' + (await server.listen()).port;
  const onboard = await fetch(base + '/api/workspace/onboarding', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'complete', name: 'Demo', clientId: 'workspace-feedback' }) });
  expect(onboard.ok).toBe(true);
  browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
  const page = await browser.newPage({ viewport: { width: 1200, height: 780 }, colorScheme: 'light' });
  const by = id => page.getByTestId(id);
  const capture = name => page.screenshot({ path: join(output, name + '.png') });
  const errors = [];
  page.on('pageerror', error => errors.push(error.name));
  page.on('console', msg => { if (['error', 'warning'].includes(msg.type())) errors.push(msg.type()); });
  await page.addInitScript(() => {
    localStorage.setItem('pile-in.locale', 'en');
    const fixture = window.fixture = { account: false, disconnected: false, restarts: 0 };
    window.agentStudioPersonal = {
      platform: 'darwin', onChanged: () => () => {}, onCommand: () => () => {},
      restart: async () => {
        fixture.restarts++;
        if (fixture.hold) await new Promise(resolve => { fixture.release = resolve; });
        if (fixture.recover) { fixture.disconnected = false; fixture.account = true; return; }
        throw new Error("Error invoking remote method 'agentstudio:personal:restart': Error: System credential encryption is unavailable; no sign-in was started. Restore it and try again.");
      },
      request: async ({ path, method, body }) => {
        if (path === '/api/bootstrap?discover=0' || path === '/api/health') {
          if (fixture.ipcFailure) throw new Error('Error invoking remote method: private diagnostic');
          if (fixture.hint) return { status: 503, body: { error: { code: 'personal_runtime_unavailable', hint: fixture.hint } } };
          if (fixture.block && path.startsWith('/api/bootstrap')) {
            fixture.reads++;
            await new Promise(resolve => fixture.pending.push(resolve));
          }
        }
        if (fixture.failRefresh && path === '/api/integrations/refresh') throw new TypeError('Failed to fetch');
        if (fixture.disconnected && path === '/api/local-first/ui' && !fixture.failLocal) return { status: 200, body: {} };
        if (fixture.disconnected) return { status: 503, body: { error: { code: 'native_restore_failed', hint: 'credentials_unavailable' } } };
        if (fixture.threadError && path.startsWith('/api/threads/')) return { status: 403, body: { error: { code: 'denied', message: 'Access to this chat changed.' } } };
        if (fixture.contactError && path === '/api/contacts') return { status: 500, body: { error: { code: 'contacts_failed', message: fixture.contactError } } };
        if (path === '/api/friends' && !fixture.account) return { status: 502, body: { error: { code: 'friends_service_unavailable' } } };
        const response = await fetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
        const result = response.status === 204 ? null : await response.json();
        if (path.startsWith('/api/bootstrap')) result.friendsAccountReady = true;
        return { status: response.status, body: result };
      },
    };
  });
  await page.clock.install();
  await page.goto(base);
  expect(new URL(page.url()).origin).toBe(base);
  await expect(page).toHaveTitle(/Pile In/);
  await expect(by('im-welcome-start')).toBeVisible();
  await expect(by('im-account-retry')).toBeVisible();
  const sync = await by('im-account-sync').boundingBox();
  const retry = await by('im-account-retry').boundingBox();
  expect(sync.y + sync.height).toBeLessThanOrEqual((await by('im-list-scroll').boundingBox()).y);
  expect(retry.x + retry.width).toBeLessThanOrEqual(sync.x + sync.width);
  await checkRecoveryAction(by('im-account-retry'));
  await capture('01-account');
  const before = await by('im-main').boundingBox();
  await page.evaluate(() => { window.fixture.disconnected = true; window.dispatchEvent(new Event('focus')); });
  const reconnect = by('im-reconnect');
  await expect(reconnect).toBeVisible();
  await checkRecoveryAction(reconnect);
  await reconnect.click();
  await expect.poll(() => page.evaluate(() => window.fixture.restarts)).toBe(1);
  await expect(reconnect).toBeEnabled();
  await capture('02-reconnect');
  expect(await by('im-main').boundingBox()).toEqual(before);
  const status = await by('im-notices').boundingBox();
  expect(status.y + status.height).toBeLessThanOrEqual(before.y);
  expect(await by('im-window-drag').evaluate(drag => {
    const box = drag.getBoundingClientRect();
    return [box.left + 100, box.right - 100].every(x => document.elementFromPoint(x, box.y + box.height / 2) === drag);
  })).toBe(true);
  await expect(by('im-error')).toHaveCount(0);
  await expect(by('im-account-sync')).toHaveCount(0);
  await expect(by('im-connection-warning')).toContainText(/keychain/i);
  await expect(by('im-app')).not.toContainText(/invoking remote method|agentstudio:personal/);
  await page.setViewportSize({ width: 760, height: 600 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.evaluate(() => { window.fixture.hold = true; });
  await checkRecoveryAction(reconnect);
  await reconnect.click();
  await expect(reconnect).toHaveAttribute('aria-busy', 'true');
  await expect(reconnect).toHaveAttribute('aria-disabled', 'true');
  await reconnect.press('Enter');
  await reconnect.click({ force: true });
  expect(await page.evaluate(() => window.fixture.restarts)).toBe(2);
  await expect(reconnect).toBeInViewport();
  await capture('03-reconnecting');
  await page.evaluate(() => { window.fixture.recover = true; window.fixture.hold = false; window.fixture.release(); });
  await expect(by('im-notices')).toHaveCount(0);
  await expect(by('im-account-sync')).toHaveCount(0);
  await page.setViewportSize({ width: 900, height: 650 });
  await by('im-new').click();
  await by('im-new-notes').click();
  const draft = by('im-message-input');
  await draft.fill('Keep this draft');
  const composer = await draft.boundingBox();
  const focus = () => page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.evaluate(() => { window.fixture.contactError = 'Some contacts are unavailable. ' + 'x'.repeat(320); });
  await focus();
  await expect(by('im-error')).toContainText('Some contacts');
  const more = by('im-notice-more');
  await checkRecoveryAction(more);
  await more.click();
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  await expect(by('im-dismiss-error')).toBeInViewport();
  expect(await by('im-error').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await more.press('Escape');
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  expect(await draft.boundingBox()).toEqual(composer);
  await page.evaluate(() => { window.fixture.contactError = ''; });
  await focus();
  await expect(by('im-error')).toHaveCount(0);
  await page.evaluate(() => { window.fixture.disconnected = true; });
  await focus();
  await expect(reconnect).toBeVisible();
  await expect(draft).toHaveValue('Keep this draft');
  expect(await draft.boundingBox()).toEqual(composer);
  await capture('04-draft');
  await reconnect.click();
  await expect(by('im-notices')).toHaveCount(0);
  await expect(draft).toHaveValue('Keep this draft');
  await capture('05-recovered');
  // A denied bridge cannot repair itself by forcing a healthy utility to stop.
  const beforeBridgeFailure = await page.evaluate(() => { window.fixture.ipcFailure = true; return window.fixture.restarts; });
  await focus();
  await expect(reconnect).toBeVisible();
  await reconnect.click();
  await expect(reconnect).toBeEnabled();
  await capture('05a-bridge');
  await expect(by('im-connection-warning')).toContainText('desktop app');
  await expect(by('im-app')).not.toContainText(/private diagnostic|Still offline/);
  expect(await page.evaluate(() => window.fixture.restarts)).toBe(beforeBridgeFailure);
  await page.evaluate(() => { window.fixture.ipcFailure = false; window.fixture.hint = 'workspace_timeout'; });
  await focus();
  await expect(by('im-connection-warning')).toContainText('timed out');
  await reconnect.click();
  await expect(by('im-connection-warning')).toContainText('Quit and reopen');
  await capture('05b-timeout');
  await page.evaluate(() => { Object.assign(window.fixture, { hint: '', block: true, reads: 0, pending: [] }); });
  await reconnect.click();
  await expect.poll(() => page.evaluate(() => window.fixture.reads)).toBe(1);
  // Several invalidations must neither supersede recovery nor drop the trailing read.
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.clock.runFor(100);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.clock.runFor(100);
  expect(await page.evaluate(() => window.fixture.reads)).toBe(1);
  await page.evaluate(() => window.fixture.pending.shift()());
  await expect.poll(() => page.evaluate(() => window.fixture.reads)).toBe(2);
  await expect(reconnect).toHaveCount(0);
  expect(await page.evaluate(() => window.fixture.restarts)).toBe(beforeBridgeFailure);
  await expect(draft).toHaveValue('Keep this draft');
  await page.evaluate(() => { window.fixture.block = false; window.fixture.pending.shift()(); });
  await capture('05c-recovered');
  // Losing the workspace during a separate action must not overwrite its result.
  await page.evaluate(() => { window.fixture.threadError = true; });
  await by(/^im-chat-thr_/).first().click();
  await expect(by('im-error')).toContainText('Access to this chat changed.');
  await page.evaluate(() => { window.fixture.failRefresh = true; });
  await checkRecoveryAction(by('im-refresh'));
  await by('im-refresh').click();
  await expect(by('im-refresh-status')).toContainText('Could not refresh');
  const refreshStatus = await by('im-refresh-status').boundingBox();
  expect(refreshStatus.x + refreshStatus.width).toBeLessThanOrEqual((await by('im-main').boundingBox()).x);
  await expect(by('im-error')).toContainText('Access to this chat changed.');
  await expect(reconnect).toHaveCount(0);
  await page.evaluate(() => { window.fixture.disconnected = true; });
  await focus();
  await expect(more).toBeVisible();
  await more.click();
  await expect(reconnect).toBeVisible();
  await expect(by('im-error')).toContainText('Access to this chat changed.');
  await capture('06-combined');
  await checkRecoveryAction(by('im-dismiss-error'));
  await expect(by('im-dismiss-error')).toHaveAccessibleDescription('Access to this chat changed.');
  await by('im-dismiss-error').press('Enter');
  await expect(by('im-error')).toHaveCount(0);
  await expect(more).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(more).toHaveCount(0);
  await expect(reconnect).toBeFocused();
  await expect(reconnect).toBeVisible();

  await page.evaluate(() => { window.fixture.failLocal = true; window.fixture.threadError = false; });
  await by('im-new').click();
  await by('im-new-notes').click();
  const warning = by('im-local-save-warning');
  await expect(warning).toContainText('Unsaved changes');
  await expect(reconnect).toBeInViewport();
  await by(/^im-chat-thr_/).first().click();
  await expect(warning).toBeVisible();
  await expect(reconnect).toBeInViewport();
  await capture('07-unsaved');
  await checkRecoveryAction(by('im-dismiss-local-warning'));
  await expect(by('im-dismiss-local-warning')).toHaveAccessibleDescription(/Unsaved changes/);
  await checkRecoveryAction(reconnect);
  await checkRecoveryAction(more);
  // The minimum desktop window at 200% zoom has a much narrower title bar.
  await page.setViewportSize({ width: 380, height: 260 });
  await capture('07-zoomed');
  const zoomedBar = await by('im-notices').boundingBox();
  expect(zoomedBar.x).toBeGreaterThanOrEqual(50);
  expect(zoomedBar.x + zoomedBar.width).toBeLessThanOrEqual(380);
  expect((await by('im-local-save-warning-text').boundingBox()).width).toBeGreaterThan(48);
  let right = zoomedBar.x;
  for (const button of [reconnect, by('im-dismiss-local-warning'), more]) {
    await checkRecoveryAction(button);
    const rect = await button.boundingBox();
    expect(rect.x).toBeGreaterThanOrEqual(right);
    right = rect.x + rect.width;
  }
  expect(right).toBeLessThanOrEqual(zoomedBar.x + zoomedBar.width);
  await more.click();
  await expect(by('im-connection-warning')).toBeVisible();
  await capture('07-zoomed-open');
  expect(await by('im-notices').evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  await more.press('Escape');
  await page.setViewportSize({ width: 900, height: 650 });
  await more.click();
  await expect(by('im-connection-warning')).toBeVisible();
  await expect(by('im-error')).toHaveCount(0);
  await reconnect.click();
  await expect(reconnect).toHaveCount(0);
  // Reconnection is not a receipt for the failed local write.
  await expect(warning).toBeVisible();
  await by('im-dismiss-local-warning').click();
  await expect(by('im-notices')).toHaveCount(0);

  // The browser has no draggable title bar. Its status must also be reachable
  // with only the list visible.
  const web = await browser.newPage({ viewport: { width: 360, height: 650 }, colorScheme: 'light' });
  web.on('pageerror', error => errors.push(error.name));
  await web.route('**/api/bootstrap', route => route.abort('internetdisconnected'));
  await web.goto(base);
  const list = web.getByTestId('im-list-panel');
  await expect(list).toBeVisible();

  const webReconnect = web.getByTestId('im-reconnect');
  await expect(webReconnect).toBeInViewport();
  const webNotices = web.getByTestId('im-notices');
  expect(await webNotices.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await web.screenshot({ path: join(output, '08-web.png') });
  // A wrapped skip link used to peek into the status row on narrow phones.
  await web.setViewportSize({ width: 320, height: 568 });
  const skip = web.getByTestId('im-skip');
  const hidden = await skip.boundingBox();
  expect(hidden.y + hidden.height).toBeLessThanOrEqual(0);
  await expect(webReconnect).toBeInViewport({ ratio: 1 });
  await checkRecoveryAction(webReconnect);
  const compactBar = await webNotices.boundingBox();
  expect(compactBar.y + compactBar.height).toBeLessThanOrEqual((await list.boundingBox()).y);
  await web.screenshot({ path: join(output, '09-compact.png') });
  await webReconnect.focus();
  await web.keyboard.press('Tab');
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport({ ratio: 1 });
  const bar = await webNotices.boundingBox();
  expect((await skip.boundingBox()).y).toBeGreaterThanOrEqual(bar.y + bar.height);
  await web.screenshot({ path: join(output, '10-skip.png') });
  await web.keyboard.press('Enter');
  await expect(list).toBeFocused();
  await webReconnect.focus();
  await expect(list).not.toHaveAttribute('tabindex', '-1');
  await web.setViewportSize({ width: 960, height: 650 });
  await expect(skip).toHaveAttribute('href', '#im-main');
  await skip.focus();
  await web.keyboard.press('Enter');
  await expect(web.getByTestId('im-main')).toBeFocused();
  await webReconnect.focus();
  await expect(web.getByTestId('im-main')).not.toHaveAttribute('tabindex', '-1');
  await web.unroute('**/api/bootstrap');
  await web.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(webNotices).toHaveCount(0);
  expect(errors).toEqual([]);
  console.log('PASS workspace feedback', output);
} finally {
  await browser?.close();
  await server?.close();
  await rm(dataDir, { recursive: true, force: true });
}
