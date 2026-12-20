// The web retry and the agent catalogue refresh report progress for exactly as long as
// their read runs: no fixed timer, no second read while the first one is open, and the
// keyboard user keeps a place to stand when the control leaves.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { openFriendsService } from '../apps/personal/server/friends-service.mjs';

const require = createRequire(new URL('../apps/desktop/package.json', import.meta.url));
const { chromium, expect } = require('@playwright/test');
const root = resolve(process.env.AGENTROOM_EVIDENCE_DIR || 'output/playwright/web-retry-progress');
await mkdir(root, { recursive: true });
const output = await mkdtemp(join(root, 'run-'));
const codes = new Map();
const service = await openFriendsService({
  dataDir: join(output, 'data'),
  staticDir: resolve(process.env.AGENTROOM_FRIENDS_STATIC_DIR || process.env.AGENTROOM_PERSONAL_STATIC_DIR || 'apps/personal/dist'),
  sendCode: async (email, code) => { codes.set(email, code); },
});
const browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'zh-CN' });
const errors = [];

async function call(action, fields = {}) {
  const response = await context.request.post(service.origin + '/api/friends', {
    headers: { Origin: service.origin }, data: { action, ...fields },
  });
  assert.equal(response.status(), 200, action);
  return response.json();
}

let page;
let releaseCatalog;
let releaseCard;
let releaseRunner;
try {
  const email = 'web-retry@example.test';
  const { challengeId } = await call('auth-start', { email });
  const signed = await call('auth-verify', { challengeId, code: codes.get(email), name: '网页重试验收' });
  assert.equal(signed.auth.signedIn, true);

  page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));

  // Holding the response keeps the read open, and the clock makes a fixed timer
  // deterministic instead of a real-time wait.
  let catalogReads = 0;
  let catalogHold = false;
  const catalogHeld = new Promise(done => { releaseCatalog = done; });
  await page.route('**/api/web-agents', async route => {
    const body = route.request().postDataJSON?.() ?? {};
    if (body.action !== 'list') return route.fallback();
    catalogReads++;
    if (catalogHold) await catalogHeld;
    return route.continue();
  });

  let cardReads = 0;
  let cardHold = false;
  let cardMode = 'fail';
  let cardHeld = new Promise(done => { releaseCard = done; });
  await page.route('**/api/friends', async route => {
    const request = route.request();
    if (request.method() !== 'POST') return route.fallback();
    const body = request.postDataJSON?.() ?? {};
    if (body.action !== 'card-received' || body.scope !== 'pending') return route.fallback();
    cardReads++;
    if (cardHold) await cardHeld;
    if (cardMode === 'ok') return route.fulfill({ json: { revision: 2, invitations: [] } });
    return route.fulfill({ status: 500, contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'friends_http_error', message: '验收：邀请读取失败' } }) });
  });

  // The catalogue refresh.
  const waitForList = () => page.waitForResponse(response => response.url() === service.origin + '/api/web-agents' &&
    response.request().method() === 'POST' && response.request().postDataJSON().action === 'list' && response.ok());
  const initialList = waitForList();
  await page.goto(service.origin + '/app?view=agents');
  await (await initialList).finished();
  const refresh = page.getByTestId('web-agent-catalog-refresh');
  await expect(refresh).toBeVisible();
  await expect(refresh).not.toHaveAttribute('aria-busy', 'true');
  const catalogBefore = catalogReads;
  await page.clock.install();
  catalogHold = true;
  await refresh.click();
  await expect.poll(() => catalogReads).toBe(catalogBefore + 1);
  await expect(refresh).toHaveAttribute('aria-busy', 'true');
  await expect(refresh).toHaveAttribute('aria-disabled', 'true');
  await page.clock.fastForward(3000);
  await expect(refresh).toHaveAttribute('aria-busy', 'true');
  await refresh.click({ force: true });
  await refresh.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  expect(catalogReads).toBe(catalogBefore + 1);
  catalogHold = false;
  releaseCatalog();
  await page.clock.resume();
  await expect(refresh).not.toHaveAttribute('aria-busy', 'true');
  await expect(refresh).not.toHaveAttribute('aria-disabled', 'true');
  await expect(refresh).toBeFocused();
  expect(catalogReads).toBe(catalogBefore + 1);
  await page.screenshot({ path: join(output, 'catalog-refreshed.png') });
  console.log('PASS the catalogue refresh follows its read');

  // Chat retries also refresh the paired runners. Let the remote list finish first.
  let runnerReads = 0;
  const runnerHeld = new Promise(done => { releaseRunner = done; });
  await page.route('**/api/agent-runner', async route => {
    const request = route.request();
    if (request.method() !== 'POST' || request.postDataJSON().action !== 'state') return route.fallback();
    runnerReads++;
    if (runnerReads === 1) return route.fulfill({ status: 500, json: { error: { code: 'unavailable' } } });
    await runnerHeld;
    return route.fulfill({ json: { runners: [] } });
  });
  const chatList = waitForList();
  await page.getByTestId('web-nav-chats').click();
  await (await chatList).finished();
  const inboxRetry = page.getByTestId('web-inbox-catalog-retry');
  await expect(inboxRetry).toBeVisible();
  const refreshedList = waitForList();
  await inboxRetry.click();
  await expect.poll(() => runnerReads).toBe(2);
  await (await refreshedList).finished();
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  await expect(inboxRetry).toHaveAttribute('aria-busy', 'true');
  await expect(inboxRetry).toHaveAttribute('aria-disabled', 'true');
  await inboxRetry.focus();
  await page.keyboard.press('Enter');
  releaseRunner();
  await expect(inboxRetry).toHaveCount(0);
  expect(runnerReads).toBe(2);
  console.log('PASS inbox retry waits for the slower paired runner list');

  // The invitation retry.
  await page.goto(service.origin + '/app?view=requests');
  const retry = page.getByTestId('received-agent-retry');
  await expect(retry).toBeVisible();
  await expect(retry).not.toHaveAttribute('aria-busy', 'true');
  const cardBefore = cardReads;
  await page.clock.install();
  cardMode = 'ok';
  cardHold = true;
  await retry.click();
  await expect.poll(() => cardReads).toBe(cardBefore + 1);
  await expect(retry).toHaveAttribute('aria-busy', 'true');
  await expect(retry).toHaveAttribute('aria-disabled', 'true');
  await page.clock.fastForward(3000);
  await expect(retry).toHaveAttribute('aria-busy', 'true');
  await retry.click({ force: true });
  await retry.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  expect(cardReads).toBe(cardBefore + 1);
  cardHold = false;
  releaseCard();
  await page.clock.resume();
  await expect(retry).toHaveCount(0);
  // The control leaves with the error, so the keyboard user lands on the heading.
  await expect(page.getByTestId('received-agent-heading')).toBeFocused();
  expect(cardReads).toBe(cardBefore + 1);
  await page.screenshot({ path: join(output, 'invitations-recovered.png') });
  console.log('PASS the invitation retry follows its read and hands over focus');

  // The user can leave the retry control before its response arrives.
  cardMode = 'fail';
  await page.reload();
  await expect(retry).toBeVisible();
  cardHeld = new Promise(done => { releaseCard = done; });
  const beforeLeaving = cardReads;
  cardHold = true;
  cardMode = 'ok';
  await retry.click();
  await expect.poll(() => cardReads).toBe(beforeLeaving + 1);
  const outside = page.getByTestId('web-requests-refresh');
  await outside.focus();
  await expect(outside).toBeFocused();
  cardHold = false;
  releaseCard();
  await expect(retry).toHaveCount(0);
  await expect(outside).toBeFocused();
  console.log('PASS a late response keeps focus where the user moved it');
  expect(errors).toEqual([]);
  console.log('PASS web retry progress acceptance: ' + output);
} finally {
  releaseRunner?.();
  releaseCatalog?.();
  releaseCard?.();
  await browser.close();
  await service.close?.();
}
