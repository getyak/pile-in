// The manual refresh on the Friends profile card reports progress for exactly as long as its
// account read runs: no fixed timer, no second read while the first one is open, and the
// keyboard user keeps the focus they had when they activated it.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { openFriendsService } from '../apps/personal/server/friends-service.mjs';

const require = createRequire(new URL('../apps/desktop/package.json', import.meta.url));
const { chromium, expect } = require('@playwright/test');
const root = resolve(process.env.AGENTROOM_EVIDENCE_DIR || 'output/playwright/friends-refresh-progress');
await mkdir(root, { recursive: true });
const output = await mkdtemp(join(root, 'run-'));
const codes = new Map();
const errors = [];
const service = await openFriendsService({
  dataDir: join(output, 'data'),
  staticDir: resolve(process.env.AGENTROOM_FRIENDS_STATIC_DIR || process.env.AGENTROOM_PERSONAL_STATIC_DIR || 'apps/personal/dist'),
  sendCode: async (email, code) => { codes.set(email, code); },
});
const browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });

const actIn = async (context, action, fields = {}) => {
  const response = await context.request.post(service.origin + '/api/friends', {
    headers: { Origin: service.origin }, data: { action, ...fields },
  });
  assert.equal(response.status(), 200, action);
  return response.json();
};

let releaseRead;
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'zh-CN' });
  const email = 'friends-refresh@example.test';
  const { challengeId } = await actIn(context, 'auth-start', { email });
  const verified = await actIn(context, 'auth-verify', { challengeId, code: codes.get(email), name: '刷新验收' });
  assert.equal(verified.auth.signedIn, true);
  assert.ok(verified.socialProfile, 'the signed-in profile card must render the manual refresh');

  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));

  let reads = 0;
  let mode = 'serve';
  let gate = null;
  const hold = () => { gate = new Promise(done => { releaseRead = done; }); };
  const release = () => { const open = releaseRead; gate = null; mode = 'serve'; open?.(); };
  await page.route('**/api/friends', async route => {
    const request = route.request();
    if (request.method() !== 'GET') return route.fallback();
    reads++;
    if (mode === 'hold' && gate) await gate;
    return route.continue();
  });

  await page.goto(service.origin + '/app');
  await expect(page.getByTestId('web-workspace')).toBeVisible();
  await page.getByTestId('web-nav-contacts').click();
  const refresh = page.getByTestId('friends-refresh');
  await expect(refresh).toBeVisible();
  await expect(refresh).not.toHaveAttribute('aria-busy', 'true');
  await expect(refresh).not.toHaveAttribute('aria-disabled', 'true');

  const before = reads;
  await page.clock.install();
  mode = 'hold';
  hold();
  await refresh.click();
  await expect.poll(() => reads).toBe(before + 1);
  // The control stays mounted and visible for the whole read.
  await expect(refresh).toBeVisible();
  await expect(refresh).toHaveCount(1);
  await expect(refresh).toHaveAttribute('aria-busy', 'true');
  await expect(refresh).toHaveAttribute('aria-disabled', 'true');
  await page.screenshot({ path: join(output, 'friends-refresh-pending.png') });

  // A fixed 600 ms timer would report the refresh as finished while the read is still open.
  await page.clock.fastForward(900);
  await expect(refresh).toHaveAttribute('aria-busy', 'true');
  await expect(refresh).toHaveAttribute('aria-disabled', 'true');

  // A second activation while the first read is open must not open another account read.
  const during = reads;
  await refresh.click({ force: true });
  await refresh.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  expect(reads).toBe(during);

  release();
  await page.clock.resume();
  await expect(refresh).not.toHaveAttribute('aria-busy', 'true');
  await expect(refresh).not.toHaveAttribute('aria-disabled', 'true');
  // The control is usable again, and the keyboard user keeps their place.
  await expect(refresh).toBeVisible();
  await expect(refresh).toBeFocused();
  expect(reads).toBe(during);
  await page.screenshot({ path: join(output, 'friends-refresh-released.png') });

  const afterRelease = reads;
  await refresh.click();
  await expect.poll(() => reads).toBeGreaterThan(afterRelease);
  await expect(refresh).not.toHaveAttribute('aria-busy', 'true');
  await expect(refresh).toBeFocused();

  expect(errors).toEqual([]);
  console.log('PASS the friends refresh button follows its account read: ' + output);
} finally {
  releaseRead?.();
  await browser.close();
  await service.close?.();
}
