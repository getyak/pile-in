import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { openFriendsService } from '../apps/personal/server/friends-service.mjs';

const requireDesktop = createRequire(new URL('../apps/desktop/package.json', import.meta.url));
const { chromium, expect } = requireDesktop('@playwright/test');
const evidence = process.env.AGENTROOM_EVIDENCE_DIR;
assert.ok(evidence, 'Set AGENTROOM_EVIDENCE_DIR to an isolated directory');
process.umask(0o077);
await mkdir(evidence, { recursive: true });
const dataDir = await mkdtemp(join(evidence, 'web-chat-journeys-'));
const codes = new Map();
const errors = [];
const phone = { width: 390, height: 844 };
let clock = Date.now();
let service, browser;

async function act(actor, action, fields) {
  const post = () => actor.context.request.post(service.origin + '/api/friends', {
    headers: { Origin: service.origin }, data: { action, ...fields },
  });
  let result = await post();
  if (action === 'send' && result.status() === 429) {
    const seconds = Number(result.headers()['retry-after']);
    assert.ok(Number.isFinite(seconds) && seconds > 0 && seconds <= 60);
    console.log('Seeding long history, honoring Retry-After in seconds', seconds);
    await delay(seconds * 1000);
    result = await post();
  }
  assert.equal(result.status(), 200, 'Fixture action ' + action);
  return result.json();
}

async function signIn(name, email) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const { challengeId } = await act({ context }, 'auth-start', { email });
  const { profile } = await act({ context }, 'auth-verify', { challengeId, code: codes.get(email), name });
  return { code: profile.code, context };
}

async function openChats(owner, viewport) {
  const page = await owner.context.newPage();
  page.on('pageerror', error => errors.push(error.name));
  if (viewport) await page.setViewportSize(viewport);
  await page.goto(service.origin + '/app');
  await expect(page.getByTestId('web-workspace')).toBeVisible();
  return page;
}

async function send(from, to, text) {
  clock += 1000;
  const { message } = await act(from, 'send', { code: to.code, text, clientId: randomUUID() });
  return message.id;
}

async function readPosition(owner, peer) {
  return (await act(owner, 'read-position', { actorCode: owner.code, code: peer.code })).messageId;
}

async function switchChats(owner, peers) {
  const page = await openChats(owner);
  const rows = page.getByTestId('web-friend-conversation');
  const row = i => rows.filter({ hasText: 'Contact 0' + i });
  const messages = page.getByTestId('friends-message');
  const input = page.getByTestId('friends-message-input');
  await expect(rows).toHaveCount(9);
  await expect(rows.nth(8)).toContainText('Contact 01');
  assert.equal(await readPosition(owner, peers[0]), null);

  // Hold the response after the server has produced the original page, then navigate away.
  const gate = Promise.withResolvers();
  let held = 0;
  await page.route('**/api/friends', async route => {
    const request = route.request();
    const body = request.method() === 'POST' && request.postDataJSON();
    if (body?.action !== 'messages' || body.code !== peers[0].code) return route.continue();
    const response = await route.fetch();
    held++;
    await gate.promise;
    await route.fulfill({ response });
  });
  try {
    await rows.nth(8).click();
    await expect.poll(() => held).toBeGreaterThan(0);
    await row(9).click();
    await expect(messages.first()).toContainText('Thread 9 part 1');
    await input.fill('Draft for 9');
  } finally {
    gate.resolve();
    await page.unrouteAll({ behavior: 'wait' });
  }
  await expect.poll(() => readPosition(owner, peers[8])).toBe(peers[8].tail);
  await expect(messages).toHaveCount(2);
  await expect(messages.first()).toContainText('Thread 9 part 1');
  await expect(input).toHaveValue('Draft for 9');
  assert.equal(await readPosition(owner, peers[0]), null, 'A delayed response marked a hidden conversation read');
  await row(1).click();
  await expect(messages.first()).toContainText('Thread 1 part 1');
  await expect(input).toHaveValue('');
  await input.fill('Draft for 1');
  for (let round = 0; round < 10; round++) {
    for (const i of [9, 1]) {
      await row(i).click();
      await expect(input).toHaveValue('Draft for ' + i);
      await expect(messages.first()).toContainText('Thread ' + i + ' part 1');
      await expect(messages).toHaveCount(2);
    }
  }
  await page.setViewportSize(phone);
  await page.getByTestId('friends-chat-back').click();
  await expect(rows).toHaveCount(9);
  await row(9).click();
  await expect(messages.last()).toContainText('Thread 9 part 2');
  await expect(input).toHaveValue('Draft for 9');
  await page.close();
  console.log('PASS ninth chat, inverted responses, ten round trips and narrow-screen return kept drafts and reads separate');
}

async function checkHistory(total) {
  const owner = await signIn('Reader', 'reader@example.test');
  const peer = await signIn('Contact', 'peer@example.test');
  await befriend(owner, peer);
  const ids = [];
  const caption = n => 'History entry ' + n + ' ends here.';
  const append = async () => {
    const n = ids.length + 1;
    const text = caption(n) + (n % 7 === 0 ? '\n旅程的下一站 👩🏽‍💻\n' + '一段多行消息。'.repeat(6) : '');
    ids.push(n < total && n % 2 === 0 ? await send(owner, peer, text) : await send(peer, owner, text));
  };
  while (ids.length < total) await append();
  const page = await openChats(owner, phone);
  await page.getByTestId('web-friend-conversation').click();
  const rows = page.getByTestId('friends-message');
  const timeline = page.getByTestId('web-peer-timeline');
  const latest = page.getByTestId('web-peer-latest');
  const older = page.getByTestId('friends-older-messages');
  const body = n => rows.filter({ hasText: caption(n) });
  const read = () => readPosition(owner, peer);
  for (let n = total; n <= total + 2; n++) {
    if (n > total) await append();
    await expect(body(n)).toBeInViewport();
    await expect.poll(read).toBe(ids[n - 1]);
  }
  const offsets = [];
  let anchor;
  for (let step = 0; step < 4 && await rows.count() < ids.length; step++) {
    await timeline.evaluate(node => { node.scrollTop = 0; });
    await expect(latest).toBeVisible();
    await expect(older).toBeVisible();
    const before = await rows.count();
    anchor = body(ids.length - before + 3);
    await expect(anchor).toBeInViewport();
    const y = async () => (await anchor.boundingBox()).y;
    const initial = await y();
    await older.click();
    await expect.poll(() => rows.count()).toBeGreaterThan(before);
    await expect(anchor).toBeInViewport();
    await expect.poll(async () => Math.abs(initial - await y())).toBeLessThanOrEqual(2);
    offsets.push(Math.abs(initial - await y()));
  }
  assert.ok(offsets.length >= (total > 200 ? 2 : 1), 'Earlier pages were not exercised');
  await expect(rows).toHaveCount(ids.length);
  const previousRead = ids.at(-1);
  // Observe the visible bubble at dispatch, before clicking "latest" can hide a premature read.
  await page.evaluate(() => {
    const original = window.fetch.bind(window);
    window.readObservations = [];
    window.fetch = (url, options) => {
      if (typeof options?.body === 'string' && new URL(url, location.href).pathname === '/api/friends') {
        const { action, messageId } = JSON.parse(options.body);
        if (action === 'read-position' && messageId) {
          const row = [...document.querySelectorAll('[data-testid="friends-message"]')]
            .find(item => item.dataset.friendMessageId === messageId);
          const bubble = row?.querySelector('[data-testid="web-peer-bubble"]');
          const box = bubble?.getBoundingClientRect();
          const visible = !!box && box.height > 0 && bubble.contains(
            document.elementFromPoint(box.left + box.width / 2, box.bottom - Math.min(4, box.height / 2)));
          window.readObservations.push({ messageId, visible });
        }
      }
      return original(url, options);
    };
  });
  await append();
  await expect(rows).toHaveCount(ids.length);
  await expect(anchor).toBeInViewport();
  await expect(body(ids.length)).not.toBeInViewport();
  const reads = () => page.evaluate(id => window.readObservations.filter(row => row.messageId === id), ids.at(-1));
  assert.deepEqual(await reads(), []);
  assert.equal(await read(), previousRead, 'A new message was read while looking at history');
  await latest.click();
  await expect(body(ids.length)).toBeInViewport();
  await expect.poll(read).toBe(ids.at(-1));
  assert.deepEqual(await reads(), [{ messageId: ids.at(-1), visible: true }]);
  assert.deepEqual(await rows.evaluateAll(nodes => nodes.map(el => el.getAttribute('data-friend-message-id'))), ids);
  await page.close();
  console.log('PASS ordered messages', ids.length, 'history page offsets in px', offsets);
}

async function checkDirectory(owner, peers) {
  const ids = [];
  const title = i => 'Room ' + String(i).padStart(2, '0');
  for (let i = 1; i <= 41; i++) {
    const peer = peers[i % peers.length];
    clock += 60000;
    const { room } = await act(peer, 'group-create', { title: title(i), people: [owner.code], clientId: randomUUID() });
    ids.push(room.id);
    const post = text => act(peer, 'group-send', { groupId: room.id, text, clientId: randomUUID() });
    if (i === 1) await post('Not visible before membership');
    await act(owner, 'group-answer', { groupId: room.id, decision: 'join' });
    await post('Visible group message ' + i);
  }
  const page = await openChats(owner, phone);
  const groups = page.getByTestId('web-group-conversation');
  const group = i => groups.filter({ hasText: title(i) });
  const entry = i => page.getByTestId('web-conversation-row').filter({ has: group(i) });
  await expect(page.getByTestId('web-friend-conversation')).toHaveCount(9);
  await expect(groups).toHaveCount(41);
  const actual = await groups.evaluateAll(nodes => nodes.map(el => el.getAttribute('data-group-id')));
  assert.deepEqual(new Set(actual), new Set(ids));
  const menu = async (i, action) => {
    await group(i).click({ button: 'right' });
    await entry(i).getByTestId('web-chat-organization-' + action).click();
  };
  await menu(1, 'pinned');
  const pinned = page.getByTestId('web-chat-pinned-section').getByTestId('web-group-conversation');
  await expect(pinned).toHaveAttribute('data-group-id', ids[0]);
  await menu(41, 'archived');
  await expect(group(41)).toHaveCount(0);
  await page.reload();
  await expect(groups).toHaveCount(40);
  await expect(group(41)).toHaveCount(0);
  await expect(pinned).toHaveAttribute('data-group-id', ids[0]);
  await expect(pinned).toBeInViewport();
  await pinned.click();
  const messages = page.getByTestId('friends-group-message');
  await expect(messages.filter({ hasText: 'Visible group message 1' })).toBeInViewport();
  await expect(messages.filter({ hasText: 'Not visible before membership' })).toHaveCount(0);
  const detail = page.url();
  await act(owner, 'group-answer', { groupId: ids[0], decision: 'leave' });
  await expect(messages).toHaveCount(0);
  await page.goto(detail);
  await expect(page.getByTestId('web-workspace')).toBeVisible();
  await expect(groups).toHaveCount(39);
  await expect(messages).toHaveCount(0);
  await expect(page.getByTestId('friends-group-input')).toHaveCount(0);
  await expect(pinned).toHaveCount(0);
  await page.close();
  console.log('PASS 50 chats, oldest pinned, newest archived, pre-join visibility and old URL after leaving');
}

async function befriend(owner, peer) {
  const { relationship } = await act(peer, 'request', { code: owner.code, version: 0 });
  await act(owner, 'respond', { code: peer.code, decision: 'accept', version: relationship.version });
}

async function withDirectory(run) {
  const owner = await signIn('Reader', 'reader@example.test');
  const peers = [];
  for (let i = 1; i <= 9; i++) {
    const peer = await signIn('Contact 0' + i, 'contact-' + i + '@example.test');
    await befriend(owner, peer);
    await send(peer, owner, 'Thread ' + i + ' part 1');
    const tail = await send(peer, owner, 'Thread ' + i + ' part 2');
    peers.push({ ...peer, tail });
  }
  await run(owner, peers);
}

async function isolated(name, run) {
  const root = join(dataDir, name);
  await mkdir(root);
  service = await openFriendsService({
    dataDir: root, clock: () => clock,
    staticDir: resolve(process.env.AGENTROOM_FRIENDS_STATIC_DIR || 'apps/personal/dist'),
    sendCode: async (recipient, code) => { codes.set(recipient, code); },
  });
  try {
    await run();
    assert.deepEqual(errors, []);
  } finally {
    await Promise.all(browser.contexts().map(context => context.close()));
    await service.close();
    codes.clear();
  }
}

try {
  browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
  await isolated('switch', () => withDirectory(switchChats));
  await isolated('directory', () => withDirectory(checkDirectory));
  await isolated('history', () => checkHistory(99));
  if (process.argv.includes('--long')) await isolated('long', () => checkHistory(301));
} finally {
  await browser?.close();
  await rm(dataDir, { recursive: true, force: true });
}
