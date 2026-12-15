// Recreate both historical directions and the old name-only portrait without using a personal workspace.
import { createRequire } from 'node:module';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createPersonalServer } from '../apps/personal/server/index.mjs';
import { Messenger } from '../apps/personal/server/messenger.mjs';

const { chromium, expect } = createRequire(new URL('../apps/desktop/package.json', import.meta.url))('@playwright/test');
const root = resolve('output/playwright/agent-direct');
await mkdir(root, { recursive: true });
const output = await mkdtemp(join(root, 'run-'));
console.log(output);
const server = await createPersonalServer({ dataDir: join(output, 'data'), port: 0, staticDir: resolve('apps/personal/dist'),
  discoverLocalAgents: async () => ({ agents: [] }), codexCommand: '/missing-acceptance-codex' });
let browser;
try {
  await server.listen();
  const base = `http://127.0.0.1:${server.address().port}`;
  const setup = await fetch(base + '/api/workspace/onboarding', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'complete', name: 'Alex', clientId: 'agent-dm-owner' }) });
  expect(setup.ok).toBe(true);
  const store = server.store;
  const messenger = new Messenger(store);
  for (const [id, name] of [['codex', 'Codex'], ['pi', 'Pi']]) {
    store.put('contact', { id, kind: 'agent', name, handle: id, color: 'blue', icon: 'auto', avatar: null,
      binding: { type: 'local', localAgentId: id }, avatarAgent: id, version: 1, added: true, discovered: true });
  }
  const old = messenger.createAgentDirect('pi', 'codex');
  const chat = messenger.createAgentDirect('codex', 'pi');
  const item = (id, contactId, text) => ({ id, role: 'assistant', contactId, text, recipientIds: chat.memberIds, attachments: [],
    createdAt: new Date().toISOString(), contactSnapshot: { id: contactId, name: contactId === 'codex' ? 'Codex' : 'Pi' } });
  old.title = 'Pi → Codex';
  old.updatedAt = '2026-01-01T00:00:00.000Z';
  old.messages = [item('old', 'pi', 'Earlier conversation')];
  store.put('thread', old);
  chat.title = 'Codex → Pi';
  const result = { status: 'completed', threadId: chat.id, title: chat.title, messageId: 'post', agentsWoken: false };
  chat.messages = [{ ...item('first', 'codex', '我会把要确认的问题发给 Pi。'), contactSnapshot: { id: 'codex', name: 'Codex', kind: 'agent', avatarAgent: 'codex' } },
    { ...item('post', 'codex', 'Pi，帮我看看明天的会议安排。'), chatActionId: 'dm' },
    { ...item('receipt', 'codex', 'Saved receipt'), chatActionReceipt: result }];
  store.put('thread', chat);
  const source = messenger.createChat({ kind: 'direct', memberIds: ['codex'] });
  source.messages = [{ ...item('saved', 'codex', 'Saved receipt'), recipientIds: source.memberIds, chatActionReceipt: result }];
  store.put('thread', source);
  browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
  const page = await browser.newPage({ viewport: { width: 1100, height: 660 }, locale: 'zh-CN' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const test = id => page.getByTestId(id);
  await page.goto(base + '/?thread=' + chat.id);
  await expect(test('im-chat-info')).toContainText('Codex ↔ Pi');
  await expect(test('im-chat-info').getByTestId('im-agent-pair')).toHaveCount(1);
  await expect(test('im-chat-' + old.id)).toHaveCount(0);
  await expect(test('im-chat-' + chat.id)).toContainText('明天的会议');
  await expect(test('group-sharing-open')).toHaveCount(0);
  await expect(test('im-message-avatar')).toHaveCount(2);
  const images = test('im-message-avatar').getByTestId('im-avatar-image');
  await expect(images).toHaveCount(2);
  expect(await images.first().getAttribute('src')).toBe(await images.last().getAttribute('src'));
  await expect(test('im-chat-' + source.id)).toContainText('已保存到 Codex ↔ Pi');
  await expect(test('im-unread-' + chat.id)).toHaveCount(1);
  await test('im-chat-' + chat.id).click({ button: 'right' });
  await test('im-menu-mark-read').click();
  await expect(test('im-unread-' + chat.id)).toHaveCount(0);
  await expect(test('im-unread-' + old.id)).toHaveCount(0);
  await page.screenshot({ path: join(output, 'pair.png') });
  await test('im-agent-dm-history').click();
  await expect(test('im-chat-' + old.id)).toContainText('Earlier conversation');
  await test('im-chat-' + source.id).click();
  await expect(test('im-agent-dm-receipt')).toContainText('已保存到 Codex ↔ Pi');
  await test('im-agent-dm-open').click();
  await expect(test('im-message-avatar')).toHaveCount(2);
  await page.setViewportSize({ width: 375, height: 690 });
  await expect(test('im-chat-info')).toBeInViewport();
  await page.screenshot({ path: join(output, 'narrow.png') });
  // Simulate a legacy v1 room that issued an invite before anyone joined.
  store.put('play_room', { id: 'old-share', threadId: old.id, state: 'published',
    participants: [], agents: [], expiresAt: '2099-01-01T00:00:00Z' });
  await page.goto(base + '/?thread=' + old.id);
  await expect(test('im-chat-' + old.id)).toContainText('Pi → Codex');
  await expect(test('im-chat-' + chat.id)).toContainText('Codex ↔ Pi');
  await expect(test('group-sharing-open')).toHaveCount(1);
  await expect(test('im-chat-info').getByTestId('im-agent-pair')).toHaveCount(0);
  expect(errors).toEqual([]);
} finally {
  await browser?.close();
  await server.close();
}
