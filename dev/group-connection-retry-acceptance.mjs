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
  await page.clock.install({ time: new Date('2026-12-21T04:00:00Z') });
  await page.addInitScript(() => {
    // The room status is polled every ten seconds while the window is visible. A hidden
    // document keeps that timer out of the counts this acceptance reads.
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    const fixture = window.groupRetryFixture = { statusCalls: 0, friendsReads: 0, armed: false, hold: null, release: null, fail: false };
    const account = { mxid: '@owner:example.test', deviceId: 'DEVICE1', managed: false, homeserver: 'https://example.test', displayName: '小雨', identityReady: true };
    const params = new URL(location.href).searchParams;
    let managed = params.has('managed');
    const watchers = new Set();
    const snapshot = { state: 'ready', account, rooms: [], notice: '' };
    const friends = { enabled: true, relationships: [], origin: 'https://app.pilein.im', profile: { code: 'owner', name: '小雨' },
      auth: { signedIn: true }, communityRoomId: '!community:example.test', communityUserId: '@owner:example.test' };
    fixture.switchIdentity = () => {
      managed = false;
      friends.managedMatrix = false;
      friends.profile = { code: 'next', name: '新账号' };
      friends.communityRoomId = '!next:example.test';
      for (const listener of watchers) listener({ friendsAccountChanged: true });
    };
    friends.managedMatrix = managed;
    window.agentStudioPersonal = {
      platform: 'darwin', version: 'fixture',
      matrix: async command => {
        if (command.action === 'connect-managed') {
          fixture.attempts = (fixture.attempts ?? 0) + 1;
          if (params.has('managedOffline')) return { ...snapshot, state: 'offline' };
          if (params.has('holdManaged')) await new Promise(resolve => { fixture.releaseManaged = resolve; });
          throw new Error('synthetic managed sign-in failed');
        }
        if (command.action === 'status') {
          fixture.statusCalls += 1;
          if (fixture.armed && fixture.hold) await fixture.hold;
          if (fixture.fail) throw new Error('the room status is unavailable');
        }
        if (managed) return { state: 'signed-out', rooms: [], notice: '' };
        return fixture.offline ? { ...snapshot, state: 'offline' } : snapshot;
      },
      request: async ({ path }) => {
        if (path === '/api/friends') {
          fixture.friendsReads += 1;
          if (fixture.failFriends) return { status: 403, body: { error: { code: 'not_authorized' } } };
          const body = { ...friends };
          if (fixture.holdFriends) {
            fixture.holdFriends = false;
            await new Promise(resolve => { fixture.releaseFriends = resolve; });
          }
          return { status: 200, body };
        }
        if (path.startsWith('/api/bootstrap')) return { status: 200, body: { threads: [], connections: [], memories: [], settings: { defaultMode: 'local' }, workspace: { onboardingCompleted: true } } };
        if (path === '/api/contacts') return { status: 200, body: { contacts: [] } };
        if (path === '/api/approvals') return { status: 200, body: { approvals: [] } };
        if (path === '/api/agent-work') return { status: 200, body: { tasks: [], seen: [] } };
        if (path === '/api/contact-labels') return { status: 200, body: { revision: 0, labels: [], assignments: {} } };
        return { status: 200, body: { enabled: false, relationships: [] } };
      },
      onCommand: () => () => {},
      onChanged: listener => { watchers.add(listener); return () => watchers.delete(listener); },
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
  const friendsBaseline = await page.evaluate(() => window.groupRetryFixture.friendsReads);
  await page.evaluate(() => {
    const fixture = window.groupRetryFixture;
    fixture.armed = true;
    fixture.hold = new Promise(release => { fixture.release = release; });
  });
  await retry.click();
  await expect(row).toHaveAttribute('data-state', 'busy');
  await expect(retry).toHaveAttribute('aria-busy', 'true');
  await expect(retry).toHaveAttribute('aria-disabled', 'true');
  await expect(page.getByTestId('im-group-retry-progress')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.groupRetryFixture.statusCalls)).toBe(baseline + 1);

  // Leaving this conversation must not release the same identity's in-flight request.
  await page.getByTestId('im-nav-contacts').click();
  await expect(row).toHaveCount(0);
  await page.getByTestId('im-nav-chats').click();
  await page.getByTestId('im-community').click();
  await expect(retry).toHaveAttribute('aria-busy', 'true');
  console.log('PASS same-account retry stays busy across navigation');

  // A second press while the first one runs starts nothing new. The button only declares
  // itself unavailable, so the press is forced past the actionability check a pointer
  // user would still be able to make.
  await retry.click({ force: true });
  await expect(row).toHaveAttribute('data-state', 'busy');
  await page.evaluate(() => { window.groupRetryFixture.release(); });
  await expect(row).not.toHaveAttribute('data-state', 'busy', { timeout: 5000 });
  expect(await page.evaluate(() => window.groupRetryFixture.statusCalls), 'a second press started a second request').toBe(baseline + 1);
  expect(await page.evaluate(() => window.groupRetryFixture.friendsReads), 'a second press started a second account read').toBe(friendsBaseline + 1);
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
  // The shared pending action resets itself after a moment; a refusal must not be erased
  // by that, so it stays until the next press.
  await page.clock.fastForward(3000);
  await expect(row).toHaveAttribute('data-state', 'failed');

  // A resolved offline snapshot is still a failed connection.
  await page.evaluate(() => { const f = window.groupRetryFixture; f.fail = false; f.offline = true; });
  await retry.click();
  await expect.poll(() => page.evaluate(() => window.groupRetryFixture.statusCalls)).toBe(baseline + 3);
  await expect(row).toHaveAttribute('data-state', 'failed');
  console.log('PASS offline status is reported as failed');

  // One unavailable service must not prevent an independent read of the room.
  await page.evaluate(() => {
    const f = window.groupRetryFixture; f.offline = false; f.failFriends = true;
    f.hold = new Promise(resolve => { f.release = resolve; });
  });
  await retry.click();
  await expect.poll(() => page.evaluate(() => window.groupRetryFixture.statusCalls)).toBe(baseline + 4);
  await expect(retry).toHaveAttribute('aria-busy', 'true');
  await page.evaluate(() => { const f = window.groupRetryFixture; f.hold = null; f.release(); });
  await expect(row).toHaveAttribute('data-state', 'failed');
  console.log('PASS the Matrix read runs even when the Friends service fails');

  // An obsolete account read must not start a status request for the replacement account.
  await page.evaluate(() => { const f = window.groupRetryFixture; f.failFriends = false; f.holdFriends = true; });
  await retry.click();
  await expect.poll(() => page.evaluate(() => Boolean(window.groupRetryFixture.releaseFriends))).toBe(true);
  const beforeSwitch = await page.evaluate(() => window.groupRetryFixture.statusCalls);
  await page.evaluate(() => window.groupRetryFixture.switchIdentity());
  await expect(row).toHaveCount(0);
  await page.getByTestId('im-community').click();
  await expect(row).toHaveAttribute('data-state', 'idle');
  await page.evaluate(async () => {
    window.groupRetryFixture.releaseFriends();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  expect(await page.evaluate(() => window.groupRetryFixture.statusCalls)).toBe(beforeSwitch);
  await retry.click();
  await expect(row).toHaveAttribute('data-state', 'done');
  expect(await page.evaluate(() => window.groupRetryFixture.statusCalls)).toBe(beforeSwitch + 1);
  console.log('PASS switching account drops the old read and allows an independent retry');

  await page.goto(base + '/?managed=1');
  await page.getByTestId('im-community').click();
  await expect(row).toHaveAttribute('data-state', 'failed');
  const attempts = await page.evaluate(() => window.groupRetryFixture.attempts);
  await retry.click();
  await expect.poll(() => page.evaluate(() => window.groupRetryFixture.attempts)).toBe(attempts + 1);
  await expect(row).toHaveAttribute('data-state', 'failed');
  console.log('PASS managed failures are visible and retryable');

  await page.goto(base + '/?managed=1&managedOffline=1');
  await page.getByTestId('im-community').click();
  await expect(row).toHaveAttribute('data-state', 'failed');
  console.log('PASS a managed connection returning offline reports failure');

  await page.goto(base + '/?managed=1&holdManaged=1');
  await page.getByTestId('im-community').click();
  await expect(row).toHaveAttribute('data-state', 'connecting');
  await expect.poll(() => page.evaluate(() => Boolean(window.groupRetryFixture.releaseManaged))).toBe(true);
  await page.evaluate(() => window.groupRetryFixture.switchIdentity());
  await expect(row).toHaveCount(0);
  await page.getByTestId('im-community').click();
  await expect(row).toHaveAttribute('data-state', 'idle');
  await expect(retry).toBeEnabled();
  await page.evaluate(() => window.groupRetryFixture.releaseManaged());
  await retry.click();
  await expect(row).toHaveAttribute('data-state', 'done');
  console.log('PASS a pending managed sign-in cannot block or update the next identity');

  expect(errors).toEqual([]);
  console.log('PASS group connection retry reports progress, ignores a second press and shows a failure: ' + output);
} finally {
  await browser.close();
  await server.close();
}
