// Isolated Friends accounts, real configured Codex. The model receives a fictional request and a local contact link.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { launchDesktopTest } from './desktop-test-env.mjs';
import { openFriendsService } from '../apps/personal/server/friends-service.mjs';

if (!process.argv.includes('--real')) throw new Error('Pass --real to run the local Codex CLI with synthetic contacts.');
const requireDesktop = createRequire(new URL('../apps/desktop/package.json', import.meta.url));
const { expect, chromium } = requireDesktop('@playwright/test');
const { _electron } = createRequire(requireDesktop.resolve('@playwright/test'))('playwright');
const root = await mkdtemp(join(await realpath(tmpdir()), 'pile-contact-link-'));
const evidence = process.env.AGENTROOM_EVIDENCE_DIR;
const codes = new Map();
let app, browser, service;

async function capture(page, name) {
  if (!evidence) return;
  await mkdir(evidence, { recursive: true, mode: 0o700 });
  await page.screenshot({ path: join(evidence, name + '.png'), animations: 'disabled', scale: 'device' });
}

async function account(name, email) {
  const context = await browser.newContext({ locale: 'zh-CN', deviceScaleFactor: 2, viewport: { width: 1250, height: 820 } });
  const endpoint = service.origin + '/api/friends';
  const act = async (action, fields) => {
    const result = await context.request.post(endpoint, { headers: { Origin: service.origin }, data: { action, ...fields } });
    assert.equal(result.status(), 200, 'Friends action ' + action);
    return result.json();
  };
  const { challengeId } = await act('auth-start', { email });
  const { profile } = await act('auth-verify', { challengeId, code: codes.get(email), name });
  const relationship = async peer => (await (await context.request.get(endpoint)).json()).relationships.find(r => r.person.code === peer);
  return { context, act, code: profile.code, relationship };
}

try {
  service = await openFriendsService({ dataDir: join(root, 'server'), staticDir: resolve('apps/personal/dist'),
    sendCode: async (email, code) => codes.set(email, code) });
  browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' && { channel: 'chrome' }) });
  const target = await account('小美', 'xiaomei@example.test');
  const middle = await account('阿哲', 'azhe@example.test');
  const introduce = async code => (await middle.act('request', { actorCode: middle.code, code, version: 0 })).relationship;
  const accept = async actorCode => ({ actorCode, code: middle.code, version: (await introduce(actorCode)).version, decision: 'accept' });
  await target.act('respond', await accept(target.code));
  const contact = await middle.relationship(target.code);
  assert.equal(contact.state, 'accepted');
  const sender = await middle.context.newPage();
  await sender.goto(service.origin + '/app?person=' + target.code);
  await sender.getByTestId('friends-chat-contact').click();
  await sender.getByTestId('friends-peer-more').click();
  // Observe the browser copy event without overwriting the user's clipboard.
  const field = sender.getByTestId('friends-peer-link');
  await field.evaluate(input => input.addEventListener('copy', event => {
    event.preventDefault();
    input.dataset.copied = input.value.slice(input.selectionStart, input.selectionEnd);
  }, { once: true }));
  await sender.getByTestId('friends-peer-link-copy').click();
  const link = await field.getAttribute('data-copied');
  assert.equal(link, service.origin + '/friends#contact=' + contact.person.code);
  await capture(sender, '00-share');

  app = await launchDesktopTest(_electron, { args: [resolve('apps/desktop'), '--force-device-scale-factor=2'], env: { ...process.env,
    AGENTSTUDIO_USER_DATA_DIR: join(root, 'profile'), AGENTSTUDIO_WORKSPACE: 'personal',
    AGENTSTUDIO_MOCK_KEYCHAIN: '1', AGENTROOM_FRIENDS_URL: service.origin } });
  const page = await app.firstWindow();
  const id = name => page.getByTestId(name);
  await expect(id('im-app')).toBeVisible({ timeout: 20000 });
  const api = (path, body) => page.evaluate(async ({ path, body }) => {
    const result = await window.agentStudioPersonal.request({ path: '/api/' + path, method: body ? 'POST' : 'GET', ...(body && { body }) });
    if (result.status >= 400) throw new Error(path + ' failed with ' + result.status);
    return result.body;
  }, { path, body });
  const email = 'me@example.test';
  const { challengeId } = await api('friends', { action: 'auth-start', email });
  const { profile: me } = await api('friends', { action: 'auth-verify', challengeId, code: codes.get(email), name: '小满' });
  assert.equal((await api('friends')).profile.code, me.code);
  await api('friends', { action: 'respond', ...await accept(me.code) });
  const send = (actorCode, code, text) => ({ actorCode, code, text, clientId: randomUUID() });
  await api('friends', { action: 'send', ...send(me.code, middle.code, '阿哲，周六骑车还缺人吗？') });
  await middle.act('send', send(middle.code, me.code, '来呀！小美带队，我把她名片发你。'));
  await sender.goto(service.origin + '/app?person=' + me.code);
  await sender.getByTestId('friends-message-input').fill(link);
  await sender.getByTestId('friends-send').click();
  await expect(sender.getByTestId('friend-contact-link')).toHaveAttribute('href', link);
  let received;
  await expect.poll(async () => {
    received = (await api('friends', { action: 'messages', actorCode: me.code, code: middle.code })).messages.at(-1);
    return received?.text;
  }).toBe(link);

  await id('im-refresh').click();
  await id('friends-social-chat-' + middle.code).click();
  await expect(id('friend-contact-link')).toHaveAttribute('href', link);
  await expect(id('im-refresh-status')).toBeEmpty({ timeout: 20000 });
  await expect(id('friends-social-chat-' + middle.code).getByTestId('im-chat-preview')).toContainText('联系人名片');
  await capture(page, '00-introduction');

  await expect.poll(async () => (await api('contacts')).contacts.find(c => c.id === 'agent_codex')?.availability,
    { timeout: 35000 }).toBe('ready');
  const model = process.env.PILE_CODEX_MODEL;
  const agent = await api('contacts', { clientId: randomUUID(), kind: 'agent', name: '小助理', handle: 'myplanner',
    instructions: '用朋友聊天的语气回复，直接用工具核对名片并准备申请。核对后用一句话告诉我结果，不用播报过程或复述编号。仅可使用当前应用提供的联系人和好友工具，不使用网页、文件、终端或其他外部服务。',
    ...(model && { configuration: { modelMode: 'fixed', provider: 'openai', model, thinking: 'low' } }),
    binding: { type: 'local', localAgentId: 'codex' } });
  const thread = await api('chats', { clientId: randomUUID(), kind: 'direct', memberIds: [agent.id] });
  // Wait for the permanent account row. The local row disappears during the first directory sync.
  let sourceId;
  await expect.poll(async () => {
    const state = await api('friends');
    sourceId = state.localOwnedWorkspaceId;
    return state.ownedAgentThreads?.threads?.some(t => t.id === thread.id && t.accountKind === 'agent' && t.sourceId === sourceId);
  }, { timeout: 35000 }).toBe(true);
  await id('im-refresh').click();
  await id('im-owned-chat-' + sourceId + '-' + thread.id).click();
  await id('web-owned-chat-input').fill('阿哲发来的名片，帮我加一下小美。\n' + received.text);
  await id('web-owned-chat-send').click();
  await expect.poll(async () => {
    const run = (await api('threads/' + thread.id)).runs[0];
    if (['blocked', 'failed', 'unknown'].includes(run?.status)) throw new Error('Codex ' + (run.failureCode ?? run.status));
    return run?.status;
  }, { timeout: 240000, intervals: [800, 1500, 2000] }).toBe('completed');
  const panel = id('im-owned-workspace-chat').getByTestId('friend-operation');
  await expect(panel).toHaveAttribute('data-state', 'review', { timeout: 15000 });
  await expect(panel).toContainText(contact.person.name);
  await expect(panel).toContainText(target.code);
  await expect(panel).toContainText(me.code);
  assert.equal(await target.relationship(me.code), undefined);
  await expect(id('im-owned-workspace-chat').getByTestId('friend-contact-link')).toHaveAttribute('href', link);
  await expect(id('web-owned-chat-execution')).toHaveCount(0, { timeout: 30000 });
  await capture(page, '01-review');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(panel.getByTestId('friend-operation-approve')).toBeInViewport({ ratio: 1 });
  assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth));
  await capture(page, '01-review-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.setViewportSize({ width: 1200, height: 780 });
  await panel.getByTestId('friend-operation-approve').click();
  await expect(panel).toHaveAttribute('data-state', 'waiting');
  await expect(panel.getByTestId('friend-operation-approve')).toHaveCount(0);
  assert.equal((await target.relationship(me.code)).state, 'pending');
  await capture(page, '02-waiting');

  const recipient = await target.context.newPage();
  await recipient.goto(service.origin + '/app?view=requests');
  const row = recipient.getByTestId('web-friend-request-' + me.code);
  await expect(row).toBeVisible({ timeout: 20000 });
  await capture(recipient, '03-inbox');
  await row.getByTestId('web-friend-request-accept').click();
  await expect(row).toHaveCount(0);
  await expect(panel).toHaveAttribute('data-state', 'ready', { timeout: 30000 });
  assert.equal((await target.relationship(me.code)).state, 'accepted');
  assert.equal((await api('friends')).relationships.filter(r => r.state === 'accepted' && r.person.code === target.code).length, 1);
  const message = panel.getByTestId('friend-operation-message');
  await expect(message).toBeVisible({ timeout: 30000 });
  await capture(page, '04-ready');
  await message.click();
  const greeting = '小美你好，我是阿哲的朋友小满。周六骑车我能一起去吗？';
  await id('friends-message-input').fill(greeting);
  await id('friends-send').click();
  await expect.poll(async () => (await target.act('messages', { actorCode: target.code, code: me.code })).messages.at(-1)?.text).toBe(greeting);
  const reply = '当然！早上八点，湖边咖啡店见 ☕️';
  await target.act('send', send(target.code, me.code, reply));
  await expect(id('friends-message').last()).toContainText(reply, { timeout: 25000 });
  await capture(page, '05-chat');
  console.log('Verified real Codex, forwarded contact, one sender approval, Web acceptance and both contact lists.');
} finally {
  await app?.close();
  await browser?.close();
  await service?.close();
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
}
