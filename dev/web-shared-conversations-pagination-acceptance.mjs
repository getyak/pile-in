import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { openFriendsService } from '../apps/personal/server/friends-service.mjs';

// Loading one more page of shared conversations must not re-fetch that page on every later account read: each
// extra read costs a request against the shared-conversation rate limit. The pages are served here so the
// behaviour is observed without needing an account that owns more than one page.
const evidence = process.env.AGENTROOM_EVIDENCE_DIR;
assert.ok(evidence, 'Set AGENTROOM_EVIDENCE_DIR to an isolated evidence directory');
await mkdir(evidence, { recursive: true, mode: 0o700 });
const dataDir = await mkdtemp(join(evidence, 'web-shared-pagination-'));
const requireDesktop = createRequire(new URL('../apps/desktop/package.json', import.meta.url));
const { chromium, expect } = requireDesktop('@playwright/test');
const codes = new Map();
const email = 'shared-pagination@example.test';

let service, browser;
try {
  service = await openFriendsService({
    dataDir,
    staticDir: resolve(process.env.AGENTROOM_FRIENDS_STATIC_DIR || 'apps/personal/dist'),
    sendCode: async (recipient, code) => { codes.set(recipient, code); },
  });
  browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const act = async (action, fields = {}) => {
    const response = await context.request.post(service.origin + '/api/friends', {
      headers: { Origin: service.origin }, data: { ...fields, action },
    });
    assert.equal(response.status(), 200, 'Friends fixture action ' + action);
    return response.json();
  };
  const { challengeId } = await act('auth-start', { email });
  await act('auth-verify', { challengeId, code: codes.get(email), name: '共享分页验收' });

  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const pageReads = [];
  let revision = 1;
  let skew = false;
  // Synthetic shared conversations: a card share link on this origin, accepted, so the inbox can open it.
  const invitation = index => ({
    id: `card-${index}`,
    owner: { code: 'AR-AAAA-BBBB-CCCC', name: `共享所有者 ${index}` },
    agent: { id: `agent-${index}`, name: `共享 Agent ${index}`, profile: { color: 'teal' } },
    audience: 'friend',
    status: 'accepted',
    createdAt: 1_700_000_000_000 - index * 1000,
    conversationId: `0000000${index}-0000-4000-8000-00000000000${index}`,
    readSequence: 0,
    readBaseline: 0,
    url: `${service.origin}/friends#card=${'a'.repeat(43)}`,
  });
  await page.route('**/api/friends', async route => {
    const request = route.request();
    if (request.method() === 'POST') {
      let body = {};
      try { body = JSON.parse(request.postData() ?? '{}'); } catch { body = {}; }
      if (body.action !== 'card-received') return route.continue();
      pageReads.push(body.before ? 'next-page' : 'first-page');
      return route.fulfill({ json: { revision: skew ? revision + 1 : revision, invitations: [invitation(3)] } });
    }
    const response = await route.fetch();
    return route.fulfill({
      response,
      json: {
        ...(await response.json()),
        receivedConversations: { revision, invitations: [invitation(1), invitation(2)], nextCursor: { createdAt: 1_700_000_000_000, id: 'cursor-1' } },
      },
    });
  });

  await page.goto(service.origin + '/app');
  await expect(page.getByTestId('web-workspace')).toBeVisible();
  const more = page.getByTestId('web-shared-conversations-more');
  await expect(more).toBeVisible();
  assert.deepEqual(pageReads, [], 'the first page comes from the account read, so nothing is fetched for it');
  await more.click();
  await expect(page.getByTestId('web-shared-conversation')).toHaveCount(3);
  assert.deepEqual(pageReads, ['next-page'], 'loading more reads exactly one more page');

  // Three later account reads must not repeat the page the reader already has.
  for (let index = 0; index < 3; index += 1) {
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await page.waitForTimeout(600);
  }
  await expect(page.getByTestId('web-shared-conversation')).toHaveCount(3);
  assert.deepEqual(pageReads, ['next-page'], `later account reads keep the loaded page: ${JSON.stringify(pageReads)}`);

  // Any friend write moves the account revision. The page the reader already has stays on screen while it is read
  // again, and it is read exactly once more.
  revision = 2;
  const fewest = await page.evaluate(() => new Promise(done => {
    const count = () => document.querySelectorAll('[data-testid="web-shared-conversation"]').length;
    let minimum = count();
    const observer = new MutationObserver(() => { minimum = Math.min(minimum, count()); });
    observer.observe(document.body, { childList: true, subtree: true });
    document.dispatchEvent(new Event('visibilitychange'));
    setTimeout(() => { observer.disconnect(); done(minimum); }, 2500);
  }));
  assert.equal(fewest, 3, `a revision change keeps the loaded page on screen: ${fewest} rows`);
  await expect(page.getByTestId('web-shared-conversation')).toHaveCount(3);
  assert.deepEqual(pageReads, ['next-page', 'next-page'], `a revision change re-reads the loaded page once: ${JSON.stringify(pageReads)}`);

  // A page that comes back under a newer revision cannot be mixed with the first page the reader has: the rows stay
  // on screen and the list says it has to be read again.
  revision = 3;
  skew = true;
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  const notice = page.getByTestId('web-shared-conversations-error');
  await expect(notice).toBeVisible();
  assert.match(await notice.innerText(), /共享会话列表已更新/, 'the notice says the list moved on');
  await expect(page.getByTestId('web-shared-conversation')).toHaveCount(3);
  // The next account read clears it, and that read has to land before the notice can be gone.
  const readsBefore = pageReads.length;
  skew = false;
  revision = 4;
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect.poll(() => pageReads.length, { timeout: 5000 }).toBe(readsBefore + 1);
  await expect(notice).toHaveCount(0);
  await expect(page.getByTestId('web-shared-conversation')).toHaveCount(3);
  assert.deepEqual(errors, [], 'the shared pagination check raised page errors');
  console.log('PASS shared pagination: a loaded page of shared conversations is not re-fetched on later account reads, and survives a revision change');
} finally {
  await browser?.close();
  await service?.close();
  await rm(dataDir, { recursive: true, force: true });
}
