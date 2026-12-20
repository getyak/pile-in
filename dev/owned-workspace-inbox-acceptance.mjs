import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';

const require = createRequire(new URL('../apps/desktop/package.json', import.meta.url));
const { chromium, expect } = require('@playwright/test');
const staticRoot = resolve(process.env.AGENTROOM_FRIENDS_STATIC_DIR || 'apps/personal/dist');
const route = process.env.AGENTROOM_DESKTOP_RENDERER_ENTRY || '/';
const contentTypes = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
const server = createServer(async (request, response) => {
  const pathname = new URL(request.url, 'http://localhost').pathname;
  const file = resolve(staticRoot, '.' + (pathname.endsWith('/') ? pathname + 'index.html' : pathname));
  if (!file.startsWith(staticRoot + sep)) { response.writeHead(404).end(); return; }
  try {
    response.setHeader('Content-Type', contentTypes[extname(file)] || 'application/octet-stream');
    response.end(await readFile(file));
  } catch { response.writeHead(404).end(); }
});

await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let browser;
try {
  browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' && { channel: 'chrome' }) });
  const page = await browser.newPage({ viewport: { width: 1200, height: 770 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const rows = [
    { id: 'thr_codex', agentId: 'agent_codex', title: 'Codex', appearance: { color: 'violet', icon: 'auto', avatar: null, avatarAgent: 'codex' } },
    { id: 'thr_synced', agentId: 'agent_synced', title: 'Offline Agent', historyVersion: 'synced' },
    { id: 'thr_claude', agentId: 'agent_claude', title: 'Claude Code' },
  ];
  await page.addInitScript(rows => {
    const sourceId = 'workspace_book';
    const actorCode = 'pile-in-test-owner';
    const requests = new Map();
    const sent = new Map();
    const replyReadTimeout = { status: 504, body: { error: { code: 'friends_timeout', message: '好友服务响应超时，请重试。' } } };
    window.ownedChatRequests = [];
    window.completedReplySubmissions = [];
    window.completedReplyReads = [];
    window.releaseCodexHistory = false;
    window.agentStudioPersonal = {
      onChanged: () => () => {},
      onCommand: () => () => {},
      request: async ({ path, method, body }) => {
        const ok = body => ({ status: 200, body });
        if (path.startsWith('/api/bootstrap')) return ok({
          workspace: { onboardingCompleted: true, displayName: '测试工作区' }, threads: [], connections: [], memories: [], settings: {},
        });
        if (path === '/api/contacts') return ok({ contacts: [] });
        if (path === '/api/approvals') return ok({ approvals: [] });
        if (path === '/api/friends' && method === 'GET') return ok({
          enabled: true, origin: 'https://friends.example.test', auth: { signedIn: true }, relationships: [],
          profile: { code: actorCode, name: '工作区测试' }, localOwnedWorkspaceId: 'workspace_local',
          ownedAgentThreads: { snapshot: 'test', threads: rows.map((row, index) => ({
            ...row, sourceId, sourceName: '测试 MacBook', online: !row.historyVersion, updatedAt: Date.now() - index,
          })) },
        });
        if (path === '/api/friends' && body?.action === 'owned-history-read') {
          const earlier = body.beforeMessageId === 'latest';
          return ok({ online: false, version: 'synced', thread: { id: body.threadId, agentId: body.agentId, title: 'Offline Agent',
            messages: [{ id: earlier ? 'first' : 'latest', role: 'assistant', text: earlier ? 'Earlier reply' : 'Latest reply',
              createdAt: '2026-01-01T00:00:00.000Z' }],
            ...(!earlier && { historyCursor: 'latest', truncated: true }) } });
        }
        if (path === '/api/friends' && body?.action === 'owned-workspace-send-enqueue') {
          window.ownedChatRequests.push(body);
          requests.set(body.clientId, body);
          return ok({ state: 'queued', sourceOnline: false });
        }
        if (path === '/api/friends' && body?.action === 'owned-workspace-send-status') {
          const original = requests.get(body.clientId);
          if (!window.resumeMacBook) return ok({ state: 'queued', sourceOnline: false });
          sent.set(original.threadId, original);
          return ok({ state: 'delivered', messageId: original.threadId + '_sent' });
        }
        if (path === '/api/friends' && body?.action === 'owned-workspace-submit') {
          window.ownedChatRequests.push(body);
          const alreadyAdmitted = requests.has(body.clientId);
          requests.set(body.clientId, body);
          if (body.operation === 'read' && sent.has(body.threadId) && window.fixtureExecutionState === 'completed') {
            window.completedReplySubmissions.push(body.clientId);
            if (!alreadyAdmitted) return replyReadTimeout;
          }
          if (body.operation === 'retry-delivered' && body.threadId === 'thr_claude' &&
              body.messageId === 'thr_claude_sent' && body.runId === 'fixture_failed_run') window.fixtureExecutionState = 'running';
          return ok({ requestId: body.clientId });
        }
        if (path === '/api/friends' && body?.action === 'owned-workspace-result') {
          const command = requests.get(body.requestId);
          const row = rows.find(row => row.id === command?.threadId && row.agentId === command?.agentId);
          if (row) {
            if (row.id === 'thr_codex' && window.denyCodexHistory) {
              return { status: 404, body: { error: { code: 'owned_workspace_unavailable', message: '这个来源会话已不可用。' } } };
            }
            if (row.id === 'thr_codex' && !window.releaseCodexHistory) return ok({ state: 'waiting' });
            if (row.id === 'thr_claude' && window.fixtureMacBookOffline && !window.resumeMacBook) {
              return { status: 503, body: { error: { code: 'owned_workspace_offline', message: '来源 Mac 当前未连接' } } };
            }
            const createdAt = new Date().toISOString();
            const text = (row.id === 'thr_codex' && window.fixtureCodexHistoryText) || row.title + ' 的历史消息';
            const messages = [{ id: row.id + '_history', role: 'assistant', text, createdAt }];
            if (sent.has(row.id)) {
              const outgoing = sent.get(row.id);
              const executionState = window.fixtureExecutionState ?? 'waiting-login';
              messages.push({ id: row.id + '_sent', role: 'user', text: outgoing.text, createdAt, outgoingClientId: outgoing.clientId,
                ...(executionState !== 'completed' && { executionState }),
                ...(executionState === 'failed' && { replyRetryRunId: 'fixture_failed_run' }) });
              if (executionState === 'completed') {
                messages.push({ id: row.id + '_reply', role: 'assistant', text: '只回复一次', createdAt });
                if (command.operation === 'read') {
                  const firstPoll = !window.completedReplyReads.includes(body.requestId);
                  window.completedReplyReads.push(body.requestId);
                  if (firstPoll) return replyReadTimeout;
                }
              }
            }
            return ok({ state: 'complete', thread: { id: row.id, title: row.title, messages } });
          }
        }
        return { status: 404, body: { error: { message: 'Fixture route unavailable' } } };
      },
    };
  }, rows);

  await page.goto(`http://127.0.0.1:${server.address().port}${route}`);
  const main = page.getByTestId('im-main');
  const pane = main.getByTestId('web-owned-workspace-chat');
  const row = id => page.getByTestId('im-owned-chat-workspace_book-' + id);
  await row('thr_synced').click();
  await expect(pane.getByTestId('web-owned-chat-message')).toHaveText('Latest reply');
  await pane.getByTestId('web-owned-history-older').click();
  await expect(pane.getByTestId('web-owned-chat-message')).toHaveText(['Earlier reply', 'Latest reply']);
  assert.equal(await page.evaluate(() => window.ownedChatRequests.some(row => row.threadId === 'thr_synced')), false);
  const codexPortrait = row('thr_codex').getByTestId('im-avatar-image');
  await expect(codexPortrait).toBeVisible();
  const codexImage = await codexPortrait.getAttribute('src');
  await row('thr_codex').click();
  await expect(pane.getByTestId('im-avatar-image')).toHaveAttribute('src', codexImage);
  const composer = pane.getByTestId('web-owned-chat-input');
  await expect(composer).toBeInViewport();
  await expect(composer).toBeEditable();
  await expect(page.getByTestId('im-owned-workspace-chat')).toHaveCount(1);
  await page.evaluate(() => { window.releaseCodexHistory = true; });
  await expect(pane).toHaveAttribute('data-thread-id', 'thr_codex');
  await expect(composer).toBeEditable();
  await expect(pane.getByTestId('web-owned-chat-message')).toHaveText('Codex 的历史消息');
  await expect(row('thr_codex')).toHaveAttribute('aria-current', 'true');

  await row('thr_claude').click();
  await expect(pane).toHaveAttribute('data-thread-id', 'thr_claude');
  await expect(pane.getByTestId('web-owned-chat-message')).toHaveText('Claude Code 的历史消息');
  await expect(row('thr_claude')).toHaveAttribute('aria-current', 'true');
  await expect(row('thr_codex')).not.toHaveAttribute('aria-current', 'true');
  await expect(composer).toBeInViewport();
  await page.evaluate(() => { window.releaseCodexHistory = false; });
  await row('thr_codex').click();
  await expect(pane.getByTestId('web-owned-chat-message')).toHaveText('Codex 的历史消息');
  await page.evaluate(() => {
    window.fixtureCodexHistoryText = 'Codex 背景同步的新消息';
    window.releaseCodexHistory = true;
  });
  await expect(pane.getByTestId('web-owned-chat-message')).toHaveText('Codex 背景同步的新消息');
  await row('thr_claude').click();
  await expect(pane.getByTestId('web-owned-chat-message')).toHaveText('Claude Code 的历史消息');
  await page.evaluate(() => { window.fixtureMacBookOffline = true; });
  await composer.fill('只发到 Claude 的测试消息');
  await pane.getByTestId('web-owned-chat-send').click();
  await expect(composer).toHaveValue('');
  const queued = pane.getByTestId('web-owned-chat-outbox-message');
  await expect(queued).toContainText('只发到 Claude 的测试消息');
  await expect(queued).not.toContainText('已排队');
  const receipt = pane.getByTestId('message-delivery-receipt');
  await expect(receipt).toHaveAttribute('data-status', 'queued');
  await expect(receipt).toContainText('等待 测试 MacBook 上线');
  await composer.fill('下一条还没发送的草稿');
  await row('thr_codex').click();
  await page.evaluate(() => { window.resumeMacBook = true; });
  await row('thr_claude').click();
  const delivered = pane.getByTestId('web-owned-chat-message').filter({ hasText: '只发到 Claude 的测试消息' });
  await expect(delivered).toHaveCount(1);
  await expect(delivered.getByTestId('web-owned-chat-execution')).toHaveCount(0);
  await expect(receipt).toHaveAttribute('data-status', 'delivered');
  await receipt.getByTestId('message-delivery-detail-toggle').click();
  await expect(receipt).toContainText('已保存到 测试 MacBook 的原会话');
  const activity = pane.getByTestId('web-owned-chat-execution');
  await expect(activity).toHaveAttribute('data-status', 'waiting-login');
  await expect(activity).toContainText('在 测试 MacBook 登录 Claude Code 后自动继续。');
  await activity.getByTestId('conversation-agent-login-guide').click();
  await expect(activity).toContainText('claude auth login');
  await expect(queued).toHaveCount(0);
  const evidenceDir = process.env.AGENTROOM_STATUS_EVIDENCE_DIR;
  if (evidenceDir) await pane.screenshot({ path: resolve(evidenceDir, 'waiting-login.png') });
  await page.setViewportSize({ width: 430, height: 780 });
  await expect(activity).toBeInViewport();
  assert.ok(await activity.evaluate(element => element.scrollWidth <= element.clientWidth + 1));
  if (evidenceDir) await pane.screenshot({ path: resolve(evidenceDir, 'waiting-login-narrow.png') });
  await page.setViewportSize({ width: 1200, height: 770 });

  await page.evaluate(() => { window.fixtureExecutionState = 'running'; });
  await expect(activity).toHaveAttribute('data-status', 'running');
  await page.evaluate(() => { window.fixtureExecutionState = 'failed'; });
  await expect(activity).toHaveAttribute('data-status', 'failed');
  if (evidenceDir) await pane.screenshot({ path: resolve(evidenceDir, 'reply-failed.png') });
  await activity.getByRole('button', { name: '重新运行' }).click();
  await expect(activity).toHaveAttribute('data-status', 'running');
  await page.evaluate(() => { window.fixtureExecutionState = 'completed'; });
  await expect(pane.getByTestId('web-owned-chat-message').filter({ hasText: '只回复一次' })).toHaveCount(1, { timeout: 10_000 });
  await expect(delivered).toHaveCount(1);
  await expect(activity).toHaveCount(0);
  const answer = pane.getByTestId('web-owned-chat-message').filter({ hasText: '只回复一次' });
  for (const [message, other, mine] of [[delivered, answer, true], [answer, delivered, false]]) {
    await other.focus();
    await message.hover();
    const trigger = message.getByTestId('message-tools-trigger');
    await expect(trigger).toHaveCSS('opacity', '1');
    await expect(other.getByTestId('message-tools-trigger')).toHaveCSS('opacity', '0');
    const bubble = await message.boundingBox();
    const button = await trigger.boundingBox();
    assert.ok(mine ? button.x + button.width <= bubble.x : button.x >= bubble.x + bubble.width);
    assert.ok(Math.abs(button.y + button.height / 2 - bubble.y - bubble.height / 2) <= 1);
    if (evidenceDir) await pane.screenshot({ path: resolve(evidenceDir, mine ? 'sent-tools.png' : 'reply-tools.png') });
  }
  await answer.getByTestId('message-tools-trigger').click();
  await answer.getByTestId('im-reply-message').click();
  await expect(composer).toBeFocused();
  await pane.getByTestId('im-cancel-reply').click();
  await expect.poll(() => page.evaluate(() => window.completedReplySubmissions.length)).toBeGreaterThanOrEqual(2);
  const replySubmissions = await page.evaluate(() => window.completedReplySubmissions.slice(0, 2));
  assert.equal(replySubmissions[1], replySubmissions[0], 'Recover the relay admission with the same client ID');
  const replyReads = await page.evaluate(() => window.completedReplyReads.slice(0, 2));
  assert.equal(replyReads.length, 2);
  assert.equal(replyReads[1], replyReads[0], 'Recover the completed reply with the same read request');
  const commands = await page.evaluate(() => window.ownedChatRequests);
  assert.deepEqual(commands.filter(command => command.action === 'owned-workspace-send-enqueue').map(({ threadId, agentId }) =>
    ({ threadId, agentId })), [{ threadId: 'thr_claude', agentId: 'agent_claude' }]);
  assert.equal(commands.filter(command => command.operation === 'retry-delivered').length, 1);

  await page.setViewportSize({ width: 430, height: 780 });
  await expect(composer).toBeInViewport();
  assert.ok(await pane.evaluate(element => element.scrollWidth <= element.clientWidth + 1));
  await pane.getByTestId('web-owned-chat-back').click();
  await expect(row('thr_codex')).toBeInViewport();
  await row('thr_codex').click();
  await expect(pane).toHaveAttribute('data-thread-id', 'thr_codex');
  await expect(pane.getByTestId('web-owned-chat-message')).toHaveText('Codex 背景同步的新消息');
  await page.evaluate(() => {
    window.denyCodexHistory = true;
    window.dispatchEvent(new Event('online'));
  });
  await expect(pane.getByRole('alert')).toContainText('这个来源会话已不可用。');
  await expect(pane.getByTestId('web-owned-chat-message')).toHaveCount(0);
  await page.evaluate(() => { window.releaseCodexHistory = false; window.denyCodexHistory = false; });
  await pane.getByTestId('web-owned-chat-back').click();
  await row('thr_claude').click();
  await pane.getByTestId('web-owned-chat-back').click();
  await row('thr_codex').click();
  await expect(pane.getByTestId('web-owned-chat-input')).toBeVisible();
  await expect(pane).not.toContainText('正在连接来源 Mac…');
  await expect(pane.getByTestId('web-owned-chat-message')).toHaveCount(0);
  assert.deepEqual(errors, []);
  console.log('PASS synced Mac conversations recover a single reply after read timeouts and remain usable on narrow windows');
} finally {
  await browser?.close();
  server.close();
}
