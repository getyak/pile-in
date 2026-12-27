import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { openFriendsService } from '../apps/personal/server/friends-service.mjs';
import { officialFeedbackFromEnv } from '../apps/personal/server/official-feedback.mjs';

const { chromium, expect } = createRequire(new URL('../apps/desktop/package.json', import.meta.url))('@playwright/test');
const evidence = process.env.AGENTROOM_EVIDENCE_DIR;
assert.ok(evidence);
await mkdir(evidence, { recursive: true, mode: 0o700 });
const dataDir = await mkdtemp(join(tmpdir(), 'feedback-qa-'));
const origin = 'https://app.pilein.im';
const otp = new Map(), posts = [], errors = [];
const live = process.env.PILE_IN_SOL_QA === '1';
const model = live ? officialFeedbackFromEnv({ ...process.env, PILE_IN_FEEDBACK: '1' }) : undefined;
const issueURL = 'https://api.github.com/repos/getyak/pile-in/issues/236';
const issue = { url: issueURL, number: 236, title: 'Codex detection', body: 'Windows', state: 'open',
  comments: 0, locked: false, updated_at: '2026-12-01' };
const config = {
  key: model?.key || 'qa', getToken: async () => 'qa',
  async request(url, init) {
    if (url === 'https://api.openai.com/v1/responses') {
      if (JSON.parse(init.body).input.some(item => item.content === '如何接入电脑？')) {
        return Response.json({ status: 'completed', output: [{ type: 'message', content: [
          { type: 'output_text', text: '打开连接一台电脑，按提示完成配对。' },
        ] }] });
      }
      if (live) return model.request(url, init);
      const has = name => JSON.parse(init.body).tools.some(item => item.name === name);
      const call = (name, args = {}) => Response.json({ status: 'completed', output: [{ type: 'function_call',
        name, call_id: randomUUID(), arguments: JSON.stringify(args) }] });
      if (has('list_issues')) return call('list_issues');
      if (posts.length) {
        if (has('read_issue')) return call('read_issue', { number: 236 });
        return call('draft_comment', { number: 236, body: '安装目录名含有空格时，检测不到 Codex。', reply: '这条复现条件可以补充到 #236。' });
      }
      return Response.json({ status: 'completed', output: [{ type: 'function_call', name: 'draft_issue',
        arguments: JSON.stringify({ title: '取消搜索后无法返回群聊', body: '打开群聊，搜索后点击取消。预期返回聊天，实际搜索框仍在。' }) }] });
    }
    if (url === 'https://api.github.com/user') return Response.json({ login: 'kubbot' });
    if (url.startsWith('https://api.github.com/search/issues?')) return Response.json({ total_count: 1, items: [issue] });
    if (url === issueURL) return Response.json(issue);
    if (url === issueURL + '/comments') {
      posts.push(JSON.parse(init.body));
      return Response.json({ issue_url: issueURL, id: 789, user: { login: 'kubbot' } }, { status: 201 });
    }
    assert.equal(url, 'https://api.github.com/repos/getyak/pile-in/issues');
    posts.push(JSON.parse(init.body));
    return Response.json({ number: 123, user: { login: 'kubbot' } }, { status: 201 });
  },
};
const service = await openFriendsService({ dataDir, origin, feedbackOptions: config,
  staticDir: resolve('apps/personal/dist'), sendCode: async (email, code) => otp.set(email, code) });
const local = 'http://127.0.0.1:' + service.port;
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  async function user(name) {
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
    const { profile, officialFeedback } = await act('auth-verify', { name, challengeId, code: otp.get(email.toLowerCase()) });
    assert.ok(officialFeedback && cookie);
    return { act, code: profile.code, cookie };
  }
  const newcomer = await user('Piper');
  const host = await user('Willow');
  config.admin = host.code;
  const a = await user('Robin'), b = await user('Momo');
  for (const account of [a, b]) {
    const { relationship } = await account.act('request', { code: host.code, version: 0 });
    await host.act('respond', { code: account.code, version: relationship.version, decision: 'accept' });
  }
  const { room } = await host.act('group-create', { people: [a.code,b.code], title: '周末散步', clientId: randomUUID() });
  const groupId = room.id;
  await a.act('group-answer', { groupId, decision: 'join' });
  await host.act('group-send', { groupId, text: '周末一起去公园吗？', clientId: randomUUID() });
  await b.act('group-answer', { groupId, decision: 'join' });
  const inbox = await (await fetch(local + '/api/friends', { headers: { Cookie: host.cookie } })).json();
  assert.deepEqual(inbox.friendInbox.groupUnread, []);
  const unread = await host.act('read-position', { groupId, actorCode: host.code });
  assert.equal(unread.messageId, null);
  const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1120, height: 780 }, serviceWorkers: 'block' });
  let sends = 0, interrupted = false;
  // All traffic, including login cookies, stays on the disposable loopback listener.
  const serve = (session, profile) => session.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== origin) return route.abort();
    try {
      const headers = { Origin: origin, Cookie: profile.cookie, 'Accept-Language': 'zh-CN' };
      if (req.method() === 'POST') headers['Content-Type'] = 'application/json';
      if (url.pathname === '/api/friends' && req.method() === 'POST') {
        const { action } = req.postDataJSON();
        if (profile === host && action === 'feedback-send') sends++;
        if (action === 'feedback-view' && sends === 1 && !interrupted) {
          interrupted = true;
          await route.abort('timedout');
          return;
        }
      }
      const result = await fetch(local + url.pathname + url.search, { method: req.method(), headers,
        body: req.postDataBuffer() ?? undefined, redirect: 'manual' });
      const reply = Object.fromEntries(result.headers);
      delete reply['content-encoding'];
      delete reply['content-length'];
      await route.fulfill({ status: result.status, headers: reply, body: Buffer.from(await result.arrayBuffer()) });
    } catch { await route.abort().catch(() => {}); }
  });
  const first = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1264, height: 710 }, serviceWorkers: 'block' });
  await serve(first, newcomer);
  const welcome = await first.newPage();
  welcome.on('pageerror', error => errors.push(error.message));
  welcome.on('console', msg => { if (['warning', 'error'].includes(msg.type())) errors.push(msg.text().slice(0, 120)); });
  await welcome.goto(origin + '/app');
  assert.ok(await welcome.title());
  const entry = welcome.getByTestId('web-scout-conversation');
  await expect(entry.getByTestId('web-agent-unread')).toHaveText('1');
  const input = welcome.getByTestId('web-agent-input');
  await expect(input).toBeInViewport();
  await welcome.screenshot({ animations: 'disabled', path: join(evidence, 'welcome-support.png') });
  await input.fill('如何接入电脑？');
  await entry.click();
  await expect(input).toHaveValue('如何接入电脑？');
  await expect(entry.getByTestId('web-agent-unread')).toHaveCount(0);
  await welcome.setViewportSize({ width: 390, height: 844 });
  await welcome.emulateMedia({ colorScheme: 'dark' });
  await expect(welcome.getByTestId('web-agent-send')).toBeEnabled();
  await welcome.screenshot({ animations: 'disabled', path: join(evidence, 'welcome-support-mobile.png') });
  await welcome.getByTestId('web-agent-send').click();
  await expect(welcome.getByTestId('web-agent-turn')).toContainText('按提示完成配对');
  await expect(input).toHaveValue('');
  await welcome.setViewportSize({ width: 1264, height: 710 });
  await input.fill('第二个问题');
  await welcome.getByTestId('feedback-contact').click();
  await expect(input).toHaveValue('第二个问题');
  await welcome.reload();
  await expect(welcome.getByTestId('web-agent-turn')).toHaveCount(1);
  await expect(welcome.getByTestId('web-agent-turn')).toContainText('按提示完成配对');
  await first.close();
  await serve(context, host);
  const page = await context.newPage();
  page.on('pageerror', err => errors.push(err.message));
  page.on('console', msg => {
    if (interrupted && msg.text().includes('net::ERR_TIMED_OUT') && msg.location().url === origin + '/api/friends') return;
    if (['error','warning'].includes(msg.type())) errors.push(msg.text().slice(0, 120));
  });
  const id = value => page.getByTestId(value);
  await page.goto(origin + '/app?group=' + groupId);
  assert.ok(await page.title());
  await expect(id('group-join')).toHaveCount(2);
  await expect(id('group-join').last()).toContainText('Momo');
  await expect(id('friends-group-message')).toHaveCount(1);
  await page.screenshot({ path: join(evidence, 'joins.png') });
  const dialogs = id('web-chat-dialogs');
  await expect(id('feedback-contact')).toHaveCount(0);
  await expect(id('web-official-welcome-link')).toHaveText('来都来了');
  await expect(dialogs.getByTestId('web-conversation-row').first()).toContainText('周末散步');
  const scope = async value => {
    await id('web-chat-more').click();
    await id('web-filter-' + value).click();
  };
  await scope('human');
  await expect(id('feedback-contact')).toHaveCount(0);
  await expect(id('web-official-welcome-link')).toHaveCount(0);
  await scope('agent');
  await expect(id('feedback-contact')).toHaveCount(0);
  await expect(id('web-scout-conversation')).toBeVisible();
  await scope('group');
  await expect(id('web-official-welcome-link')).toBeVisible();
  await expect(id('feedback-contact')).toHaveCount(0);
  await id('web-clear-scope').click();
  await id('web-scout-conversation').click();
  await id('web-bot-explore').click();
  await id('bot-report').click();
  await expect(id('registration-notice')).toHaveCount(2);
  await user('Nova');
  await expect(id('registration-notice')).toHaveCount(3, { timeout: 18000 });
  const send = async () => {
    await id('web-agent-input').fill('Pile In iPhone 版群聊页点搜索，再点取消后搜索框仍占满屏幕且无法返回聊天。每次都能复现，预期回到群聊。请整理一个中文 bug issue。');
    await id('web-agent-send').click();
    await id('feedback-confirm').waitFor({ timeout: 100000 });
    assert.equal(posts.length, 0);
  };
  await send();
  assert.ok(interrupted);
  const guidePage = await context.newPage();
  await guidePage.goto(origin + '/app?guide=usage');
  await expect(guidePage.getByTestId('web-guide-review')).toBeVisible();
  await guidePage.getByTestId('web-agent-input').fill('如何接入电脑？');
  await expect(guidePage.getByTestId('web-agent-send')).toBeDisabled();
  await guidePage.close();
  assert.equal(sends, 1);
  await expect(dialogs.getByTestId('web-conversation-row').first()).toContainText('Pile In Bot · 产品反馈', { timeout: 18000 });
  const pip = id('web-conversation-row').filter({ has: id('feedback-contact') });
  for (const pinned of [true, false]) {
    await id('feedback-contact').click({ button: 'right' });
    await pip.getByTestId('web-chat-organization-pinned').click();
    await expect(id('web-chat-pinned-section').getByTestId('feedback-contact')).toHaveCount(Number(pinned));
  }
  await page.screenshot({ path: join(evidence, 'draft.png') });
  await expect(id('web-agent-message').first()).toContainText('取消');
  await id('web-agent-search-toggle').click();
  await id('web-agent-search').fill('不应命中此测试词');
  await expect(id('feedback-card')).toHaveCount(0);
  await id('web-agent-search-toggle').click();
  await id('feedback-cancel').click();
  await expect(id('feedback-confirm')).toHaveCount(0);
  // Keep both histories off the network. Assert actual content and input
  // readiness, including the final painted frame, not just route selection.
  let release;
  const held = new Promise(resolve => { release = resolve; });
  const stall = async route => {
    const request = route.request();
    if (request.method() === 'POST' && ['feedback-view', 'group-view'].includes(request.postDataJSON().action)) await held;
    await route.fallback();
  };
  await page.route('**/api/friends', stall);
  const times = [];
  try {
    for (let i = 0; i < 10; i++) {
      for (const [row, content, editor] of [
        ['web-group-conversation', 'friends-group-message', 'friends-group-input'],
        ['feedback-contact', 'feedback-card', 'web-agent-input'],
      ]) {
        const elapsed = await page.evaluate(async ({ row, content, editor }) => {
          const find = id => document.querySelector('[data-testid="' + id + '"]');
          const started = performance.now();
          find(row).click();
          const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
          do {
            await frame();
            if (/正在读取会话|正在打开会话|正在同步会话/.test(document.body.innerText)) throw Error('Loading text flashed');
            const field = find(editor);
            if (field?.checkVisibility() && !field.readOnly && !field.disabled && find(content)?.checkVisibility()) {
              await frame();
              return Math.round(performance.now() - started);
            }
          } while (performance.now() - started < 1000);
          throw Error('Conversation not ready: ' + row + ' ' + !!find(content) + ' ' + !!find(editor));
        }, { row, content, editor });
        times.push(elapsed);
        assert.ok(elapsed < 1000);
      }
    }
  } finally {
    release();
    await page.unroute('**/api/friends', stall);
  }
  console.log('PASS cached group and agent, blocked network, click-to-paint ms', JSON.stringify(times));
  await id('web-agent-message').first().hover();
  await id('im-reply-message').first().click();
  await expect(id('im-reply-preview')).toContainText('取消');
  await expect(id('web-agent-input')).toBeFocused();
  const replyEditor = id('web-agent-input');
  const previousDraft = await replyEditor.inputValue();
  await replyEditor.fill('只取消引用，保留这一行。');
  await page.screenshot({ animations: 'disabled', path: join(evidence, 'reply-draft.png') });
  const cancel = id('im-cancel-reply');
  const box = await cancel.boundingBox();
  assert.ok(box && box.width >= 44 && box.height >= 44, 'quote cancellation has a 44px target');
  await cancel.press('Enter');
  await expect(id('im-reply-preview')).toHaveCount(0);
  await expect(replyEditor).toBeFocused();
  await expect(replyEditor).toHaveValue('只取消引用，保留这一行。');
  await replyEditor.fill(previousDraft);
  await page.reload();
  await expect(id('web-agent-chat')).toBeVisible();
  await id('web-agent-message').first().hover();
  await id('im-reply-message').first().click();
  await id('web-agent-search-toggle').click();
  await id('web-agent-search').fill('不应命中此测试词');
  await send();
  await expect(id('web-agent-search')).toHaveCount(0);
  await expect(id('feedback-confirm')).toBeVisible();
  await expect(id('im-reply-quote')).toHaveCount(1);
  await id('im-reply-quote').click();
  await expect(id('web-agent-message').first()).toBeFocused();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: join(evidence, 'mobile.png') });
  await expect(id('feedback-confirm')).toBeInViewport();
  await page.screenshot({ path: join(evidence, 'mobile.png') });
  await id('feedback-confirm').click();
  await expect(id('feedback-issue')).toBeVisible();
  assert.equal(posts.length, 1);
  if (!live) {
    await id('web-agent-input').fill('请把 Windows 安装路径带空格的复现追加到 #236。');
    await id('web-agent-send').click();
    await expect(id('feedback-target')).toHaveAttribute('href', 'https://github.com/getyak/pile-in/issues/236');
    await expect(id('feedback-confirm')).toBeInViewport();
    await page.screenshot({ path: join(evidence, 'comment.png') });
    assert.equal(posts.length, 1);
    await id('feedback-confirm').click();
    await expect(id('feedback-issue').last()).toHaveAttribute('href', 'https://github.com/getyak/pile-in/issues/236#issuecomment-789');
    assert.deepEqual(posts[1], { body: '安装目录名含有空格时，检测不到 Codex。' });
  }
  assert.equal((await b.act('feedback-view', { actorCode: b.code })).items.length, 0);
  assert.deepEqual(errors, []);
  console.log('PASS: first guide exchange, five verified accounts, two joins, three admin notices including one while idle, cancel, reload, isolated confirmation, mock GitHub. Live Sol:', live);
} finally {
  await browser.close();
  await service.close();
  await rm(dataDir, { recursive: true, force: true });
}
