// The retry of the official feedback conversation reports progress for exactly as long as its
// read runs: no second read while the first one is open, the control stays mounted so the
// keyboard user keeps a place to stand, and when it leaves with its error the refreshed
// conversation takes focus, unless the user has already moved on.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { openFriendsService } from '../apps/personal/server/friends-service.mjs';

const { chromium, expect } = createRequire(new URL('../apps/desktop/package.json', import.meta.url))('@playwright/test');
const root = resolve(process.env.AGENTROOM_EVIDENCE_DIR || 'output/playwright/feedback-retry');
await mkdir(root, { recursive: true });
const output = await mkdtemp(join(root, 'run-'));
const origin = 'https://app.pilein.im';
const otp = new Map();
const errors = [];
// No model call belongs to this acceptance: only reads of the conversation are exercised.
const config = { key: 'qa', request: async () => { throw new Error('unexpected model call'); } };
const service = await openFriendsService({
  dataDir: join(output, 'data'), origin, feedbackOptions: config,
  staticDir: resolve(process.env.AGENTROOM_FRIENDS_STATIC_DIR || process.env.AGENTROOM_PERSONAL_STATIC_DIR || 'apps/personal/dist'),
  sendCode: async (email, code) => { otp.set(email.toLowerCase(), code); },
});
const local = 'http://127.0.0.1:' + service.port;
const browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });

async function account(name) {
  const email = name + '@example.test';
  let cookie;
  async function act(action, fields = {}) {
    const response = await fetch(local + '/api/friends', { method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json', ...(cookie && { Cookie: cookie }) },
      body: JSON.stringify({ action, ...fields }) });
    assert.equal(response.status, 200, action);
    const next = response.headers.get('set-cookie');
    if (next) cookie = next.split(';')[0];
    return response.json();
  }
  const { challengeId } = await act('auth-start', { email });
  const verified = await act('auth-verify', { name, challengeId, code: otp.get(email.toLowerCase()) });
  assert.ok(verified.officialFeedback && cookie);
  return { code: verified.profile.code, cookie };
}

let releaseRead;
try {
  // The administrator owns the registration notices, so the refreshed conversation has rows.
  const host = await account('Willow');
  config.admin = host.code;
  await account('Robin');
  await account('Momo');

  const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1120, height: 780 }, serviceWorkers: 'block' });
  let reads = 0;
  let mode = 'serve';
  let newRevision = false;
  let gate = null;
  const hold = () => { gate = new Promise(done => { releaseRead = done; }); };
  const release = () => { const open = releaseRead; gate = null; mode = 'serve'; if (open) open(); };
  // All traffic, including the login cookie, stays on the disposable loopback listener.
  await context.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    try {
      const headers = { Origin: origin, Cookie: host.cookie, 'Accept-Language': 'zh-CN' };
      if (request.method() === 'POST') headers['Content-Type'] = 'application/json';
      if (url.pathname === '/api/friends' && request.method() === 'POST') {
        const body = request.postDataJSON();
        if (body.action === 'feedback-view') {
          reads++;
          if (mode === 'empty') return route.fulfill({ json: { items: [], canPublish: false } });
          if (mode === 'fail') return route.fulfill({ status: 409, contentType: 'application/json',
            body: JSON.stringify({ error: { code: 'feedback_changed', message: 'acceptance: conversation changed' } }) });
          if (mode === 'hold' && gate) await gate;
        }
      }
      const result = await fetch(local + url.pathname + url.search, { method: request.method(), headers,
        body: request.postDataBuffer() ?? undefined, redirect: 'manual' });
      if (newRevision && url.pathname === '/api/friends' && request.method() === 'GET' && result.ok) {
        const state = await result.json();
        return route.fulfill({ json: { ...state, revision: state.revision + 1 } });
      }
      const reply = Object.fromEntries(result.headers);
      delete reply['content-encoding'];
      delete reply['content-length'];
      await route.fulfill({ status: result.status, headers: reply, body: Buffer.from(await result.arrayBuffer()) });
    } catch { await route.abort().catch(() => {}); }
  });

  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() !== 'error') return;
    const text = message.text();
    // The injected 409 is a resource failure the browser reports on its own.
    if (text.includes('409') || text.includes('Failed to load resource')) return;
    errors.push(text.slice(0, 160));
  });

  await page.goto(origin + '/app?feedback=pip');
  await expect(page.getByTestId('web-agent-chat')).toBeVisible();
  await expect(page.getByTestId('registration-notice')).toHaveCount(2);
  const newest = page.getByTestId('registration-notice').last();

  // The retry, with the user still standing on the control.
  mode = 'fail';
  await page.reload();
  const retry = page.getByTestId('feedback-refresh');
  await expect(retry).toBeVisible();
  await expect(retry).not.toHaveAttribute('aria-busy', 'true');
  const before = reads;
  mode = 'hold';
  hold();
  await page.clock.install();
  await retry.click();
  await expect.poll(() => reads).toBe(before + 1);
  await expect(retry).toHaveAttribute('aria-busy', 'true');
  await expect(retry).toHaveAttribute('aria-disabled', 'true');
  await expect(retry).toBeFocused();
  // A fixed timer would clear the busy state while the read is still open.
  await page.clock.fastForward(3000);
  await expect(retry).toHaveAttribute('aria-busy', 'true');
  await expect(retry).toHaveAttribute('aria-disabled', 'true');
  await retry.click({ force: true });
  await retry.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  expect(reads).toBe(before + 1);
  await page.clock.resume();
  release();
  await expect(retry).toHaveCount(0);
  // The count is checked again once the read has settled, not only while it is held.
  expect(reads).toBe(before + 1);
  await expect(page.getByTestId('registration-notice')).toHaveCount(2);
  // The control leaves with its error, so the keyboard user lands on the refreshed conversation.
  await expect(newest).toBeFocused();
  await page.screenshot({ path: join(output, 'feedback-refreshed.png') });
  console.log('PASS the feedback retry follows its read and hands over focus');

  // The same retry, with the user already somewhere else when the read lands.
  mode = 'fail';
  await page.reload();
  const away = page.getByTestId('feedback-refresh');
  await expect(away).toBeVisible();
  const awayBefore = reads;
  mode = 'hold';
  hold();
  await away.click();
  await expect.poll(() => reads).toBe(awayBefore + 1);
  await expect(away).toHaveAttribute('aria-busy', 'true');
  // The back control is hidden while the list sits beside the conversation, so the search
  // toggle is the visible control a user can move to.
  const search = page.getByTestId('web-agent-search-toggle');
  await expect(search).toBeVisible();
  await search.focus();
  await expect(search).toBeFocused();
  release();
  await expect(away).toHaveCount(0);
  await expect(search).toBeFocused();
  await expect(newest).not.toBeFocused();
  await page.screenshot({ path: join(output, 'feedback-focus-kept.png') });
  console.log('PASS a user who moved on keeps their own focus');

  // A read that fails again keeps the control, its error and the focus on it.
  mode = 'fail';
  await page.reload();
  const again = page.getByTestId('feedback-refresh');
  await expect(again).toBeVisible();
  const againBefore = reads;
  await again.click();
  await expect.poll(() => reads).toBe(againBefore + 1);
  await expect(again).toBeVisible();
  await expect(again).not.toHaveAttribute('aria-busy', 'true');
  await expect(again).toBeFocused();
  await page.screenshot({ path: join(output, 'feedback-retry-kept.png') });
  console.log('PASS a failed retry keeps its control and the focus on it');

  mode = 'empty';
  await again.focus();
  await page.keyboard.press('Enter');
  await expect(again).toHaveCount(0);
  await expect(page.getByTestId('web-agent-input')).toBeFocused();
  console.log('PASS empty conversation returns keyboard focus to the composer');
  // Background reconciliation can also remove the focused retry button.
  mode = 'fail';
  await page.reload();
  await expect(retry).toBeVisible();
  await expect(retry).not.toHaveAttribute('aria-busy', 'true');
  await retry.focus();
  await expect(retry).toBeFocused();
  mode = 'serve';
  newRevision = true;
  const beforeRecovery = reads;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(() => reads).toBeGreaterThan(beforeRecovery);
  await expect(retry).toHaveCount(0);
  await expect(newest).toBeFocused();
  console.log('PASS account refresh also preserves keyboard focus');

  expect(errors).toEqual([]);
  console.log('PASS feedback retry acceptance: ' + output);
} finally {
  releaseRead?.();
  await browser.close();
  await service.close?.();
}
