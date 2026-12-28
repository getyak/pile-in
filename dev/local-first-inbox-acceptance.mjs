import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { openFriendsService } from '../apps/personal/server/friends-service.mjs';
import { createPersonalServer } from '../apps/personal/server/index.mjs';

const evidence = process.env.AGENTROOM_EVIDENCE_DIR;
assert.ok(evidence, 'Set AGENTROOM_EVIDENCE_DIR to an isolated evidence directory');
process.umask(0o077);
await mkdir(evidence, { recursive: true, mode: 0o700 });
const dataDir = await mkdtemp(join(evidence, 'local-first-'));
const staticDir = resolve(process.env.AGENTROOM_FRIENDS_STATIC_DIR || 'apps/personal/dist');
const { chromium, expect } = createRequire(new URL('../apps/desktop/package.json', import.meta.url))('@playwright/test');
const codes = new Map();
let clock = Date.now();
let service, personal, browser;
const metrics = { watchRequests: [], friendsReads: [], restores: [], errors: [] };

async function measureRestores(page, targets, requests) {
  const samples = [];
  const start = requests.length;
  await page.evaluate(() => sessionStorage.setItem('measureRestores', '1'));
  await page.addInitScript(({ peer, second, message }) => {
    if (window.top !== window || sessionStorage.getItem('measureRestores') !== '1') return;
    const visible = node => {
      if (!node?.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
      const box = node.getBoundingClientRect();
      return box.width > 0 && box.height > 0 &&
        node.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
    };
    const data = window.restoreTimings = { interrupted: false };
    function sample() {
      const now = Math.round(performance.now());
      const pin = document.querySelector('[data-testid="im-pinned"]');
      const target = pin?.querySelector('[data-testid="friends-social-chat-' + peer + '"]');
      const other = pin?.querySelector('[data-testid="friends-social-chat-' + second + '"]');
      const ready = visible(target) && visible(other);
      if (ready) data.list ??= now;
      else if (data.list != null) data.interrupted = true;
      const body = document.querySelector('[data-testid="friends-message"]');
      const readable = visible(body) && body.textContent.includes(message);
      if (readable) data.body ??= now;
      else if (data.body != null) data.interrupted = true;
      const draft = document.querySelector('[data-testid="friends-message-input"]');
      const editable = visible(draft) && !draft.readOnly && !draft.disabled && draft.value === 'offline draft stays on this Mac';
      if (editable) data.draft ??= now;
      else if (data.draft != null) data.interrupted = true;
      data.ready = ready && readable && editable;
      if (!window.__lfStopFrames) requestAnimationFrame(sample);
    }
    requestAnimationFrame(sample);
  }, targets);
  for (let i = 0; i < 20; i++) {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.restoreTimings?.ready, null, { timeout: 10000 });
    await expect(page.getByTestId('im-pinned').getByTestId('im-manual-unread')).toHaveCount(2);
    await expect(page.getByTestId('friends-message-input')).toBeEditable();
    samples.push(await page.evaluate(() => {
      window.__lfStopFrames = true;
      return window.restoreTimings;
    }));
  }
  await page.evaluate(() => sessionStorage.removeItem('measureRestores'));
  const summary = {
    count: samples.length,
    readRequests: requests.slice(start).filter(item => ['read-position', 'conversation-read'].includes(item.action)).length,
    interruptedRestores: samples.filter(sample => sample.interrupted || !sample.ready).length,
  };
  for (const name of ['list', 'body', 'draft']) {
    const times = samples.map(sample => sample[name]).sort((a, b) => a - b);
    const percentile = p => times[Math.ceil(p * times.length) - 1];
    summary[name] = { p50: percentile(0.5), p95: percentile(0.95), max: times.at(-1) };
  }
  await writeFile(join(evidence, 'local-timing.json'), JSON.stringify({ summary, samples }, null, 2));
  assert.equal(summary.readRequests, 0);
  assert.equal(summary.interruptedRestores, 0);
  console.log('PASS offline restore timing in ms', JSON.stringify(summary));
}
const watchLifecycle = { started: 0 };

try {
  const serviceDir = join(dataDir, 'service');
  service = await openFriendsService({ dataDir: serviceDir, staticDir, clock: () => clock,
    cloudOptions: { fetch: async () => new Response(null, { status: 403 }) },
    sendCode: async (email, code) => { codes.set(email, code); } });
  personal = await createPersonalServer({ dataDir: join(dataDir, 'personal'), port: 0, staticDir,
    friendsOrigin: service.origin, codexCommand: '/agentroom-acceptance-no-codex',
    discoverLocalAgents: async () => ({ agents: [] }) });
  personal.store.put('setting', { id: 'workspace-onboarding', completed: true });
  await personal.listen();
  const workspace = `http://127.0.0.1:${personal.address().port}`;
  browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
  const context = await browser.newContext({ viewport: { width: 1280, height: 820 } });
  const page = await context.newPage();
  page.on('pageerror', error => metrics.errors.push(error.message));
  const requests = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname === '/api/local-first/intent' && request.method() === 'POST') {
      const kind = request.postDataJSON()?.kind;
      if (kind === 'read-position' || kind === 'read') {
        requests.push({ at: Date.now(), action: kind === 'read' ? 'conversation-read' : 'read-position', local: true });
      }
    }
    if (url.pathname === '/api/friends/watch') { watchLifecycle.started += 1; let revision; try { revision = request.postDataJSON()?.revision; } catch { /* Ignore body parse errors. */ }
      metrics.watchRequests.push({ at: Date.now(), method: request.method(), revision }); }
    if (url.pathname === '/api/friends' && request.method() === 'GET') metrics.friendsReads.push({ at: Date.now() });
    if (url.pathname === '/api/friends' && request.method() === 'POST') {
      try {
        const body = request.postDataJSON();
        if (['read-position', 'conversation-read', 'send', 'group-send'].includes(body?.action)) requests.push({ at: Date.now(), action: body.action, body });
      } catch { /* Non-JSON requests are not part of this contract. */ }
    }
  });

  // Sign in through the product UI so the host session and browser cookie are created exactly as for a person.
  await page.goto(workspace);
  await expect(page.getByTestId('im-app')).toBeVisible();
  await page.getByTestId('im-nav-contacts').click();
  await page.getByTestId('im-friends-open').click();
  const ownerEmail = 'local-first-owner@example.test';
  await page.getByTestId('friends-account-email').fill(ownerEmail);
  await page.getByTestId('friends-account-start').click();
  await expect.poll(() => codes.get(ownerEmail), { timeout: 10000 }).toBeTruthy();
  await page.getByTestId('friends-account-code').fill(codes.get(ownerEmail));
  await page.getByTestId('friends-account-verify').click();
  await expect(page.getByTestId('friends-my-code')).toBeVisible({ timeout: 30000 });
  await page.getByTestId('personal-modal-close').click();
  await page.getByTestId('im-nav-chats').click();
  const owner = await (await context.request.get(workspace + '/api/friends')).json();
  const ownerCode = owner.profile.code;
  const ownerAct = async (action, fields = {}) => page.evaluate(async ({ action, fields }) => {
    const response = await fetch('/api/friends', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, ...fields }) });
    return { status: response.status, body: await response.json().catch(() => null) };
  }, { action, fields: { actorCode: ownerCode, ...fields } });

  const signInService = async (local, name) => {
    const peerContext = await browser.newContext();
    const email = `${local}-${randomUUID()}@example.test`;
    const request = async (actionOrBody, fields = {}) => {
      const data = typeof actionOrBody === 'string' ? { action: actionOrBody, ...fields } : actionOrBody;
      clock += 1_000;
      const response = await peerContext.request.post(service.origin + '/api/friends', {
        headers: { Origin: service.origin }, data,
      });
      return { status: response.status(), value: await response.json() };
    };
    const start = await request('auth-start', { email });
    assert.equal(start.status, 200);
    await expect.poll(() => codes.get(email), { timeout: 10000 }).toBeTruthy();
    const verified = await request('auth-verify', { challengeId: start.value.challengeId, code: codes.get(email), name });
    assert.equal(verified.status, 200);
    return { ...verified.value.profile, email, request };
  };
  const peer = await signInService('peer', '小林');
  const second = await signInService('second', '阿青');
  for (const person of [peer, second]) {
    const invitation = await person.request({ action: 'request', code: ownerCode, version: 0 });
    assert.equal(invitation.status, 200);
    const accepted = await ownerAct('respond', { code: person.code, decision: 'accept', version: invitation.value.relationship.version });
    assert.equal(accepted.status, 200, JSON.stringify(accepted));
  }
  const firstMessage = '断网后仍应看见这条消息';
  assert.equal((await peer.request({ action: 'send', code: ownerCode, text: firstMessage, clientId: randomUUID() })).status, 200);
  const created = await peer.request({ action: 'group-create', title: '离线前的群聊', people: [ownerCode], clientId: randomUUID() });
  assert.equal(created.status, 200, JSON.stringify(created));
  const room = created.value.room;
  assert.equal((await ownerAct('group-answer', { groupId: room.id, decision: 'join' })).status, 200);
  assert.equal((await peer.request({ action: 'group-send', groupId: room.id, text: '群聊里的合成消息', clientId: randomUUID() })).status, 200);

  const peerRow = page.getByTestId(`friends-social-chat-${peer.code}`);
  const secondRow = page.getByTestId(`friends-social-chat-${second.code}`);
  const groupRow = page.getByTestId(`im-friends-group-${room.id}`);
  // The account revision watch delivers these changes without pressing refresh.
  await expect(peerRow).toBeVisible({ timeout: 15000 });
  await expect(groupRow).toBeVisible({ timeout: 15000 });
  await expect(secondRow).toBeVisible({ timeout: 15000 });
  console.log('PASS live account revision watch adds new conversations without a manual refresh');

  // Open the first conversation and type a draft; this also visits the chat as a real reader.
  await peerRow.click();
  await expect(page.getByTestId('friends-message')).toContainText(firstMessage, { timeout: 15000 });
  const composer = page.getByTestId('friends-message-input');
  await composer.fill('offline draft stays on this Mac');
  await expect(composer).toHaveValue('offline draft stays on this Mac');

  // Archive the group and pin both friends, then swap the pinned order through the product menu.
  await groupRow.click({ button: 'right' });
  await page.getByTestId('im-menu-archive').click();
  await expect(groupRow).toHaveCount(0);
  await peerRow.click({ button: 'right' });
  await page.getByTestId('im-menu-pin').click();
  await secondRow.click({ button: 'right' });
  await page.getByTestId('im-menu-pin').click();
  const pinned = page.getByTestId('im-pinned');
  await expect(pinned.getByTestId(`friends-social-chat-${peer.code}`)).toBeVisible();
  await expect(pinned.getByTestId(`friends-social-chat-${second.code}`)).toBeVisible();
  await expect.poll(async () => await pinned.locator('[data-testid^="friends-social-chat-"]').count()).toBe(2);
  const pinnedOrder = await pinned.locator('[data-testid^="friends-social-chat-"]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-testid')));
  assert.equal(pinnedOrder.length, 2);
  await pinned.getByTestId(pinnedOrder[0]).click({ button: 'right' });
  await page.getByTestId('im-pin-later').click();
  await expect.poll(async () => (await pinned.locator('[data-testid^="friends-social-chat-"]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-testid')))))
    .toEqual([pinnedOrder[1], pinnedOrder[0]]);
  await secondRow.click({ button: 'right' });
  await page.getByTestId('im-menu-mark-unread').click();
  await expect(secondRow.getByTestId('im-manual-unread')).toBeVisible();

  // Marking the restored open conversation unread must survive an offline restore without an automatic read receipt.
  await peerRow.click({ button: 'right' });
  await page.getByTestId('im-menu-mark-unread').click();
  await expect(peerRow.getByTestId('im-manual-unread')).toBeVisible();

  // Wait until the UI, draft and pending intents are durably stored before simulating a restart.
  await expect.poll(async () => {
    const state = await (await context.request.get(workspace + '/api/local-first/state')).json();
    const intents = state.account?.intents ?? [];
    return state.account?.ui?.friendsChat?.code === peer.code &&
      Object.values(state.account?.drafts ?? {}).some(draft => draft?.text === 'offline draft stays on this Mac') &&
      !intents.some(intent => intent.state === 'pending' || intent.state === 'error');
  }, { timeout: 10000 }).toBe(true);

  // Record every visible list/frame change from the first painted frame of the offline restore.
  await page.addInitScript(() => {
    window.__lfFrames = [];
    const signature = () => {
      const rows = [...document.querySelectorAll('[data-testid^="friends-social-chat-"],[data-testid^="im-friends-group-"]')].map(node => node.getAttribute('data-testid'));
      const pinned = [...document.querySelectorAll('[data-testid="im-pinned"] [data-testid^="friends-social-chat-"]')].map(node => node.getAttribute('data-testid'));
      return JSON.stringify({ rows, pinned, welcome: Boolean(document.querySelector('.im-welcome')), chat: Boolean(document.querySelector('[data-testid="friends-chat"]')),
        unavailable: Boolean(document.querySelector('[data-testid="im-history-unavailable"]')) });
    };
    let last = '';
    const sample = () => {
      const next = signature();
      if (next !== last) { last = next; window.__lfFrames.push({ at: Math.round(performance.now()), state: JSON.parse(next) }); }
      if (!window.__lfStopFrames) requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });

  // Block Friends and hold bootstrap so the first usable screen can only come from local data.
  const bootstrapHold = Promise.withResolvers();
  const holdBootstrap = async route => { await bootstrapHold.promise; await route.continue(); };
  const blockFriends = async route => { if (route.request().url().endsWith('/api/friends/watch')) return route.abort('failed'); return route.abort('failed'); };
  await page.route('**/api/bootstrap', holdBootstrap);
  await page.route('**/api/friends', blockFriends);
  await page.route('**/api/friends/watch', blockFriends);
  const readStart = requests.length;
  if (process.argv.includes('--measure-restores')) {
    try {
      await measureRestores(page, { peer: peer.code, second: second.code, message: firstMessage }, requests);
    } catch (error) {
      bootstrapHold.resolve();
      throw error;
    }
  }
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(peerRow).toBeVisible({ timeout: 10000 });
  // The cached screen is usable while bootstrap is still blocked.
  await expect(page.getByTestId('friends-chat')).toBeVisible();
  await expect(page.getByTestId('friends-message')).toContainText(firstMessage);
  await expect(composer).toHaveValue('offline draft stays on this Mac');
  await expect(pinned.getByTestId(`friends-social-chat-${second.code}`)).toBeVisible();
  await expect(pinned.getByTestId(`friends-social-chat-${peer.code}`)).toBeVisible();
  await expect(secondRow.getByTestId('im-manual-unread')).toBeVisible();
  await expect(peerRow.getByTestId('im-manual-unread')).toBeVisible();
  await expect(groupRow).toHaveCount(0);
  bootstrapHold.resolve();
  await page.unroute('**/api/bootstrap', holdBootstrap);
  await page.waitForTimeout(600);
  const restoreReads = requests.slice(readStart).filter(item => item.action === 'read-position' || item.action === 'conversation-read');
  assert.equal(restoreReads.length, 0,
    'restoring a conversation must not send a read receipt: ' + JSON.stringify(restoreReads));
  await expect(secondRow.getByTestId('im-manual-unread')).toBeVisible();
  await expect(peerRow.getByTestId('im-manual-unread')).toBeVisible();
  const frames = await page.evaluate(() => { window.__lfStopFrames = true; return window.__lfFrames; });
  const firstContent = frames.findIndex(frame => frame.state.rows.length > 0);
  assert.ok(firstContent >= 0, 'the restored list becomes visible');
  assert.equal(frames.slice(firstContent).some(frame => frame.state.rows.length === 0), false,
    'the restored list never falls back to an empty state: ' + JSON.stringify(frames));
  assert.equal(frames.slice(firstContent).filter(frame => frame.state.pinned.length === 2 && frame.state.rows.includes(`im-friends-group-${room.id}`)).length, 0,
    'the archived group never flashes back into the main list');
  metrics.restores.push({ frames, firstContent, readRequests: requests.slice(readStart) });
  console.log('PASS an offline restart restores list, pin order, archive, unread, open chat, history and draft without a read receipt or flicker');

  // Offline operations are visible immediately and survive another offline restart.
  await secondRow.click({ button: 'right' });
  await page.getByTestId('im-menu-pin').click();
  await expect(pinned.getByTestId(`friends-social-chat-${second.code}`)).toHaveCount(0);
  await composer.fill('offline edit while friends is down');
  await expect(composer).toHaveValue('offline edit while friends is down');
  await expect.poll(async () => {
    const state = await (await context.request.get(workspace + '/api/local-first/state')).json();
    return state.account?.intents?.some(intent => intent.kind === 'preference' && intent.payload?.field === 'pinned' && intent.payload?.value === false);
  }, { timeout: 10000 }).toBe(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(secondRow).toBeVisible({ timeout: 10000 });
  await expect(pinned.getByTestId(`friends-social-chat-${second.code}`)).toHaveCount(0);
  await expect(pinned.getByTestId(`friends-social-chat-${peer.code}`)).toBeVisible();
  await expect(composer).toHaveValue('offline edit while friends is down');
  console.log('PASS an offline unpin and draft edit render immediately and survive a second offline restart');

  // Sending through the product composer while offline is stored per origin and account.
  const offlineSend = '断网时发送的合成消息';
  await composer.fill(offlineSend);
  await page.getByTestId('friends-send').click();
  const pendingBubble = page.getByTestId('friends-pending-message');
  await expect(pendingBubble).toContainText(offlineSend);
  const pendingScope = await page.evaluate(() => Object.keys(localStorage).find(key => key.startsWith('agentroom.chat-send.')));
  assert.ok(pendingScope, 'the queued friend send lives in localStorage');
  const parsedScope = JSON.parse(pendingScope.slice('agentroom.chat-send.'.length));
  assert.equal(parsedScope[0], service.origin);
  assert.equal(parsedScope[1], ownerCode);
  assert.equal(parsedScope[2], 'direct');
  assert.equal(parsedScope[3], peer.code);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(pendingBubble).toContainText(offlineSend, { timeout: 10000 });
  console.log('PASS an offline friend send survives reload with its origin-scoped queue');

  // Reconnect: watch and queued intents converge on the server without duplicating rows.
  await page.unroute('**/api/friends', blockFriends);
  await page.unroute('**/api/friends/watch', blockFriends);
  await expect.poll(async () => {
    const state = await (await context.request.get(workspace + '/api/friends')).json();
    const preferences = new Map((state.conversationPreferences || []).map(item => [item.key, item]));
    return preferences.get('group/' + room.id)?.archived === true &&
      preferences.get('direct/' + peer.code)?.pinned === true &&
      preferences.get('direct/' + second.code)?.pinned === false;
  }, { timeout: 20000 }).toBe(true);
  await expect(page.locator('[data-testid^="friends-social-chat-"]')).toHaveCount(2);
  await expect(peerRow).toBeVisible();
  await expect(secondRow).toBeVisible();
  await expect(pendingBubble).toHaveCount(0, { timeout: 20000 });
  await expect(page.getByTestId('friends-message').filter({ hasText: offlineSend })).toHaveCount(1, { timeout: 20000 });
  const delivered = await ownerAct('messages', { code: peer.code });
  assert.equal(delivered.status, 200, JSON.stringify(delivered));
  assert.equal(delivered.body.messages.filter(message => message.text === offlineSend).length, 1);
  console.log('PASS reconnecting flushes queued offline intents and friend sends without duplicates');

  // Offline unread/read and chained pin moves must render at once, survive a restart, and converge on reconnect.
  const third = await signInService('third', '小周');
  const thirdInvite = await third.request({ action: 'request', code: ownerCode, version: 0 });
  assert.equal(thirdInvite.status, 200);
  const acceptedThird = await ownerAct('respond', { code: third.code, decision: 'accept', version: thirdInvite.value.relationship.version });
  assert.equal(acceptedThird.status, 200, JSON.stringify(acceptedThird));
  const thirdMessage = '第三位好友发来的未读消息';
  assert.equal((await third.request({ action: 'send', code: ownerCode, text: thirdMessage, clientId: randomUUID() })).status, 200);
  const beforeUnarchive = await (await context.request.get(workspace + '/api/friends')).json();
  const groupPreference = beforeUnarchive.conversationPreferences.find(item => item.key === 'group/' + room.id);
  assert.equal(groupPreference.archived, true);
  const unarchived = await ownerAct('conversation-preferences-set', { key: 'group/' + room.id, version: groupPreference.version, field: 'archived', value: false });
  assert.equal(unarchived.status, 200, JSON.stringify(unarchived));
  assert.equal((await peer.request({ action: 'group-send', groupId: room.id, text: '群聊新未读消息', clientId: randomUUID() })).status, 200);
  const fourth = await signInService('fourth', '小何');
  const fourthInvite = await fourth.request({ action: 'request', code: ownerCode, version: 0 });
  assert.equal(fourthInvite.status, 200);
  const acceptedFourth = await ownerAct('respond', { code: fourth.code, decision: 'accept', version: fourthInvite.value.relationship.version });
  assert.equal(acceptedFourth.status, 200, JSON.stringify(acceptedFourth));
  assert.equal((await fourth.request({ action: 'send', code: ownerCode, text: '第四条未读消息', clientId: randomUUID() })).status, 200);
  const thirdRow = page.getByTestId('friends-social-chat-' + third.code);
  const fourthRow = page.getByTestId('friends-social-chat-' + fourth.code);
  const prefKey = id => id.startsWith('friends-social-chat-') ? 'direct/' + id.slice('friends-social-chat-'.length) : 'group/' + id.slice('im-friends-group-'.length);
  await expect(thirdRow).toBeVisible({ timeout: 15000 });
  await expect(groupRow).toBeVisible({ timeout: 15000 });
  await expect(fourthRow).toBeVisible({ timeout: 15000 });
  // Read the fourth chat online so its key starts offline without a pending read intent.
  await fourthRow.click({ button: 'right' });
  await page.getByTestId('im-menu-mark-read').click();
  await expect(fourthRow.getByTestId('im-friends-unread')).toHaveCount(0);
  await thirdRow.click({ button: 'right' });
  await page.getByTestId('im-menu-pin').click();
  await expect(pinned.getByTestId('friends-social-chat-' + third.code)).toBeVisible();
  await secondRow.click({ button: 'right' });
  await page.getByTestId('im-menu-pin').click();
  await expect(pinned.getByTestId('friends-social-chat-' + second.code)).toBeVisible();
  const pinnedSelector = '[data-testid^="friends-social-chat-"]';
  const pinnedOrderNow = async () => await pinned.locator(pinnedSelector).evaluateAll(nodes => nodes.map(node => node.getAttribute('data-testid')));
  await expect.poll(async () => await pinned.locator(pinnedSelector).count()).toBe(3);
  await expect.poll(async () => {
    const local = await (await context.request.get(workspace + '/api/local-first/state')).json();
    const prefs = new Map((local.account?.state?.conversationPreferences ?? []).map(item => [item.key, item]));
    const intents = local.account?.intents ?? [];
    return intents.length === 0 &&
      prefs.get('direct/' + peer.code)?.pinned === true &&
      prefs.get('direct/' + second.code)?.pinned === true &&
      prefs.get('direct/' + third.code)?.pinned === true &&
      prefs.get('group/' + room.id)?.archived === false &&
      (local.account?.state?.friendInbox?.direct ?? []).find(row => row.code === fourth.code)?.unread === false &&
      (local.account?.state?.dialogList ?? []).filter(item => item.pinOrder).length >= 3;
  }, { timeout: 15000 }).toBe(true);
  const initialPins = await pinnedOrderNow();
  assert.equal(initialPins.length, 3);
  const [firstPin, secondPin, thirdPin] = initialPins;

  // Go offline: two successive moves of the first pinned chat must compose instead of keeping only the last swap.
  await page.route('**/api/friends', blockFriends);
  await page.route('**/api/friends/watch', blockFriends);
  await page.getByTestId(firstPin).click({ button: 'right' });
  await page.getByTestId('im-pin-later').click();
  await expect.poll(pinnedOrderNow).toEqual([secondPin, firstPin, thirdPin]);
  await page.getByTestId(firstPin).click({ button: 'right' });
  await page.getByTestId('im-pin-later').click();
  await expect.poll(pinnedOrderNow).toEqual([secondPin, thirdPin, firstPin]);
  await expect.poll(async () => {
    const local = await (await context.request.get(workspace + '/api/local-first/state')).json();
    return (local.account?.intents ?? []).filter(intent => intent.kind === 'pin-swap' && intent.state === 'pending')
      .map(intent => [intent.targetKey, intent.payload.other]);
  }, { timeout: 10000 }).toEqual([[prefKey(firstPin), prefKey(secondPin)], [prefKey(firstPin), prefKey(thirdPin)]]);
  console.log('PASS offline successive pin moves stay queued in order and render immediately');

  const navChats = page.getByTestId('im-nav-chats');
  const navLabel = () => navChats.getAttribute('aria-label');
  await expect(thirdRow.getByTestId('im-friends-unread')).toBeVisible();
  await expect(groupRow.getByTestId('im-friends-unread')).toBeVisible();
  const unreadNavLabel = await navLabel();
  for (const row of [groupRow, thirdRow, secondRow, peerRow]) {
    await row.click({ button: 'right' });
    await page.getByTestId('im-menu-mark-read').click();
    await expect(row.getByTestId('im-friends-unread')).toHaveCount(0);
    await expect(row.getByTestId('im-manual-unread')).toHaveCount(0);
  }
  await expect.poll(navLabel).not.toBe(unreadNavLabel);
  await fourthRow.click({ button: 'right' });
  await page.getByTestId('im-menu-mark-unread').click();
  await expect(fourthRow.getByTestId('im-manual-unread')).toBeVisible();
  await expect.poll(navLabel).toBe(unreadNavLabel);
  console.log('PASS offline mark-read clears unread rows and the navigation badge, and mark-unread restores both at once');

  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(peerRow).toBeVisible({ timeout: 10000 });
  await expect.poll(pinnedOrderNow).toEqual([secondPin, thirdPin, firstPin]);
  await expect(fourthRow.getByTestId('im-manual-unread')).toBeVisible();
  await expect.poll(navLabel).toBe(unreadNavLabel);
  await expect(secondRow.getByTestId('im-manual-unread')).toHaveCount(0);
  await expect(thirdRow.getByTestId('im-friends-unread')).toHaveCount(0);
  await expect(groupRow.getByTestId('im-friends-unread')).toHaveCount(0);
  console.log('PASS offline reload keeps both the chained pin order and the read/unread state');

  await page.unroute('**/api/friends', blockFriends);
  await page.unroute('**/api/friends/watch', blockFriends);
  await expect.poll(async () => {
    const server = await (await context.request.get(workspace + '/api/friends')).json();
    const local = await (await context.request.get(workspace + '/api/local-first/state')).json();
    const intents = local.account?.intents ?? [];
    const direct = new Map((server.friendInbox?.direct ?? []).map(row => [row.code, row]));
    const prefs = new Map((server.conversationPreferences ?? []).map(item => [item.key, item]));
    const dialogs = new Map((server.dialogList ?? []).map(item => [item.key, item]));
    const expectedOrder = [prefKey(secondPin), prefKey(thirdPin), prefKey(firstPin)];
    const sorted = expectedOrder.map(key => dialogs.get(key)).sort((a, b) => (b?.pinOrder ?? 0) - (a?.pinOrder ?? 0)).map(item => item?.key);
    return intents.length === 0 &&
      direct.get(peer.code)?.unread === false && direct.get(second.code)?.unread !== true && direct.get(third.code)?.unread === false &&
      direct.get(fourth.code)?.unread === false &&
      !(server.friendInbox?.groupUnread ?? []).includes(room.id) &&
      (server.conversationReads ?? []).find(item => item.key === 'direct/' + fourth.code)?.manualUnread === true &&
      (server.conversationReads ?? []).find(item => item.key === 'direct/' + second.code)?.manualUnread === false &&
      (server.conversationReads ?? []).find(item => item.key === 'direct/' + peer.code)?.manualUnread === false &&
      expectedOrder.every(key => prefs.get(key)?.pinned === true) &&
      JSON.stringify(sorted) === JSON.stringify(expectedOrder);
  }, { timeout: 25000 }).toBe(true);
  await expect.poll(pinnedOrderNow).toEqual([secondPin, thirdPin, firstPin]);
  await expect(fourthRow.getByTestId('im-manual-unread')).toBeVisible();
  await expect.poll(navLabel).toBe(unreadNavLabel);
  console.log('PASS reconnecting replays chained pin swaps and clears server unread state without leftover intents');

  // Live watch latency and idle request accounting.
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect.poll(async () => {
    const server = await (await context.request.get(workspace + '/api/friends')).json();
    const local = await (await context.request.get(workspace + '/api/local-first/state')).json();
    return local.account?.revision === server.revision && metrics.watchRequests.at(-1)?.revision === server.revision;
  }, { timeout: 15000 }).toBe(true);
  const before = watchLifecycle.started;
  const friendsBefore = metrics.friendsReads.length;
  const started = Date.now();
  const liveText = 'watch 实时送达的合成消息';
  assert.equal((await peer.request({ action: 'send', code: ownerCode, text: liveText, clientId: randomUUID() })).status, 200);
  await expect(page.getByTestId('friends-message').last()).toContainText(liveText, { timeout: 10000 });
  const latency = Date.now() - started;
  const activeCount = watchLifecycle.started - before;
  assert.ok(activeCount <= 2, 'one revision change is not polled repeatedly: ' + activeCount);
  console.log('PASS watch delivers a revision change promptly: ' + JSON.stringify({ latencyMs: latency, watchRequests: activeCount, friendsReads: metrics.friendsReads.length - friendsBefore }));

  const idleStartWatch = watchLifecycle.started;
  const idleStartReads = metrics.friendsReads.length;
  await page.waitForTimeout(10500);
  const idleWatches = watchLifecycle.started - idleStartWatch;
  const idleReads = metrics.friendsReads.length - idleStartReads;
  assert.ok(idleWatches >= 1 && idleWatches <= 3, 'idle watch keeps one long poll alive: ' + idleWatches);
  assert.equal(idleReads, 0, 'an unchanged idle watch does not re-read the account');
  console.log('PASS idle watch accounting: ' + JSON.stringify({ seconds: 10.5, watchRequests: idleWatches, friendsReads: idleReads }));

  // An older service without watch falls back to a periodic account read.
  let rejected = 0;
  const unsupported = async route => {
    rejected++;
    if (route.request().url().endsWith('/api/friends/watch')) return route.fulfill({ status: 404, json: { error: { message: 'not found', code: 'not_found' } } });
    return route.continue();
  };
  await page.route('**/api/friends/watch', unsupported);
  await expect.poll(() => rejected, { timeout: 12000 }).toBeGreaterThan(0);
  const fallbackText = '旧服务定时刷新仍能看到';
  const fallbackStarted = Date.now();
  assert.equal((await peer.request({ action: 'send', code: ownerCode, text: fallbackText, clientId: randomUUID() })).status, 200);
  await expect(page.getByTestId('friends-message').last()).toContainText(fallbackText, { timeout: 16000 });
  console.log('PASS a 404 watch falls back to periodic refresh: ' + JSON.stringify({ latencyMs: Date.now() - fallbackStarted, rejected }));
  await page.unroute('**/api/friends/watch', unsupported);

  const localFirst = await (await context.request.get(workspace + '/api/local-first/state')).json();
  assert.equal(localFirst.account.state.profile.code, ownerCode);
  assert.ok(Array.isArray(localFirst.account.state.relationships));

  // A malformed legacy browser cache must not strand startup when the device cache is valid.
  assert.ok(Array.isArray(localFirst.device?.cache?.bootstrap?.threads));
  await page.evaluate(() => localStorage.setItem('agentstudio.messenger.bootstrap',
    JSON.stringify({ threads: {}, friendsAccountReady: true, workspace: {} })));
  const blockBootstrap = route => route.abort('failed');
  await page.route('**/api/bootstrap', blockBootstrap);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(peerRow).toBeVisible({ timeout: 10000 });
  await expect(page.getByTestId('im-workspace-error')).toHaveCount(0);
  await page.unroute('**/api/bootstrap', blockBootstrap);
  console.log('PASS malformed legacy bootstrap cache recovers from local-first storage');

  // Switching accounts replaces the previous account's private selection and drafts.
  await peerRow.click();
  await expect(page.getByTestId('friends-chat')).toBeVisible();
  await composer.fill('账号切换前的草稿');
  await expect(composer).toHaveValue('账号切换前的草稿');
  await expect.poll(async () => {
    const state = await (await context.request.get(workspace + '/api/local-first/state')).json();
    return state.account?.ui?.friendsChat?.code === peer.code &&
      Object.values(state.account?.drafts ?? {}).some(draft => draft?.text === '账号切换前的草稿');
  }, { timeout: 10000 }).toBe(true);
  await page.getByTestId('im-profile').click();
  await page.getByTestId('im-me-account-settings').click();
  await page.getByTestId('friends-account-logout').click();
  await page.getByTestId('im-me-confirm-sign-out').click();
  await expect(page.getByTestId('im-me-sign-in')).toBeFocused({ timeout: 15000 });
  await expect(page.getByTestId('im-me-sign-in')).toBeVisible({ timeout: 15000 });
  await page.getByTestId('im-me-sign-in').click();
  await expect(page.getByTestId('friends-account-email')).toBeVisible({ timeout: 15000 });
  const switchEmail = `switch-${randomUUID()}@example.test`;
  await page.getByTestId('friends-account-email').fill(switchEmail);
  await page.getByTestId('friends-account-start').click();
  await expect.poll(() => codes.get(switchEmail), { timeout: 10000 }).toBeTruthy();
  await page.getByTestId('friends-account-code').fill(codes.get(switchEmail));
  await page.getByTestId('friends-account-verify').click();
  await expect.poll(async () => (await (await context.request.get(workspace + '/api/friends')).json()).profile?.code, { timeout: 20000 }).toBeTruthy();
  const switchCode = (await (await context.request.get(workspace + '/api/friends')).json()).profile.code;
  assert.notEqual(switchCode, ownerCode);
  await expect.poll(async () => {
    const state = await (await context.request.get(workspace + '/api/local-first/state')).json();
    return state.account?.actorCode === switchCode;
  }, { timeout: 15000 }).toBe(true);
  const closeSwitch = page.getByTestId('personal-modal-close');
  if (await closeSwitch.count()) await closeSwitch.click();
  await page.getByTestId('im-nav-chats').click();
  await expect(peerRow).toHaveCount(0);
  await expect(page.getByTestId('friends-chat')).toHaveCount(0);
  const switched = await (await context.request.get(workspace + '/api/local-first/state')).json();
  assert.equal(switched.account.actorCode, switchCode);
  assert.equal(switched.account.state.profile.code, switchCode);
  assert.equal(switched.account.ui?.friendsChat ?? null, null, 'the previous account chat selection must not leak');
  assert.equal(Object.keys(switched.account.drafts ?? {}).length, 0, 'the previous account drafts must not leak');
  console.log('PASS switching accounts replaces the previous account selection and drafts');

  assert.deepEqual(metrics.errors, []);
  await writeFile(join(dataDir, 'metrics.json'), JSON.stringify({ ...metrics, requests }, null, 2));
  console.log('PASS local-first acceptance metrics saved: ' + join(dataDir, 'metrics.json'));
} finally {
  await browser?.close();
  await personal?.close?.();
  await service?.close?.();
  await rm(dataDir, { force: true, recursive: true });
}
