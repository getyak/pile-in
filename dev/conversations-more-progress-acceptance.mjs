// The load-more controls of the inbox report progress for exactly as long as their page read runs:
// no second page read while the first one is open, the control stays mounted so a keyboard user
// keeps a place to stand, and a failed read leaves a control that can be tried again.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { openFriendsService } from '../apps/personal/server/friends-service.mjs';

const { chromium, expect } = createRequire(new URL('../apps/desktop/package.json', import.meta.url))('@playwright/test');
const root = resolve(process.env.AGENTROOM_EVIDENCE_DIR || 'output/playwright/conversations-more-progress');
await mkdir(root, { recursive: true });
const output = await mkdtemp(join(root, 'run-'));
const codes = new Map();
const errors = [];
const email = 'more-progress@example.test';
let revision = 1;
const snapshot = 'snapshot-1';
const thread = i => ({ id: 'thread-' + i, sourceId: 'source-' + i, sourceName: 'Mac ' + i,
  title: '工作区 ' + i, agentId: 'agent-' + i, online: true, updatedAt: 1_700_000_000_000 - i });
const cursor = index => ({ createdAt: 1_700_000_000_000 - index, id: 'cursor-' + index });
const ownedCursor = index => ({ updatedAt: 1_700_000_000_000 - index, sourceId: 'source-' + index, threadId: 'thread-' + index });
// Synthetic shared conversations: an accepted card share link on this origin, so the inbox can open it.
const invitation = index => ({
  id: 'card-' + index,
  owner: { code: 'AR-AAAA-BBBB-CCCC', name: '共享所有者 ' + index },
  agent: { id: 'agent-' + index, name: '共享 Agent ' + index, profile: { color: 'teal' } },
  audience: 'friend',
  status: 'accepted',
  createdAt: 1_700_000_000_000 - index * 1000,
  conversationId: '0000000' + index + '-0000-4000-8000-00000000000' + index,
  readSequence: 0,
  readBaseline: 0,
  url: service.origin + '/friends#card=' + 'a'.repeat(43),
});

const service = await openFriendsService({
  dataDir: join(output, 'data'),
  staticDir: resolve(process.env.AGENTROOM_FRIENDS_STATIC_DIR || process.env.AGENTROOM_PERSONAL_STATIC_DIR || 'apps/personal/dist'),
  sendCode: async (recipient, code) => { codes.set(recipient, code); },
});
const browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });

let releaseRead;
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
  const act = async (action, fields = {}) => {
    const response = await context.request.post(service.origin + '/api/friends', {
      headers: { Origin: service.origin }, data: { ...fields, action },
    });
    assert.equal(response.status(), 200, action);
    return response.json();
  };
  const { challengeId } = await act('auth-start', { email });
  await act('auth-verify', { challengeId, code: codes.get(email), name: '加载更多进度验收' });

  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));

  const reads = { shared: 0, owned: 0 };
  let mode = 'serve';
  let gate = null;
  const hold = () => { gate = new Promise(done => { releaseRead = done; }); };
  const release = () => { const open = releaseRead; gate = null; mode = 'serve'; if (open) open(); };
  await page.route('**/api/friends', async route => {
    const request = route.request();
    if (request.method() === 'POST') {
      let body = {};
      try { body = JSON.parse(request.postData() ?? '{}'); } catch { body = {}; }
      if (body.action === 'card-received' && body.scope === 'conversations') {
        reads.shared++;
        if (mode === 'hold' && gate) await gate;
        if (mode === 'fail') return route.fulfill({ status: 500, contentType: 'application/json',
          body: JSON.stringify({ error: { code: 'friends_http_error', message: '验收：分页读取失败' } }) });
        const i = Number(body.before.id.split('-').pop()) + 1;
        return route.fulfill({ json: { revision, invitations: [invitation(i + 1)], nextCursor: i < 4 ? cursor(i) : undefined } });
      }
      if (body.action === 'owned-agent-thread-index') {
        reads.owned++;
        if (mode === 'hold' && gate) await gate;
        if (mode === 'fail') return route.fulfill({ status: 500, json: { error: { code: 'friends_http_error' } } });
        const i = Number(body.before.threadId.split('-').pop()) + 1;
        return route.fulfill({ json: { snapshot, threads: [thread(i)], nextCursor: i < 4 ? ownedCursor(i) : undefined } });
      }
      return route.continue();
    }
    const response = await route.fetch();
    return route.fulfill({ response, json: {
      ...(await response.json()),
      receivedConversations: { revision, invitations: [invitation(1), invitation(2)], nextCursor: cursor(1) },
      ownedAgentThreads: { snapshot, threads: [thread(1)], nextCursor: ownedCursor(1) },
    } });
  });

  await page.goto(service.origin + '/app');
  await expect(page.getByTestId('web-workspace')).toBeVisible();
  const sharedMore = page.getByTestId('web-shared-conversations-more');
  const ownedMore = page.getByTestId('web-owned-conversations-more');
  await expect(sharedMore).toBeVisible();
  await expect(ownedMore).toBeVisible();
  await expect(sharedMore).not.toHaveAttribute('aria-busy', 'true');
  await expect(ownedMore).not.toHaveAttribute('aria-busy', 'true');

  // The shared conversations page read is held, so progress must follow it.
  mode = 'hold';
  hold();
  await sharedMore.click();
  await expect.poll(() => reads.shared).toBe(1);
  await expect(sharedMore).toHaveAttribute('aria-busy', 'true');
  await expect(sharedMore).toHaveAttribute('aria-disabled', 'true');
  await expect(sharedMore).toBeFocused();
  await sharedMore.click({ force: true });
  await sharedMore.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  assert.equal(reads.shared, 1, 'a second activation must not start a second page read');
  release();
  await expect(sharedMore).not.toHaveAttribute('aria-busy', 'true');
  await expect(sharedMore).toBeVisible();
  await expect(page.getByTestId('web-shared-conversation')).toHaveCount(3);
  assert.equal(reads.shared, 1);
  await page.screenshot({ path: join(output, 'shared-more-loaded.png') });
  console.log('PASS the shared load-more follows its page read');

  // The owned workspace index behaves the same way.
  mode = 'hold';
  hold();
  await ownedMore.click();
  await expect.poll(() => reads.owned).toBe(1);
  await expect(ownedMore).toHaveAttribute('aria-busy', 'true');
  await expect(ownedMore).toHaveAttribute('aria-disabled', 'true');
  await ownedMore.click({ force: true });
  await ownedMore.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  assert.equal(reads.owned, 1, 'a second activation must not start a second page read');
  release();
  await expect(ownedMore).not.toHaveAttribute('aria-busy', 'true');
  await expect(ownedMore).toBeVisible();
  assert.equal(reads.owned, 1);
  const ownedRows = page.getByTestId('web-workspace-conversation');
  await expect(ownedRows).toHaveCount(2);
  await page.screenshot({ path: join(output, 'owned-more-loaded.png') });
  console.log('PASS the owned load-more follows its page read');

  // A page read that fails leaves a control that can be tried again.
  // Retrying a failed read must request the same window without adding a page.
  mode = 'fail';
  const before = reads.shared;
  await sharedMore.click();
  await expect.poll(() => reads.shared).toBeGreaterThan(before);
  await expect(page.getByTestId('web-shared-conversations-error')).toBeVisible();
  await expect(sharedMore).not.toHaveAttribute('aria-busy', 'true');
  await expect(sharedMore).toBeVisible();
  await expect(page.getByTestId('web-shared-conversation')).toHaveCount(3);
  const beforeRetry = reads.shared;
  mode = 'serve';
  await sharedMore.click();
  await expect(page.getByTestId('web-shared-conversations-error')).toHaveCount(0);
  await expect(sharedMore).not.toHaveAttribute('aria-busy', 'true');
  assert.equal(reads.shared - beforeRetry, 2, 'retry reads only pages two and three');
  await expect(page.getByTestId('web-shared-conversation')).toHaveCount(4);
  await page.screenshot({ path: join(output, 'shared-more-recovered.png') });
  console.log('PASS a failed page read can be tried again');

  await expect(sharedMore).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(sharedMore).toHaveCount(0);
  await expect(page.getByTestId('web-shared-conversation').last()).toBeFocused();

  mode = 'fail';
  await ownedMore.click();
  await expect.poll(() => reads.owned).toBe(2);
  await expect(ownedMore).not.toHaveAttribute('aria-busy', 'true');
  await expect(ownedRows).toHaveCount(2);
  mode = 'serve';
  await ownedMore.click();
  await expect(ownedRows).toHaveCount(3);
  await expect(ownedMore).not.toHaveAttribute('aria-busy', 'true');
  assert.equal(reads.owned, 4);
  console.log('PASS workspace retry preserves earlier pages and repeats the requested window');

  mode = 'hold';
  hold();
  await ownedMore.click();
  await expect(ownedMore).toHaveAttribute('aria-busy', 'true');
  const search = page.getByTestId('web-conversation-search');
  await search.focus();
  release();
  await expect(ownedMore).toHaveCount(0);
  await expect(search).toBeFocused();
  console.log('PASS final pages preserve keyboard focus without stealing it');

  // A revision change can fail even after the last page was reached.
  mode = 'fail';
  revision++;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(page.getByTestId('web-shared-conversations-error')).toBeVisible();
  await expect(sharedMore).toBeVisible();
  mode = 'serve';
  await sharedMore.click();
  await expect(sharedMore).toHaveCount(0);
  await expect(page.getByTestId('web-shared-conversations-error')).toHaveCount(0);
  console.log('PASS a failed refresh of a complete window still offers retry');
  assert.deepEqual(errors, []);
  console.log('PASS conversations more progress acceptance: ' + output);
} finally {
  releaseRead?.();
  await browser.close();
  await service.close?.();
}
