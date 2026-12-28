import { checkTargets } from './control-targets.mjs';
import { seedLegacyAgentContacts } from "./legacy-agent-fixture.mjs";
import { cleanDesktopTestEnv, launchDesktopTest } from './desktop-test-env.mjs';
// Synthetic design acceptance. No real model, account or existing profile is used.
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createPersonalServer } from '../apps/personal/server/index.mjs';

const requireDesktop = createRequire(new URL('../apps/desktop/package.json', import.meta.url));
const { chromium, _electron } = createRequire(requireDesktop.resolve('@playwright/test'))('playwright');
const { expect } = requireDesktop('@playwright/test');
const native = process.argv.includes('--native');
const parent = resolve(process.env.AGENTSTUDIO_DESIGN_EVIDENCE_DIR || 'output/playwright/macos-design');
await mkdir(parent, { recursive: true });
const output = await mkdtemp(join(parent, native ? 'native-' : 'browser-'));
const missing = join(output, 'intentionally-missing-cli');
const checks = [], errors = [], captures = [];
let server, browser, application, page;
const check = label => { checks.push(label); console.log(`PASS ${label}`); };
const shot = async name => {
  await page.screenshot({ path: join(output, `${name}.png`), animations: 'disabled' });
  if (native && process.env.AGENTROOM_AUTOMATION_VISIBLE === '1' && process.platform === 'darwin' && ['conversation-light', 'conversation-dark'].includes(name)) {
    const source = await application.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; win.show(); win.focus(); return win.getMediaSourceId(); });
    const path = join(output, `${name}-macos.png`);
    try {
      execFileSync('/usr/sbin/screencapture', ['-x', '-l', source.split(':')[1], path], { timeout: 10000, stdio: 'pipe' });
      captures.push({ path, kind: 'macos-window' });
    } catch {
      captures.push({ kind: 'renderer-only', reason: 'OS window capture unavailable' });
    }
  }
};
const request = async (path, body) => {
  if (native) return page.evaluate(async ({ path, body }) => {
    const response = await window.agentStudioPersonal.request({ path: `/api${path}`, method: body ? 'POST' : 'GET', ...(body ? { body } : {}) });
    if (response.status >= 400) throw new Error(`Synthetic API: ${response.status}`);
    return response.body;
  }, { path, body });
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, { method: body ? 'POST' : 'GET', ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) });
  if (!response.ok) throw new Error(`Synthetic API: ${response.status}`);
  return response.json();
};

seedLegacyAgentContacts(native ? join(output, "profile", "personal") : join(output, "data"));
try {
  if (native) {
    const env = { ...process.env, CODEX_HOME: output, AGENTSTUDIO_WORKSPACE: 'personal', AGENTSTUDIO_USER_DATA_DIR: join(output, 'profile'), AGENTSTUDIO_CODEX_BIN: missing, AGENTSTUDIO_CLAUDE_BIN: missing, AGENTSTUDIO_PI_BIN: missing, AGENTSTUDIO_MOCK_KEYCHAIN: '1' };
    cleanDesktopTestEnv(env);
    for (const key of ['ELECTRON_RUN_AS_NODE', 'ELECTRON_RENDERER_URL', 'AGENTSTUDIO_PERSONAL_DATA_DIR', 'PERSONAL_DATA_DIR']) delete env[key];
    application = await launchDesktopTest(_electron, { executablePath: requireDesktop('electron'), args: [resolve('apps/desktop')], env });
    page = await application.firstWindow();
    await application.evaluate(({ BrowserWindow, nativeTheme }) => { nativeTheme.themeSource = 'light'; BrowserWindow.getAllWindows()[0].setBounds({ width: 1200, height: 780 }); });
  } else {
    server = await createPersonalServer({ dataDir: join(output, 'data'), port: 0, codexCommand: missing, localAgentDeps: { env: { ...process.env, CODEX_HOME: output }, commands: { codex: missing, claude: missing, pi: missing, gemini: missing, opencode: missing } }, staticDir: resolve(process.env.AGENTROOM_PERSONAL_STATIC_DIR || 'apps/personal/dist') });
    await server.listen();
    browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
    page = await browser.newPage({ viewport: { width: 1200, height: 780 }, colorScheme: 'light' });
    await page.goto(`http://127.0.0.1:${server.address().port}`);
  }
  page.on('pageerror', error => errors.push(error.message));
  const appendRequests = new Set();
  if (!native) page.on('request', request => {
    const match = new URL(request.url()).pathname.match(/^\/api\/threads\/([^/]+)\/append-options$/);
    if (match) appendRequests.add(match[1]);
  });
  await expect(page.getByTestId('im-list-panel')).toHaveAttribute('aria-label', '会话列表');
  const scoutChat = (await request('/bootstrap')).workspace.guideThreadId;
  await expect(page.getByTestId('im-pinned').getByTestId(`im-chat-${scoutChat}`)).toContainText('Pile In Bot');
  await expect(page.getByTestId('im-chat-archive')).toBeHidden();
  await page.getByTestId('im-filter-toggle').click();
  await page.getByTestId('im-chat-archive').click();
  await expect(page.getByTestId('im-pinned')).toHaveCount(0);
  await expect(page.getByTestId('im-inbox-empty')).toContainText('没有归档会话');
  await page.getByTestId('im-archive-clear').click();
  await shot('home-light');
  check('the existing fixture has a single built-in guide pinned before other conversations');
  await page.getByTestId('im-nav-agents').click();
  const reducedTransparency = await page.evaluate(() => matchMedia('(prefers-reduced-transparency: reduce)').matches);
  await expect(page.getByTestId('im-list-panel')).toHaveCSS('background-color',
    native ? (reducedTransparency ? 'rgb(244, 244, 243)' : 'rgba(247, 247, 246, 0.7)') : 'rgb(243, 245, 247)');
  for (const agent of ['codex', 'claude', 'pi', 'gemini', 'opencode']) {
    const avatar = page.getByTestId(`im-contact-agent_${agent}`).getByTestId('im-avatar');
    await expect(avatar).toHaveAttribute('data-avatar-source', agent);
    await expect.poll(() => avatar.evaluate(node => node.querySelector('img')?.naturalWidth || 0)).toBeGreaterThan(0);
  }
  await shot('agent-avatars');
  await page.getByTestId('im-nav-chats').click();
  check('all five local agents have bundled, successfully loaded brand avatars');

  const first = await request('/threads', { text: '合成设计验收：让阅读回到内容本身。\n\n这是一份隔离测试资料，没有调用模型。\n\n- 留出舒适的阅读空间\n- 让工具在需要时出现\n- 保留每一份草稿', mode: 'local', clientId: 'design-acceptance-first' });
  await request('/threads', { text: '合成设计验收：下一段想法，随时接着聊。', mode: 'local', clientId: 'design-acceptance-second' });
  await expect.poll(async () => (await request(`/threads/${first.id}`)).status).toBe('completed');
  await page.goto(`${page.url().split('?')[0]}?thread=${first.id}`);
  await expect(page.getByTestId('im-message').first()).toBeVisible();
  const cleanReply = page.getByTestId('im-message').last();
  await expect(cleanReply).not.toContainText('打开原文');
  expect(await cleanReply.getByTestId('im-message-content').evaluate(node => Boolean(node.querySelector('time, button.im-sender, .im-message-meta')))).toBe(false);
  await expect(cleanReply.getByTestId('im-avatar')).toHaveCount(0);
  await page.getByTestId('im-results').click();
  await expect(page.getByTestId('im-artifact')).toHaveCount(1);
  await page.getByTestId('im-artifact').click();
  await expect(page.getByTestId('personal-reader')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  check('replies contain only their content; original artifacts stay accessible through conversation info');
  await expect(page.getByTestId('im-list-panel')).toHaveAttribute('aria-label', '会话列表');
  const draft = '合成草稿：收起列表、刷新和调整窗口后，继续写。';
  await page.getByTestId('im-message-input').fill(draft);
  const group = await request('/chats', { kind: 'group', title: '合成设计小组', memberIds: ['agent_codex', 'agent_claude'], clientId: 'design-pinned-group' });
  const direct = await request('/chats', { kind: 'direct', memberIds: ['agent_codex'], clientId: 'design-pinned-direct' });
  await page.getByTestId('im-refresh').click();
  await expect(page.getByTestId(`im-chat-${group.id}`)).toBeVisible();
  const rail = await page.getByTestId('im-rail').boundingBox();
  const list = await page.getByTestId('im-list-panel').boundingBox();
  expect(rail.x + rail.width).toBeLessThanOrEqual(list.x + 1);
  expect(await page.getByTestId('im-list-panel').evaluate(node => Boolean(node.querySelector('h1')))).toBe(false);
  await expect(page.getByTestId('im-profile')).toBeVisible();
  check('owner and navigation occupy a left rail; the list has no redundant heading');
  for (const chat of [first, group, direct]) {
    await page.getByTestId(`im-chat-${chat.id}`).hover();
    const pinButton = page.getByTestId(`im-pin-${chat.id}`);
    const rowPin = await pinButton.boundingBox();
    expect(Math.min(rowPin.width, rowPin.height)).toBeGreaterThanOrEqual(44);
    await pinButton.click();
    // Pinning restores row focus on the next animation frame. Settle that
    // documented transition before sending a key to a different shortcut.
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
    await expect(page.getByTestId(`im-pin-${chat.id}`)).toBeFocused();
  }
  const pinnedOrder = () => page.getByTestId('im-pinned').evaluate(node => [...node.querySelectorAll('.im-chat-row')].map(item => item.dataset.testid));
  await expect.poll(pinnedOrder).toEqual([scoutChat, first.id, group.id, direct.id].map(id => `im-chat-${id}`));
  const grid = page.getByTestId('im-pinned');
  const guide = grid.getByTestId(`im-chat-${scoutChat}`);
  await expect(guide).toHaveAccessibleName(/Pile In Bot/);
  const unread = guide.getByTestId(`im-unread-${scoutChat}`);
  await expect(unread).toBeVisible();
  await expect(unread).toHaveText('1');
  expect((await guide.innerText()).trim()).toBe((await unread.innerText()).trim());
  await expect(guide.getByTestId('im-avatar')).toHaveCSS('border-radius', '50%');
  await page.getByTestId('im-search').hover();
  await shot('avatar-grid');
  await grid.evaluate(node => { node.style.width = '180px'; });
  const frames = await Promise.all([scoutChat, first.id, group.id].map(id => grid.getByTestId(`im-chat-${id}`).boundingBox()));
  expect(frames[0].y).toBe(frames[1].y);
  expect(frames[1].x).toBeGreaterThan(frames[0].x);
  expect((await grid.getByTestId(`im-chat-${direct.id}`).boundingBox()).y).toBeGreaterThan(frames[0].y);
  await grid.evaluate(node => node.style.removeProperty('width'));
  check('pins are circular, have no visible labels and wrap with the available width');
  const search = page.getByTestId('im-search');
  await search.focus();
  await search.dispatchEvent('keydown', { key: 'ArrowDown', isComposing: true });
  await expect(search).toBeFocused();
  await search.press('ArrowDown');
  await expect(page.getByTestId(`im-chat-${scoutChat}`)).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId(`im-chat-${first.id}`)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(search).toBeFocused();
  await expect(page.getByTestId('im-message-input')).toHaveValue(draft);
  check('sidebar arrows respect composition and browse without opening a different chat');
  await expect(page.getByTestId(`im-chat-${direct.id}`)).toHaveCount(1);
  await page.getByTestId(`im-chat-${direct.id}`).click();
  await expect(page.getByTestId(`im-chat-${direct.id}`)).toBeFocused();
  if (!native) {
    await expect.poll(() => appendRequests.has(direct.id)).toBe(true);
    expect(appendRequests.has(first.id)).toBe(false);
    check('only conversations with membership request append options');
  }
  await page.getByTestId(`im-chat-${direct.id}`).press('Alt+ArrowUp');
  await expect.poll(pinnedOrder).toEqual([scoutChat, first.id, direct.id, group.id].map(id => `im-chat-${id}`));
  await page.reload();
  await expect.poll(pinnedOrder).toEqual([scoutChat, first.id, direct.id, group.id].map(id => `im-chat-${id}`));
  const directRow = page.getByTestId(`im-chat-${direct.id}`);
  const timeline = page.getByTestId('im-timeline');
  const menu = page.getByTestId('im-conversation-menu');
  const pinAction = menu.getByTestId('im-menu-pin');
  const listScroller = page.getByTestId('im-list-scroll');
  await expect(timeline).toBeVisible();
  await directRow.press('Shift+F10');
  await expect(pinAction).toBeFocused();
  await checkTargets(menu, 'im-menu-pin');
  // A thread can finish restoring its scroll position after the list is already interactive.
  await timeline.dispatchEvent('scroll', { bubbles: false });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
  await expect(pinAction).toBeFocused();
  const menuBounds = await menu.evaluate(node => {
    const { left, right } = node.getBoundingClientRect();
    return { left, right, viewportWidth: innerWidth };
  });
  expect(menuBounds.left).toBeGreaterThanOrEqual(8);
  expect(menuBounds.right).toBeLessThanOrEqual(menuBounds.viewportWidth);
  await shot('conversation-menu');
  // Force an overflowed menu and verify that keyboard focus can scroll within it.
  await menu.evaluate(node => { node.style.maxHeight = '44px'; });
  await page.keyboard.press('End');
  // The Mac host also provides notification modes after the pin actions.
  await expect(menu.getByTestId(native ? 'im-notify-mute' : 'im-pin-later')).toBeFocused();
  await expect.poll(() => menu.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
  await listScroller.evaluate(node => {
    node.style.paddingBottom = '100vh';
    node.scrollTop = 40;
  });
  await expect(menu).toBeHidden();
  await listScroller.evaluate(node => {
    node.style.removeProperty('padding-bottom');
    node.scrollTop = 0;
  });
  await directRow.press('Shift+F10');
  await expect(pinAction).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(directRow).toBeFocused();
  await directRow.press('Shift+F10');
  await pinAction.click();
  await expect(page.getByTestId('im-pinned').getByTestId(`im-chat-${direct.id}`)).toHaveCount(0);
  await expect(page.getByTestId(`im-chat-${direct.id}`)).toBeFocused();
  await page.getByTestId(`im-pin-${direct.id}`).click();
  check('pinned rows appear once and persist in explicit order; keyboard reordering and unpin focus work');

  await page.getByTestId('im-search').fill('合成设计');
  await expect(page.getByTestId('im-filter-options')).toBeHidden();
  await page.getByTestId('im-filter-toggle').click();
  await expect(page.getByTestId('im-search')).toHaveValue('合成设计');
  await checkTargets(page, 'im-filter-group');
  await page.getByTestId('im-filter-group').click();
  await expect(page.getByTestId(`im-chat-${group.id}`)).toBeVisible();
  await expect(page.getByTestId(`im-chat-${first.id}`)).toHaveCount(0);
  await shot('integrated-group-filter');
  await page.getByTestId(`im-chat-${group.id}`).click();
  await expect(page.getByTestId('im-search')).toHaveValue('合成设计');
  await expect(page.getByTestId('im-filter-toggle')).toHaveAttribute('aria-label', '筛选：群聊');
  await page.getByTestId('im-filter-toggle').click();
  await page.getByTestId('im-filter-pinned').click();
  await page.getByTestId('im-search').fill('Codex');
  await page.getByTestId(`im-chat-${direct.id}`).hover();
  await page.getByTestId(`im-pin-${direct.id}`).click();
  await expect(page.getByTestId('im-filter-toggle')).toBeFocused();
  await expect(page.getByTestId(`im-chat-${direct.id}`)).toHaveCount(0);
  await expect(page.getByTestId('im-chat-expand-search')).toBeVisible();
  await page.getByTestId('im-filter-clear').click();
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('Codex');
  await expect(page.getByTestId(`im-chat-${direct.id}`)).toBeVisible();
  await page.getByTestId('im-search').fill('');
  await page.getByTestId(`im-chat-${direct.id}`).hover();
  await page.getByTestId(`im-pin-${direct.id}`).click();
  await page.getByTestId(`im-chat-${first.id}`).click();
  await expect(page.getByTestId('im-message-input')).toHaveValue(draft);
  await page.getByTestId('im-filter-toggle').click();
  await page.getByTestId('im-filter-group').click();
  await search.fill('Codex');
  await expect(page.getByTestId('im-inbox-empty')).toContainText('当前筛选下没有匹配的会话');
  await shot('filtered-search');
  await page.getByTestId('im-chat-expand-search').click();
  await expect(search).toHaveValue('Codex');
  await expect(search).toBeFocused();
  await expect(page.getByTestId(`im-chat-${direct.id}`)).toBeVisible();
  await expect(page.getByTestId('im-message-input')).toHaveValue(draft);
  await search.fill('不存在的讨论');
  await expect(page.getByTestId('im-chat-expand-search')).toHaveCount(0);
  await page.getByTestId('im-chat-reset-filters').click();
  await expect(search).toHaveValue('');
  await expect(search).toBeFocused();
  check('search and filter are independent, compose correctly and preserve the query on chat open');
  await shot('conversation-light');
  await page.getByTestId('im-focus-toggle').click();
  await expect(page.getByTestId('im-list-panel')).toBeHidden();
  await expect(page.getByTestId('im-rail')).toBeVisible();
  await expect(page.getByTestId('im-focus-toggle')).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByTestId('im-message-input')).toHaveValue(draft);
  await shot('focused-light');
  await page.reload();
  await expect(page.getByTestId('im-message-input')).toHaveValue(draft);
  await expect(page.getByTestId('im-list-panel')).toBeHidden();
  check('focus mode and the same unsent draft survive reload');

  await page.keyboard.press('ControlOrMeta+k');
  await expect(page.getByTestId('im-list-panel')).toBeVisible();
  await expect(page.getByTestId('im-search')).toBeFocused();
  await page.keyboard.press('ControlOrMeta+\\');
  await expect(page.getByTestId('im-list-panel')).toBeHidden();
  await expect(page.getByTestId('im-focus-toggle')).toBeFocused();
  await page.getByTestId('im-focus-toggle').click();
  await page.getByTestId('im-nav-agents').click();
  await expect(page.getByTestId('im-list-panel')).toBeVisible();
  await page.getByTestId('im-nav-approvals').click();
  await search.fill('审批测试');
  await page.getByTestId('im-filter-toggle').press('ArrowDown');
  await expect(page.getByTestId('im-filter-all')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('im-filter-clear')).toHaveText('好友申请');
  await page.getByTestId('im-approval-work').click();
  await expect(search).toHaveValue('');
  await expect(page.getByTestId('im-filter-toggle')).toHaveCount(0);
  await search.fill('没有这项工作');
  await expect(page.getByTestId('im-agent-work-empty')).toContainText('没有找到');
  await page.getByTestId('im-empty-clear-search').click();
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('');
  await page.getByTestId('im-approval-pending').click();
  await expect(search).toHaveValue('审批测试');
  await expect(page.getByTestId('im-filter-clear')).toHaveText('好友申请');
  check('Agent work has independent search and preserves the approval query and category');
  await page.getByTestId('im-nav-chats').click();
  await page.getByTestId(`im-chat-${first.id}`).click();
  check('search and navigation restore the list; hiding a focused list restores keyboard focus');

  await page.getByTestId('im-new').click();
  await expect(page.getByTestId('personal-modal')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+\\');
  await expect(page.getByTestId('im-list-panel')).toBeVisible();
  await shot('new-chat-dialog');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('personal-modal')).toBeHidden();
  const messages = page.getByTestId('im-message');
  const actions = messages.getByTestId('im-message-actions');
  const firstBody = messages.first().getByTestId('im-message-content');
  const reply = messages.first().getByTestId('im-reply-message');
  const select = messages.first().getByTestId('message-select');
  await messages.last().focus();
  await firstBody.hover();
  await expect(actions.first()).toHaveCSS('opacity', '1');
  await expect(actions.last()).toHaveCSS('opacity', '0');
  await expect(select).toBeHidden();
  await shot('message-actions');
  await reply.click();
  await expect(page.getByTestId('im-reply-preview')).toBeVisible();
  await page.getByTestId('im-cancel-reply').click();
  await expect(page.getByTestId('im-message-input')).toBeFocused();
  await firstBody.click({ button: 'right' });
  await expect(select).toBeVisible();
  await messages.last().hover();
  await expect(actions.last()).toHaveCSS('opacity', '0');
  await shot('message-context');
  await messages.last().getByTestId('im-message-content').click({ button: 'right' });
  await expect(select).toBeHidden();
  await expect(messages.last().getByTestId('message-select')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(messages.last().getByTestId('message-select')).toBeHidden();
  await reply.press('Shift+F10');
  await expect(select).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(messages.first().getByTestId(/^im-react-/)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(reply).toBeFocused();
  await messages.last().getByTestId('im-message-content').hover();
  await expect(actions.first()).toHaveCSS('opacity', '0');
  await expect(actions.last()).toHaveCSS('opacity', '1');
  check('hover reveals direct actions and secondary click or Shift+F10 opens one contextual menu');

  if (native) await application.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'dark'; });
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await expect.poll(() => page.getByTestId('im-main').evaluate(node => getComputedStyle(node).backgroundColor)).toBe('rgb(29, 35, 42)');
  await expect.poll(() => page.getByTestId('im-send').evaluate(node => getComputedStyle(node).transitionDuration)).toBe('0s');
  await shot('conversation-dark');
  await page.getByTestId('im-new').click();
  await shot('dialog-dark');
  await page.keyboard.press('Escape');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }, { name: 'prefers-reduced-transparency', value: 'reduce' }, { name: 'prefers-contrast', value: 'more' }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
  await expect.poll(() => page.getByTestId('im-list-panel').evaluate(node => getComputedStyle(node).backdropFilter)).toBe('none');
  await expect.poll(() => page.getByTestId('im-app').evaluate(node => { const style = getComputedStyle(node); return style.getPropertyValue('--im-muted').trim() === style.getPropertyValue('--im-ink').trim(); })).toBe(true);
  await shot('accessibility-dark');
  await cdp.detach();
  check('dark appearance, reduced motion, solid materials and increased contrast work');

  await page.getByTestId('im-focus-toggle').click();
  if (native) await application.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; win.setBounds({ width: 760, height: 780 }); win.webContents.setZoomFactor(1.25); });
  else await page.setViewportSize({ width: 390, height: 780 });
  await expect(page.getByTestId('im-back')).toBeVisible();
  await expect(page.getByTestId('im-focus-toggle')).toBeHidden();
  await expect(page.getByTestId('im-message-input')).toHaveValue(draft);
  await expect.poll(() => page.getByTestId('im-composer').evaluate(node => {
    const bounds = node.getBoundingClientRect();
    return bounds.top >= 0 && bounds.bottom <= innerHeight;
  })).toBe(true);
  await shot('narrow-conversation');
  await page.getByTestId('im-back').click();
  await expect(page.getByTestId('im-list-panel')).toBeVisible();
  await expect(page.getByTestId('im-search')).toBeVisible();
  await expect(page.getByTestId('im-new')).toBeVisible();
  await shot('narrow-sidebar');
  await page.getByTestId(`im-chat-${group.id}`).click({ button: 'right' });
  const narrowMenu = await page.getByTestId('im-conversation-menu').boundingBox();
  expect(narrowMenu.x + narrowMenu.width).toBeLessThanOrEqual(await page.evaluate(() => innerWidth));
  // Simulate longer menu copy arriving after opening. A fitting menu should
  // move up before it clips the last action or introduces a scrollbar.
  await menu.evaluate(node => { node.style.minHeight = 'calc(100dvh - 24px)'; });
  await expect.poll(() => menu.evaluate(node => {
    const rect = node.getBoundingClientRect();
    return rect.top >= 8 && rect.bottom <= innerHeight - 8;
  })).toBe(true);
  await page.keyboard.press('Escape');
  await page.getByTestId(`im-chat-${first.id}`).click();
  await expect(page.getByTestId('im-message-input')).toHaveValue(draft);
  expect(await page.getByTestId('im-app').evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  check('saved focus preference cannot hide narrow navigation; Back and draft remain intact');
  if (!native) {
    await page.setViewportSize({ width: 860, height: 360 });
    await expect(page.getByTestId('im-settings')).toBeInViewport({ ratio: 1 });
    for (const id of ['im-nav-contacts', 'im-nav-agents', 'im-nav-library', 'im-nav-more']) {
      await expect(page.getByTestId(id)).toBeInViewport({ ratio: 1 });
    }
    await expect(page.getByTestId('im-message-input')).toBeInViewport({ ratio: 1 });
    await expect.poll(async () => (await timeline.boundingBox())?.height ?? 0).toBeGreaterThan(120);
    await shot('short-conversation');
    check('short windows keep the main rail, settings, conversation and composer reachable');
    const reaction = messages.first().getByTestId(/^im-react-/);
    await firstBody.hover();
    await reaction.click();
    await expect(reaction).toHaveAttribute('aria-expanded', 'true');
    await timeline.evaluate(node => { node.scrollTop = node.scrollHeight; });
    await expect(reaction).not.toBeInViewport();
    await expect(reaction).toHaveAttribute('aria-expanded', 'false');
    await messages.last().getByTestId('im-message-content').hover();
    await expect(actions.last()).toHaveCSS('opacity', '1');
    check('scrolling past the open reaction picker releases other messages without another click');
    const touch = await browser.newPage({ viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true, colorScheme: 'light' });
    touch.on('pageerror', error => errors.push(error.message));
    await touch.goto(page.url());
    await expect(touch.getByTestId('im-message')).toHaveCount(2);
    for (const message of await touch.getByTestId('im-message').all()) {
      const content = await message.getByTestId('im-message-content').boundingBox();
      const actions = await message.getByTestId('im-message-actions').boundingBox();
      expect(actions.y).toBeLessThan(content.y + content.height);
      expect(actions.y + actions.height).toBeGreaterThan(content.y);
      expect(actions.x + actions.width <= content.x || actions.x >= content.x + content.width).toBe(true);
      await message.getByTestId('im-message-content').tap();
      await expect(message.getByTestId('im-message-actions')).toHaveAttribute('data-tapped', '');
      await expect(message.getByTestId('im-message-actions')).toHaveCSS('opacity', '1');
      await expect(message.getByTestId('im-message-actions')).toHaveCSS('pointer-events', 'auto');
      await message.getByTestId('im-reply-message').tap();
      await expect(touch.getByTestId('im-reply-preview')).toBeVisible();
      const cancelBounds = await touch.getByTestId('im-cancel-reply').boundingBox();
      expect(cancelBounds?.width).toBeGreaterThanOrEqual(44);
      expect(cancelBounds?.height).toBeGreaterThanOrEqual(44);
      await touch.getByTestId('im-cancel-reply').tap();
      await expect(touch.getByTestId('im-reply-preview')).toBeHidden();
      await expect(touch.getByTestId('im-message-input')).toBeFocused();
    }
    const held = touch.getByTestId('im-message').first();
    const pointer = { isPrimary: true, pointerType: 'touch', clientX: 120, clientY: 160 };
    await held.getByTestId('im-message-content').dispatchEvent('pointerdown', pointer);
    await expect(held.getByTestId('message-select')).toBeVisible();
    await held.getByTestId('im-message-content').dispatchEvent('pointerup', pointer);
    await touch.screenshot({ path: join(output, 'touch-tools.png') });
    await held.getByTestId('message-select').tap();
    await expect(touch.getByTestId('message-selection')).toBeVisible();
    await touch.close();
    check('touch message tools open beside the bubble without covering text');
  }
  expect(errors).toEqual([]);
} finally {
  await writeFile(join(output, 'receipt.json'), JSON.stringify({ synthetic: true, native, checks, errors, captures }, null, 2));
  await application?.close(); await browser?.close(); await server?.close();
  console.log(`Evidence: ${output}`);
}
