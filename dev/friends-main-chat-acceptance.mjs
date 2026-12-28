import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { checkTargets } from './control-targets.mjs';
import { openFriendsService } from '../apps/personal/server/friends-service.mjs';
import { createPersonalServer } from '../apps/personal/server/index.mjs';

const evidence = process.env.AGENTROOM_EVIDENCE_DIR;
assert.ok(evidence, 'Set AGENTROOM_EVIDENCE_DIR to an isolated evidence directory');
const staticDir = resolve(process.env.AGENTROOM_FRIENDS_STATIC_DIR || 'apps/personal/dist');
await mkdir(evidence, { recursive: true, mode: 0o700 });
const fixture = await mkdtemp(join(evidence, 'friends-main-chat-'));
const { chromium, expect } = createRequire(new URL('../apps/desktop/package.json', import.meta.url))('@playwright/test');
const codes = new Map();
let clock = Date.now();
let service, personal, browser;

try {
  service = await openFriendsService({ dataDir: join(fixture, 'service'), staticDir, clock: () => clock,
    cloudOptions: { fetch: async () => new Response(null, { status: 403 }) },
    sendCode: async (email, code) => { codes.set(email, code); } });
  personal = await createPersonalServer({ dataDir: join(fixture, 'personal'), port: 0,
    staticDir, friendsOrigin: service.origin, codexCommand: '/agentroom-acceptance-no-codex',
    discoverLocalAgents: async () => ({ agents: [
      { id: 'codex', name: 'Codex', installed: true, auth: { status: 'configured' }, execution: { supported: true } },
    ] }) });
  personal.store.put('contact', { ...personal.store.require('contact', 'self'), name: 'Codex' });
  personal.store.put('setting', { id: 'workspace-onboarding', completed: false });
  await personal.listen();
  browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const workspace = `http://127.0.0.1:${personal.address().port}`;
  const ownerEmail = 'main-chat-owner@example.test';
  // A fresh desktop can open Contacts before its first workspace snapshot.
  const bootstrap = Promise.withResolvers();
  await page.route('**/api/bootstrap', async route => {
    await bootstrap.promise;
    await route.continue();
  });
  try {
    await page.goto(workspace);
    await page.getByTestId('im-nav-contacts').click();
  } finally {
    bootstrap.resolve();
  }
  await expect.poll(() => page.getByTestId('im-profile').ariaSnapshot(), { timeout: 30000 }).toContain('Codex');
  await page.unroute('**/api/bootstrap');
  await page.getByTestId('im-friends-open').click();
  await page.getByTestId('friends-account-email').fill(ownerEmail);
  await page.getByTestId('friends-account-start').click();
  const nickname = page.getByTestId('friends-account-name');
  await expect(nickname).toHaveValue('');
  await page.getByTestId('friends-account-code').fill(codes.get(ownerEmail));
  await page.getByTestId('friends-account-verify').click();
  await expect(page.getByTestId('friends-my-code')).toBeVisible();
  const { profile: owner } = await (await page.request.get(workspace + '/api/friends')).json();
  assert.equal(owner.name, 'Pile In 用户');
  const ownerCode = owner.code;

  const peerContext = await browser.newContext();
  const act = async (action, fields) => {
    const response = await peerContext.request.post(service.origin + '/api/friends', {
      headers: { Origin: service.origin }, data: { action, ...fields },
    });
    assert.equal(response.status(), 200, action);
    return response.json();
  };
  const peerEmail = 'main-chat-peer@example.test';
  const { challengeId } = await act('auth-start', { email: peerEmail });
  const { profile: peer } = await act('auth-verify', { challengeId, code: codes.get(peerEmail), name: '小林' });
  const { relationship } = await act('request', { code: ownerCode, version: 0 });
  clock += 60_000;
  await page.getByTestId('friends-refresh').click();
  const delayedSnapshot = Promise.withResolvers();
  const holdSnapshot = async route => {
    if (route.request().method() === 'GET') await delayedSnapshot.promise;
    await route.continue();
  };
  await expect(page.getByTestId(`friends-accept-${peer.code}`)).toBeVisible();
  await page.route('**/api/friends', holdSnapshot);
  try {
    await page.getByTestId(`friends-accept-${peer.code}`).click();
    await expect(page.getByTestId('friends-notice')).toHaveText('已添加好友');
    await expect(page.getByTestId(`friends-incoming-${peer.code}`)).toHaveCount(0);
    await expect(page.getByTestId(`friends-open-${peer.code}`)).toBeVisible();
  } finally {
    delayedSnapshot.resolve();
    await page.unrouteAll({ behavior: 'wait' });
  }
  const main = page.getByTestId('im-main');
  const chat = main.getByTestId('friends-chat');
  const welcome = chat.getByTestId('friends-friendship-notice');
  const row = page.getByTestId(`friends-social-chat-${peer.code}`);
  await expect(page.getByTestId('friends-notice')).toHaveText('已添加好友');
  assert.equal((await act('messages', { code: ownerCode })).messages.length, 0);
  const accepted = (await (await peerContext.request.get(service.origin + '/api/friends')).json())
    .relationships.find(item => item.person.code === ownerCode);
  assert.equal(accepted.updatedAt, new Date(clock).toISOString());
  assert.equal(accepted.version, relationship.version + 1);

  await page.getByTestId(`friends-open-${peer.code}`).click();
  await expect(chat).toBeVisible();
  await expect(page.getByTestId('friends-chat')).toHaveCount(1);
  await expect(page.getByTestId('im-nav-chats')).toHaveAttribute('aria-current', 'page');
  const ui = id => page.getByTestId(id);
  await ui('im-new').click();
  await expect(ui('im-new-contact')).toContainText('好友码');
  await expect(ui('im-new-agent')).toContainText('接入已有 Agent');
  await expect(ui('im-new-agent-invite')).toContainText('申请对话');
  await expect(ui('im-start-friend-' + peer.code)).toContainText('小林');
  await ui('personal-modal').screenshot({ path: join(evidence, 'new-chat.png') });
  await ui('im-new-agent').click();
  await expect(ui('cloud-directory')).toHaveCount(0);
  await expect(ui('im-local-cloud')).toBeVisible();
  await ui('personal-modal').screenshot({ path: join(evidence, 'signed-picker.png') });
  await ui('im-local-cloud').click();
  await expect(ui('im-local-picker')).toHaveCount(0);
  await expect(ui('cloud-connection')).toHaveCount(0);
  await ui('cloud-key').fill('synthetic-invalid-key');
  await ui('cloud-load').click();
  await expect(ui('cloud-load-error')).toContainText('API Key');
  await ui('personal-modal').screenshot({ path: join(evidence, 'cloud-error.png') });
  await ui('cloud-local').click();
  await expect(ui('dsh-key')).toHaveValue('');
  await expect(ui('cloud-directory')).toHaveCount(0);
  await ui('personal-modal-close').click();
  await ui('im-new').click();
  await ui('im-new-contact').click();
  await expect(ui('friends-search')).toBeFocused();
  await expect(ui('im-local-picker')).toHaveCount(0);
  await expect(ui('shared-agent-link')).toHaveCount(0);
  await ui('friends-search').fill(peer.code);
  // Leave the failure panel mounted while retrying a failed directory lookup.
  let lookups = 0, releaseLookup;
  const holdLookup = new Promise(resolve => { releaseLookup = resolve; });
  const lookupFailure = async route => {
    const request = route.request();
    if (request.method() !== 'POST' || request.postDataJSON()?.action !== 'lookup') return route.fallback();
    if (++lookups === 1) return route.fulfill({ status: 400, json: { error: { code: 'friends_http_error', message: 'Lookup failed' } } });
    await holdLookup;
    return route.fallback();
  };
  await page.route(workspace + '/api/friends', lookupFailure);
  try {
    await ui('friends-find').click();
    const retry = ui('friends-error').getByTestId('friends-retry');
    await expect(retry).toBeVisible();
    await retry.focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => lookups).toBe(2);
    await expect(retry).toBeFocused();
    await expect(retry).toHaveAttribute('aria-busy', 'true');
    await expect(retry).toBeDisabled();
  } finally {
    releaseLookup();
    await page.unroute(workspace + '/api/friends', lookupFailure);
  }
  await expect(ui('friends-error')).toHaveCount(0);
  console.log('PASS lookup retry preserves busy state and keyboard focus until the read settles');
  await expect(ui('friends-result')).toContainText('小林');
  await ui('personal-modal-close').click();
  await ui('im-new').click();
  await ui('im-new-agent-invite').click();
  await expect(ui('friends-search')).toHaveCount(0);
  await ui('shared-agent-link').fill(service.origin + '/friends#contact=' + peer.code);
  await expect(ui('friends-open-agent-card')).toHaveCount(0);
  await ui('shared-agent-link').fill(service.origin + '/friends#card=' + 'a'.repeat(43));
  await expect(ui('friends-open-agent-card')).toHaveText('申请对话');
  await ui('personal-modal-close').click();
  await page.setViewportSize({ width: 390, height: 760 });
  await page.keyboard.press('Meta+n');
  await expect(ui('im-new-chat')).toBeVisible();
  assert.ok(await ui('im-new-chat').evaluate(node => node.scrollWidth <= node.clientWidth));
  await ui('personal-modal').screenshot({ path: join(evidence, 'new-chat-narrow.png') });
  await ui('im-start-friend-' + peer.code).click();
  await expect(ui('im-new-chat')).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 800 });
  const preview = row.getByTestId('im-chat-preview');
  await expect(preview).toHaveText('暂无消息');
  await expect(welcome).toContainText('打个招呼');
  await expect(welcome.locator('time')).toHaveAttribute('datetime', accepted.updatedAt);
  await expect(chat.getByTestId('friends-message')).toHaveCount(0);
  await page.setViewportSize({ width: 430, height: 800 });
  await expect(chat.getByTestId('friends-message-input')).toBeInViewport();
  await main.getByTestId('im-back').click();
  await expect(row).toBeVisible();
  await row.click();
  await expect(chat).toBeVisible();

  await page.setViewportSize({ width: 1280, height: 800 });

  await chat.getByTestId('friends-chat-contact').click();
  await expect(main.getByTestId('friends-peer-more')).toBeVisible();
  await expect(main.getByTestId('friends-peer-identity')).toBeHidden();
  await main.getByTestId('friend-contact-preferences-edit').click();
  await expect(main.getByTestId('friend-contact-alias')).toBeFocused();
  const labelField = main.getByTestId('friend-contact-label');
  await labelField.fill('Research');
  await labelField.press('Enter');
  await labelField.fill('ＲＥＳＥＡＲＣＨ');
  await expect(labelField).toHaveAttribute('aria-invalid', 'true');
  await expect(main.getByTestId('friend-contact-label-error')).toBeVisible();
  await expect(main.getByTestId('friend-contact-label-add')).toBeDisabled();
  const editor = main.getByTestId('friend-contact-preferences');
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 800 });
    for (const id of ['friend-contact-favorite', 'friend-contact-hide']) {
      const toggle = editor.getByTestId(id);
      const bounds = await toggle.evaluate(input => {
        const label = input.labels[0];
        const caption = document.createRange();
        caption.selectNodeContents(label.lastChild);
        const box = input.getBoundingClientRect();
        return { width: box.width, gap: caption.getBoundingClientRect().left - box.right, height: label.clientHeight };
      });
      expect(bounds.width).toBeLessThanOrEqual(24);
      expect(bounds.gap).toBeGreaterThanOrEqual(0);
      expect(bounds.gap).toBeLessThanOrEqual(12);
      expect(bounds.height).toBeGreaterThanOrEqual(44);
    }
    expect(await editor.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await editor.screenshot({ path: join(evidence, `contact-label-error-${width}.png`) });
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await labelField.press('Escape');
  await expect(labelField).toHaveValue('');
  await labelField.fill('长'.repeat(25));
  await expect(labelField).toHaveAttribute('aria-invalid', 'true');
  await expect(main.getByTestId('friend-contact-label-error')).toContainText('24');
  await labelField.press('Escape');
  await expect(main.getByTestId('friend-contact-label-remove-research')).toHaveCount(1);
  await main.getByTestId('friend-contact-preferences-cancel').click();
  await expect(main.getByTestId('friend-contact-preferences-edit')).toBeFocused();
  await main.getByTestId('friend-contact-preferences-edit').click();
  await expect(main.getByTestId('friend-contact-label-remove-research')).toHaveCount(0);
  await main.getByTestId('friend-contact-alias').fill('林同学');
  await main.getByTestId('friend-contact-preferences-save').click();
  await expect(main.getByTestId('friend-contact-preferences-summary')).toHaveText('林同学');
  await expect(main.getByTestId('friend-contact-preferences-edit')).toBeFocused();
  await main.getByTestId('friends-peer-profile-back').click();
  await expect(chat.getByTestId('friends-chat-contact')).toBeFocused();
  await expect(chat).toContainText('林同学');
  await expect(row).toContainText('林同学');
  const greeting = '你好，小林！';
  const releaseSend = Promise.withResolvers();
  const holdSend = async route => {
    const input = route.request().method() === 'POST' ? route.request().postDataJSON() : undefined;
    if (input?.action !== 'send' || (input.content?.parts?.[0]?.text ?? input.text) !== greeting) return route.fallback();
    await releaseSend.promise;
    await route.continue();
  };
  await page.route(workspace + '/api/friends', holdSend);
  try {
    const composer = chat.getByTestId('friends-message-input');
    await composer.fill(greeting);
    await chat.getByTestId('friends-send').click();
    await expect(composer).toHaveValue('');
    await expect(chat.getByTestId('friends-pending-message')).toContainText(greeting);
    // The local-first inbox shows the queued message in the list before the network confirms it.
    await expect(preview).toHaveText('你：' + greeting);
    await expect(welcome).toHaveCount(1);
    assert.deepEqual((await act('messages', { code: ownerCode })).messages, []);
    releaseSend.resolve();
    await expect(chat.getByTestId('friends-message')).toContainText(greeting);
    await expect(preview).toHaveText('你：' + greeting);
    await expect(chat.getByTestId('friends-message').getByTestId('im-avatar')).toBeVisible();
    await expect(chat.getByTestId('friends-pending-message')).toHaveCount(0);
    assert.deepEqual((await act('messages', { code: ownerCode })).messages.map(message => message.text), [greeting]);
  } finally {
    releaseSend.resolve();
    await page.unroute(workspace + '/api/friends', holdSend);
  }

  // Force both reads to fail without depending on the next watch heartbeat.
  const endpoint = workspace + '/api/friends';
  let blockAccount = false, blockPage = false, reads = 0, accountFailures = 0;
  let lostOne = false;
  let recovered = false;
  const outage = async route => {
    const request = route.request();
    const account = request.method() === 'GET';
    if (!account && request.postDataJSON()?.action !== 'messages') return route.fallback();
    if (!account && !lostOne) {
      lostOne = true;
      return route.fulfill({ status: 502, body: 'gateway' });
    }
    if (!account && !blockPage) recovered = true;
    if (account ? !blockAccount : !blockPage) return route.fallback();
    if (account) accountFailures++; else reads++;
    return route.fulfill({ status: 530, contentType: 'text/html', body: 'gateway',
      headers: { 'cf-ray': 'test-outage' } });
  };
  const sync = chat.getByTestId('friends-sync');
  const composer = chat.getByTestId('friends-message-input');
  const online = () => page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.route(endpoint, outage);
  try {
    await online();
    await expect.poll(() => recovered).toBe(true);
    await expect(sync).toHaveCount(0);
    blockPage = true;
    await composer.fill('draft to keep');
    await online();
    await expect.poll(() => reads).toBeGreaterThan(0);
    blockAccount = true;
    // A refresh may still be completing. Trigger one blocked read before
    // checking that the built-in retry runs without another online event.
    await expect.poll(async () => {
      if (!accountFailures) await online();
      return accountFailures;
    }).toBeGreaterThan(0);
    await expect.poll(() => accountFailures).toBeGreaterThanOrEqual(2);
    await expect(sync).toHaveCount(1);
    await expect(sync).toContainText('正在重连');
    await expect(main.getByTestId('friends-error')).toHaveCount(0);
    await expect(chat.getByTestId('friends-chat-error')).toHaveCount(0);
    await expect(chat.getByTestId('friends-message')).toContainText(greeting);
    await expect(preview).toHaveText('你：' + greeting);
    await expect(composer).toHaveValue('draft to keep');
    await page.screenshot({ path: join(evidence, 'connection-outage.png') });
    await checkTargets(sync, 'friends-sync-details', 'friends-retry');
    await sync.getByTestId('friends-sync-details').click();
    await expect(sync.getByTestId('friends-copy-diagnostic')).toBeVisible();
    const previousReads = reads;
    blockAccount = false;
    await sync.getByTestId('friends-retry').click();
    await expect.poll(() => reads).toBeGreaterThan(previousReads);
    await expect(sync).toBeVisible();
    blockPage = false;
    await sync.getByTestId('friends-retry').click();
    await expect(sync).toHaveCount(0);
    await expect(composer).toHaveValue('draft to keep');
    await composer.fill('');
    assert.deepEqual((await act('messages', { code: ownerCode })).messages.map(message => message.text), [greeting]);
  } finally {
    await page.unroute(endpoint, outage);
  }
  console.log('PASS account and conversation outage share one status and retry reads without losing the draft or resending');

  let cardReads = 0;
  const cardFailure = async route => {
    const request = route.request();
    if (request.method() === 'POST') {
      if (!['profile-view', 'profile-agents'].includes(request.postDataJSON()?.action)) return route.fallback();
      cardReads++;
    }
    if (await page.evaluate(() => window.cardRetryClicked)) return route.fallback();
    return route.fulfill({ status: 429, json: { error: { code: 'friends_busy', message: 'Slow down' } } });
  };
  await page.route(endpoint, cardFailure);
  try {
    await chat.getByTestId('friends-chat-contact').click();
    await expect.poll(() => cardReads).toBeGreaterThan(0);
    await online();
    await expect(main.getByTestId('friends-error')).toContainText('Slow down');
    await expect(main.getByTestId('friends-read-error')).toHaveCount(0);
    await expect(main.getByTestId('friends-retry')).toHaveCount(1);
    await expect(main.getByTestId('friends-sync')).toHaveCount(0);
    // Keep the 429 active until the click. A heartbeat could otherwise
    // clear the error and remove the button while Playwright targets it.
    const retry = main.getByTestId('friends-retry');
    await retry.evaluate(button => button.addEventListener('click', () => {
      window.cardRetryClicked = true;
    }, { capture: true, once: true }));
    await retry.click();
  } finally {
    await page.unroute(endpoint, cardFailure);
  }
  await expect(main.getByTestId('friends-error')).toHaveCount(0);
  await expect(main.getByTestId('friends-read-error')).toHaveCount(0);
  await main.getByTestId('friends-peer-profile-back').click();
  console.log('PASS a shared rate limit on the account and open profile keeps one actionable error');

  // A profile-only retry must remain busy until the profile read itself resolves.
  let releaseProfile;
  const holdProfile = new Promise(resolve => { releaseProfile = resolve; });
  let retried = false;
  const profileFailure = async route => {
    const request = route.request();
    if (request.method() !== 'POST' || !['profile-view', 'profile-agents'].includes(request.postDataJSON()?.action)) {
      return route.fallback();
    }
    if (!await page.evaluate(() => window.profileRetryClicked)) {
      return route.fulfill({ status: 429, json: { error: { code: 'friends_busy', message: 'Profile busy' } } });
    }
    retried = true;
    await holdProfile;
    return route.fallback();
  };
  await page.route(endpoint, profileFailure);
  try {
    await chat.getByTestId('friends-chat-contact').click();
    const retry = main.getByTestId('friends-read-error').getByTestId('friends-retry');
    await retry.evaluate(button => button.addEventListener('click', () => {
      window.profileRetryClicked = true;
    }, { capture: true, once: true }));
    await retry.click();
    await expect.poll(() => retried).toBe(true);
    await expect(retry).toBeDisabled();
    await expect(retry).toHaveAttribute('aria-busy', 'true');
  } finally {
    releaseProfile();
    await page.unroute(endpoint, profileFailure);
  }
  await expect(main.getByTestId('friends-read-error')).toHaveCount(0);
  await main.getByTestId('friends-peer-profile-back').click();
  console.log('PASS profile retry waits for the pending card read');

  await page.getByTestId('im-nav-contacts').click();
  await page.getByTestId('im-search').fill('小林');
  await page.getByTestId(`im-tagged-friend-${peer.code}`).click();
  await page.getByTestId('friends-peer-profile').getByTestId('friends-social-message').click();
  await expect(chat.getByTestId('friends-message')).toContainText('你好，小林！');
  await page.getByTestId('im-nav-chats').click();
  await row.click();
  await expect(welcome).toHaveCount(1);
  await expect(chat).toBeVisible();

  await page.goto(workspace + '/?thread=new');
  const releaseCreation = Promise.withResolvers();
  const holdCreation = async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    await releaseCreation.promise;
    await route.continue();
  };
  const threadEndpoint = workspace + '/api/threads';
  await page.route(threadEndpoint, holdCreation);
  try {
    await page.getByTestId('im-message-input').fill('在其他会话确认时保留当前好友聊天。');
    await page.getByTestId('im-send').click();
    const pendingCreation = () => page.evaluate(() => Boolean(JSON.parse(localStorage.getItem('agentstudio.messenger.draft.new') || 'null')?.pending));
    await expect.poll(pendingCreation).toBe(true);
    await row.click();
    await expect(chat).toBeVisible();
    const activeView = page.url();
    const created = page.waitForResponse(response => response.url() === threadEndpoint && response.status() === 201);
    releaseCreation.resolve();
    await created;
    await expect.poll(pendingCreation).toBe(false);
    await expect(page).toHaveURL(activeView);
    await expect(chat).toBeVisible();
  } finally {
    releaseCreation.resolve();
    await page.unroute(threadEndpoint, holdCreation);
  }

  const peerPage = await peerContext.newPage();
  await peerPage.goto(service.origin + `/app?person=${ownerCode}`);
  const peerWelcome = peerPage.getByTestId('friends-friendship-notice');
  await expect(peerWelcome.locator('time')).toHaveAttribute('datetime', accepted.updatedAt);
  await expect(peerPage.getByTestId('friends-message')).toContainText('你好，小林！');

  await page.bringToFront();
  clock += 24 * 60 * 60 * 1000;
  const incomingText = '你好，收到你的消息了。';
  const { message: received } = await act('send', { code: ownerCode, text: incomingText, clientId: crypto.randomUUID() });
  const incoming = chat.getByTestId('friends-message').filter({ hasText: incomingText });
  const messageContact = incoming.getByTestId('friends-message-contact');
  await expect(messageContact.getByTestId('im-avatar')).toBeVisible();
  await expect(chat.getByTestId('friends-message-date')).toBeVisible();
  await incoming.click({ button: 'right' });
  await incoming.getByTestId('message-select').click();
  const selection = page.getByTestId('message-selection');
  await expect(selection.getByTestId('message-select-row').last()).toBeChecked();
  await selection.getByTestId('message-select-row').first().check();
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
    configurable: true, value: { writeText: async text => { window.testCopy = text; } },
  }));
  await selection.getByTestId('message-selection-copy').click();
  await expect(selection).toBeHidden();
  assert.equal(await page.evaluate(() => window.testCopy), [greeting, incomingText].join('\n\n'));
  await page.evaluate(() => { delete navigator.clipboard; delete window.testCopy; });
  await messageContact.click();
  const profile = main.getByTestId('friends-peer-profile');
  await expect(profile).toBeVisible();
  await expect(chat).toBeHidden();
  await main.getByTestId('friends-peer-profile-back').click();
  await expect(profile).toBeHidden();
  await expect(messageContact).toBeFocused();
  await incoming.hover();
  await incoming.getByTestId('friends-reply-message').click();
  await expect(chat.getByTestId('friends-reply-preview')).toContainText(incomingText);
  await chat.getByTestId('friends-cancel-reply').click();
  await expect(chat.getByTestId('friends-reply-preview')).toBeHidden();
  await expect(profile).toBeHidden();
  await incoming.getByTestId(`friends-react-${received.id}`).press('Enter');
  const choice = page.getByTestId(`friends-react-choice-${received.id}-👍`);
  await expect(choice).toBeVisible();
  await choice.press('Enter');
  await expect(incoming.getByTestId(`friends-reaction-${received.id}-👍`)).toHaveAttribute('aria-pressed', 'true');
  await chat.getByTestId('friends-message-input').focus();
  await chat.getByTestId('friends-chat-contact').hover();
  await page.screenshot({ path: join(evidence, 'friends-main-chat.png') });

  await incoming.click({ button: 'right' });
  await incoming.getByTestId('message-select').click();
  await selection.getByTestId('message-select-row').first().check();
  await selection.getByTestId('message-selection-forward').click();
  const lateOptions = Promise.withResolvers();
  await page.route('**/append-options', async route => {
    await lateOptions.promise;
    await route.fulfill({ json: {
      target: { threadId: 'different-group', title: 'Other group', handler: null, runId: 'task', status: 'running' },
      queue: { available: true }, amend: { available: false }, original: { available: false }, withdraw: [],
    } });
  });
  await selection.getByTestId('message-forward-target').first().click();
  await expect(page.getByTestId('message-forward-review')).toBeVisible();
  const targetInput = page.getByTestId('im-message-input');
  const fullDraft = 'a'.repeat(30000);
  await targetInput.fill(fullDraft);
  await expect(page.getByTestId('message-forward-add')).toBeDisabled();
  await expect(targetInput).toHaveValue(fullDraft);
  await targetInput.fill('Existing draft');
  await page.getByTestId('message-forward-add').click();
  await expect(targetInput).toHaveValue(['Existing draft', greeting, incomingText].join('\n\n'));
  await expect(page.getByTestId('message-forward-review')).toHaveCount(0);
  lateOptions.resolve();
  await expect(page.getByTestId('im-append-action-reply')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('im-append-action-queue')).toHaveAttribute('aria-pressed', 'false');
  assert.deepEqual(errors, []);
  console.log('PASS Friends nickname, acceptance timestamp on both sides, main chat routes, contact card and message delivery');
} finally {
  await browser?.close();
  await personal?.close();
  await service?.close();
  await rm(fixture, { recursive: true, force: true });
}
