// The account retry, and the supplement withdrawal report
// progress while their request runs, start nothing on a second activation and
// settle with a visible result. A browser bridge stands in for Electron IPC and
// a real local Friends service signs the synthetic profile in; no model runs.
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createPersonalServer } from '../apps/personal/server/index.mjs';
import { openFriendsService } from '../apps/personal/server/friends-service.mjs';

const { chromium, expect } = createRequire(new URL('../apps/desktop/package.json', import.meta.url))('@playwright/test');
const root = resolve(process.env.AGENTROOM_EVIDENCE_DIR || 'output/playwright/messenger-retry-progress');
await mkdir(root, { recursive: true });
const output = await mkdtemp(join(root, 'run-'));
const stamp = '2026-12-09T10:00:00.000Z';
const errors = [], checks = [];
const report = { output, checks, errors, status: 'running' };
const check = name => { checks.push(name); console.log(`PASS ${name}`); };
let code, friends, server, browser, clock = Date.now();
const thread = (id, title, extra = {}) => ({ id, kind: 'group', memberIds: ['self', 'agent_trip'], members: [], responsePolicies: {}, title, messages: [], runs: [], artifacts: [], decisions: [], events: [],
  status: 'completed', createdAt: stamp, updatedAt: stamp, ...extra });
const ownerMessage = (id, text) => ({ id, role: 'user', contactId: 'self', text, createdAt: stamp, recipientIds: ['self', 'agent_trip'], attachments: [] });
const run = (id, messageId, status, extra = {}) => ({ id, messageId, status, mode: 'local', createdAt: stamp, contactId: 'agent_trip', contactSnapshot: { id: 'agent_trip', name: '旅行助手' },
  phase: 'prepare', deliveryState: 'not_sent', actionState: 'not_started', participantMemberships: [], ...extra });

try {
  friends = await openFriendsService({ dataDir: join(output, 'friends'), clock: () => clock, sendCode: async (_, value) => { code = value; } });
  server = await createPersonalServer({ dataDir: join(output, 'data'), port: 0, friendsOrigin: friends.origin,
    staticDir: resolve(process.env.AGENTROOM_PERSONAL_STATIC_DIR || 'apps/personal/dist'),
    assistantManager: false, autoGroupNetwork: false, discoverLocalAgents: async () => ({ agents: [] }) });
  const base = `http://127.0.0.1:${(await server.listen()).port}`;
  const api = async (path, body) => {
    const response = await fetch(base + '/api/' + path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const value = await response.json();
    if (!response.ok) throw new Error(`${path}: ${response.status} ${JSON.stringify(value)}`);
    return value;
  };
  await api('workspace/onboarding', { action: 'complete', name: '重试验收', clientId: 'messenger-retry-onboarding' });
  server.store.put('contact', { id: 'agent_trip', kind: 'agent', name: '旅行助手', handle: 'trip_helper', availability: 'ready', binding: { type: 'local', localAgentId: 'codex' } });
  // A task team with one supplement that is still queued, so the composer offers to take it back.
  const team = thread('thr_append_team', '青海过年攻略', { taskTeam: { sourceThreadId: 'thr_append_origin', runIds: ['run_step1', 'run_step2'] } });
  team.messages.push(ownerMessage('msg_task', '做一份青海过年攻略'), ownerMessage('msg_supplement', '改成三天'));
  team.runs.push(
    run('run_step1', 'msg_task', 'completed', { groupTask: { instruction: '写初稿', prerequisiteRunIds: [], step: 1, total: 2 } }),
    run('run_step2', 'msg_task', 'running', { groupTask: { instruction: '复核', prerequisiteRunIds: ['run_step1'], step: 2, total: 2 } }),
    run('run_supplement', 'msg_supplement', 'queued'));
  for (const suffix of ['later', 'lost']) {
    team.messages.push(ownerMessage('msg_' + suffix, '补充 ' + suffix));
    team.runs.push(run('run_' + suffix, 'msg_' + suffix, 'queued'));
  }
  server.store.put('thread', team);
  const origin = thread('thr_append_origin', '原会话', { kind: 'direct' });
  origin.decisions.push({ id: 'dec_team', kind: 'chat_action', choices: [], state: 'decided', createdAt: stamp,
    taskTeamDraft: { title: team.title, text: '做一份攻略', steps: [] },
    result: { threadId: team.id, title: team.title, messageId: null, status: 'completed' } });
  server.store.put('thread', origin);
  server.store.put('thread', thread('thr_other_chat', '其他会话'));
  const email = 'retry-progress@example.test';
  const { challengeId } = await api('friends', { action: 'auth-start', email });
  const owner = await api('friends', { action: 'auth-verify', challengeId, code, name: '重试验收' });
  clock += 61000;
  expect((await api('friends')).profile.code).toBe(owner.profile.code);

  browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
  page.on('pageerror', error => { errors.push(error.message); console.log('PAGEERROR', error.message); });
  page.on('console', message => { if (message.type() === 'error') console.log('CONSOLE', message.text()); });
  await page.addInitScript(() => {
    window.retryFixture = { friendsReads: 0, armed: false, hold: null, withdraws: 0, holdWithdraw: false };
    const initialRead = new Promise(resolve => { window.retryFixture.identify = resolve; });
    window.agentStudioPersonal = {
      onChanged: () => () => {}, onCommand: () => () => {},
      request: async ({ path, method, body }) => {
        const fixture = window.retryFixture;
        if (path === '/api/local-first/ui' && fixture.failUi) return { status: 503, body: {} };
        if (path === '/api/friends' && method === 'GET') {
          await initialRead;
          if (fixture.armed) {
            fixture.friendsReads++;
            if (fixture.hold) await fixture.hold;
          }
          if (window.offlineFixture) return { status: 502, body: { error: { code: 'friends_service_unavailable' } } };
        }
        if (path === '/api/threads/thr_append_team/withdraw') {
          fixture.withdraws++;
          if (fixture.revoke) {
            fixture.revoke = false;
            return { status: 403, body: { error: { code: 'not_a_member', message: 'not a member' } } };
          }
          if (body.messageId === 'msg_lost') (fixture.keys ??= []).push(body.clientId);
          if (fixture.holdWithdraw) await new Promise(resolve => { fixture.releaseWithdraw = resolve; });
        }
        if (path === '/api/threads/thr_append_team/messages' && fixture.holdSend) {
          await new Promise(resolve => { fixture.releaseSend = resolve; });
          return { status: 200, body: {} };
        }
        const response = await fetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
        if (body?.messageId === 'msg_lost' && fixture.keys.length === 1 && response.ok) {
          await response.json();
          throw new Error('synthetic reply lost after commit');
        }
        const reply = response.status === 204 ? null : await response.json();
        if (path === '/api/local-first/snapshot' && response.ok && !reply?.stale && fixture.failUi) fixture.snapshotSaved = true;
        return { status: response.status, body: reply };
      },
    };
  });
  const focus = () => page.evaluate(() => window.dispatchEvent(new Event('focus')));

  await page.goto(base);
  await expect(page.getByTestId('im-app')).toBeVisible();
  await page.getByTestId('im-nav-chats').click();

  // Bootstrap knows this workspace has a signed-in owner. A slow account read cannot fall back to an anonymous receipt.
  await page.getByTestId('im-chat-thr_append_team').click();
  const unscoped = page.getByTestId('im-append-withdraw-msg_supplement');
  await expect(unscoped).toHaveAttribute('aria-disabled', 'true');
  await unscoped.click({ force: true });
  expect(await page.evaluate(() => window.retryFixture.withdraws)).toBe(0);
  await page.evaluate(() => window.retryFixture.identify());
  await expect(unscoped).toBeEnabled();
  await expect(unscoped).not.toHaveAttribute('aria-disabled', 'true');
  check('withdrawal waits for the identity of an authenticated workspace');

  // The account read fails, so the list offers a retry.
  await page.evaluate(() => { window.offlineFixture = true; });
  await focus();
  const note = page.getByTestId('im-account-sync'), retry = page.getByTestId('im-account-retry');
  await expect(note).toBeVisible();
  await expect(note).toContainText('账号同步暂时不可用');
  await expect(retry).not.toHaveAttribute('aria-busy', 'true');
  await expect(retry).not.toHaveAttribute('aria-disabled', 'true');

  // Hold the read the click starts.
  await page.evaluate(() => { const fixture = window.retryFixture; fixture.armed = true; fixture.friendsReads = 0; fixture.hold = new Promise(resolve => { fixture.release = resolve; }); });
  await retry.click();
  await expect(retry).toHaveAttribute('aria-busy', 'true');
  await expect(retry).toHaveAttribute('aria-disabled', 'true');
  await expect(note).toContainText('正在同步收件箱');
  await expect.poll(() => page.evaluate(() => window.retryFixture.friendsReads)).toBe(1);
  await page.screenshot({ path: join(output, 'account-retry-pending.png') });
  await retry.click({ force: true });
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  await expect(retry).toHaveAttribute('aria-busy', 'true');
  expect(await page.evaluate(() => window.retryFixture.friendsReads)).toBe(1);
  check('the account retry reports progress and ignores a second activation');

  // The held read still fails: the retry settles and the note says what is wrong.
  await page.evaluate(() => { const fixture = window.retryFixture; fixture.hold = null; fixture.release(); });
  await expect(retry).not.toHaveAttribute('aria-busy', 'true');
  await expect(retry).not.toHaveAttribute('aria-disabled', 'true');
  await expect(note).toContainText('账号同步暂时不可用');
  check('a failed account retry returns to an available retry');

  // With the service back, the same retry clears the note.
  await page.evaluate(() => { window.offlineFixture = false; window.retryFixture.armed = false; });
  await retry.click();
  await expect(note).toHaveCount(0);
  check('a successful account retry clears the note');

  // The supplement withdrawal reports its own progress and restores the draft.
  await page.getByTestId('im-chat-thr_append_team').click();
  await expect(page.getByTestId('im-append')).toBeVisible();
  const withdraw = page.getByTestId('im-append-withdraw-msg_supplement');
  await expect(withdraw).toBeVisible();
  await page.evaluate(() => { window.retryFixture.revoke = true; });
  await withdraw.click();
  await expect.poll(() => page.evaluate(() => window.retryFixture.withdraws)).toBe(1);
  await expect(withdraw).not.toHaveAttribute('aria-busy', 'true');
  await expect(withdraw).not.toHaveAttribute('aria-disabled', 'true');
  await expect(page.getByTestId('im-append-restore')).toHaveCount(0);
  check('a definite membership refusal does not block later withdrawals');
  await page.evaluate(() => { const fixture = window.retryFixture; fixture.withdraws = 0; fixture.holdWithdraw = true; });
  await withdraw.click();
  await expect(withdraw).toHaveAttribute('aria-busy', 'true');
  await expect(withdraw).toHaveAttribute('aria-disabled', 'true');
  // The progress is visible in words, not only in attributes, and every other entry stops looking clickable.
  await expect(withdraw).toContainText('正在取回');
  const entries = await page.getByTestId(/^im-append-withdraw-msg_/).evaluateAll(buttons => buttons.map(button => ({
    busy: button.getAttribute('aria-busy'), disabled: button.getAttribute('aria-disabled'),
    opacity: getComputedStyle(button).opacity, cursor: getComputedStyle(button).cursor })));
  const running = entries.find(entry => entry.busy === 'true'), waiting = entries.filter(entry => entry.busy !== 'true');
  // A text button that still runs keeps the accent ink, so the running entry has to differ from it.
  const accentInk = await page.getByTestId('im-append-action-queue').evaluate(button => getComputedStyle(button).color);
  expect(running.opacity).toBe('1');
  expect(running.cursor).toBe('default');
  // The ink change arrives through a 140ms transition, so the settled colour has to be polled rather than read once.
  await expect.poll(() => page.getByTestId('im-append-withdraw-msg_supplement').evaluate(button => getComputedStyle(button).color)).not.toBe(accentInk);
  expect(waiting.length).toBeGreaterThan(0);
  for (const entry of waiting) { expect(entry.disabled).toBe('true'); expect(Number(entry.opacity)).toBeLessThan(1); }
  await expect.poll(() => page.evaluate(() => window.retryFixture.withdraws)).toBe(1);
  await page.screenshot({ path: join(output, 'withdraw-pending.png') });
  await withdraw.click({ force: true });
  await page.getByTestId('im-append-withdraw-msg_later').click({ force: true });
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  expect(await page.evaluate(() => window.retryFixture.withdraws)).toBe(1);
  check('a supplement withdrawal reports progress in words and ignores any other activation');

  await withdraw.focus();
  await page.evaluate(() => { const fixture = window.retryFixture; fixture.holdWithdraw = false; fixture.releaseWithdraw(); });
  await expect(page.getByTestId('im-message-input')).toHaveValue('改成三天');
  await expect(withdraw).toHaveCount(0);
  // Its own control is gone, so the focus belongs where its text went.
  await expect(page.getByTestId('im-message-input')).toBeFocused();
  check('a finished withdrawal restores the draft, drops its own control and moves the focus to the composer');

  const input = page.getByTestId('im-message-input');
  const other = page.getByTestId('im-chat-thr_other_chat');
  const source = page.getByTestId('im-chat-thr_append_origin');
  const restore = page.getByTestId('im-append-restore');
  await source.click();
  const later = page.getByTestId('im-append-withdraw-msg_later');
  await page.evaluate(() => { window.retryFixture.holdWithdraw = true; });
  await later.click();
  await expect(later).toHaveAttribute('aria-busy', 'true');
  await input.fill('原来的草稿');
  await other.click();
  await input.fill('不要覆盖别的会话');
  await page.evaluate(() => {
    const f = window.retryFixture; f.holdWithdraw = false; f.releaseWithdraw();
  });
  await expect.poll(() => server.store.require('thread', team.id).messages.find(m => m.id === 'msg_later').withdrawnAt).toBeTruthy();
  await expect(input).toHaveValue('不要覆盖别的会话');
  await expect(restore).toHaveCount(0);
  await source.click();
  await expect(input).toHaveValue('原来的草稿');
  await expect(later).toHaveCount(0);
  await expect(restore).toBeDisabled();
  await input.fill('');
  await restore.click();
  await expect(input).toHaveValue('补充 later');
  await expect(restore).toHaveCount(0);
  check('a late withdrawal preserves both drafts and stays recoverable only in the initiating chat');

  await input.fill('');
  const lost = page.getByTestId('im-append-withdraw-msg_lost');
  await lost.click();
  await expect(restore).toBeEnabled();
  await page.evaluate(() => {
    const f = window.retryFixture; f.holdWithdraw = true; f.releaseWithdraw = null;
  });
  await restore.click();
  await expect(restore).toHaveAttribute('aria-busy', 'true');
  await expect.poll(() => page.evaluate(() => Boolean(window.retryFixture.releaseWithdraw))).toBe(true);
  const search = page.getByTestId('im-search');
  await search.click();
  await page.evaluate(() => {
    const f = window.retryFixture; f.holdWithdraw = false; f.releaseWithdraw();
  });
  await expect(input).toHaveValue('补充 lost');
  await expect(restore).toHaveCount(0);
  await expect(search).toBeFocused();
  check('restoration preserves the new focus when the user moves to search');
  await expect(lost).toHaveCount(0);
  const keys = await page.evaluate(() => window.retryFixture.keys);
  expect(keys).toHaveLength(2);
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBe(keys[0]);
  check('retry after a lost withdrawal receipt uses the original request identity');

  await page.getByTestId('im-chat-thr_append_team').click();
  await expect(page.getByTestId('im-append-action-queue')).toHaveAttribute('aria-pressed', 'true');
  await input.fill('待提交的补充');
  await page.evaluate(() => { window.retryFixture.holdSend = true; });
  await page.getByTestId('im-send').click();
  await expect.poll(() => page.evaluate(() => Boolean(window.retryFixture.releaseSend))).toBe(true);
  await other.click();
  await expect(input).toHaveValue('不要覆盖别的会话');
  await page.evaluate(() => window.retryFixture.releaseSend());
  await expect(page.getByTestId('im-send')).toBeEnabled();
  await expect(input).toHaveValue('不要覆盖别的会话');
  check('a delayed append completion never clears a different chat draft');
  await page.evaluate(() => { window.retryFixture.failUi = true; });
  await page.getByTestId('im-chat-thr_append_team').click();
  const warning = page.getByTestId('im-local-save-warning');
  await expect(warning).toBeVisible();
  await focus();
  await expect.poll(() => page.evaluate(() => window.retryFixture.snapshotSaved)).toBe(true);
  await expect(warning).toBeVisible();
  await page.getByTestId('im-dismiss-local-warning').click();
  await expect(warning).toHaveCount(0);
  check('a successful account snapshot does not dismiss an unrelated local write failure');
  expect(errors).toEqual([]);
  report.status = 'passed';
} catch (error) {
  report.status = 'failed';
  report.error = error.message;
  if (browser) { const pages = browser.contexts().flatMap(context => context.pages()); for (const open of pages) { await open.screenshot({ path: join(output, 'failure.png') }).catch(() => {}); } }
  process.exitCode = 1;
} finally {
  await browser?.close();
  await server?.close();
  await friends?.close();
  await writeFile(join(output, 'acceptance.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ output, status: report.status, checks, error: report.error }));
}
