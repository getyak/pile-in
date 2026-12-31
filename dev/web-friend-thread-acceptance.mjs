import assert from 'node:assert/strict';
import { checkTargets } from './control-targets.mjs';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openFriendsService } from '../apps/personal/server/friends-service.mjs';

const evidence = process.env.AGENTROOM_EVIDENCE_DIR;
assert.ok(evidence, 'Give this acceptance an isolated evidence directory');
await mkdir(evidence, { recursive: true, mode: 0o700 });
const dataDir = await mkdtemp(join(evidence, 'friend-thread-'));
const requireDesktop = createRequire(new URL('../apps/desktop/package.json', import.meta.url));
const { chromium, expect } = requireDesktop('@playwright/test');
const codes = new Map();
let clock = new Date('2026-11-21T09:00:00Z').getTime();
let service, browser;

try {
  service = await openFriendsService({
    dataDir, clock: () => clock,
    staticDir: resolve(process.env.AGENTROOM_FRIENDS_STATIC_DIR || 'apps/personal/dist'),
    sendCode: async (recipient, code) => { codes.set(recipient, code); },
  });
  browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });

  const act = async (context, action, fields) => {
    const result = await context.request.post(service.origin + '/api/friends', {
      headers: { Origin: service.origin }, data: { action, ...fields },
    });
    assert.equal(result.status(), 200, 'fixture action ' + action);
    return result.json();
  };
  const signIn = async (name, email) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const { challengeId } = await act(context, 'auth-start', { email });
    const { profile } = await act(context, 'auth-verify', { challengeId, code: codes.get(email), name });
    return { code: profile.code, context };
  };
  const owner = await signIn('小夏', 'thread-owner@example.test');
  const peer = await signIn('林舟', 'thread-peer@example.test');
  const { relationship } = await act(peer.context, 'request', { code: owner.code, version: 0 });
  await act(owner.context, 'respond', { code: peer.code, decision: 'accept', version: relationship.version });

  const send = (sender, recipient, text, replyTo) => {
    clock += 1000;
    return act(sender.context, 'send', { code: recipient.code, text, clientId: randomUUID(), ...(replyTo && { actorCode: sender.code, replyTo }) });
  };
  for (let index = 0; index < 18; index++) {
    await send(peer, owner, `咖啡豆试喝笔记 · 第 ${index + 1} 次\n低一点的水温，后段会比较干净。\n周末把不同磨度并排比较一下。`);
  }
  clock += 86_400_000;
  const { message: first } = await send(peer, owner, '周末去试一下那家新开的咖啡店？');
  const { message: second } = await send(peer, owner, '河边那家，窗边可以坐两个人。');
  await send(owner, peer, '可以。我十点从地铁口出来，沿河走过去。');
  const { message: quoted } = await send(owner, peer, '就坐窗边吧。', second.id);
  await send(peer, owner, '好，我带上上次说的那包豆子。先试一杯手冲，再决定要不要一起买。');
  const { message: outgoing } = await send(owner, peer, '好！☕');

  const newcomer = await signIn('小禾', 'thread-newcomer@example.test');
  const invite = await act(peer.context, 'request', { code: newcomer.code, version: 0 });
  await act(newcomer.context, 'respond', { code: peer.code, decision: 'accept', version: invite.relationship.version });
  const { room } = await act(peer.context, 'group-create', { title: '周末咖啡路线', people: [owner.code, newcomer.code], clientId: randomUUID() });
  await act(owner.context, 'group-answer', { groupId: room.id, decision: 'join' });
  async function groupSend(sender, text) {
    clock += 1000;
    return act(sender.context, 'group-send', { groupId: room.id, text, clientId: randomUUID() });
  }
  await groupSend(peer, '我在整理周末的备选店。第一家十点开门，另一家要到中午。');
  await groupSend(owner, '那我们先去河边。天气好的话可以沿河走回来。');
  await groupSend(peer, '店里有手冲课，我问一下还能不能报名。');
  await act(newcomer.context, 'group-answer', { groupId: room.id, decision: 'join' });
  const { message: afterJoin } = await groupSend(peer, '如果人多，我们就把第二站换成山坡上的小店。');
  await groupSend(owner, '好，我把时间空出来。');
  await groupSend(peer, '路线从东门开始。出站之后沿河走十分钟。');
  const { message: grouped } = await groupSend(peer, '我把集合点发到群里。');
  await groupSend(owner, '收到。我会早点到。');

  const page = await owner.context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const row = (message, type = 'friends-message') => page.getByTestId(type).and(page.locator(`[data-friend-message-id="${message.id}"]`));
  const box = async locator => {
    const position = await locator.boundingBox();
    assert.ok(position);
    return position;
  };
  const assertComposer = async ({ panel, composer, sendButton }) => {
    await expect(page.getByTestId('web-peer-header')).toBeInViewport({ ratio: 1 });
    await expect(composer).toBeInViewport({ ratio: 1 });
    await expect(sendButton).toBeInViewport({ ratio: 1 });
    const [pane, send] = await Promise.all([box(panel), box(sendButton)]);
    assert.ok(pane.y + pane.height - send.y - send.height < 32, 'input remains near the pane bottom');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  };

  await page.goto(`${service.origin}/app?person=${peer.code}`);
  await expect(row(outgoing)).toBeInViewport();
  await expect(row(second)).toHaveAttribute('data-connected', 'true');
  await expect(row(first)).not.toHaveAttribute('data-connected');
  await expect(page.getByTestId('friends-chat-contact')).toHaveAccessibleName('查看林舟的好友名片');
  await expect(page.getByTestId('web-peer-header')).not.toContainText(peer.code);
  const [incomingBubble, outgoingBubble, timeline] = await Promise.all([
    box(row(second).getByTestId('web-peer-bubble')), box(row(outgoing).getByTestId('web-peer-bubble')), box(page.getByTestId('web-peer-timeline')),
  ]);
  assert.ok(incomingBubble.x < outgoingBubble.x && outgoingBubble.width < timeline.width / 3);
  assert.ok(incomingBubble.width < timeline.width / 2);
  const dm = { panel: page.getByTestId('friends-chat'), composer: page.getByTestId('friends-message-input'), sendButton: page.getByTestId('friends-send') };

  for (const width of [1440, 1024, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await assertComposer(dm);
    await expect(row(outgoing)).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: join(evidence, `friend-thread-${width}.png`) });
  }

  const quote = row(quoted).getByTestId('friends-reply-quote');
  for (const [colorScheme, minimum] of [
    ['dark', 3.5],
    ['light', 2.5],
  ]) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    const ratios = await quote.evaluate(element => {
      const bubble = element.closest('[data-testid="web-peer-bubble"]');
      const selection = getComputedStyle(element, '::selection');
      const pixel = new OffscreenCanvas(1, 1).getContext('2d');
      const paint = color => {
        pixel.fillStyle = color;
        pixel.fillRect(0, 0, 1, 1);
        const [r, g, b] = [...pixel.getImageData(0, 0, 1, 1).data].map(value => {
          const channel = value / 255;
          return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const ratio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      paint(getComputedStyle(bubble).backgroundColor);
      const surface = paint(getComputedStyle(element).backgroundColor);
      const fill = paint(selection.backgroundColor);
      return { surface: ratio(fill, surface), text: ratio(paint(selection.color), fill) };
    });
    assert.ok(ratios.surface >= minimum && ratios.text >= 7,
      `${colorScheme} quote selection needs a distinct fill and readable text: ${JSON.stringify(ratios)}`);
    console.log(`PASS ${colorScheme} quote selection: ${ratios.surface.toFixed(2)}:1 against the quote, ${ratios.text.toFixed(2)}:1 selected text`);
    if (colorScheme === 'dark') await page.screenshot({ path: join(evidence, 'friend-thread-390-dark.png') });
  }
  await page.emulateMedia({ forcedColors: 'active' });
  assert.ok(await quote.evaluate(element => {
    const sample = document.createElement('span');
    sample.style.cssText = 'forced-color-adjust: none; background-color: Highlight; color: HighlightText';
    document.body.append(sample);
    const system = getComputedStyle(sample);
    const selection = getComputedStyle(element, '::selection');
    const matches = system.backgroundColor === selection.backgroundColor && system.color === selection.color;
    sample.remove();
    return matches;
  }), 'the quote uses system selection colors in forced-colors mode');
  await page.emulateMedia({ forcedColors: 'none' });
  await quote.click();
  await expect(row(second)).toBeFocused();
  const destination = row(second).getByTestId('web-peer-bubble');
  await expect(row(second)).toHaveCSS('outline-style', 'none');
  await expect(destination).toHaveCSS('outline-style', 'solid');
  await page.screenshot({ path: join(evidence, 'friend-thread-quote.png') });
  await row(second).getByTestId('friends-reply-message').press('Enter');
  await expect(page.getByTestId('friends-reply-preview')).toContainText('河边那家');
  await expect(dm.composer).toBeFocused();
  await expect(destination).toHaveCSS('outline-style', 'none');
  await page.getByTestId('friends-cancel-reply').click();

  const scroll = page.getByTestId('web-peer-timeline');
  await scroll.evaluate(node => { node.scrollTop = 0; });
  const returnToLatest = page.getByTestId('web-peer-latest');
  await expect(returnToLatest).toBeVisible();
  await assertComposer(dm);
  await returnToLatest.press('Enter');
  await expect(row(outgoing)).toBeInViewport();
  await expect(returnToLatest).toHaveCount(0);
  await dm.composer.fill('跨日聊天的多行草稿。\n这里还在继续写。\n等我整理完再发。\n最后一行。');
  await expect(row(outgoing)).toBeInViewport({ ratio: 1 });
  // Reproduce a dismissed reply preview and a growing composer within one frame.
  // The browser clamps scrollTop while the timeline is tall, then reports that
  // scroll against its shorter height before ResizeObserver runs.
  await scroll.evaluate(node => {
    const height = node.clientHeight;
    node.style.height = (height + 44) + 'px';
    void node.scrollTop;
    node.style.height = (height - 20) + 'px';
    node.dispatchEvent(new Event('scroll'));
  });
  await expect.poll(() => scroll.evaluate(node => node.scrollHeight - node.scrollTop - node.clientHeight)).toBeLessThanOrEqual(1);
  await scroll.evaluate(node => node.style.removeProperty('height'));
  await page.setViewportSize({ width: 390, height: 420 });
  const attachments = Array.from({ length: 8 }, (_, index) => ({
    name: `咖啡路线笔记和测试附件交接草稿-${index}.txt`, mimeType: 'text/plain', buffer: Buffer.from('fixture'),
  }));
  await page.getByTestId('friends-media-input').setInputFiles(attachments);
  await expect(dm.panel).toContainText(attachments.at(-1).name);
  await assertComposer(dm);
  await page.setViewportSize({ width: 390, height: 844 });
  await scroll.focus();
  await page.keyboard.press('Home');
  await expect(returnToLatest).toBeVisible();
  await page.setViewportSize({ width: 390, height: 740 });
  await expect(row(outgoing)).not.toBeInViewport();
  await expect(returnToLatest).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await checkTargets(page, 'web-peer-latest');
  await returnToLatest.press('Enter');
  await expect(scroll).toBeFocused();

  await page.goto(`${service.origin}/app?group=${room.id}`);
  await expect(page.getByTestId('group-join').filter({ hasText: '小禾' })).toBeVisible();
  await expect(row(afterJoin, 'friends-group-message').getByTestId('friends-group-avatar')).toBeVisible();
  await expect(row(grouped, 'friends-group-message')).toHaveAttribute('data-connected', 'true');
  await page.getByTestId('group-join').filter({ hasText: '小禾' }).getByTestId('group-join-contact').click();
  const peerProfile = page.getByTestId('friends-peer-profile');
  await expect(peerProfile).toBeVisible();
  await expect(peerProfile.getByTestId('friends-profile-request')).toBeVisible();
  await peerProfile.getByTestId('friends-peer-profile-back').click();
  await expect(peerProfile).toHaveCount(0);
  const routeRow = row(afterJoin, 'friends-group-message');
  await routeRow.getByTestId('friends-group-avatar-contact').click();
  await expect(peerProfile.getByTestId('friends-social-message')).toBeVisible();
  await peerProfile.getByTestId('friends-peer-profile-back').click();
  await expect(peerProfile).toHaveCount(0);
  await routeRow.getByTestId('friends-group-author').click();
  await expect(peerProfile.getByTestId('friends-social-message')).toBeVisible();
  await peerProfile.getByTestId('friends-peer-profile-back').click();
  await expect(peerProfile).toHaveCount(0);
  const group = { panel: page.getByTestId('friends-group-chat'), composer: page.getByTestId('friends-group-input'),
    sendButton: page.getByTestId('friends-group-send') };
  await assertComposer(group);
  await checkTargets(page, 'friends-group-roster-toggle');
  await page.screenshot({ path: join(evidence, 'group-thread-390.png') });
  await page.getByTestId('friends-group-title').click();
  await expect(page.getByTestId('friends-group-leave')).toBeVisible();
  await page.getByTestId('friends-group-roster-toggle').press('Escape');
  await expect(page.getByTestId('friends-group-leave')).toBeHidden();
  await page.getByTestId('friends-group-roster-toggle').press('Enter');
  await expect(page.getByTestId('friends-group-members')).toContainText('林舟');
  await page.screenshot({ path: join(evidence, 'group-members-390.png') });

  // /friends is a standalone entry point, with no Web workspace stylesheet.
  const compact = await owner.context.newPage();
  await compact.setViewportSize({ width: 390, height: 844 });
  await compact.goto(service.origin + '/friends');
  await compact.getByTestId('friends-group-open-' + room.id).click();
  await compact.getByTestId('friends-group-title').click();
  await expect(compact.getByTestId('friends-group-leave')).toBeVisible();
  await compact.getByTestId('friends-group-roster-toggle').press('Escape');
  const bubbles = compact.getByTestId('friends-group-message');
  await expect(bubbles.first()).toHaveCSS('display', 'flex');
  await expect(bubbles.first().getByTestId('web-peer-bubble')).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(bubbles.first().getByTestId('friends-group-avatar')).toHaveCSS('position', 'absolute');
  await compact.screenshot({ path: join(evidence, 'friends-standalone.png') });
  await compact.close();

  const groupRoute = `${service.origin}/app?group=${room.id}`;
  const groupOwnerPage = await peer.context.newPage();
  groupOwnerPage.on('pageerror', error => errors.push(error.message));
  await groupOwnerPage.goto(groupRoute);
  const ownerRow = groupOwnerPage.getByTestId('friends-group-message').and(groupOwnerPage.locator(`[data-friend-message-id="${grouped.id}"]`));
  await ownerRow.click({ button: 'right' });
  await ownerRow.getByTestId('im-message-pin').press('Enter');
  await expect(groupOwnerPage.getByTestId('friends-group-pins')).toContainText('置顶消息 · 1');

  await page.goto(groupRoute);
  const pins = page.getByTestId('friends-group-pins');
  const pinPanel = page.getByTestId('friends-group-pins-panel');
  const pinItem = page.getByTestId('friends-group-pins-item');
  const pinnedRow = row(grouped, 'friends-group-message');
  await expect(pinnedRow.getByTestId('im-message-pin')).toHaveCount(0);
  await pins.press('Enter');
  await expect(pinPanel).toBeVisible();
  await expect(pinItem).toContainText(grouped.text);
  await pinItem.press('Enter');
  await expect(pinnedRow).toBeFocused();
  await expect(pinPanel).toBeHidden();

  const db = new DatabaseSync(join(dataDir, 'friends.sqlite'));
  try {
    const insert = db.prepare('INSERT INTO friend_group_messages(id,group_id,sender,text,created_at) VALUES (?,?,?,?,?)');
    for (let index = 0; index < 101; index++) insert.run(randomUUID(), room.id, peer.code, '之后的群聊消息', ++clock);
  } finally { db.close(); }
  await page.reload();
  await expect(pins).toBeVisible();
  await expect(pinnedRow).toHaveCount(0);
  await pins.press('Enter');
  await pinItem.press('Enter');
  await expect(pinnedRow).toBeFocused();
  await page.getByTestId('web-peer-latest').press('Enter');
  await expect(pinnedRow).toHaveCount(0);
  await groupOwnerPage.getByTestId('friends-group-pins').press('Enter');
  await groupOwnerPage.getByTestId('friends-group-pins-panel').getByTestId('im-message-pin').press('Enter');
  await expect(groupOwnerPage.getByTestId('friends-group-pins')).toHaveCount(0);

  const title = '周末咖啡路线';
  const { room: otherGroup } = await act(peer.context, 'group-create', { title, people: [owner.code], clientId: randomUUID() });
  await act(owner.context, 'group-answer', { groupId: otherGroup.id, decision: 'join' });
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto(service.origin + '/app');
  const search = page.getByTestId('web-conversation-search');
  const groups = page.getByTestId('web-group-conversation');
  await search.fill(title);
  await expect(groups).toHaveCount(2);
  const hints = await groups.getByTestId('web-group-hint').allTextContents();
  assert.equal(new Set(hints).size, 2);
  for (const hint of hints) {
    const original = [room, otherGroup].find(item => item.id.endsWith(hint.slice(1)));
    assert.ok(original);
    await search.fill(hint);
    await expect(groups).toHaveCount(1);
    await expect(groups).toHaveAttribute('data-group-id', original.id);
    await expect(groups).toHaveAccessibleName(new RegExp(hint));
    const marker = groups.getByTestId('web-group-hint');
    await expect(marker).toBeInViewport({ ratio: 1 });
    assert.ok(await marker.evaluate(node => node.scrollWidth <= node.clientWidth));
    await groups.click();
    await expect(page.getByTestId('web-peer-header')).toContainText(hint);
    await page.getByTestId('friends-group-back').click();
  }
  const { room: invitation } = await act(peer.context, 'group-create', { title, people: [owner.code], clientId: randomUUID() });
  await page.goto(service.origin + '/app');
  await search.fill(title);
  const pending = groups.and(page.locator(`[data-group-id="${invitation.id}"]`));
  const inviteHint = await pending.getByTestId('web-group-hint').innerText();
  await pending.click();
  await expect(page.getByTestId(`friends-group-${invitation.id}`)).toContainText(inviteHint);
  console.log('PASS same-name groups keep their visible, searchable identity in the thread header');
  assert.deepEqual(errors, [], 'no uncaught errors in the populated conversations');
  console.log('PASS populated direct and group chats: responsive composer, reply jump, history return, and shared group pins');
} finally {
  await browser?.close();
  await service?.close();
  await rm(dataDir, { recursive: true, force: true });
}
