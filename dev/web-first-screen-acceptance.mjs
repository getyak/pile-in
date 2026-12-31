import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { openFriendsService } from '../apps/personal/server/friends-service.mjs';

// A brand new account must land on the guide instead of an empty inbox, and every step of that guide has to
// stay usable from the keyboard at desktop, laptop and phone widths. An account that already has conversations
// keeps the list beside the reading pane on a wide screen, shows one column on a phone, and restores an explicit
// deep link after a reload.
const evidence = process.env.AGENTROOM_EVIDENCE_DIR;
assert.ok(evidence, 'Set AGENTROOM_EVIDENCE_DIR to an isolated evidence directory');
await mkdir(evidence, { recursive: true, mode: 0o700 });
const requireDesktop = createRequire(new URL('../apps/desktop/package.json', import.meta.url));
const { chromium, expect } = requireDesktop('@playwright/test');

const viewports = [
  { name: '1440', width: 1440, height: 900 },
  { name: '1024', width: 1024, height: 768 },
  { name: '390', width: 390, height: 844 },
];
// The deployment gate needs two separate HTTPS hosts, so the acceptance serves the client state instead.
const matrixWebOrigin = 'https://matrix.agentroom.test';
const officialWelcomeLink = '/app?community=official';
async function expectOfficialWelcomeLink(locator) {
  await expect(locator).toHaveAttribute('href', officialWelcomeLink);
  await expect(locator).not.toHaveAttribute('target', '_blank');
  await expect(locator).toContainText('来都来了');
}

async function firstScreen({ label, matrixWeb }) {
  const dataDir = await mkdtemp(join(evidence, `web-first-screen-${label}-`));
  const codes = new Map();
  const service = await openFriendsService({
    dataDir,
    staticDir: resolve(process.env.AGENTROOM_FRIENDS_STATIC_DIR || 'apps/personal/dist'),
    sendCode: async (email, code) => { codes.set(email, code); },
  });
  const browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
  try {
    const page = await (await browser.newContext({ viewport: viewports[0], colorScheme: 'light' })).newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 (Macintosh; Intel Mac OS X)' });
    });
    const email = `first-screen-${label}@example.test`;
    await page.goto(service.origin + '/app');
    await expect(page.getByTestId('web-sign-in')).toBeVisible();
    const emailOption = page.getByTestId('friends-account-email-option');
    if (await emailOption.count()) await emailOption.click();
    await page.getByTestId('friends-account-email').fill(email);
    await page.getByTestId('friends-account-start').click();
    await expect(page.getByTestId('friends-account-code')).toBeVisible();
    await page.getByTestId('friends-account-code').fill(codes.get(email));
    await page.getByTestId('friends-account-name').fill('首屏验收');
    await page.getByTestId('friends-account-verify').click();
    await expect(page.getByTestId('web-workspace')).toBeVisible();
    if (matrixWeb) {
      await page.route('**/api/friends', async route => {
        if (route.request().method() !== 'GET') return route.continue();
        const response = await route.fetch();
        return route.fulfill({ response, json: { ...(await response.json()), matrixWebOrigin } });
      });
      await page.reload();
      await expect(page.getByTestId('web-workspace')).toBeVisible();
    }

    await expect(page.getByTestId('web-welcome')).toBeVisible();
    await page.getByTestId('web-welcome-group-open').click();
    await expect(page.getByTestId('web-community')).toBeVisible();
    await expect(page).toHaveURL(/community=official/);
    await expect(page.getByTestId('web-community')).toContainText('这个工作区尚未连通官方群。');
    await page.getByTestId('web-community-back').click();
    await expect(page.getByTestId('web-welcome')).toBeVisible();
    // The guide uses the 288 px avatar asset so the initial download stays small.
    const portrait = await page.evaluate(async () => {
      const image = document.querySelector('.web-welcome-portrait');
      const response = await fetch(image.currentSrc);
      return { bytes: (await response.arrayBuffer()).byteLength, natural: image.naturalWidth, width: Math.round(image.getBoundingClientRect().width) };
    });
    assert.ok(portrait.bytes <= 120_000, `the guide portrait stays small: ${JSON.stringify(portrait)}`);
    assert.ok(portrait.natural <= 288 && portrait.width * 3 <= portrait.natural,
      `the guide portrait stays sharp on 3x displays: ${JSON.stringify(portrait)}`);
    // A new account has no friend or group conversation to open, so the chat chunks stay on disk.
    await page.waitForTimeout(2500);
    const warmed = await page.evaluate(() => performance.getEntriesByType('resource').map(entry => entry.name)
      .filter(name => /\/assets\/(Friends|Markdown|ChatMessage)-[^/]+\.js$/.test(name)));
    assert.deepEqual(warmed, [], `a new account does not download the chat chunks: ${JSON.stringify(warmed)}`);
    // The other views load when a reader opens them, so the first screen does not download their panels either.
    const viewPanels = await page.evaluate(() => performance.getEntriesByType('resource').map(entry => entry.name)
      .filter(name => /\/assets\/(WebFriendRequests|WebAccountSessions|ReceivedAgentInvitations|WebOwnedAgentSources|WebOwnedShares|SentAgentRequests)-[^/]+\.js$/.test(name)));
    assert.deepEqual(viewPanels, [], `a new account does not download the other views: ${JSON.stringify(viewPanels)}`);
    const connect = page.getByTestId('web-welcome-connect');
    await expect(connect).toBeVisible();
    assert.match(await connect.innerText(), /连接一台电脑/);
    await expect(connect).not.toContainText('WSL');
    assert.match(await connect.getAttribute('href'), /view=agents/);
    assert.match(await connect.getAttribute('href'), /setup=computer/);
    await expectOfficialWelcomeLink(page.getByTestId('web-welcome-group-open'));
    await expect(page.getByTestId('web-official-welcome-link')).toHaveCount(0);

    for (const viewport of viewports) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.evaluate(() => document.fonts.ready);
      const group = page.getByTestId('web-welcome-group-open');
      await expect(group).toHaveCSS('border-top-width', '1px');
      await expect(group).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      const targets = ['web-nav-chats', 'web-bot-explore'];
      if (viewport.width > 760) targets.push('web-chat-filter-unread', 'web-chat-more');
      for (const id of targets) {
        const box = await page.getByTestId(id).boundingBox();
        assert.ok(box && Math.min(box.width, box.height) >= 44, `${id} keeps a 44px target at ${viewport.name}`);
      }
      const metrics = await page.evaluate(() => {
        const box = testid => document.querySelector(`[data-testid="${testid}"]`)?.getBoundingClientRect().toJSON();
        return {
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
          welcome: box('web-welcome'),
          connect: box('web-welcome-connect'),
          nav: box('web-workspace-nav'),
        };
      });
      assert.ok(metrics.scrollWidth <= metrics.innerWidth, `${label} ${viewport.name} overflows horizontally: ${JSON.stringify(metrics)}`);
      assert.ok(metrics.connect && metrics.connect.width > 0 && metrics.connect.height >= 44,
        `${label} ${viewport.name} keeps a usable connect target: ${JSON.stringify(metrics)}`);
      assert.ok(metrics.welcome && metrics.welcome.top >= 0 && metrics.welcome.top < viewport.height,
        `${label} ${viewport.name} keeps the guide above the fold: ${JSON.stringify(metrics)}`);
      assert.ok(viewport.width > 760 ? metrics.nav.right <= metrics.welcome.left : metrics.nav.top >= metrics.welcome.bottom - 1,
        `${label} ${viewport.name} positions navigation beside the desktop content or below the mobile reading pane`);
      await page.screenshot({ path: join(evidence, `${label}-${viewport.name}.png`) });
    }

    await page.goto(service.origin + '/app?view=settings');
    await expect(page.getByTestId('web-settings')).toBeVisible();
    if (matrixWeb) await expect(page.getByTestId('web-matrix-open')).toHaveAttribute('href', matrixWebOrigin);
    await page.getByTestId('web-nav-chats').press('Enter');
    await expect(page.getByTestId('web-welcome')).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe('web-welcome-title');
    const divider = page.getByTestId('web-welcome-group-open');
    const lightLine = await divider.evaluate(link => getComputedStyle(link).borderTopColor);
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
    await expect(divider).toHaveCSS('border-top-width', '1px');
    await expect(divider).not.toHaveCSS('border-top-color', lightLine);
    await expect(page.getByTestId('web-workspace-nav')).toHaveCSS('border-top-color',
      await divider.evaluate(link => getComputedStyle(link).borderTopColor));
    await page.screenshot({ path: join(evidence, `${label}-390-dark.png`) });
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'no-preference' });

    await page.setViewportSize(viewports[0]);
    await page.evaluate(() => document.body.focus());
    let reached = false;
    for (let step = 0; step < 40 && !reached; step += 1) {
      await page.keyboard.press('Tab');
      reached = await page.evaluate(() => document.activeElement?.getAttribute('data-testid') === 'web-welcome-connect');
    }
    assert.ok(reached, `${label} reaches the connect action from the keyboard`);
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('web-agents')).toBeVisible();
    await expect(page.getByTestId('runner-setup')).toHaveCount(0);
    await expect(page.getByTestId('web-mac-download')).toHaveAttribute('href', '/downloads/pile-in-mac');
    await page.screenshot({ path: join(evidence, `${label}-setup.png`) });
    assert.equal(await page.evaluate(() => `${document.activeElement?.tagName}:${document.activeElement?.textContent}`), 'H1:Agent',
      `${label} moves focus to the view heading`);

    await page.getByTestId('web-nav-chats').click();
    await expect(page.getByTestId('web-conversations')).toBeVisible();
    assert.equal(await page.evaluate(() => `${document.activeElement?.tagName}:${document.activeElement?.textContent}`), 'H1:会话',
      `${label} moves focus back to the list heading`);

    // The search input has no outline of its own, so its field has to show the ring while the input holds focus.
    await page.getByTestId('web-conversation-search').focus();
    const ring = await page.evaluate(() => {
      const field = document.querySelector('[data-testid="web-conversation-search-field"]');
      return field ? getComputedStyle(field).boxShadow : 'none';
    });
    assert.notEqual(ring, 'none', `${label} shows a focus ring around the conversation search`);
    await page.getByTestId('web-nav-agents').click();
    await expect(page.getByTestId('web-agents')).toBeVisible();
    await expect(page.getByTestId('web-scout-agent')).toBeVisible();
    const openMac = page.getByTestId('web-mac-open');
    await expect(openMac).toHaveAttribute('href', 'agentroom://connect');
    await openMac.evaluate(link => link.addEventListener('click', event => event.preventDefault()));
    await openMac.click();
    await expect(page.getByTestId('web-mac-help')).toBeVisible();
    const download = page.getByTestId('web-mac-download');
    await download.evaluate(link => link.addEventListener('click', event => event.preventDefault()));
    await download.click();
    await expect(page.getByTestId('web-mac-help')).toContainText('应用程序');
    const toggle = page.getByTestId('runner-setup-open');
    assert.match(await toggle.innerText(), /更多连接方式/);
    await toggle.click();
    await expect(page.getByTestId('runner-setup')).toBeVisible();
    await expect(page.getByTestId('runner-platform')).toContainText('WSL 2');
    assert.equal(await toggle.innerText(), '收起接入步骤');
    await toggle.click();
    await expect(page.getByTestId('runner-setup')).toHaveCount(0);
    assert.match(await toggle.innerText(), /更多连接方式/);
    await page.screenshot({ path: join(evidence, `${label}-agents.png`) });
    await page.addInitScript(() => Object.defineProperty(navigator, 'maxTouchPoints', { value: 5 }));
    await page.setViewportSize(viewports[2]);
    await page.reload();
    await expect(page.getByTestId('runner-setup-open')).toBeVisible();
    await expect(page.getByTestId('web-mac-open')).toHaveCount(0);
    await expect(page.getByTestId('web-mac-download')).toHaveCount(0);
    assert.deepEqual(errors, [], `${label} raised page errors`);
    console.log(`PASS ${label}: the first screen guides a new account and stays keyboard and narrow-screen usable`);
  } finally {
    await browser.close();
    await service.close();
    await rm(dataDir, { recursive: true, force: true });
  }
}

async function returningScreen() {
  const dataDir = await mkdtemp(join(evidence, 'web-returning-screen-'));
  const codes = new Map();
  const ownerEmail = 'returning-owner@example.test';
  const peerEmail = 'returning-peer@example.test';
  const service = await openFriendsService({
    dataDir,
    staticDir: resolve(process.env.AGENTROOM_FRIENDS_STATIC_DIR || 'apps/personal/dist'),
    sendCode: async (email, code) => { codes.set(email, code); },
    webAgents: [{ id: 'returning-agent', name: '回访 Agent', url: 'http://127.0.0.1:1', emails: [ownerEmail] }],
  });
  const browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
  try {
    const owner = await browser.newContext();
    const peer = await browser.newContext();
    const act = async (client, action, fields = {}) => {
      const response = await client.request.post(service.origin + '/api/friends', {
        headers: { Origin: service.origin }, data: { ...fields, action },
      });
      assert.equal(response.status(), 200, 'Friends fixture action ' + action);
      return response.json();
    };
    const signIn = async (client, email, name) => {
      const { challengeId } = await act(client, 'auth-start', { email });
      const { profile } = await act(client, 'auth-verify', { challengeId, code: codes.get(email), name });
      return profile.code;
    };
    const [ownerCode, peerCode] = await Promise.all([signIn(owner, ownerEmail, '回访所有者'), signIn(peer, peerEmail, '回访好友')]);
    const { relationship } = await act(peer, 'request', { code: ownerCode, version: 0 });
    await act(owner, 'respond', { code: peerCode, version: relationship.version, decision: 'accept' });

    const page = await owner.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const images = [];
    page.on('response', response => {
      if (response.request().resourceType() !== 'image') return;
      images.push(response.body().then(body => ({ url: new URL(response.url()).pathname, bytes: body.length }), () => null));
    });
    await page.setViewportSize(viewports[0]);
    await page.goto(service.origin + '/app');
    await expect(page.getByTestId('web-workspace')).toBeVisible();
    await expect(page.getByTestId('web-welcome')).toHaveCount(0);
    await expectOfficialWelcomeLink(page.getByTestId('web-official-welcome-link'));
    await expect(page.getByTestId('web-scout-conversation')).toBeVisible();
    await page.getByTestId('web-conversation-search').fill('来都来了');
    await expect(page.getByTestId('web-official-welcome-link')).toBeVisible();
    await expect(page.getByTestId('web-friend-conversation')).toHaveCount(0);
    await page.getByTestId('web-conversation-search').clear();
    await expect(page.getByTestId('web-agent-conversation')).toHaveCount(1);
    await expect(page.getByTestId('web-friend-conversation')).toHaveCount(1);

    // Bundled human portraits are painted at most 96 CSS px, so they ship at 288 px: a signed-in screen must not
    // download a multi-megabyte original for a 31 px row, and the shipped size must still cover 3x displays.
    const portraits = (await Promise.all(images)).filter(Boolean).filter(item => item.url.includes('people-anime-'));
    assert.ok(portraits.length > 0, 'the signed-in first screen paints a bundled human portrait');
    for (const portrait of portraits) assert.ok(portrait.bytes <= 120_000, `a bundled portrait stays small: ${JSON.stringify(portrait)}`);
    const painted = await page.evaluate(() => [...document.querySelectorAll('img[data-testid="im-avatar-image"]')]
      .filter(image => image.currentSrc.includes('people-anime-'))
      .map(image => ({ width: image.getBoundingClientRect().width, natural: image.naturalWidth })));
    assert.ok(painted.length > 0, 'the portrait image is rendered');
    for (const box of painted) {
      assert.ok(box.natural <= 288, `a portrait ships at the avatar size, not the original: ${JSON.stringify(box)}`);
      assert.ok(box.width <= 96 && box.width * 3 <= box.natural, `a portrait stays sharp on 3x displays: ${JSON.stringify(box)}`);
    }

    const columns = () => page.evaluate(() => {
      const box = selector => document.querySelector(selector)?.getBoundingClientRect().toJSON();
      return { inbox: box('.web-inbox'), detail: box('.web-conversation-detail') };
    });
    const wide = await columns();
    assert.ok(wide.inbox && wide.detail && wide.detail.left >= wide.inbox.right - 1 && wide.inbox.width > 0,
      'a wide screen keeps the list beside the reading pane: ' + JSON.stringify(wide));

    // The chat chunks are warmed while the inbox is idle, so the first conversation opens without a new download.
    const assets = () => page.evaluate(() => performance.getEntriesByType('resource').map(entry => entry.name));
    await expect.poll(async () => (await assets()).some(name => /\/assets\/Friends-[^/]+\.js$/.test(name)),
      { timeout: 10_000 }).toBe(true);
    const before = new Set((await assets()).filter(name => name.includes('/assets/')));
    await page.getByTestId('web-friend-conversation').click();
    await expect(page.getByTestId('friends-message-input')).toBeVisible();
    assert.deepEqual((await assets()).filter(name => name.includes('/assets/') && !before.has(name)), [],
      'opening a friend conversation downloads no new asset');

    await page.getByTestId('web-agent-conversation').click();
    await expect(page.getByTestId('web-agent-chat')).toBeVisible();
    await expect(page.getByTestId('web-conversations')).toHaveAttribute('data-detail', 'true');
    await expect(page.locator('.web-inbox')).toBeVisible();
    await page.screenshot({ path: join(evidence, 'returning-1440-agent.png') });

    // A phone shows one column: the list leaves while a conversation is open and returns with the back control.
    await page.setViewportSize(viewports[2]);
    await expect(page.locator('.web-inbox')).toBeHidden();
    await page.getByTestId('web-chat-back').click();
    await expect(page.locator('.web-inbox')).toBeVisible();
    await expect(page.getByTestId('web-agent-chat')).toHaveCount(0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the narrow list does not overflow');
    await page.screenshot({ path: join(evidence, 'returning-390-list.png') });

    // Opening a conversation must not rebuild the inbox: the reader keeps their filters, their place and their focus.
    await page.setViewportSize(viewports[0]);
    await page.goto(service.origin + '/app');
    await expect(page.getByTestId('web-friend-conversation')).toBeVisible();
    await page.evaluate(() => document.querySelector('.web-inbox').setAttribute('data-kept', 'yes'));
    await page.getByTestId('web-conversation-search').fill('回访');
    await page.getByTestId('web-friend-conversation').focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('friends-message-input')).toBeVisible();
    assert.equal(await page.evaluate(() => document.querySelector('.web-inbox')?.getAttribute('data-kept')), 'yes',
      'opening a conversation keeps the inbox the reader was looking at');
    await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute('data-testid')), { timeout: 3000 })
      .toBe('web-friend-conversation');
    await page.getByTestId('friends-chat-back').click();
    await expect(page.getByTestId('web-friend-conversation')).toBeVisible();
    assert.equal(await page.getByTestId('web-conversation-search').inputValue(), '回访',
      'the search term survives opening and closing a conversation');
    await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute('data-testid')), { timeout: 3000 })
      .toBe('web-friend-conversation');

    // A phone hides the list instead, so focus has to travel into the conversation and back to the row.
    await page.setViewportSize(viewports[2]);
    await page.getByTestId('web-friend-conversation').focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('friends-message-input')).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.activeElement?.classList.contains('web-conversation-detail') ?? false), { timeout: 3000 })
      .toBe(true);
    await page.getByTestId('friends-chat-back').click();
    await expect(page.locator('.web-inbox')).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute('data-testid')), { timeout: 3000 })
      .toBe('web-friend-conversation');

    // A deep link that opens a conversation on a phone has to move focus into it as well.
    await page.setViewportSize(viewports[2]);
    await page.goto(service.origin + '/app?agent=returning-agent');
    await expect(page.getByTestId('web-agent-chat')).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.activeElement?.classList.contains('web-conversation-detail') ?? false), { timeout: 3000 })
      .toBe(true);

    // An explicit deep link is restored after a reload.
    await page.setViewportSize(viewports[0]);
    await page.goto(service.origin + '/app?agent=returning-agent');
    await expect(page.getByTestId('web-agent-chat')).toBeVisible();
    await page.reload();
    await expect(page.getByTestId('web-agent-chat')).toBeVisible();

    await page.getByTestId('web-agent-search-toggle').click();
    const searchInput = page.getByTestId('web-agent-search');
    const searchResults = page.getByTestId('web-agent-search-results');
    const emojiTerm = '👍'.repeat(100);
    await searchInput.fill(emojiTerm);
    await expect(searchInput).toHaveValue(emojiTerm);
    await expect(searchResults).toContainText('聊天记录中没有匹配结果。');
    await searchInput.fill('字'.repeat(101));
    await expect(searchResults).toContainText('搜索词不能为空，不能超过 100 个字符');
    await searchInput.fill('\u000b');
    await expect(searchResults).toContainText('不能包含不可见的控制字符');

    // A deep link that outlives its conversation says so and offers the way back.
    for (const [kind, id] of [['person', 'AR-0000-0000-0000'], ['group', 'fg_00000000-0000-4000-8000-000000000000'], ['runner', 'runner_gone']]) {
      await page.goto(service.origin + `/app?${kind}=${id}`);
      const unavailable = page.getByTestId('web-conversation-unavailable');
      await expect(unavailable).toContainText('这个会话当前不可用。');
      await unavailable.getByRole('button', { name: '返回会话列表' }).click();
      await expect(page.getByTestId('web-conversations')).not.toHaveAttribute('data-detail', 'true');
    }
    // Browsing the filtered list must not navigate or mark a conversation read.
    const search = page.getByTestId('web-conversation-search');
    const friend = page.getByTestId('web-friend-conversation');
    await search.fill('回访好友');
    await search.dispatchEvent('keydown', { key: 'ArrowDown', isComposing: true });
    await expect(search).toBeFocused();
    await search.press('ArrowDown');
    await expect(friend).toBeFocused();
    await expect(page.getByTestId('web-conversations')).not.toHaveAttribute('data-detail', 'true');
    await friend.press('Escape');
    await expect(search).toBeFocused();
    await expect(search).toHaveValue('回访好友');
    await search.press('Escape');
    await expect(search).toHaveValue('');
    await page.setViewportSize(viewports[2]);
    await search.fill('回访好友');
    const more = page.getByTestId('web-chat-more');
    await more.press('ArrowDown');
    await expect(page.getByTestId('web-filter-all')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(more).toBeFocused();
    await more.click();
    await page.getByTestId('web-filter-group').click();
    await expect(page.getByTestId('web-inbox-empty')).toContainText('当前筛选下没有匹配的会话');
    await page.getByTestId('web-clear-scope').click();
    await expect(search).toBeFocused();
    await expect(search).toHaveValue('回访好友');
    await more.click();
    await page.getByTestId('web-filter-group').click();
    await page.getByTestId('web-chat-filter-unread').click();
    await page.getByTestId('web-chat-expand-search').click();
    await expect(search).toBeFocused();
    await expect(search).toHaveValue('回访好友');
    await expect(page.getByTestId('web-chat-filter-unread')).toHaveAttribute('aria-pressed', 'false');
    await expect(friend).toBeVisible();
    await expect(page.getByTestId('web-conversations')).not.toHaveAttribute('data-detail', 'true');
    await search.fill('不存在的联系人');
    await page.getByTestId('web-chat-filter-unread').click();
    await expect(page.getByTestId('web-inbox-empty')).toBeVisible();
    await expect(page.getByTestId('web-chat-expand-search')).toHaveCount(0);
    await page.getByTestId('web-chat-clear-unread').click();
    await expect(search).toHaveValue('不存在的联系人');
    await page.getByTestId('web-chat-filter-unread').click();
    await page.getByTestId('web-chat-reset-filters').click();
    await expect(search).toHaveValue('');
    await expect(search).toBeFocused();
    await expect(page.getByTestId('web-chat-filter-unread')).toHaveAttribute('aria-pressed', 'false');
    await expect(friend).toBeVisible();

    await page.getByTestId('web-nav-contacts').click();
    const directory = page.getByTestId('web-contact-search');
    const contact = page.getByTestId('friends-open-' + peerCode);
    await directory.fill('不存在的联系人');
    await expect(page.getByTestId('web-contact-empty')).toBeVisible();
    await expect(contact).toHaveCount(0);
    await directory.fill(peerCode.toLowerCase());
    await expect(contact).toBeVisible();
    await page.getByTestId('web-contact-add').click();
    await expect(page.getByTestId('friends-search')).toBeFocused();
    await directory.fill('回访好友');
    await contact.click();
    await expect(page.getByTestId('friends-message-input')).toBeVisible();
    assert.deepEqual(errors, [], 'the returning account raised page errors');
    console.log('PASS returning: an account with conversations keeps two columns on a wide screen, one on a phone, and restores a deep link');
  } finally {
    await browser.close();
    await service.close();
    await rm(dataDir, { recursive: true, force: true });
  }
}

async function hostedFirstScreen() {
  const dataDir = await mkdtemp(join(evidence, 'web-ai-first-screen-'));
  const codes = new Map();
  const email = 'new-ai-visitor@example.test';
  const service = await openFriendsService({
    dataDir,
    staticDir: resolve(process.env.AGENTROOM_FRIENDS_STATIC_DIR || 'apps/personal/dist'),
    sendCode: async (recipient, code) => { codes.set(recipient, code); },
  });
  const browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
  try {
    const context = await browser.newContext({ viewport: viewports[2] });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const messages = [];
    let claim;
    let claims = 0;
    let seen = false;
    let eligible = true;
    let legacyReservedAgent = false;
    const remoteSends = [];
    let linkedRuntime = true;
    let rotateOnSend = false;
    let holdNextTurn = false;
    let hiddenTurn;
    let clearNextSend = false;
    let receiptGate, routingGate;
    const submitted = [];
    let hosted = { version: 'fixture-v1', providerLabel: 'DeepSeek', state: 'ready', remaining: 5, resetAt: Date.now() + 86_400_000 };
    await context.route('**/api/friends', route => {
      const request = route.request();
      if (request.method() !== 'POST' || request.postDataJSON()?.action !== 'owned-agent-sources') return route.continue();
      return route.fulfill({ json: { sources: linkedRuntime ? [{ id: 'linked-runtime', name: '我的电脑', agents: [] }] : [] } });
    });
    await context.route('**/api/web-agents', async route => {
      const body = route.request().postDataJSON();
      const response = json => route.fulfill({ json });
      switch (body.action) {
        case 'list':
          return response({ agents: eligible ? [{ id: 'pile-in-ai', name: 'Pile In AI', builtIn: true,
            hosted: { ...hosted, ...(!seen && { firstVisit: true }) } }]
            : legacyReservedAgent ? [{ id: 'pile-in-ai', name: '已有远程 Agent' }] : [] });
        case 'welcome-claim':
          claim = body.clientId;
          claims += 1;
          return response({ claimed: !seen });
        case 'welcome-seen':
          assert.equal(body.clientId, claim);
          seen = true;
          return response({});
        case 'chat':
          // A turn the reader has not caught up with yet stays out of history, so only a stored receipt can confirm it.
          return response({ turns: eligible ? messages.filter(turn => turn.text !== hiddenTurn) : [], hasMore: false, ...(eligible && { hosted }) });
        case 'follow-up':
          if (routingGate) await routingGate.promise;
          return response({ accepted: false });
        case 'send': {
          assert.equal(body.agentId, 'pile-in-ai');
          if (legacyReservedAgent) {
            remoteSends.push(body);
            return route.fulfill({ status: 503, json: { error: { code: 'unconfirmed', message: '未确认送达' } } });
          }
          assert.equal(body.files, undefined);
          submitted.push({ text: body.text, version: body.processorVersion });
          if (receiptGate) await receiptGate;
          if (rotateOnSend) {
            rotateOnSend = false;
            hosted = { ...hosted, version: 'fixture-v2', providerLabel: '新处理服务', state: 'paused' };
          }
          if (body.processorVersion !== hosted.version) {
            return route.fulfill({ status: 409, json: { error: { code: 'pile_in_ai_processor_changed', message: '模型处理方已更新。' } } });
          }
          const id = randomUUID();
          // A record the service already cleared answers the same client id without a new turn in history.
          if (clearNextSend) { clearNextSend = false; return response({ jobId: id, cleared: true }); }
          messages.push({ id, text: body.text, outgoingClientId: body.clientId, status: holdNextTurn ? 'running' : 'completed',
            reply: messages.length === 0 ? '记住了纸风车。 [外部地址](https://example.test) ![外部图片](https://example.test/asset.png)' : '你刚才让我记住纸风车。',
            createdAt: new Date().toISOString() });
          return response({ jobId: id });
        }
        default: throw new Error('Unexpected Web Agent action: ' + body.action);
      }
    });

    await page.goto(service.origin + '/app');
    const emailOption = page.getByTestId('friends-account-email-option');
    if (await emailOption.count()) await emailOption.click();
    await page.getByTestId('friends-account-email').fill(email);
    await page.getByTestId('friends-account-start').click();
    await expect(page.getByTestId('friends-account-code')).toBeVisible();
    await page.getByTestId('friends-account-code').fill(codes.get(email));
    await page.getByTestId('friends-account-name').fill('AI 首登验收');
    const checkedRuntime = page.waitForResponse(response => new URL(response.url()).pathname === '/api/friends' &&
      response.request().method() === 'POST' && response.request().postDataJSON()?.action === 'owned-agent-sources');
    await page.getByTestId('friends-account-verify').click();
    await checkedRuntime;
    await expect(page.getByTestId('web-pile-in-ai-conversation')).toBeVisible();
    await expect(page.getByTestId('web-agent-chat')).toHaveCount(0);
    assert.equal(claims, 0, 'a linked workspace without conversations suppresses the auto-open');
    linkedRuntime = false;
    await page.reload();
    await expect(page).toHaveURL(/agent=pile-in-ai/);
    const input = page.getByTestId('web-agent-input');
    const send = page.getByTestId('web-agent-send');
    await expect(page.getByTestId('web-agent-chat')).toBeVisible();
    await expect(page.getByTestId('web-pile-in-ai-provider')).toContainText('DeepSeek');
    await expect(page.getByTestId('web-pile-in-ai-privacy')).toHaveAttribute('href', '/privacy#pile-in-ai');
    await page.setViewportSize({ width: 320, height: 568 });
    await page.emulateMedia({ colorScheme: 'dark' });
    const surface = await input.evaluate(field => getComputedStyle(field.closest('.chat-composer')).transitionProperty);
    const guide = await page.getByTestId('web-pile-in-ai-guide').evaluate(button => getComputedStyle(button).transitionProperty);
    for (const transitions of [surface, guide]) {
      assert.doesNotMatch(transitions, /(?:^|,\s*)(?:all|background(?:-color)?|color)(?:,|$)/,
        'Foreground and background must switch themes together');
    }
    const privacy = page.getByTestId('web-pile-in-ai-privacy');
    await expect(privacy).toBeInViewport({ ratio: 1 });
    assert.equal(await privacy.evaluate(link => link.getClientRects().length), 1, 'Privacy stays one target');
    const area = await privacy.boundingBox();
    assert.ok(area.width >= 44 && area.height >= 44);
    await page.screenshot({ path: join(evidence, 'hosted-disclosure-dark.png') });
    await page.emulateMedia({ colorScheme: 'light' });
    await page.setViewportSize(viewports[2]);
    await expect(page.getByTestId('web-agent-attach')).toHaveCount(0);
    await page.setViewportSize({ width: 320, height: 568 });
    const heading = page.getByTestId('web-agent-heading');
    const titleArea = await heading.boundingBox();
    assert.ok(titleArea.width >= 72 && titleArea.height <= 48, 'the Bot name and its status each keep one line');
    for (const id of ['web-chat-back', 'web-bot-explore', 'web-agent-search-toggle', 'web-agent-export', 'web-agent-clear', 'web-pile-in-ai-guide']) {
      const box = await page.getByTestId(id).boundingBox();
      assert.ok(box && box.width >= 44 && box.height >= 44 && box.x >= 0 && box.x + box.width <= 320, id);
    }
    await page.screenshot({ path: join(evidence, 'hosted-header-320.png') });
    await page.setViewportSize(viewports[2]);
    await page.getByTestId('web-pile-in-ai-suggestion').first().click();
    await expect(input).toHaveValue('帮我把这个想法整理成一个讨论主题');
    assert.equal(messages.length, 0);

    await input.fill('请记住纸风车。');
    await send.click();
    await expect(page.getByTestId('web-agent-message')).toHaveCount(2);
    await expect(page.getByTestId('web-agent-message').last()).toContainText('记住了纸风车');
    await expect(page.getByTestId('web-agent-message').last()).toContainText('外部图片');
    assert.equal(await page.getByTestId('web-agent-message').last().evaluate(reply => reply.querySelectorAll('a,img').length), 0);
    await input.fill('我刚才让你记住什么？');
    await send.click();
    await expect(page.getByTestId('web-agent-message').last()).toContainText('你刚才让我记住纸风车');
    await expect.poll(() => seen).toBe(true);
    await page.getByTestId('web-chat-back').click();
    await expect(page.getByTestId('web-pile-in-ai-conversation')).toBeVisible();
    await expect(page.getByTestId('web-agent-chat')).toHaveCount(0);

    await page.goto(service.origin + '/app?guide=scout');
    await expect(page.getByTestId('web-agent-message')).toHaveCount(4);
    await page.reload();
    await expect(page.getByTestId('web-agent-message')).toHaveCount(4);
    holdNextTurn = true;
    hiddenTurn = '先等这条回复';
    let returnReceipt;
    receiptGate = new Promise(resolve => { returnReceipt = resolve; });
    const firstReceipt = page.waitForResponse(response => new URL(response.url()).pathname === '/api/web-agents' &&
      response.request().postDataJSON()?.text === '先等这条回复');
    await input.fill('先等这条回复');
    await send.click();
    await expect.poll(() => submitted.filter(entry => entry.text === '先等这条回复').length).toBe(1);
    await page.getByTestId('web-chat-back').click();
    await page.getByTestId('web-pile-in-ai-conversation').click();
    await expect(page.getByTestId('web-agent-pending-message')).toContainText('先等这条回复');
    await input.fill('重新打开后排队');
    await send.click();
    await expect(page.getByTestId('web-agent-queued-message')).toContainText('重新打开后排队');
    returnReceipt();
    receiptGate = undefined;
    await (await firstReceipt).finished();
    // The conversation was left while that send was in flight, so its receipt has to reach the stored outbox.
    await expect.poll(() => page.evaluate(() => {
      for (let index = 0; index < sessionStorage.length; index += 1) {
        const key = sessionStorage.key(index);
        if (!key?.endsWith('.outbox')) continue;
        const attempt = JSON.parse(sessionStorage.getItem(key) ?? 'null')?.attempt;
        if (attempt?.text === '先等这条回复') return attempt.jobId ?? null;
      }
      return null;
    })).toBeTruthy();
    // Nothing in this copy changes when the receipt lands, so it adopts the stored one without a reload or an event.
    await expect(page.getByTestId('web-agent-pending-message')).toHaveText('先等这条回复');
    hiddenTurn = undefined;
    await page.reload();
    const reopenedQueue = page.getByTestId('web-agent-queued-message');
    await expect(reopenedQueue).toContainText('重新打开后排队');
    await page.screenshot({ path: join(evidence, 'queue-reopened.png') });
    const queuedBox = await reopenedQueue.boundingBox();
    const lastTurn = await page.getByTestId('web-agent-turn').last().boundingBox();
    assert.ok(Math.abs(queuedBox.x + queuedBox.width - lastTurn.x - lastTurn.width) < 2, 'queued message aligns with the sender');
    await reopenedQueue.getByTestId('web-agent-queued-discard').press('Enter');
    await expect(reopenedQueue).toHaveCount(0);
    await expect(input).toBeFocused();
    await expect(page.getByTestId('web-agent-status').last()).toHaveAttribute('data-status', 'running');
    holdNextTurn = false;
    await page.evaluate(() => {
      const setItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key.endsWith('.outbox') || key.endsWith('.queue')) throw new DOMException('test quota', 'QuotaExceededError');
        return setItem.call(this, key, value);
      };
    });
    await input.fill('存储写满也要保留');
    await send.click();
    await expect(page.getByTestId('web-agent-error')).toContainText('草稿已保留');
    await expect(input).toHaveValue('存储写满也要保留');
    await expect(page.getByTestId('web-agent-queued-message')).toHaveCount(0);
    await page.reload();
    await expect(input).toHaveValue('存储写满也要保留');
    await expect(page.getByTestId('web-agent-status').last()).toHaveAttribute('data-status', 'running');

    routingGate = Promise.withResolvers();
    await input.fill('/draft 原处理方下排队');
    await send.click();
    try {
      await expect(input).toHaveJSProperty('readOnly', true);
      await expect(send).toBeDisabled();
    } finally {
      routingGate.resolve();
      routingGate = undefined;
    }
    await expect(page.getByTestId('web-agent-queued-message')).toContainText('/draft 原处理方下排队');
    await input.fill('后来编辑的草稿');
    hosted = { ...hosted, version: 'fixture-intermediate', providerLabel: '已更新的处理方' };
    messages.at(-1).status = 'completed';
    await page.reload();
    await expect(page.getByTestId('web-pile-in-ai-provider')).toContainText('已更新的处理方');
    const approve = page.getByTestId('web-agent-queued-approve');
    await expect(approve).toBeVisible();
    await page.screenshot({ path: join(evidence, 'queue-provider.png') });
    assert.equal(submitted.some(entry => entry.text === '/draft 原处理方下排队'), false);
    await approve.click();
    await expect(page.getByTestId('web-agent-queued-message')).toHaveCount(0);
    await expect(input).toBeFocused();
    await expect(page.getByTestId('web-agent-message')).toHaveCount(8);
    await expect(input).toHaveValue('后来编辑的草稿');
    assert.deepEqual(submitted.filter(entry => entry.text === '/draft 原处理方下排队'),
      [{ text: '/draft 原处理方下排队', version: 'fixture-intermediate' }]);

    // A receipt for a record the service already cleared never shows up in history, so a live copy can only adopt
    // it from storage; without that the unconfirmed message would hold its queue for good.
    await page.reload();
    await expect(page.getByTestId('web-agent-pending-message')).toHaveCount(0);
    clearNextSend = true;
    let returnClearedReceipt;
    receiptGate = new Promise(resolve => { returnClearedReceipt = resolve; });
    const clearedReceipt = page.waitForResponse(response => new URL(response.url()).pathname === '/api/web-agents' &&
      response.request().postDataJSON()?.text === '记录已清空的那条');
    await input.fill('记录已清空的那条');
    await send.click();
    await expect.poll(() => submitted.filter(entry => entry.text === '记录已清空的那条').length).toBe(1);
    await page.getByTestId('web-chat-back').click();
    await page.getByTestId('web-pile-in-ai-conversation').click();
    await expect(page.getByTestId('web-agent-pending-message')).toContainText('记录已清空的那条');
    returnClearedReceipt();
    receiptGate = undefined;
    await (await clearedReceipt).finished();
    await expect(page.getByTestId('web-agent-pending-message')).toContainText('聊天记录已清空');
    await expect(page.getByTestId('web-agent-error')).toContainText('记录已被清空');
    await page.getByTestId('web-agent-pending-discard').press('Enter');
    await expect(page.getByTestId('web-agent-pending-message')).toHaveCount(0);
    await expect(input).toBeFocused();

    // A write of this copy has to keep a receipt the stored attempt already carries. The outbox is put in place
    // here, so the receipt and the write happen in one task and no adoption can run between them.
    const outboxKey = await page.evaluate(() => {
      const key = Array.from({ length: sessionStorage.length }, (_, index) => sessionStorage.key(index))
        .find(name => name?.endsWith('.outbox'));
      if (!key) return null;
      sessionStorage.setItem(key, JSON.stringify({
        attempt: { clientId: 'write-keeps-receipt', text: '写回要保留回执', processorVersion: 'fixture-intermediate' },
        queued: [{ clientId: 'write-keeps-receipt-queue', text: '写回时取消这条排队', processorVersion: 'fixture-intermediate' }],
      }));
      return key;
    });
    assert.ok(outboxKey, 'this conversation keeps its outbox in the current tab');
    await page.reload();
    await expect(page.getByTestId('web-agent-pending-message')).toContainText('写回要保留回执');
    await expect(page.getByTestId('web-agent-queued-message')).toContainText('写回时取消这条排队');
    const keptReceipt = await page.evaluate(() => {
      const key = Array.from({ length: sessionStorage.length }, (_, index) => sessionStorage.key(index))
        .find(name => name?.endsWith('.outbox'));
      if (!key) return null;
      const stored = JSON.parse(sessionStorage.getItem(key) ?? 'null');
      sessionStorage.setItem(key, JSON.stringify({ ...stored, attempt: { ...stored.attempt, jobId: 'kept-by-a-write' } }));
      document.querySelector('[data-testid="web-agent-queued-discard"]').click();
      return JSON.parse(sessionStorage.getItem(key) ?? 'null')?.attempt?.jobId ?? null;
    });
    assert.equal(keptReceipt, 'kept-by-a-write', 'a write of this copy keeps the receipt the stored attempt carries');
    await page.evaluate(() => {
      // The older layout kept its attempt and queue under separate keys, so a leftover of those must not survive.
      for (const name of Array.from({ length: sessionStorage.length }, (_, index) => sessionStorage.key(index))) {
        if (name?.endsWith('.outbox') || name?.endsWith('.attempt') || name?.endsWith('.queue')) sessionStorage.removeItem(name);
      }
    });
    await page.reload();
    await expect(page.getByTestId('web-agent-pending-message')).toHaveCount(0);
    await expect(page.getByTestId('web-agent-queued-message')).toHaveCount(0);

    rotateOnSend = true;
    await input.fill('待发送的草稿');
    await send.click();
    await expect(page.getByTestId('web-pile-in-ai-provider')).toContainText('新处理服务');
    await expect(input).toHaveValue('待发送的草稿');
    await expect(send).toBeDisabled();
    await expect(page.getByTestId('web-pile-in-ai-status')).toContainText('暂时暂停');
    assert.equal(messages.length, 4);

    eligible = false;
    await page.reload();
    await expect(page.getByTestId('web-welcome')).toContainText('使用指南');
    const guideInput = page.getByTestId('web-agent-input');
    await expect(guideInput).toHaveValue('');
    await expect(guideInput).toHaveAttribute('placeholder', '在本机搜索使用指南');
    await guideInput.fill('怎么连接电脑？');
    await guideInput.press('Enter');
    await expect(page.getByTestId('web-welcome')).toContainText('按提示在电脑上完成配对');
    assert.equal(messages.length, 4, 'Local guide never resubmits hosted drafts');
    legacyReservedAgent = true;
    await page.goto(service.origin + '/app?agent=pile-in-ai');
    await expect(page.getByTestId('web-agent-chat')).toContainText('已有远程 Agent');
    await expect(page.getByTestId('web-agent-attach')).toBeVisible();
    await expect(page.getByTestId('web-pile-in-ai-provider')).toHaveCount(0);
    const picker = page.getByTestId('web-agent-file-input');
    const remove = page.getByTestId('web-agent-remove-file');
    const fileError = page.getByTestId('web-agent-error');
    const file = (name, text) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
    const longName = '本季度渠道数据'.repeat(10) + '-07.tsv';
    await page.setViewportSize({ width: 320, height: 568 });
    await page.emulateMedia({ colorScheme: 'dark' });
    await input.fill('只移除第二份附件');
    await picker.setInputFiles([file(longName, 'row'), file('remove.txt', 'second'), file('keep.md', 'third')]);
    await expect(page.getByTestId('web-agent-chat')).toContainText('remove.txt');
    await page.screenshot({ path: join(evidence, 'draft-attachments-320.png') });
    await expect(remove).toHaveCount(3);
    for (const button of await remove.all()) {
      const rect = await button.boundingBox();
      assert.ok(rect.width >= 44 && rect.height >= 44 && rect.x >= 0 && rect.x + rect.width <= 320);
    }
    await remove.nth(1).focus();
    await page.keyboard.press('Enter');
    await expect(remove.nth(1)).toHaveAccessibleName('移除 keep.md');
    await expect(remove.nth(1)).toBeFocused();
    await expect(remove.first()).toHaveAccessibleName('移除 ' + longName);
    await picker.setInputFiles(file('empty.md', ''));
    await expect(fileError).toContainText('empty.md');
    await picker.setInputFiles(file('invisible.md', 'start\u0000end'));
    await expect(fileError).toContainText('invisible.md');
    await picker.setInputFiles(file('encoding.csv', [0xff, 0xfe, 0x61]));
    await expect(fileError).toContainText('encoding.csv');
    await expect(fileError).toContainText('UTF-8');
    await picker.setInputFiles(file('large.txt', '大'.repeat(2800)));
    await expect(fileError).toContainText('large.txt');
    await expect(fileError).toContainText('8 KB');
    await expect(remove).toHaveCount(2);
    await picker.setInputFiles(file('fixed.md', '已修正'));
    await expect(remove).toHaveCount(3);
    await expect(fileError).toHaveCount(0);
    await remove.last().click();
    await expect(remove.last()).toBeFocused();
    await remove.last().press('Space');
    await expect(remove.first()).toBeFocused();
    await remove.first().press('Enter');
    await expect(input).toBeFocused();
    await expect(input).toHaveValue('只移除第二份附件');
    assert.equal(messages.length, 4);
    console.log('PASS text attachment removal preserves focus and drafts, and invalid selections name the file');
    assert.deepEqual(remoteSends, []);
    await picker.setInputFiles([file('keep.md', '这份保留'), file('remove.md', '不要发送')]);
    await expect(remove).toHaveCount(2);
    await remove.last().click();
    await send.click();
    await expect(fileError).toContainText('未确认送达');
    await page.screenshot({ path: join(evidence, 'pending-320-dark.png') });
    const pendingDiscard = page.getByTestId('web-agent-pending-discard');
    const pendingBox = await pendingDiscard.boundingBox();
    assert.ok(pendingBox.height >= 44 && pendingBox.x >= 0 && pendingBox.x + pendingBox.width <= 320);
    await expect(page.getByTestId('web-agent-chat')).not.toContainText('这条消息将排队');
    await input.fill('草稿');
    await expect(page.getByTestId('web-agent-chat')).toContainText('这条消息将排队');
    await input.fill('');
    assert.equal(remoteSends.length, 1);
    assert.equal(remoteSends[0].processorVersion, undefined);
    assert.deepEqual(remoteSends[0].files, [{ name: 'keep.md', text: '这份保留' }]);
    await expect(input).toHaveValue('');
    await picker.setInputFiles(file('new.md', '下一条消息'));
    await expect(remove).toHaveCount(1);
    await input.press('Enter');
    await expect(page.getByTestId('web-agent-needs-text')).toContainText('先输入消息');
    await expect(send).toBeDisabled();
    await expect(remove).toHaveAccessibleName('移除 new.md');
    assert.equal(remoteSends.length, 1);
    await remove.click();
    await expect(send).toBeEnabled();
    await send.click();
    await expect.poll(() => remoteSends.length).toBe(2);
    assert.deepEqual(remoteSends[1], remoteSends[0]);
    await expect(pendingDiscard).toBeVisible();
    await pendingDiscard.press('Enter');
    await expect(input).toBeFocused();
    await expect(page.getByTestId('web-agent-abandoned-message')).toContainText('keep.md');
    await expect(page.getByTestId('web-agent-abandoned-message')).toContainText('只移除第二份附件');
    assert.equal(remoteSends.length, 2);
    console.log('PASS an unsent attachment cannot retry an older message and an explicit retry preserves its exact payload');
    assert.equal(claims, 1);
    assert.deepEqual(errors, []);
    console.log('PASS hosted AI: new-account auto-open, two replies, alias, changed provider and pause preserve draft');
  } finally {
    await browser.close();
    await service.close();
    await rm(dataDir, { recursive: true, force: true });
  }
}

if (process.env.AGENTROOM_WEB_FIRST_SCREEN_CASE === 'hosted') {
  await hostedFirstScreen();
} else {
  await firstScreen({ label: 'community-not-configured', matrixWeb: false });
  await firstScreen({ label: 'matrix-web', matrixWeb: true });
  await returningScreen();
  await hostedFirstScreen();
}
