// Two isolated desktop hosts and one real Friends service. Browser bridges
// stand in for Electron IPC. Never read a daily profile or execute an Agent.
import { transferFiles } from './composer-transfer.mjs';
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
          if (window.pauseHistory && body?.action === 'owned-history-read') await window.pauseHistory;
          if (window.interruptFiles && path.endsWith('/messages') && body?.accountAttachment) {
            window.interruptFiles = false;
            sessionStorage.setItem('attempt', JSON.stringify(body));
            return { status: 503, body: { error: { code: 'unknown_outcome', message: 'Interrupted' } } };
          }
          if (body?.accountAttachment && path.endsWith('/messages')) window.replayed = JSON.stringify(body) === sessionStorage.getItem('attempt');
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
  // A newly created group keeps its local identity when account history takes over.
  const members = ['codex', 'claude'].map((agent, index) => ({
    id: 'fixture_' + agent, name: index ? 'Editor · Travel' : 'Codex', handle: 'test-' + agent,
    kind: 'agent', binding: { type: 'local', localAgentId: agent }, avatarAgent: agent, avatar: null,
    color: 'blue', added: true, version: 1,
  }));
  for (const member of members) hosts[0].store.put('contact', member);
  const group = await a.api('chats', { kind: 'group', title: 'Travel team', clientId: crypto.randomUUID(),
    memberIds: members.map(member => member.id) });
  const groupRow = d => d.page.getByTestId('im-owned-chat-' + a.source + '-' + group.id);
  const groupChat = d => d.page.getByTestId('web-owned-workspace-chat');
  await a.page.goto(a.url + '/?thread=' + group.id);
  await expect(groupRow(a)).toBeVisible({ timeout: 20000 });
  await expect(groupChat(a)).toHaveAttribute('data-thread-id', group.id);
  await expect(a.page.getByTestId('im-chat-' + group.id)).toHaveCount(0);
  const info = a.page.getByTestId('im-chat-info');
  for (const surface of [groupRow(a), info]) {
    await expect(surface.getByTestId('im-group-member-avatar')).toHaveCount(3);
    await expect(surface.getByTestId('im-avatar-image')).toHaveCount(3);
  }
  const createdAt = new Date().toISOString();
  const replies = ['I can check the train times.', 'Route A · Take the early train.'];
  hosts[0].store.put('thread', { ...hosts[0].store.require('thread', group.id), updatedAt: createdAt, messages: [
    { id: 'hello', role: 'user', contactId: 'self', createdAt, text: 'How do we get there?' },
    ...members.map((member, i) => ({ id: 'reply_' + i, role: 'assistant', contactId: member.id,
      contactSnapshot: { id: member.id, name: member.name, kind: member.kind, color: member.color, avatarAgent: member.avatarAgent, avatar: null },
      createdAt, text: replies[i] })),
  ] });
  await a.api('friends', { action: 'local-history-sync', expectedProfileCode: a.account,
    origin: friends.origin, sourceId: a.source, enabled: true, accountIM: true });
  await expect(groupChat(a).getByTestId('im-message-avatar')).toHaveCount(2, { timeout: 20000 });
  const assertAgentReply = async (row, index) => {
    await expect(row).toHaveAttribute('data-speaker', 'agent');
    await expect(row).toHaveText(members[index].name + ' Agent' + replies[index]);
  };
  const assertGroup = async () => {
    await expect(groupChat(a).getByTestId('im-self-avatar')).toBeVisible();
    for (const [i, agent] of ['codex', 'claude'].entries()) {
      await expect(groupChat(a).getByTestId('im-message-avatar').nth(i).getByTestId('im-avatar')).toHaveAttribute('data-avatar-source', agent);
      await assertAgentReply(groupChat(a).getByTestId('web-owned-chat-message').nth(i + 1), i);
    }
  };
  await assertGroup();
  await groupChat(a).getByTestId('web-owned-chat-message').last().hover();
  await groupChat(a).getByTestId('web-owned-chat-message').last().getByTestId('im-reply-message').click();
  const preview = groupChat(a).getByTestId('im-reply-preview');
  await expect(preview).toContainText(members[1].name);
  await expect(preview).toContainText(replies[1]);
  const sendFiles = groupChat(a).getByTestId('web-owned-chat-send');
  const upload = { name: 'plan.txt', mimeType: 'text/plain', buffer: Buffer.from('Weekend plans') };
  await expect(groupChat(a).getByTestId('im-attach')).toBeEnabled();
  await transferFiles(groupChat(a).getByTestId('web-owned-chat-input'), [upload]);
  await expect(groupChat(a).getByTestId('im-file-reply-hint')).toBeVisible();
  await expect(sendFiles).toBeDisabled();
  await preview.getByTestId('im-cancel-reply').click();
  await expect(sendFiles).toBeEnabled();
  await groupChat(a).getByTestId('im-draft-remove-0').click();
  const menu = groupChat(a).getByTestId('web-chat-organization-menu');
  const editor = groupChat(a).getByTestId('web-owned-chat-input');
  await groupChat(a).getByTestId('im-mention-open').click();
  await expect(groupChat(a).getByTestId('im-mention-fixture_claude')).toBeVisible();
  await editor.press('Escape');
  await groupChat(a).getByTestId('im-mention-open').click();
  await groupChat(a).getByTestId('im-mention-fixture_claude').click();
  await expect(editor).toHaveValue('@test-claude ');
  await editor.fill('@test-cod');
  await expect(groupChat(a).getByTestId('im-mention-fixture_codex')).toBeVisible();
  await editor.press('Enter');
  await expect(editor).toHaveValue('@test-codex ');
  await editor.fill('');
  await menu.click();
  await expect(groupChat(a).getByTestId('group-sharing-open')).toBeVisible();
  await expect(groupChat(a).getByTestId('im-results')).toBeVisible();
  const manage = a.page.getByTestId('im-account-group-manage');
  await expect(manage).toBeVisible();
  if (process.env.AGENTROOM_STATUS_EVIDENCE_DIR) await a.page.screenshot({ path: join(process.env.AGENTROOM_STATUS_EVIDENCE_DIR, 'account-group.png') });
  await groupChat(a).getByTestId('im-results').click();
  await expect(a.page.getByTestId('im-conversation-details')).toBeVisible();
  await a.page.getByTestId('personal-modal-close').click();
  await a.page.getByTestId('im-group-more').click();
  await a.page.getByTestId('group-sharing-open').click();
  await expect(a.page.getByTestId('group-tab-invite')).toBeVisible();
  await expect(a.page.getByTestId('group-roster')).toBeVisible();
  await a.page.reload();
  await groupRow(a).click();
  await assertGroup();
  await menu.click();
  await manage.click();
  await expect(a.page.getByTestId('im-group-name')).toHaveValue(group.title);
  await a.page.getByTestId('personal-modal-close').click();
  await a.page.reload();
  await groupRow(a).click();
  await assertGroup();
  await info.click();
  await expect(a.page.getByTestId('im-group-name')).toHaveValue(group.title);
  await a.page.getByTestId('im-group-name').fill('Train team');
  await a.page.getByTestId('im-group-save').click();
  await expect(info).toContainText('Train team');
  await expect(groupRow(a)).toContainText('Train team', { timeout: 20000 });
  await assertGroup();
  await focus(b.page);
  await expect(groupRow(b)).toBeVisible({ timeout: 20000 });
  await groupRow(b).click();
  // The second Mac receives the same group member list for its header portrait.
  await expect(groupChat(b).getByTestId('im-group-member-avatar')).toHaveCount(3);
  await expect(groupChat(b).getByTestId('im-group-artwork')).toHaveCount(0);
  await groupChat(b).getByTestId('im-synced-group-title').click();
  const roster = groupChat(b).getByTestId('im-synced-group-roster');
  await expect(roster.getByTestId('group-member-row')).toHaveCount(3);
  await expect(roster).toContainText(members[1].name);
  await roster.getByTestId('im-synced-group-close').click();
  await groupChat(b).getByTestId('web-chat-organization-menu').click();
  await groupChat(b).getByTestId('im-group-members').click();
  await expect(roster).toBeVisible();
  await b.page.keyboard.press('Escape');
  await expect(groupChat(b).getByTestId('im-mention-open')).toHaveCount(0);
  await expect(groupChat(b).getByTestId('group-sharing-open')).toHaveCount(0);
  await expect(groupChat(b).getByTestId('im-account-group-manage')).toHaveCount(0);
  await assertAgentReply(groupChat(b).getByTestId('web-owned-chat-message').last(), 1);
  await expect(groupChat(b).getByTestId('im-attach')).toHaveCount(0);
  await transferFiles(groupChat(b).getByTestId('web-owned-chat-input'), [upload]);
  await expect(groupChat(b).getByTestId('composer-files-unavailable')).toBeVisible();
  await transferFiles(editor, [upload]);
  await expect(sendFiles).toBeEnabled();
  await a.page.evaluate(() => { window.interruptFiles = true; });
  await sendFiles.click();
  await expect(groupChat(a).getByTestId('im-file-error')).toHaveText('Interrupted');
  const priorGroup = hosts[0].store.require('thread', group.id);
  hosts[0].store.put('thread', { ...priorGroup, version: priorGroup.version + 1 });
  await a.page.reload();
  await groupRow(a).click();
  await expect(sendFiles).toBeEnabled();
  await editor.fill('Keep this next draft');
  await sendFiles.click();
  await expect(groupChat(a).getByTestId('im-file-error')).toBeVisible();
  assert.equal(await a.page.evaluate(() => window.replayed), true);
  await groupChat(a).getByTestId('im-draft-remove-0').click();
  await expect(editor).toHaveValue('Keep this next draft');
  await expect(sendFiles).toBeEnabled();
  assert.equal(hosts[0].store.require('thread', group.id).messages.length, priorGroup.messages.length);
  console.log('PASS quoted files require a caption and an interrupted send preserves its original audience and next draft');
  await a.page.evaluate(() => { window.pauseHistory = new Promise(resolve => { window.releaseHistory = resolve; }); });
  await transferFiles(editor, [upload]);
  await expect(groupChat(a).getByTestId('im-draft-remove-0')).toBeVisible();
  await sendFiles.click();
  const receipt = groupChat(a).getByTestId('im-local-attachment-receipt');
  await expect(receipt).toBeVisible();
  await a.page.evaluate(() => { window.releaseHistory(); });
  await expect(groupChat(a).getByTestId('im-message-attachment')).toHaveCount(1, { timeout: 20000 });
  await expect(receipt).toHaveCount(0);
  console.log('PASS a local attachment receipt bridges delayed account history and disappears after sync');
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
  await a.page.goto(a.url);
  const refresh = a.page.getByTestId('im-refresh');
  const syncError = a.page.getByTestId('im-account-history-error');
  await expect(syncError).toBeVisible();
  await expect(syncError).toHaveAttribute('aria-label', /Chat sync incomplete|聊天同步未完成|チャットの同期が完了していません/);
  await syncError.hover();
  await expect(syncError.getByTestId('im-account-history-tooltip')).toBeVisible();
  await expect(syncError.getByTestId('im-account-history-tooltip')).toHaveText(/Chat sync is incomplete|部分聊天尚未同步|一部のチャットは未同期/);
  if (process.env.AGENTROOM_STATUS_EVIDENCE_DIR) await a.page.screenshot({ path: join(process.env.AGENTROOM_STATUS_EVIDENCE_DIR, 'sync-error.png') });
  hosts[0].store.put('thread', local);
  await refresh.click();
  await expect(syncError).toHaveCount(0, { timeout: 15000 });
  assert.equal((await a.api('friends')).accountSyncFailed, false);
  assert.deepEqual(errors, []);
  console.log('PASS two desktop hosts, directory, pins, read, recovery, one Scout, durable sends, local controls and oversized history');
} finally {
  await browser?.close();
  for (const host of hosts) await host.close();
  await friends?.close();
  await rm(root, { recursive: true, force: true });
}
