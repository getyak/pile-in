// The label retry reports progress for exactly as long as its read runs: no
// fixed timer, no second read while the first one is open, and no lost focus.
import { createRequire } from 'node:module';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createPersonalServer } from '../apps/personal/server/index.mjs';

const { chromium, expect } = createRequire(new URL('../apps/desktop/package.json', import.meta.url))('@playwright/test');
const root = resolve(process.env.AGENTROOM_EVIDENCE_DIR || 'output/playwright/contact-label-retry');
await mkdir(root, { recursive: true });
const output = await mkdtemp(join(root, 'run-'));
const server = await createPersonalServer({ dataDir: join(output, 'data'), port: 0, staticDir: resolve(process.env.AGENTROOM_PERSONAL_STATIC_DIR || 'apps/personal/dist'),
  friendsOrigin: '', friendsFetch: async () => { throw new Error('Friends network disabled in synthetic acceptance'); },
  discoverLocalAgents: async () => ({ agents: [] }), codexCommand: '/missing-contact-label-retry-cli', assistantManager: false, autoGroupNetwork: false });
await server.listen();
const base = `http://127.0.0.1:${server.address().port}`;
await fetch(base + '/api/workspace/onboarding', { method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ action: 'complete', name: '标签重试验收', clientId: 'contact-label-retry' }) });
const browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
const errors = [];
page.on('pageerror', error => errors.push(error.message));

// Holding the response keeps the read open, so initial loading cannot satisfy
// the progress check. The clock is installed for the same reason as in
// dev/friends-retry-acceptance.mjs: a fixed timer that clears the busy state
// early must be caught deterministically, without waiting in real time.
let reads = 0;
let hold = false;
let outcome = 'fail';
let release;
let nextRead;
const followUp = Promise.withResolvers();
const stale = Promise.withResolvers();
const held = new Promise(resolve => { release = resolve; });
await page.route(url => new URL(url).pathname === '/api/contact-labels', async route => {
  if (route.request().method() === 'POST') {
    expect(route.request().postDataJSON()).toEqual({ action: 'rename', labelId: 'label-1', name: '改名' });
    return route.fulfill({ json: { revision: 2, labels: [{ id: 'label-1', name: '改名' }], assignments: {} } });
  }
  reads++;
  const gate = nextRead;
  nextRead = undefined;
  if (hold) {
    await held;
    return route.fulfill({ json: { revision: 1, labels: [], assignments: {} } });
  }
  if (gate) await gate.promise;
  return route.fulfill(outcome === 'ok'
    ? { status: 200, contentType: 'application/json', body: JSON.stringify({ revision: 1, labels: [{ id: 'label-1', name: '同事' }], assignments: {} }) }
    : { status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'labels_unavailable', message: '验收：标签读取失败' } }) });
});

try {
  await page.goto(base);
  await expect(page.getByTestId('im-app')).toBeVisible();
  await page.getByTestId('im-nav-contacts').click();
  await page.getByTestId('contact-label-filter-toggle').click();
  const retry = page.getByTestId('contact-label-retry');
  await expect(retry).toBeVisible();
  await expect(retry).not.toHaveAttribute('aria-busy', 'true');
  await expect(retry).not.toHaveAttribute('aria-disabled', 'true');
  const before = reads;

  await page.clock.install();
  hold = true;
  await retry.click();
  await expect.poll(() => reads).toBe(before + 1);
  const during = reads;
  await expect(retry).toHaveAttribute('aria-busy', 'true');
  await expect(retry).toHaveAttribute('aria-disabled', 'true');
  await page.screenshot({ path: join(output, 'retry-pending.png') });

  // A fixed timer would report the retry as finished while the read is still
  // open, so advance past a plausible one and require the progress to still be there.
  await page.clock.fastForward(900);
  await expect(retry).toHaveAttribute('aria-busy', 'true');
  await expect(retry).toHaveAttribute('aria-disabled', 'true');

  // A second activation while the first read is open must not open another.
  await retry.click({ force: true });
  await retry.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  expect(reads).toBe(during);

  await page.getByTestId('im-nav-chats').click();
  await page.getByTestId('im-nav-contacts').click();
  await page.getByTestId('contact-label-filter-toggle').click();
  await expect(retry).toHaveAttribute('aria-busy', 'true');
  await retry.focus();
  // A change during an older read needs exactly one fresh read, not one per event.
  await page.evaluate(() => {
    window.dispatchEvent(new Event('focus'));
    window.dispatchEvent(new Event('online'));
  });
  expect(reads).toBe(during);

  // This older success cannot dismiss the focused notice while its follow-up is open.
  nextRead = followUp;
  hold = false;
  release();
  await page.clock.resume();
  await expect.poll(() => reads).toBe(during + 1);
  await expect(retry).toBeFocused();
  await expect(retry).toHaveAttribute('aria-busy', 'true');
  followUp.resolve();
  await expect(retry).not.toHaveAttribute('aria-busy', 'true');
  await expect(retry).not.toHaveAttribute('aria-disabled', 'true');
  // The read failed again, so the notice stays and the keyboard user keeps their place.
  await expect(retry).toBeVisible();
  await expect(retry).toBeFocused();
  expect(reads).toBe(during + 1);

  outcome = 'ok';
  const afterFailure = reads;
  await retry.click();
  await expect.poll(() => reads).toBe(afterFailure + 1);
  await expect(retry).toHaveCount(0);
  await expect(page.getByTestId('contact-label-manage')).toBeVisible();
  await page.screenshot({ path: join(output, 'retry-recovered.png') });

  // A successful write supersedes a late failure from the preceding focus read.
  nextRead = stale;
  outcome = 'fail';
  const beforeWrite = reads;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect.poll(() => reads).toBe(beforeWrite + 1);
  await page.getByTestId('contact-label-manage').click();
  await page.getByTestId('contact-label-rename-label-1').click();
  await page.getByTestId('contact-label-new-name').fill('改名');
  await page.getByTestId('contact-label-save-name').click();
  await expect(page.getByTestId('contact-label-new-name')).toHaveCount(0);
  const failed = page.waitForResponse(response => response.url() === base + '/api/contact-labels' && response.status() === 500);
  stale.resolve();
  await (await failed).finished();
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  expect(await retry.count()).toBe(0);
  expect(errors).toEqual([]);
  console.log('PASS contact label retry progress follows the read: ' + output);
} finally {
  release();
  followUp.resolve();
  stale.resolve();
  await browser.close();
  await server.close();
}
