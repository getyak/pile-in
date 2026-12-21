// Two isolated desktop hosts and one real Friends service. Browser bridges
// stand in for Electron IPC. Never read a daily profile or execute an Agent.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createPersonalServer } from '../apps/personal/server/index.mjs';
import { openFriendsService } from '../apps/personal/server/friends-service.mjs';

const { chromium, expect } = createRequire(new URL('../apps/desktop/package.json', import.meta.url))('@playwright/test');
const root = await mkdtemp(join(tmpdir(), 'pile-in-desktops-'));
const hosts = [], errors = [];
let browser, friends, code, clock = Date.now();
try {
  friends = await openFriendsService({ dataDir: join(root, 'friends'), clock: () => clock,
    sendCode: async (_, value) => { code = value; } });
  browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' && { channel: 'chrome' }) });
  async function desktop(name) {
    const host = await createPersonalServer({ dataDir: join(root, name), port: 0, friendsOrigin: friends.origin,
      staticDir: resolve(process.env.AGENTROOM_PERSONAL_STATIC_DIR || 'apps/personal/dist'),
      assistantManager: false, workspaceDiscovery: true, discoverLocalAgents: async () => ({ agents: [] }) });
    hosts.push(host);
    const url = 'http://127.0.0.1:' + (await host.listen()).port;
    const api = async (path, body) => {
      const result = await fetch(url + '/api/' + path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body) } : {});
      assert.ok(result.ok, path + " " + result.status);
      return result.json();
    };
    host.store.put('contact', { id: 'person', kind: 'human', name: 'Alex', handle: 'alex', color: 'blue' });
    host.store.put('connection', { id: 'tools', name: 'Calendar', type: 'mcp', url: 'https://private.example.test/secret' });
    const chat = await api('chats', { kind: 'direct', memberIds: ['person'], clientId: crypto.randomUUID() });
    const email = 'desktops@example.test';
    const { challengeId } = await api('friends', { action: 'auth-start', email });
    const owner = await api('friends', { action: 'auth-verify', challengeId, code, name: 'Owner' });
    clock += 61000;
    await expect.poll(async () => {
      const state = await api('friends');
      return state.desktopDirectory?.find(source => source.id === state.localOwnedWorkspaceId)?.chats.some(row => row.id === chat.id);
    }, { timeout: 20000 }).toBe(true);
    const state = await api('friends');
    assert.ok(!JSON.stringify(state.desktopDirectory).includes('private.example.test'));
    const page = await browser.newPage({ viewport: { width: 1200, height: 780 } });
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(({ id, migrate }) => {
      if (migrate && !sessionStorage.getItem('seeded')) {
        localStorage.setItem('agentstudio.messenger.pins', JSON.stringify([id]));
        sessionStorage.setItem('seeded', 'true');
        window.failMigration = true;
      }
      window.agentStudioPersonal = {
        onChanged: () => () => {}, onCommand: () => () => {},
        request: async ({ path, method, body }) => {
          if (window.failMigration && body?.action === 'conversation-preferences-set' && body.key.endsWith('/' + id)) {
            window.failedWrite = true;
            return { status: 502, body: { error: { code: 'friends_service_unavailable' } } };
          }
          if (window.offlineFixture && path === '/api/friends') return { status: 502, body: { error: { code: 'friends_service_unavailable' } } };
          const response = await fetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
          return { status: response.status, body: response.status === 204 ? null : await response.json() };
        },
      };
    }, { id: chat.id, migrate: name === 'first' });
    return { api, page, url, id: chat.id, source: state.localOwnedWorkspaceId, account: owner.profile.code };
  }
  const a = await desktop('first'), b = await desktop('second');
  assert.equal(a.account, b.account);
  assert.notEqual(a.source, b.source);
  const [peer] = (await a.api('friends')).devicePeers;
  await a.api('friends', { action: 'send', actorCode: a.account, code: peer.code, clientId: crypto.randomUUID(),
    receiptVersion: 1, content: { version: 1, parts: [{ type: 'text', text: 'Synthetic device transfer' }] } });
  const key = `workspace/${a.source}/${a.id}`;
  const remote = `im-desktop-chat-${a.source}-${a.id}`;
  const focus = page => page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await Promise.all([a.page.goto(a.url), b.page.goto(b.url)]);
  await expect(b.page.getByTestId(remote)).toBeVisible();
  const filterDevice = async source => {
    await b.page.getByTestId('im-filter-toggle').click();
    await b.page.getByTestId('im-filter-device-' + source).click();
  };
  await filterDevice(a.source);
  await expect(b.page.getByTestId(remote).getByTestId('im-chat-preview')).toHaveText(/Preview unavailable|暂无消息预览/);
  await expect(b.page.getByTestId('im-chat-' + b.id)).toHaveCount(0);
  await filterDevice(b.source);
  await expect(b.page.getByTestId(remote)).toHaveCount(0);
  await expect(b.page.getByTestId('im-chat-' + b.id)).toBeVisible();
  await b.page.getByTestId('im-filter-device-clear').click();
  const transfer = a.page.getByTestId('device-chat-' + peer.code);
  await expect(transfer).toHaveCount(0);
  await a.page.getByTestId('my-devices').click();
  await expect(a.page.getByTestId('im-device-history').getByTestId('device-chat-' + peer.code)).toBeVisible();
  await expect(transfer.getByTestId('im-chat-preview')).toContainText('Synthetic device transfer');
  await a.page.getByTestId('my-devices').click();
  await expect(transfer).toHaveCount(0);
  await expect.poll(() => a.page.evaluate(() => window.failedWrite)).toBe(true);
  await expect(a.page.getByTestId('im-pinned').getByTestId('im-chat-' + a.id)).toBeVisible();
  await a.page.evaluate(() => { window.failMigration = false; });
  await focus(a.page);
  await expect.poll(async () => (await b.api('friends')).conversationPreferences.some(p => p.key === key && p.pinned),
    { timeout: 15000 }).toBe(true);
  await expect(a.page.getByTestId('im-pinned').getByTestId('im-chat-' + a.id)).toBeVisible();
  await focus(b.page);
  await expect(b.page.getByTestId('im-pinned').getByTestId(remote)).toBeVisible();
  for (const filter of ['agent', 'human', 'all']) {
    await b.page.getByTestId('im-filter-toggle').click();
    await b.page.getByTestId('im-filter-' + filter).click();
    await expect(b.page.getByTestId(remote)).toHaveCount(filter === 'agent' ? 0 : 1);
  }
  await b.page.getByTestId(remote).click({ button: 'right' });
  await b.page.getByTestId('im-menu-mark-unread').click();
  await expect.poll(async () => (await a.api('friends')).conversationReads.find(item => item.key === key)?.manualUnread).toBe(true);
  await focus(a.page);
  await expect(a.page.getByTestId('im-chat-' + a.id).getByTestId('im-manual-unread')).toBeVisible();
  await b.page.getByTestId('im-nav-agents').click();
  const firstSource = (await b.api('friends')).desktopDirectory.find(source => source.id === a.source);
  const guide = firstSource.contacts.find(item => item.kind === 'agent' && item.name === 'Pile In Bot');
  assert.ok(guide);
  await expect(b.page.getByTestId('im-desktop-contact-' + a.source + '-' + guide.id)).toBeVisible();
  await b.page.getByTestId('im-desktop-pin-' + a.source + '-' + guide.id).click();
  await expect.poll(async () => (await a.api('friends')).agentDirectoryPins.some(row =>
    row.key === `directory/${a.source}/${guide.id}` && row.pinned)).toBe(true);
  await b.page.getByTestId('im-nav-contacts').click();
  await expect(b.page.getByTestId('im-desktop-contact-' + a.source + '-person')).toContainText('Alex');
  await b.page.getByTestId('im-nav-more').click();
  await b.page.getByTestId('im-more-plugins').click();
  await b.page.getByTestId('im-account-source-' + a.source).click();
  await expect(b.page.getByTestId('im-account-connection-' + a.source + '-tools')).toContainText('Calendar');
  await b.page.getByTestId('im-connection-pin-' + a.source + '-tools').click();
  await expect.poll(async () => (await a.api('friends')).agentDirectoryPins.some(row =>
    row.key === `directory-connection/${a.source}/tools` && row.pinned)).toBe(true);
  await b.page.getByTestId('im-nav-chats').click();
  await b.page.evaluate(() => { window.offlineFixture = true; });
  await focus(b.page);
  await expect(b.page.getByTestId('im-account-sync')).toBeVisible();
  await expect(b.page.getByTestId('im-pinned').getByTestId(remote)).toBeVisible();
  await b.page.evaluate(() => { window.offlineFixture = false; });
  await b.page.getByTestId('im-account-retry').click();
  await expect(b.page.getByTestId('im-account-sync')).toHaveCount(0);
  await b.page.getByTestId(remote).hover();
  await b.page.getByTestId('im-pin-' + key).click();
  await expect(b.page.getByTestId('im-pinned').getByTestId(remote)).toHaveCount(0);
  await a.page.reload();
  await expect(a.page.getByTestId('im-chat-' + a.id)).toBeVisible();
  await expect(a.page.getByTestId('im-pin-' + a.id)).toHaveAttribute('aria-pressed', 'false');
  // Upgrade both installations with explicit migration consent. The existing
  // working directory and local thread identities stay independent.
  for (const d of [a, b]) {
    await d.api('friends', { action: 'local-history-sync', expectedProfileCode: d.account,
      origin: friends.origin, sourceId: d.source, enabled: true, accountIM: true });
  }
  await expect.poll(async () => {
    const state = await b.api('friends');
    return state.ownedAgentThreads.threads.filter(item => item.accountKind === 'human').length;
  }, { timeout: 20000 }).toBe(2);
  const scope = { actorCode: a.account, sourceId: 'pile-in-account', agentId: 'pile-in-scout', threadId: 'scout' };
  const read = d => d.api('friends', { action: 'owned-history-read', ...scope });
  await expect.poll(async () => (await read(a)).thread.messages.length).toBe(1);
  for (const d of [a, b]) {
    const state = await d.api('friends');
    assert.equal(state.ownedAgentThreads.threads.filter(row => row.title === 'Pile In Bot').length, 1);
    assert.ok(!state.desktopDirectory.some(source => source.chats.some(chat => chat.name === 'Pile In Bot')));
    await d.page.reload();
    const row = d.page.getByTestId('im-owned-chat-pile-in-account-scout');
    await expect(row).toHaveCount(1);
  await d.page.getByTestId('im-filter-toggle').click();
    await d.page.getByTestId('im-filter-agent').click();
    await expect(row.getByTestId('im-chat-preview')).toContainText((await read(d)).thread.messages[0].text.slice(0, 5));
    await d.page.getByTestId('im-filter-clear').click();
    await row.click();
    await expect(d.page.getByTestId('web-owned-workspace-chat')).toHaveAttribute('data-thread-id', 'scout');
    await expect(d.page.getByTestId('im-desktop-source-only')).toHaveCount(0);
    await expect(d.page.getByTestId('bot-welcome')).toBeVisible();
    await d.page.getByTestId('bot-explore').click();
    await expect(d.page.getByTestId('bot-template')).toBeVisible();
    await d.page.getByTestId('personal-modal-close').click();
  }
  const send = { action: 'owned-workspace-send-enqueue', ...scope, text: 'Synthetic cross-device test', clientId: crypto.randomUUID() };
  await a.api('friends', send);
  await b.api('friends', send);
  const received = (await read(b)).thread.messages;
  assert.equal(received.filter(row => row.outgoingClientId === send.clientId).length, 1);
  await focus(b.page);
  await expect(b.page.getByTestId('web-owned-chat-message').last()).toContainText(send.text, { timeout: 12000 });
  await expect(b.page.getByTestId('bot-welcome')).toHaveCount(0);
  await expect.poll(() => hosts.flatMap(host => host.store.list('thread')).flatMap(thread =>
    thread.messages.filter(message => message.text === send.text)).length, { timeout: 12000 }).toBe(1);
  await expect(a.page.getByTestId('im-execution-thread')).toBeHidden();
  await a.page.getByTestId('im-owned-workspace-chat').getByTestId('web-chat-organization-menu').click();
  await a.page.getByTestId('im-execution-thread').click();
  await expect(a.page.getByTestId('im-message-input')).toBeVisible();
  // An unrepresentable reply must never erase the last complete history.
  const original = hosts[0].store.require('setting', 'workspace-guide');
  const local = hosts[0].store.require('thread', a.id);
  const human = { actorCode: a.account, sourceId: a.source, threadId: local.id, agentId: 'pile-in-dialog' };
  const readHuman = () => b.api('friends', { action: 'owned-history-read', ...human });
  const humanBefore = await readHuman();
  const freshGuide = hosts[0].store.require('thread', original.threadId);
  hosts[0].store.put('thread', { ...freshGuide, messages: [...freshGuide.messages, {
    id: 'good', role: 'assistant', text: 'Still available', createdAt: new Date().toISOString(),
  }] });
  hosts[0].store.put('thread', { ...local, messages: [...local.messages, {
    id: 'oversize', role: 'assistant', text: 'x'.repeat(181000), createdAt: new Date().toISOString(),
  }] });
  await a.api('friends', { action: 'local-history-sync', expectedProfileCode: a.account,
    origin: friends.origin, sourceId: a.source, enabled: true, accountIM: true });
  await expect.poll(async () => (await a.api('friends')).accountSyncFailed).toBe(true);
  await expect.poll(async () => (await read(b)).thread.messages.some(row => row.text === 'Still available')).toBe(true);
  assert.equal((await readHuman()).version, humanBefore.version);
  assert.equal((await read(b)).thread.messages.filter(row => row.outgoingClientId === send.clientId).length, 1);
  assert.deepEqual(errors, []);
  console.log('PASS two desktop hosts, directory, pins, read, recovery, one Scout, durable sends, local controls and oversized history');
} finally {
  await browser?.close();
  for (const host of hosts) await host.close();
  await friends?.close();
  await rm(root, { recursive: true, force: true });
}
