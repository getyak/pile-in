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
    { id: 'thr_group', sourceId: 'workspace_local', agentId: 'group', accountKind: 'group', title: '周末计划' },
    { id: 'thr_agent', sourceId: 'workspace_local', agentId: 'local', accountKind: 'agent', title: '资料助手' },
    { id: 'thr_codex', agentId: 'agent_codex', title: 'Codex', appearance: { color: 'violet', icon: 'auto', avatar: null, avatarAgent: 'codex' } },
    { id: 'thr_synced', agentId: 'agent_synced', title: 'Offline Agent', historyVersion: 'synced' },
    { id: 'thr_claude', agentId: 'agent_claude', title: 'Claude Code' },
    { id: 'thr_human', agentId: 'dialog', accountKind: 'human', title: '林岚' },
  ];
  await page.addInitScript(rows => {
    const sourceId = 'workspace_book';
    const actorCode = 'pile-in-test-owner';
    const requests = new Map();
    const readKey = 'workspace/workspace_local/thr_agent';
    let readThrough = 0;
    window.agentReadAttempts = [];
    window.failAgentReads = true;
    const sent = new Map();
    const replyReadTimeout = { status: 504, body: { error: { code: 'friends_timeout', message: '好友服务响应超时，请重试。' } } };
    const approval = (id, threadId, pending = false) => ({
      id, threadId, threadTitle: rows.find(row => row.id === threadId).title, version: 1, title: '读取网页',
      contact: { id: 'local', name: '资料助手', kind: 'agent', color: 'blue' }, choices: [],
      webPermission: { tool: 'web_fetch', canRemember: false }, createdAt: id === 'map' ? '2026-01-01T01:12:23Z' : id === 'route' ? '2026-01-01T01:16:43Z' : '2026-01-01T01:20:00Z',
      preview: { arguments: { url: 'https://' + id + '.example.test/path?view=full' } },
      state: pending ? 'pending' : 'decided', decision: pending ? null : { choice: 'approve', basis: 'web_auto' },
    });
    const approvals = [approval('map', 'thr_group'), approval('route', 'thr_group'), approval('weather', 'thr_group', true),
      approval('notes', 'thr_agent', true)];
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
          workspace: { onboardingCompleted: true, displayName: '测试工作区' }, threads: [{ id: 'thr_agent', kind: 'direct', title: '资料助手', updatedAt: new Date().toISOString(),
            memberIds: ['self', 'local'], unreadCount: 3, readSequence: 3, readBaseline: 0, conversationPreferenceKey: readKey }],
          connections: [], memories: [], settings: {},
        });
        if (path === '/api/contacts') return ok({ contacts: [] });
        if (path === '/api/approvals') return ok({ approvals });
        const request = approvals.find(item => path === '/api/decisions/' + item.id);
        if (request && body.choice === 'reject') {
          Object.assign(request, { state: 'decided', decision: { choice: 'reject' } });
          return ok({});
        }
        if (path === '/api/friends' && body?.action === 'conversation-read' && body.key === readKey) {
          window.agentReadAttempts.push(body.sequence);
          if (window.failAgentReads) return replyReadTimeout;
          readThrough = body.sequence;
          return ok({ read: { key: readKey, sequence: readThrough, version: 0, manualUnread: false } });
        }
        if (path === '/api/friends' && method === 'GET') return ok({
          enabled: true, origin: 'https://friends.example.test', auth: { signedIn: true }, relationships: [],
          profile: { code: actorCode, name: '工作区测试' }, localOwnedWorkspaceId: 'workspace_local',
          conversationPreferenceSources: ['workspace_local', sourceId],
          conversationReads: [{ key: readKey, version: 0, manualUnread: false, sequence: readThrough }],
          ownedAgentThreads: { snapshot: 'test', threads: rows.map((row, index) => ({
            sourceId, ...row, sourceName: '测试 MacBook', online: !row.historyVersion, updatedAt: Date.now() - index,
            ...(['thr_agent', 'thr_claude'].includes(row.id) && { readSequence: 1, readBaseline: 0 }),
            preview: { kind: 'text', mine: row.id === 'thr_group', at: Date.now() - index,
              text: row.id === 'thr_group' ? '那就从木桥折返。再帮我看看天气。' : row.id === 'thr_synced' ? 'Latest reply' : row.title + ' 的历史消息' },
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
          if (window.rejectNextSend) {
            window.rejectNextSend = false;
            window.rejectedSend = body;
          }
          return ok({ state: 'queued', sourceOnline: false });
        }
        if (path === '/api/friends' && body?.action === 'owned-workspace-send-status') {
          const original = requests.get(body.clientId);
          if (window.rejectedSend?.clientId === body.clientId) return ok({ state: 'unavailable' });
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
            if (row.id === 'thr_group') {
              const chat = ['周六想去湖边散步。', '湖边有两条步道，南门可以直接到湖畔。', '从南门出发，帮我看看怎么走。', '从南门出发，沿湖走到观景台大约要半个小时。', '路上有补水点吗？',
                '游客中心和码头旁边各有一个。', '把集合地点定在游客中心吧。', '好。沿湖步道有两段在修，建议从东侧绕行。',
                '能不能把路线缩短一点？', '可以从木桥折返，全程约三公里。', '那就从木桥折返。再帮我看看天气。'];
              messages.splice(0, 1, ...chat.map((text, index) => ({ id: 'walk-' + index, text, createdAt,
                role: index % 2 ? 'assistant' : 'user', ...(index === 0 && { queued: true, executionState: 'failed' }) })));
            }
            if (row.id === window.rejectedSend?.threadId) {
              messages.push({ id: row.id + '_rejected', role: 'user', text: window.rejectedSend.text, createdAt,
                queued: true, executionState: 'failed', outgoingClientId: window.rejectedSend.clientId });
            }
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
            return ok({ state: 'complete', thread: { id: row.id, title: row.title, messages, ...(row.id === 'thr_agent' && { readSequence: 1 }) } });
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
  const menu = pane.getByTestId('web-chat-organization-menu');
  const openHistory = pane.getByTestId('im-chat-approval-history-open');
  const history = page.getByTestId('im-chat-approval-history');
  const capture = async name => {
    if (process.env.AGENTROOM_STATUS_EVIDENCE_DIR) await page.screenshot({ path: resolve(process.env.AGENTROOM_STATUS_EVIDENCE_DIR, name) });
  };
  const groupRow = page.getByTestId('im-owned-chat-workspace_local-thr_group');
  const agentRow = page.getByTestId('im-owned-chat-workspace_local-thr_agent');
  const total = page.getByTestId('im-unread-total');
  await expect(agentRow.getByTestId('im-chat-preview')).toContainText('资料助手 的历史消息');
  await expect(total).toHaveText('1');
  await row('thr_human').click();
  const reply = pane.getByTestId('web-owned-chat-message');
  await expect(reply).toHaveText('林岚 的历史消息');
  await expect(reply).toHaveAttribute('data-speaker', 'human');
  await page.evaluate(() => { document.hasFocus = () => false; });
  await agentRow.click();
  await expect(reply.last()).toBeInViewport();
  await expect(reply.last()).toHaveAttribute('data-speaker', 'agent');
  const checkAfterPaint = () => page.evaluate(() => new Promise(resolve =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve(window.agentReadAttempts.length)))));
  assert.equal(await checkAfterPaint(), 0);
  await page.evaluate(() => {
    delete document.hasFocus;
    window.cover = document.body.appendChild(document.createElement('dialog'));
    window.cover.showModal();
    window.dispatchEvent(new Event('online'));
  });
  assert.equal(await checkAfterPaint(), 0);
  await page.evaluate(() => { window.cover.close(); window.cover.remove(); window.dispatchEvent(new Event('online')); });
  await expect.poll(() => page.evaluate(() => window.agentReadAttempts.length)).toBeGreaterThan(0);
  const badge = agentRow.getByTestId(/^im-unread-/);
  await expect(badge).toHaveText('1');
  await expect(total).toHaveText('1');
  await page.evaluate(() => { window.failAgentReads = false; });
  // No scroll, focus, reconnect or revision change to trigger the next attempt.
  await expect(total).toHaveCount(0, { timeout: 10000 });
  await expect(badge).toHaveCount(0);
  assert.deepEqual([...new Set(await page.evaluate(() => window.agentReadAttempts))], [1]);
  const remoteUnread = page.getByTestId('im-friends-unread-total');
  await expect(remoteUnread).toBeVisible();
  await page.getByTestId('im-nav-contacts').click();
  await expect(remoteUnread).toBeVisible();
  await page.getByTestId('im-nav-chats').click();
  await expect(groupRow.getByTestId('im-chat-preview')).toContainText('你：那就从木桥折返');
  await expect(row('thr_synced').getByTestId('im-chat-preview')).toContainText('Latest reply');
  await expect(row('thr_synced')).not.toContainText('测试 MacBook');
  await page.getByTestId('im-filter-toggle').click();
  await capture('source-filter.png');
  await page.getByTestId('im-filter-device-workspace_local').click();
  await page.getByTestId('im-filter-toggle').click();
  await page.getByTestId('im-filter-group').click();
  await expect(groupRow).toBeVisible();
  await expect(row('thr_synced')).toHaveCount(0);
  await expect(page.getByTestId('im-owned-chat-workspace_local-thr_agent')).toHaveCount(0);
  await page.getByTestId('im-filter-device-clear').click();
  await page.getByTestId('im-filter-clear').click();
  await groupRow.click();
  const groupMessages = pane.getByTestId('web-owned-chat-message');
  await expect(groupMessages).toHaveCount(11);
  await expect(pane.getByTestId('web-owned-chat-delivery')).toHaveText('无法送达');
  await expect(pane.getByTestId('web-owned-chat-execution')).toHaveCount(0);
  await expect(pane.getByTestId('personal-decision')).toHaveCount(1);
  await expect(pane.getByTestId('personal-decision-scope')).toHaveText('https://weather.example.test/path?view=full');
  await expect(pane.getByTestId('permission-actor')).toHaveText('资料助手');
  await expect(pane.getByTestId('permission-access')).toHaveAttribute('data-access', 'read');
  const draft = pane.getByTestId('web-owned-chat-input');
  await draft.fill('周六上午出发');
  const deny = await pane.getByTestId('personal-decision-reject').boundingBox();
  const approve = await pane.getByTestId('personal-decision-approve').boundingBox();
  assert.ok(deny && approve && deny.x < approve.x && Math.abs(deny.y - approve.y) < 2);
  await capture('group-read-request.png');
  await pane.getByTestId('personal-decision-reject').click();
  await expect(pane.getByTestId('im-inline-decision')).toHaveCount(0);
  await expect(history).toHaveCount(0);
  await expect(draft).toHaveValue('周六上午出发');
  await groupMessages.last().scrollIntoViewIfNeeded();
  await capture('group-chat.png');
  await groupMessages.first().scrollIntoViewIfNeeded();
  await expect(groupMessages.first()).toBeInViewport({ ratio: 1 });
  const position = await groupMessages.first().boundingBox();
  await menu.click();
  await expect(openHistory).toContainText('3');
  await capture('group-menu.png');
  await openHistory.click();
  await expect(history.getByTestId('personal-decision')).toHaveCount(3);
  await expect(history.getByTestId('personal-decision-reject')).toHaveCount(0);
  await expect(history.getByTestId('im-chat-approval-host')).toHaveText(['map.example.test', 'route.example.test', 'weather.example.test']);
  await expect(history.getByTestId('personal-decision-preview').first()).toBeHidden();
  await capture('group-history.png');
  await history.getByTestId('personal-decision-preview-open').first().click();
  await expect(history.getByTestId('personal-decision-preview').first()).toContainText('https://map.example.test/path?view=full');
  await page.keyboard.press('Escape');
  await expect(history).toHaveCount(0);
  await expect(menu).toBeFocused();
  await expect(draft).toHaveValue('周六上午出发');
  assert.deepEqual(await groupMessages.first().boundingBox(), position);
  await page.setViewportSize({ width: 390, height: 640 });
  await menu.click();
  await openHistory.click();
  await expect(history).toBeInViewport();
  await history.getByTestId('personal-decision-preview-open').first().click();
  const modal = await page.getByTestId('personal-modal').boundingBox();
  assert.ok(modal && modal.y > 0 && Math.abs(modal.x * 2 + modal.width - 390) < 1);
  await capture('group-narrow-preview.png');
  assert.ok(await history.evaluate(node => node.scrollWidth <= node.clientWidth && node.scrollHeight > node.clientHeight));
  await history.getByTestId('im-chat-approval-record').last().scrollIntoViewIfNeeded();
  await capture('group-narrow.png');
  await page.getByTestId('personal-modal-close').click();
  await page.setViewportSize({ width: 1200, height: 770 });
  await page.getByTestId('im-owned-chat-workspace_local-thr_agent').click();
  await expect(pane.getByTestId('personal-decision-scope')).toHaveText('https://notes.example.test/path?view=full');
  await menu.click();
  await expect(pane.getByTestId('im-execution-thread')).toBeVisible();
  await expect(openHistory).toHaveCount(0);
  await page.keyboard.press('Escape');
  await pane.getByTestId('personal-decision-reject').click();
  await expect(pane.getByTestId('im-inline-decision')).toHaveCount(0);
  await menu.click();
  await openHistory.click();
  await expect(history.getByTestId('im-chat-approval-host')).toHaveText(['notes.example.test']);
  await page.getByTestId('personal-modal-close').click();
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
  await page.evaluate(() => { window.fixtureMacBookOffline = true; window.rejectNextSend = true; });
  await composer.fill('只发到 Claude 的测试消息');
  await pane.getByTestId('web-owned-chat-send').click();
  await expect(composer).toHaveValue('');
  const queued = pane.getByTestId('web-owned-chat-outbox-message');
  await expect(queued).toContainText('只发到 Claude 的测试消息');
  await expect(queued).not.toContainText('已排队');
  const receipt = pane.getByTestId('message-delivery-receipt');
  const retrySend = pane.getByTestId('web-owned-chat-retry-send');
  await expect(queued).toHaveAttribute('data-delivery', 'queued');
  await expect(receipt).toHaveCount(0);
  await expect(retrySend).toHaveCount(0);
  await expect(retrySend).toBeVisible({ timeout: 10000 });
  await expect(queued).toHaveAttribute('data-delivery', 'unavailable');
  await expect(queued).not.toHaveCSS('box-shadow', 'none');
  await expect(receipt).toHaveCount(0);
  for (const width of [430, 1200]) {
    await page.setViewportSize({ width, height: 770 });
    await expect(retrySend).toBeInViewport({ ratio: 1 });
    const circle = await retrySend.boundingBox();
    const bubble = await queued.boundingBox();
    assert.ok(circle.width === circle.height && circle.x + circle.width < bubble.x);
    assert.ok(Math.abs(circle.y + circle.height / 2 - bubble.y - bubble.height / 2) < 1);
    await capture('send-failed-' + width + '.png');
  }
  await composer.fill('下一条还没发送的草稿');
  await queued.hover();
  const target = await retrySend.boundingBox();
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 20 });
  await page.mouse.down();
  await page.mouse.up();
  await expect(queued).toHaveAttribute('data-delivery', 'queued');
  await expect(retrySend).toHaveCount(0);
  await expect(receipt).toHaveCount(0);
  await expect(composer).toHaveValue('下一条还没发送的草稿');
  await expect(pane.getByTestId('web-owned-chat-cancel-send')).toBeHidden();
  await capture('send-queued.png');
  await queued.click({ button: 'right' });
  await expect(pane.getByTestId('web-owned-chat-cancel-send')).toBeVisible();
  await page.keyboard.press('Escape');
  await row('thr_codex').click();
  await page.evaluate(() => { window.resumeMacBook = true; });
  await row('thr_claude').click();
  const delivered = pane.getByTestId('web-owned-chat-message').filter({ hasText: '只发到 Claude 的测试消息' });
  // Delivery can span both the 4s outbox poll and the following 3.5s history refresh.
  await expect(delivered).toHaveCount(1, { timeout: 10_000 });
  await expect(delivered.getByTestId('web-owned-chat-execution')).toHaveCount(0);
  await expect(receipt).toHaveCount(0);
  await expect(retrySend).toHaveCount(0);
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
    const trigger = message.getByTestId('im-message-actions');
    await expect(trigger).toHaveCSS('opacity', '1');
    await expect(other.getByTestId('im-message-actions')).toHaveCSS('opacity', '0');
    const bubble = await message.boundingBox();
    const button = await trigger.boundingBox();
    assert.ok(mine ? button.x + button.width <= bubble.x : button.x >= bubble.x + bubble.width);
    assert.ok(Math.abs(button.y + button.height / 2 - bubble.y - bubble.height / 2) <= 1);
    if (evidenceDir) await pane.screenshot({ path: resolve(evidenceDir, mine ? 'sent-tools.png' : 'reply-tools.png') });
  }
  await answer.getByTestId('im-reply-message').click();
  await expect(composer).toBeFocused();
  const beforeCancel = await composer.inputValue();
  await pane.getByTestId('im-cancel-reply').click();
  await expect(composer).toBeFocused();
  await expect(composer).toHaveValue(beforeCancel);
  await expect.poll(() => page.evaluate(() => window.completedReplySubmissions.length)).toBeGreaterThanOrEqual(2);
  const replySubmissions = await page.evaluate(() => window.completedReplySubmissions.slice(0, 2));
  assert.equal(replySubmissions[1], replySubmissions[0], 'Recover the relay admission with the same client ID');
  const replyReads = await page.evaluate(() => window.completedReplyReads.slice(0, 2));
  assert.equal(replyReads.length, 2);
  assert.equal(replyReads[1], replyReads[0], 'Recover the completed reply with the same read request');
  const commands = await page.evaluate(() => window.ownedChatRequests);
  const enqueues = commands.filter(command => command.action === 'owned-workspace-send-enqueue');
  assert.equal(enqueues.length, 2);
  assert.notEqual(enqueues[0].clientId, enqueues[1].clientId);
  for (const { threadId, agentId, text } of enqueues) {
    assert.deepEqual({ threadId, agentId, text }, { threadId: 'thr_claude', agentId: 'agent_claude', text: '只发到 Claude 的测试消息' });
  }
  await capture('send-delivered.png');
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
