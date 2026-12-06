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
    { id: 'thr_codex', agentId: 'agent_codex', title: 'Codex' },
    { id: 'thr_claude', agentId: 'agent_claude', title: 'Claude Code' },
  ];
  await page.addInitScript(rows => {
    const sourceId = 'workspace_book';
    const actorCode = 'pile-in-test-owner';
    const requests = new Map();
    const sent = new Map();
    window.ownedChatRequests = [];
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
            ...row, sourceId, sourceName: '测试 MacBook', online: true, updatedAt: Date.now() - index,
          })) },
        });
        if (path === '/api/friends' && body?.action === 'owned-workspace-submit') {
          window.ownedChatRequests.push(body);
          requests.set(body.clientId, body);
          if (body.operation === 'send') sent.set(body.threadId, body.text);
          return ok({ requestId: body.clientId });
        }
        if (path === '/api/friends' && body?.action === 'owned-workspace-result') {
          const command = requests.get(body.requestId);
          const row = rows.find(row => row.id === command?.threadId && row.agentId === command?.agentId);
          if (row) {
            if (row.id === 'thr_codex' && !window.releaseCodexHistory) return ok({ state: 'waiting' });
            const createdAt = new Date().toISOString();
            const messages = [{ id: row.id + '_history', role: 'assistant', text: row.title + ' 的历史消息', createdAt }];
            if (sent.has(row.id)) messages.push({ id: row.id + '_sent', role: 'user', text: sent.get(row.id), createdAt });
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
  await row('thr_codex').click();
  const composer = pane.getByTestId('web-owned-chat-input');
  await expect(composer).toBeInViewport();
  await expect(composer).not.toBeEditable();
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
  await composer.fill('只发到 Claude 的测试消息');
  await pane.getByTestId('web-owned-chat-send').click();
  await expect(pane.getByTestId('web-owned-chat-message').last()).toHaveText('只发到 Claude 的测试消息');
  const commands = await page.evaluate(() => window.ownedChatRequests);
  assert.deepEqual(commands.filter(command => command.operation !== 'read').map(({ operation, threadId, agentId }) =>
    ({ operation, threadId, agentId })), [{ operation: 'send', threadId: 'thr_claude', agentId: 'agent_claude' }]);

  await page.setViewportSize({ width: 430, height: 780 });
  await expect(composer).toBeInViewport();
  await pane.getByTestId('web-owned-chat-back').click();
  await expect(row('thr_codex')).toBeInViewport();
  await row('thr_codex').click();
  await expect(pane).toHaveAttribute('data-thread-id', 'thr_codex');
  await expect(pane.getByTestId('web-owned-chat-message')).toHaveText('Codex 的历史消息');
  assert.deepEqual(errors, []);
  console.log('PASS synced Mac conversations open in the main pane, switch exact threads, send, and navigate back on narrow windows');
} finally {
  await browser?.close();
  server.close();
}
