// The three Web chat read retries report progress for exactly as long as their
// read runs: no fixed timer, no second read while the first one is open, the
// control stays mounted, and the keyboard user keeps their place.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { openFriendsService } from '../apps/personal/server/friends-service.mjs';

const require = createRequire(new URL('../apps/desktop/package.json', import.meta.url));
const { chromium, expect } = require('@playwright/test');
const root = resolve(process.env.AGENTROOM_EVIDENCE_DIR || 'output/playwright/web-chat-retry-progress');
await mkdir(root, { recursive: true });
const output = await mkdtemp(join(root, 'run-'));
const codes = new Map();
const email = 'web-chat-retry@example.test';
const service = await openFriendsService({
  dataDir: join(output, 'data'),
  staticDir: resolve(process.env.AGENTROOM_FRIENDS_STATIC_DIR || process.env.AGENTROOM_PERSONAL_STATIC_DIR || 'apps/personal/dist'),
  sendCode: async (address, code) => { codes.set(address, code); },
  webAgents: [{ id: 'retry-agent', name: '重试 Agent', url: 'http://127.0.0.1:1', emails: [email] }],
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

const chatFailure = { status: 500, contentType: 'application/json',
  body: JSON.stringify({ error: { code: 'web_agent_unavailable', message: '验收：聊天记录读取失败' } }) };
const searchFailure = { status: 500, contentType: 'application/json',
  body: JSON.stringify({ error: { code: 'web_agent_unavailable', message: '验收：搜索读取失败' } }) };
const ownedFailure = { status: 500, contentType: 'application/json',
  body: JSON.stringify({ error: { code: 'owned_workspace_command_rejected', message: '验收：工作区会话读取失败' } }) };

let agentPage;
let ownedPage;
let releaseChat;
let releaseSearch;
let releaseOlder;
let releaseExport;
let releaseOwned;
try {
  const { challengeId } = await call('auth-start', { email });
  const signed = await call('auth-verify', { challengeId, code: codes.get(email), name: '网页聊天重试验收' });
  assert.equal(signed.auth.signedIn, true);

  agentPage = await context.newPage();
  agentPage.on('pageerror', error => errors.push(error.message));

  const turn = id => ({ id, text: id, status: 'completed', reply: '验收回复', createdAt: '2026-01-01T00:00:00Z' });
  const cursors = [];
  let pageFailure = true;
  const downloads = [];
  agentPage.on('download', file => downloads.push(file.suggestedFilename()));
  const exportGate = new Promise(done => { releaseExport = done; });
  let exportReads = 0;
  let olderStarted = false;
  const olderGate = new Promise(done => { releaseOlder = done; });
  let chatReads = 0;
  let chatMode = 'fail';
  let chatOutcome = 'fail';
  let chatGate = Promise.resolve();
  let revision = 'initial';
  let epoch = 0;
  const clears = [];
  let finishClear;
  const clearGate = new Promise(done => { finishClear = done; });
  let finishAway;
  const awayGate = new Promise(done => { finishAway = done; });
  let searchReads = 0;
  let searchMode = 'fail';
  let searchOutcome = 'fail';
  let searchGate = Promise.resolve();

  await agentPage.route('**/api/web-agents', async route => {
    const body = route.request().postDataJSON?.() ?? {};
    if (body.action === 'export') {
      exportReads++;
      if (body.before === 'recent') await exportGate;
      return route.fulfill({ json: { turns: [turn(body.before ? 'first' : 'recent')], hasMore: !body.before, epoch: 0 } });
    }
    if (body.action === 'clear-history') {
      clears.push(body.revision);
      if (clears.length === 3) {
        await awayGate;
        epoch++;
        return route.fulfill({ json: { epoch } });
      }
      if (clears.length > 3) return route.fulfill({ ...chatFailure, status: 404 });
      if (clears.length === 1) {
        revision = 'newer';
        return route.fulfill({ status: 409, json: { error: { code: 'web_agent_history_changed', message: '聊天记录有更新，未清空。' } } });
      }
      epoch = 1;
      revision = 'after-clear';
      await clearGate;
      return route.fulfill({ json: { epoch } });
    }
    if (body.action === 'chat') {
      chatReads++;
      const mode = chatMode;
      if (mode === 'gap') {
        return route.fulfill({ json: { turns: [turn(body.before ? 'missed' : 'newest')], hasMore: !body.before, epoch, revision: 'newest' } });
      }
      if (body.before) {
        olderStarted = true;
        await olderGate;
        return route.fulfill({ json: { turns: [turn('old')], hasMore: false, epoch: 0 } });
      }
      if (mode === 'paged' && revision !== 'initial') {
        return route.fulfill({ json: { turns: [turn(revision)], hasMore: false, epoch, revision } });
      }
      if (mode === 'paged') return route.fulfill({ json: { turns: [
        { ...turn('recent'), text: '一段较长的问题。'.repeat(7), reply: '一段完整的回复。'.repeat(7) },
      ], hasMore: true, epoch: 0, revision } });
      if (mode === 'forbidden') return route.fulfill({ ...chatFailure, status: 403 });
      if (mode === 'denied') return route.fulfill({ ...chatFailure, status: 404 });
      if (mode === 'hold') await chatGate;
      if (mode === 'ok' || (mode === 'hold' && chatOutcome === 'ok')) {
        return route.fulfill({ json: { turns: [], hasMore: false, epoch: 0 } });
      }
      return route.fulfill(chatFailure);
    }
    if (body.action === 'search') {
      searchReads++;
      const mode = searchMode;
      if (body.query === '分页') {
        cursors.push([body.before, body.epoch]);
        if (body.before === 'second' && pageFailure) return route.fulfill(searchFailure);
        const id = !body.before ? 'first' : body.before === 'first' ? 'second' : 'third';
        return route.fulfill({ json: { turns: [turn(id)], nextBefore: id === 'third' ? null : id, epoch: 0 } });
      }
      if (mode === 'hold') await searchGate;
      if (mode === 'ok' || (mode === 'hold' && searchOutcome === 'ok')) {
        return route.fulfill({ json: { turns: [turn('result')], nextBefore: null, epoch: 0 } });
      }
      return route.fulfill(searchFailure);
    }
    return route.fallback();
  });

  await agentPage.goto(service.origin + '/app?agent=retry-agent');
  const historyRetry = agentPage.getByTestId('web-agent-history-retry');
  await expect(historyRetry).toBeVisible();
  await expect(historyRetry).not.toHaveAttribute('aria-busy', 'true');
  await expect(historyRetry).not.toHaveAttribute('aria-disabled', 'true');
  await expect(agentPage.getByTestId('web-agent-history-error')).toContainText('验收：聊天记录读取失败');

  // History retry: the held read keeps the button mounted and busy; the fake clock
  // proves the progress is not a fixed timer, and further activations add no read.
  const chatBefore = chatReads;
  await agentPage.clock.install();
  chatMode = 'hold';
  chatOutcome = 'fail';
  chatGate = new Promise(done => { releaseChat = done; });
  await historyRetry.click();
  await expect.poll(() => chatReads).toBe(chatBefore + 1);
  await expect(historyRetry).toBeVisible();
  await expect(historyRetry).toHaveAttribute('aria-busy', 'true');
  await expect(historyRetry).toHaveAttribute('aria-disabled', 'true');
  await agentPage.screenshot({ path: join(output, 'history-retry-pending.png') });
  await agentPage.clock.fastForward(13000);
  await expect(historyRetry).toHaveAttribute('aria-busy', 'true');
  await expect(historyRetry).toHaveAttribute('aria-disabled', 'true');
  // The history read goes through ConversationPages, which reuses an in-flight read for the same
  // key, so this count proves that no second network read is sent. The synchronous guard itself is
  // proven by the search and owned workspace segments, whose reads are not deduplicated.
  await historyRetry.click({ force: true });
  await historyRetry.focus();
  await agentPage.keyboard.press('Enter');
  await agentPage.keyboard.press('Space');
  expect(chatReads).toBe(chatBefore + 1);
  releaseChat();
  await agentPage.clock.resume();
  await expect(historyRetry).not.toHaveAttribute('aria-busy', 'true');
  await expect(historyRetry).not.toHaveAttribute('aria-disabled', 'true');
  await expect(historyRetry).toBeVisible();
  await expect(historyRetry).toBeFocused();
  await expect(agentPage.getByTestId('web-agent-history-error')).toContainText('验收：聊天记录读取失败');
  expect(chatReads).toBe(chatBefore + 1);
  console.log('PASS the history retry follows its read and keeps the focused control');

  chatMode = 'ok';
  await historyRetry.click();
  await expect(historyRetry).toHaveCount(0);
  await expect(agentPage.getByTestId('web-agent-input')).toBeFocused();

  // Search retry: its read starts after the 250ms search debounce, so the fake
  // clock starts it deterministically and still proves the progress outlasts timers.
  await agentPage.getByTestId('web-agent-search-toggle').click();
  await agentPage.getByTestId('web-agent-search').fill('重试');
  const searchRetry = agentPage.getByTestId('web-agent-search-retry');
  await expect(searchRetry).toBeVisible();
  await expect(searchRetry).not.toHaveAttribute('aria-busy', 'true');
  await expect(searchRetry).not.toHaveAttribute('aria-disabled', 'true');
  const searchBefore = searchReads;
  await agentPage.clock.install();
  searchMode = 'hold';
  searchOutcome = 'fail';
  searchGate = new Promise(done => { releaseSearch = done; });
  await searchRetry.click();
  await agentPage.clock.fastForward(250);
  await expect.poll(() => searchReads).toBe(searchBefore + 1);
  await expect(searchRetry).toBeVisible();
  await expect(searchRetry).toHaveAttribute('aria-busy', 'true');
  await expect(searchRetry).toHaveAttribute('aria-disabled', 'true');
  await agentPage.screenshot({ path: join(output, 'search-retry-pending.png') });
  await agentPage.clock.fastForward(13000);
  await expect(searchRetry).toHaveAttribute('aria-busy', 'true');
  await expect(searchRetry).toHaveAttribute('aria-disabled', 'true');
  await searchRetry.click({ force: true });
  await searchRetry.focus();
  await agentPage.keyboard.press('Enter');
  await agentPage.keyboard.press('Space');
  expect(searchReads).toBe(searchBefore + 1);
  releaseSearch();
  await agentPage.clock.resume();
  await expect(searchRetry).not.toHaveAttribute('aria-busy', 'true');
  await expect(searchRetry).not.toHaveAttribute('aria-disabled', 'true');
  await expect(searchRetry).toBeVisible();
  await expect(searchRetry).toBeFocused();
  await expect(agentPage.getByTestId('web-agent-search-error')).toContainText('验收：搜索读取失败');
  expect(searchReads).toBe(searchBefore + 1);
  console.log('PASS the search retry follows its read and keeps the focused control');

  const searchAgain = searchReads;
  await agentPage.clock.install();
  searchMode = 'hold';
  searchOutcome = 'ok';
  searchGate = new Promise(done => { releaseSearch = done; });
  await searchRetry.click();
  await agentPage.clock.fastForward(250);
  await expect.poll(() => searchReads).toBe(searchAgain + 1);
  await expect(searchRetry).toHaveAttribute('aria-busy', 'true');
  releaseSearch();
  await agentPage.clock.resume();
  await expect(searchRetry).toHaveCount(0);
  await expect(agentPage.getByTestId('web-agent-search')).toBeFocused();
  await expect(agentPage.getByTestId('web-agent-search-results')).toBeVisible();

  const searchField = agentPage.getByTestId('web-agent-search');
  const results = agentPage.getByTestId('web-agent-search-turn');
  await expect(results).toHaveCount(1);
  await searchField.fill('分页');
  const more = agentPage.getByTestId('web-agent-search-more');
  await more.click();
  await expect(results).toHaveCount(2);
  await more.click();
  await expect(searchRetry).toBeVisible();
  pageFailure = false;
  await searchRetry.click();
  await expect(searchRetry).toHaveCount(0);
  await expect(results).toHaveCount(3);
  expect(cursors).toEqual([[undefined, undefined], ['first', 0], ['second', 0], ['second', 0]]);
  console.log('PASS a failed search page retries its cursor without losing the loaded pages');

  // Revoke while a successful same-epoch retry is in flight.
  searchMode = 'fail';
  await searchField.fill('撤回前');
  await expect(searchRetry).toBeVisible();
  searchMode = 'hold';
  searchGate = new Promise(done => { releaseSearch = done; });
  const nextRead = searchReads + 1;
  await searchRetry.click();
  await expect.poll(() => searchReads).toBe(nextRead);
  chatMode = 'denied';
  await agentPage.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(historyRetry).toHaveCount(1);
  releaseSearch();
  await expect(searchRetry).toHaveCount(0);
  await expect(results).toHaveCount(0);
  await expect(historyRetry).toBeVisible();
  console.log('PASS removing access clears the search and fences its late response');

  // A history cursor from before a 403 must not add old messages back.
  const toggle = agentPage.getByTestId('web-agent-search-toggle');
  await toggle.click();
  chatMode = 'paged';
  await historyRetry.click();
  const older = agentPage.getByTestId('web-agent-older');
  await expect(older).toBeVisible();
  const turns = agentPage.getByTestId('web-agent-turn');
  await expect(turns).toHaveCount(1);
  // Keep both inline actions on screen, including the left edge of outgoing
  // messages, which is invisible to a document scrollWidth assertion.
  const tools = turns.getByTestId('im-message-actions');
  await expect(tools).toHaveCount(2);
  for (const width of [320, 390, 1280]) {
    await agentPage.setViewportSize({ width, height: 844 });
    await expect.poll(() => tools.evaluateAll(nodes => nodes.every(node => {
      const rect = node.getBoundingClientRect();
      return rect.width >= 88 && rect.left >= 0 && rect.right <= window.innerWidth;
    }))).toBe(true);
    const bounds = await turns.boundingBox();
    for (const action of await tools.all()) {
      const rect = await action.boundingBox();
      expect(rect.x).toBeGreaterThanOrEqual(bounds.x - 0.5);
      expect(rect.x + rect.width).toBeLessThanOrEqual(bounds.x + bounds.width + 0.5);
    }
    if (width === 390) {
      await turns.getByTestId('im-message-content').last().hover();
      await agentPage.screenshot({ path: join(output, 'narrow-reply-tools.png') });
    }
  }
  console.log('PASS long incoming and outgoing messages keep both actions within the turn');
  const exportButton = agentPage.getByTestId('web-agent-export');
  await exportButton.click();
  await expect.poll(() => exportReads).toBe(2);
  await older.click();
  await expect.poll(() => olderStarted).toBe(true);
  chatMode = 'forbidden';
  await agentPage.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(historyRetry).toBeVisible();
  releaseOlder();
  releaseExport();
  await expect(turns).toHaveCount(0);
  await expect(older).toHaveCount(0);

  chatMode = 'hold';
  chatOutcome = 'ok';
  chatGate = new Promise(done => { releaseChat = done; });
  await historyRetry.click();
  await expect(historyRetry).toHaveAttribute('aria-busy', 'true');
  await toggle.focus();
  releaseChat();
  await expect(historyRetry).toHaveCount(0);
  await expect(turns).toHaveCount(0);
  await expect(toggle).toBeFocused();
  console.log('PASS a forbidden chat rejects old history without stealing focus on recovery');

  // A second export under the restored permission should be the only download.
  chatMode = 'paged';
  await agentPage.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(exportButton).toBeEnabled();
  const download = agentPage.waitForEvent('download');
  await exportButton.click();
  await download;
  await expect(exportButton).toBeEnabled();
  expect(exportReads).toBe(4);
  expect(downloads).toEqual(['agentroom-retry-agent.json']);
  console.log('PASS revocation stops an outstanding export and permits a new authorized export');

  const clearButton = agentPage.getByTestId('web-agent-clear');
  const confirmClear = agentPage.getByTestId('web-agent-clear-confirm');
  const cancelClear = agentPage.getByTestId('web-agent-clear-cancel');
  const draft = agentPage.getByTestId('web-agent-input');
  await draft.fill('保留草稿');
  await agentPage.setViewportSize({ width: 320, height: 568 });
  await clearButton.click();
  await expect(cancelClear).toBeVisible();
  for (const control of [cancelClear, confirmClear]) {
    const rect = await control.boundingBox();
    expect(rect.height).toBeGreaterThanOrEqual(44);
    expect(rect.width).toBeGreaterThanOrEqual(44);
    expect(rect.x + rect.width).toBeLessThanOrEqual(320);
  }
  await agentPage.screenshot({ path: join(output, 'review-history.png') });
  await expect(cancelClear).toBeFocused();
  await agentPage.keyboard.press('Escape');
  await expect(clearButton).toBeFocused();
  await expect(confirmClear).toHaveCount(0);
  await clearButton.click();
  revision = 'new';
  await agentPage.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(turns.last()).toContainText('new');
  await expect(confirmClear).toHaveCount(0);
  await expect(agentPage.getByTestId('web-agent-error')).toContainText('未清空');
  await expect(clearButton).toBeFocused();
  expect(clears).toEqual([]);
  await clearButton.click();
  await confirmClear.click();
  await expect(turns.last()).toContainText('newer');
  await expect(draft).toBeFocused();
  await expect(confirmClear).toHaveCount(0);
  await expect(draft).toHaveValue('保留草稿');
  expect(clears).toEqual(['new']);
  await clearButton.click();
  await confirmClear.click();
  await expect(confirmClear).toBeDisabled();
  await expect(cancelClear).toBeDisabled();
  await expect.poll(() => clears).toEqual(['new', 'newer']);
  await agentPage.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(turns.last()).toContainText('after-clear');
  finishClear();
  await expect(confirmClear).toHaveCount(0);
  await expect(clearButton).toBeEnabled();
  await expect(turns).toHaveCount(1);
  await expect(turns).toContainText('after-clear');
  await expect(draft).toHaveValue('保留草稿');
  console.log('PASS clearing uses a reviewed history, preserves drafts and ignores receipts older than a new message');
  await clearButton.click();
  chatMode = 'forbidden';
  await agentPage.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(historyRetry).toBeVisible();
  await expect(confirmClear).toHaveCount(0);
  await expect(clearButton).toBeDisabled();
  expect(clears).toEqual(['new', 'newer']);

  // Clearing outlives its original view. Reopening before a late receipt may
  // already have read the old page. A failing next read cannot restore it.
  chatMode = 'paged';
  await historyRetry.click();
  await expect(clearButton).toBeEnabled();
  await clearButton.click();
  await confirmClear.click();
  await expect.poll(() => clears.length).toBe(3);
  const back = agentPage.getByTestId('web-chat-back');
  const reopen = agentPage.getByTestId('web-agent-conversation');
  await back.click();
  await reopen.click();
  await expect(clearButton).toBeEnabled();
  await expect(turns).toHaveCount(1);
  chatMode = 'fail';
  finishAway();
  await expect(turns).toHaveCount(0);
  await expect(historyRetry).toBeVisible();
  await back.click();
  await reopen.click();
  await expect(historyRetry).toBeVisible();
  await expect(turns).toHaveCount(0);
  await expect(draft).toHaveValue('保留草稿');
  console.log('PASS a clear receipt reaches a reopened view and evicts old cached history on a failed read');

  chatMode = 'paged';
  revision = 'returned';
  await historyRetry.click();
  await expect(turns.last()).toContainText('returned');
  chatMode = 'gap';
  await agentPage.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(turns.last()).toContainText('newest');
  await older.click();
  await expect(turns.first()).toContainText('missed');
  await expect(turns).toHaveCount(2);
  await clearButton.click();
  chatMode = 'fail';
  await confirmClear.click();
  await expect(historyRetry).toBeVisible();
  await expect(turns).toHaveCount(0);
  await expect(confirmClear).toHaveCount(0);
  console.log('PASS disjoint pages retain a cursor and a refused clear immediately revokes the old history');

  // Owned workspace chat retry: its read opens through the workspace relay, so the
  // acceptance answers that submit/result pair instead of a studio backend.
  ownedPage = await context.newPage();
  ownedPage.on('pageerror', error => errors.push(error.message));
  let ownedReads = 0;
  let ownedMode = 'fail';
  let ownedOutcome = 'fail';
  let ownedGate = Promise.resolve();
  await ownedPage.route('**/api/friends', async route => {
    const request = route.request();
    if (request.method() !== 'POST') return route.fallback();
    const body = request.postDataJSON?.() ?? {};
    if (body.action === 'owned-workspace-submit' && body.operation === 'read') {
      ownedReads++;
      const mode = ownedMode;
      if (mode === 'hold') await ownedGate;
      if (mode === 'ok' || (mode === 'hold' && ownedOutcome === 'ok')) return route.fulfill({ json: { requestId: 'owned-read-request' } });
      return route.fulfill(ownedFailure);
    }
    if (body.action === 'owned-workspace-result') {
      return route.fulfill({ json: { state: 'complete', thread: { id: 'thread-retry', title: '重试会话',
        messages: [{ id: 'reply-1', role: 'assistant', text: '会话已恢复', createdAt: '2026-01-01T00:00:00.000Z' }] } } });
    }
    return route.fallback();
  });

  await ownedPage.goto(service.origin + '/app?workspace=retry-source.retry-agent&thread=thread-retry');
  const ownedRetry = ownedPage.getByTestId('web-owned-chat-retry');
  await expect(ownedRetry).toBeVisible();
  await expect(ownedRetry).not.toHaveAttribute('aria-busy', 'true');
  await expect(ownedRetry).not.toHaveAttribute('aria-disabled', 'true');
  await expect(ownedPage.getByTestId('web-owned-chat-error')).toContainText('验收：工作区会话读取失败');

  const ownedBefore = ownedReads;
  await ownedPage.clock.install();
  ownedMode = 'hold';
  ownedOutcome = 'fail';
  ownedGate = new Promise(done => { releaseOwned = done; });
  await ownedRetry.click();
  await expect.poll(() => ownedReads).toBe(ownedBefore + 1);
  await expect(ownedRetry).toBeVisible();
  await expect(ownedRetry).toHaveAttribute('aria-busy', 'true');
  await expect(ownedRetry).toHaveAttribute('aria-disabled', 'true');
  await ownedPage.screenshot({ path: join(output, 'owned-chat-retry-pending.png') });
  await ownedPage.clock.fastForward(13000);
  await expect(ownedRetry).toHaveAttribute('aria-busy', 'true');
  await expect(ownedRetry).toHaveAttribute('aria-disabled', 'true');
  await ownedRetry.click({ force: true });
  await ownedRetry.focus();
  await ownedPage.keyboard.press('Enter');
  await ownedPage.keyboard.press('Space');
  expect(ownedReads).toBe(ownedBefore + 1);
  releaseOwned();
  await ownedPage.clock.resume();
  await expect(ownedRetry).not.toHaveAttribute('aria-busy', 'true');
  await expect(ownedRetry).not.toHaveAttribute('aria-disabled', 'true');
  await expect(ownedRetry).toBeVisible();
  await expect(ownedRetry).toBeFocused();
  await expect(ownedPage.getByTestId('web-owned-chat-error')).toContainText('验收：工作区会话读取失败');
  expect(ownedReads).toBe(ownedBefore + 1);
  console.log('PASS the owned workspace chat retry follows its read and keeps the focused control');

  ownedMode = 'ok';
  await ownedRetry.click();
  await expect.poll(() => ownedReads).toBe(ownedBefore + 2);
  await expect(ownedRetry).toHaveCount(0);
  await expect(ownedPage.getByTestId('web-owned-chat-input')).toBeFocused();
  await expect(ownedPage.getByTestId('web-owned-chat-message')).toContainText('会话已恢复');
  await ownedPage.screenshot({ path: join(output, 'owned-chat-recovered.png') });

  expect(errors).toEqual([]);
  console.log('PASS web chat retry progress acceptance: ' + output);
} finally {
  releaseChat?.();
  releaseSearch?.();
  releaseOwned?.();
  releaseOlder?.();
  releaseExport?.();
  await browser.close();
  await service.close?.();
}
