import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { openFriendsService } from '../apps/personal/server/friends-service.mjs';

const evidence = process.env.AGENTROOM_EVIDENCE_DIR;
assert.ok(evidence, 'Set AGENTROOM_EVIDENCE_DIR to an isolated evidence directory');
process.umask(0o077);
await mkdir(evidence, { recursive: true, mode: 0o700 });
const dataDir = await mkdtemp(join(evidence, 'conversation-draft-row-'));
const requireDesktop = createRequire(new URL('../apps/desktop/package.json', import.meta.url));
const { chromium, expect } = requireDesktop('@playwright/test');
const codes = new Map();
let clock = Date.now(), service, browser;

try {
  service = await openFriendsService({
    dataDir, clock: () => clock,
    staticDir: resolve(process.env.AGENTROOM_FRIENDS_STATIC_DIR || 'apps/personal/dist'),
    sendCode: async (email, code) => { codes.set(email, code); },
  });
  browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' && { channel: 'chrome' }) });
  const act = async (context, action, fields) => {
    const response = await context.request.post(service.origin + '/api/friends', {
      headers: { Origin: service.origin }, data: { action, ...fields },
    });
    assert.equal(response.status(), 200, action);
    return response.json();
  };
  const signIn = async name => {
    const context = await browser.newContext({ viewport: { width: 1180, height: 760 } });
    const email = name.toLowerCase().replaceAll(' ', '-') + '@example.test';
    clock += 61_000;
    const { challengeId } = await act(context, 'auth-start', { email });
    const state = await act(context, 'auth-verify', { challengeId, code: codes.get(email), name });
    assert.equal(state.conversationDrafts, true);
    return { context, code: state.profile.code };
  };

  const owner = await signIn('Row Owner'), ada = await signIn('Row Ada'), bo = await signIn('Row Bo');
  for (const peer of [ada, bo]) {
    const { relationship } = await act(owner.context, 'request', { code: peer.code, version: 0 });
    await act(peer.context, 'respond', { code: owner.code, decision: 'accept', version: relationship.version });
  }
  await act(ada.context, 'send', { code: owner.code, text: 'Older message', clientId: randomUUID() });
  clock += 60_000;
  await act(bo.context, 'send', { code: owner.code, text: 'Newest message', clientId: randomUUID() });

  const errors = [];
  const open = async (identity, path) => {
    const page = await identity.context.newPage();
    page.on('pageerror', error => errors.push(error.name));
    await page.goto(service.origin + path);
    return page;
  };
  const inbox = await open(owner, '/app');
  await expect(inbox.getByTestId('web-conversations')).toBeVisible();
  const row = name => inbox.getByTestId('web-conversation-row').filter({ hasText: name });
  const positions = () => inbox.evaluate(() => [...document.querySelectorAll('[data-testid="web-conversation-row"]')]
    .map(item => item.textContent ?? ''));
  const before = async name => (await positions()).findIndex(text => text.includes(name));

  // Without a draft the newest message wins, and each row previews it.
  await expect(row('Row Ada').getByTestId('web-conversation-preview')).toContainText('Older message');
  await expect(row('Row Bo').getByTestId('web-conversation-preview')).toContainText('Newest message');
  assert.ok(await before('Row Bo') < await before('Row Ada'), 'the newest message sorts first');
  console.log('PASS without a draft each row previews its newest message and the newest row sorts first');

  // A draft typed in the conversation reaches the still-open list without a reload.
  const chat = await open(owner, '/app?person=' + ada.code);
  await expect(chat.getByTestId('friends-message-input')).toBeVisible();
  await chat.getByTestId('friends-message-input').fill('An unsent thought');
  const draftOf = async key => (await act(owner.context, 'conversation-draft', { actorCode: owner.code, key })).draft.text;
  await expect.poll(() => draftOf('direct/' + ada.code)).toBe('An unsent thought');
  await expect(row('Row Ada').getByTestId('web-conversation-draft')).toHaveText('草稿：An unsent thought');
  await expect(row('Row Ada').getByTestId('web-conversation-preview')).toContainText('Older message');
  assert.ok(await before('Row Ada') < await before('Row Bo'), 'the row holding a draft floats above the rest');
  console.log('PASS an unsent draft adds its own line to the open list, keeps the newest message and floats its row above the rest');

  // A row that is still unread keeps announcing what arrived and says the draft last.
  await act(owner.context, 'conversation-draft-set', { actorCode: owner.code, key: 'direct/' + bo.code, version: 0, text: 'An unread draft' });
  await expect(row('Row Bo').getByTestId('web-conversation-draft')).toHaveText('草稿：An unread draft');
  await expect(row('Row Bo').getByTestId('web-conversation-preview')).toContainText('Newest message');
  await expect(row('Row Bo').getByTestId('web-friend-conversation'))
    .toHaveAccessibleName(new RegExp('^Row Bo，[^，]*Newest message，[^，]+，未读消息，草稿：An unread draft$'));
  console.log('PASS an unread row with a draft still announces its newest message and appends the draft last');

  // Sending clears the draft, so the row goes back to its newest message.
  await chat.getByTestId('friends-send').click();
  await expect.poll(() => draftOf('direct/' + ada.code)).toBe('');
  await expect(row('Row Ada').getByTestId('web-conversation-preview')).toContainText('An unsent thought');
  await expect(row('Row Ada').getByTestId('web-conversation-draft')).toHaveCount(0);
  console.log('PASS sending the draft returns the row to its newest message');

  // A group conversation keeps its draft under its own key.
  const { room } = await act(owner.context, 'group-create', { title: 'Row group', people: [ada.code], clientId: randomUUID() });
  await act(ada.context, 'group-answer', { groupId: room.id, decision: 'join' });
  await act(owner.context, 'conversation-draft-set', { actorCode: owner.code, key: 'group/' + room.id, version: 0, text: 'A group draft' });
  await expect(inbox.getByTestId('web-conversation-row').filter({ hasText: 'Row group' }).getByTestId('web-conversation-draft'))
    .toHaveText('草稿：A group draft');
  console.log('PASS a group conversation shows its own draft');

  assert.deepEqual(errors, [], 'the pages raised no errors');
  console.log('PASS no page errors');
} finally {
  await browser?.close();
  await service?.close();
}