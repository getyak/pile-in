import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, isAbsolute, resolve, sep } from 'node:path';
import { defaultAgentAvatar } from '../apps/personal/server/agent-avatar.mjs';

const { chromium, expect } = createRequire(new URL('../apps/desktop/package.json', import.meta.url))('@playwright/test');
const staticDir = resolve(process.env.AGENTROOM_FRIEND_ROSTER_DIST || 'apps/personal/dist');
const evidence = process.env.AGENTROOM_EVIDENCE_DIR;
assert(!evidence || isAbsolute(evidence));
if (evidence) await mkdir(evidence, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = createServer(async (request, response) => {
  try {
    const { pathname } = new URL(request.url, 'http://localhost');
    const file = resolve(staticDir, pathname === '/' ? 'index.html' : '.' + pathname);
    if (!file.startsWith(staticDir + sep)) return response.writeHead(403).end();
    const body = await readFile(file);
    response.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream' }).end(body);
  } catch { response.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));

const room = { contactPreferences: { labels: ['步行'] }, id: '!friend:example.test', title: 'Neo', kind: 'contact', membership: 'join', accepted: true, encrypted: true,
  peerMxid: '@neo:example.test', peerMembership: 'join', updatedAt: Date.now() };
const feedbackMxid = '@ar_48b3daf2e36a1f85c0b6246d37f7aec14c0ad5893cb992858c9d63a7943ba47b:agentroom-matrix.roamorrow.com';
const group = { id: '!group:example.test', title: '周末计划', kind: 'group', membership: 'join', encrypted: true, updatedAt: room.updatedAt };
group.portraits = [{ mxid: '@owner:example.test', name: '小雨' }, { mxid: room.peerMxid, name: 'Neo' }, { mxid: '@lin:studio.test:8448', name: '小林' }];
group.portraits.push(...Array.from({ length: 5 }, (_, index) => ({
  mxid: `@visitor${index}:example.test`, name: `周末小队成员 ${index + 1}`,
})));
const snapshot = { state: 'ready', account: { mxid: '@owner:example.test', deviceId: 'SYNTHETIC', homeserver: 'https://example.test' }, rooms: [room, group] };
const publication = { agentId: 'researcher', name: '研究助手', avatar: null, capability: 'conversation', availability: 'ready',
  publicationId: 'published-researcher', publicationVersion: 1, targetKey: 'researcher-key', skills: ['文档摘要', '资料整理'] };
const friendAgentProfiles = [
  { key: 'research-profile', name: '研究助手', avatar: null, status: 'available', targetKey: publication.targetKey },
  { key: 'offline-profile', name: '资料助手', avatar: defaultAgentAvatar({ id: 'offline', name: '资料助手', color: 'pink' }), status: 'offline' },
  { key: 'setup-profile', name: '资料助手', avatar: null, status: 'setup' },
  { key: 'busy-profile', name: '写作助手', avatar: null, status: 'busy' },
];
const roster = { ready: true, friendshipOnly: true, cards: [publication], friendAgentProfiles, candidates: [], shared: null,
  sharedProfileNames: ['我的资料管理员', '我的行程助手'], requests: [], grants: [], artifacts: [], identityRequests: [], identityOutbox: [] };
const browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' && { channel: 'chrome' }) });
try {
  const page = await browser.newPage({ viewport: { width: 1180, height: 820 } });
  async function checkTargets(...ids) {
    for (const id of ids) {
      const target = page.getByTestId(id);
      await expect(target).toBeVisible();
      const rect = await target.boundingBox();
      assert.ok(rect && rect.width >= 44 && rect.height >= 44, `${id} needs a 44px target, got ${rect?.width} by ${rect?.height}`);
    }
  }
  async function checkRosterScroll(screenshot) {
    const search = page.getByTestId('group-member-search');
    const results = page.getByTestId('group-member-results');
    const before = await search.boundingBox();
    await results.evaluate(node => { node.scrollTop = 90; });
    assert(await results.evaluate(node => node.scrollTop > 0), 'Fixture must overflow the roster');
    assert.deepEqual(await search.boundingBox(), before, 'Search stays in place while scrolling');
    const list = await results.boundingBox();
    assert(before && list && list.y >= before.y + before.height, 'Rows are clipped below the search field');
    if (evidence) await page.getByTestId('matrix-group-info').screenshot({ path: resolve(evidence, screenshot), animations: 'disabled' });
  }
  const errors = [], calls = [], shareCommands = [], verificationCommands = [], composerCommands = [];
  page.on('pageerror', error => errors.push(error.message));
  const peerMessage = { sender: room.peerMxid, senderName: room.title, sentAt: Date.now() };
  const agentCard = { name: publication.name, description: '整理项目资料，归纳文档要点。',
    details: { origin: 'local', model: 'gpt-6-sol', provider: 'openai', portrait: { brand: 'codex' } } };
  const messages = [
    { ...peerMessage, id: '$legacy', text: `分享了 Agent 名片 · ${agentCard.name}`, agentCard },
    { ...peerMessage, id: '$published', sentAt: Date.now() + 1, text: `分享了 Agent 名片 · ${agentCard.name}`,
      agentCard: { ...agentCard, publicationId: publication.publicationId } },
    { ...peerMessage, id: '$mention', sentAt: Date.now() + 2, text: '@Owner hello', mentionsMe: true },
  ];
  const managed = '@ar_' + 'a'.repeat(64) + ':agentroom-matrix.roamorrow.com';
  const unnamed = '@ar_' + 'b'.repeat(64) + ':agentroom-matrix.roamorrow.com';
  const groupMessages = [
    { ...peerMessage, id: '$plan', text: '周六去湖边走走？' },
    { ...peerMessage, id: '$link', text: '集合地点 https://example.test/walk' },
    { ...peerMessage, id: '$join', sender: managed, welcomeContact: true, senderName: '小林 (' + managed + ')' },
    { ...peerMessage, id: '$unnamed', sender: unnamed, welcomeContact: true, senderName: unnamed },
    { ...peerMessage, id: '$mine', sender: snapshot.account.mxid, text: '好，我带相机。' },
    { ...peerMessage, id: '$route', sender: '@lin:studio.test:8448', senderName: '小林', text: '路线图我放在这儿了。' },
  ];
  const invites = [];
  const friendRequests = [];
  let requestId = '$knock';
  let canInvite = true;
  let pinned = [];
  const groupAgents = [
    { ownerMxid: snapshot.account.mxid, agentId: 'local-codex-test', enableEventId: '$enabled-weekend', name: '周末顾问', proactive: false },
    { ownerMxid: room.peerMxid, agentId: 'researcher', enableEventId: '$enabled-research', name: '研究助手', proactive: false },
  ];
  let groupProactive = false;
  let roomRepliesEnabled = false;
  const settingCommands = [];
  let profiles;
  let publicationAvailable = true;
  const accessReads = [];
  let outgoing = [];
  let showAllFriendProfiles = true;
  let viewFailure;
  let delayRead;
  let delayGroupRead;
  await page.exposeFunction('fixtureMatrix', async command => {
    if (command.action === viewFailure) throw new Error('Synthetic read failure');
    if (command.action === 'group-agent-view' && delayGroupRead) await delayGroupRead();
    if (command.action === 'group-agent-view') return { ...snapshot, groupAgents: {
      ready: true, canManage: false, own: [], reviews: [], grants: [], artifacts: [],
      offers: [{ agentId: publication.agentId, ownerMxid: room.peerMxid, channelRoomId: room.id, card: publication }],
    } };
    if (command.action === 'agent-view' && delayRead && command.targetKey) await delayRead();
    if (command.action === 'leave' && command.roomId === group.id) {
      snapshot.rooms = [room];
      snapshot.officialWelcomeRoom = { roomId: group.id, joined: false, left: true, cardSent: false };
    }
    if (command.action === 'group-invite') {
      invites.push(command);
      requestId = null;
    }
    if (command.action === 'friend-request') friendRequests.push(command);
    if (command.action === 'pin-set') pinned = command.active ? [command.eventId] : [];
    if (command.action === 'agent-view' && command.expectedAccount) accessReads.push(command);
    if (['send', 'own-agent-ask', 'agent-ask-in-room'].includes(command.action)) composerCommands.push(command);
    if (command.action === 'agent-ask-in-room') messages.push({
      ...peerMessage, id: '$agent-answer-' + composerCommands.length,
      text: '研究助手的原会话回复 ' + composerCommands.length, agent: { name: publication.name, publicationId: publication.publicationId },
    });
    if (command.action === 'group-participation-set') {
      settingCommands.push(command);
      groupProactive = command.enabled;
    }
    if (command.action === 'group-public-agent-set') {
      settingCommands.push(command);
      const index = groupAgents.findIndex(agent => agent.agentId === command.agentId);
      if (!command.enabled && index >= 0) groupAgents.splice(index, 1);
      else if (index >= 0) groupAgents[index].proactive = Boolean(command.proactive);
      else if (command.enabled) groupAgents.push({ ownerMxid: snapshot.account.mxid, agentId: command.agentId,
        enableEventId: '$enabled-again', name: '周末顾问', proactive: false });
    }
    if (command.action.startsWith('verify-')) verificationCommands.push(command.action);
    if (command.action === 'agent-share') {
      shareCommands.push(command);
      showAllFriendProfiles = command.showAllFriendProfiles;
    }
    if (command.action === 'agent-call') {
      calls.push(command);
      outgoing = [{ id: command.requestId, agentName: publication.name, targetKey: publication.targetKey,
        publicationId: publication.publicationId, state: 'pending', purpose: command.purpose, createdAt: Date.now(), sentAt: Date.now() }];
    }
    return { ...snapshot, messages: command.action === 'timeline' && command.roomId === room.id ? messages : [],
      ...(command.roomId === group.id && { mentionableMxids: [room.peerMxid, feedbackMxid],
        messages: command.history ? [{ ...peerMessage, id: '$old', text: '上次的集合地点', sentAt: peerMessage.sentAt - 86400000 }, ...groupMessages] : groupMessages,
        hasEarlier: !command.history,
        pins: { eventIds: pinned, canEdit: true, timelineRevision: 1 },
        groupRoster: { topic: '周六沿湖散步，记得带上相机。', joined: group.portraits, invited: [], canInvite,
          requests: requestId ? [{ mxid: '@new:example.test', name: '小夏', requestId }] : [] },
        groupParticipation: { proactive: groupProactive, canManage: true, canManageAgents: true, agents: groupAgents } }), ...(['agent-view', 'agent-share', 'agent-call'].includes(command.action) &&
      { agents: { ...roster, cards: profiles?.length && publicationAvailable
        ? roster.cards.map(card => roomRepliesEnabled ? { ...card, roomReplies: true, ownerReadable: true } : card) : [], friendAgentProfiles: profiles, outgoing, showAllFriendProfiles } }) };
  });
  await page.addInitScript(() => {
    const listeners = new Set();
    const localAgent = { id: 'local-codex-test', name: '周末顾问', handle: 'weekend', kind: 'agent', color: 'teal', availability: 'ready',
      binding: { type: 'local', localAgentId: 'codex' }, profile: { agentId: 'codex' }, execution: { agentId: 'codex' } };
    window.refreshRoster = () => listeners.forEach(listener => listener());
    let labels = { revision: 1, labels: [{ id: 'local', name: '本机' }], assignments: {} };
    window.agentStudioPersonal = {
      platform: 'darwin',
      version: 'fixture',
      matrix: command => window.fixtureMatrix(command),
      request: async ({ path, body }) => ({ status: 200, body: path === '/api/bootstrap?discover=0'
        ? { threads: [], connections: [], memories: [], settings: { defaultMode: 'local' }, workspace: { onboardingCompleted: true } }
        : path === '/api/contacts' ? { contacts: [localAgent] } : path === '/api/approvals' ? { approvals: [] }
          : path === '/api/agent-work' ? { tasks: [], seen: [] }
          : path === '/api/contact-labels' ? (body?.action === 'delete' ? (labels = { revision: 2, labels: [], assignments: {} }) : labels)
            : { enabled: false, relationships: [] } }),
      onCommand: () => () => {},
      onChanged: () => () => {},
      onMatrixChanged: listener => { listeners.add(listener); return () => listeners.delete(listener); },
    };
  });
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  await page.getByTestId('im-nav-contacts').click();
  // Removing the last local label must bring back account-synced filters.
  const labelsMenu = page.getByTestId('contact-label-filter-toggle');
  await labelsMenu.click();
  const scope = JSON.stringify([snapshot.account.mxid, snapshot.account.deviceId]);
  const syncedFilter = page.getByTestId('contact-label-filter-matrix-label/' + scope + '/步行');
  await expect(syncedFilter).toBeVisible();
  await page.getByTestId('contact-label-manage').click();
  await page.getByTestId('contact-label-delete-local').click();
  await page.getByTestId('contact-label-confirm-delete').click();
  await expect(syncedFilter).toBeVisible();
  await labelsMenu.click();
  await page.getByTestId('matrix-contact-row').click();
  const card = page.getByTestId('matrix-contact-card');
  const received = card.getByTestId('matrix-contact-agents-received');
  const shared = card.getByTestId('matrix-contact-agents-shared');
  const rows = received.getByTestId('federated-agent-card');
  await expect(received).toContainText('对方共享给我');
  await expect(shared).toContainText('我共享给对方');
  await expect(shared.getByTestId('matrix-contact-shared-agent')).toHaveText(['我的资料管理员', '我的行程助手']);
  await expect(shared.getByTestId('federated-agent-call-open')).toHaveCount(0);
  const reload = page.getByTestId('matrix-agent-view-retry');
  viewFailure = 'agent-view';
  await page.evaluate(() => window.refreshRoster());
  await expect(card.getByTestId('matrix-agent-view-error')).toBeVisible();
  await expect(rows).toHaveCount(0);
  await expect(shared).toHaveCount(0);
  viewFailure = undefined;
  await reload.click();
  await expect(shared.getByTestId('matrix-contact-shared-agent')).toHaveCount(2);
  const account = card.getByTestId('matrix-contact-account-toggle');
  await checkTargets('matrix-contact-send', 'matrix-contact-account-toggle');
  await expect(card.getByTestId('matrix-contact-server')).toBeHidden();
  await expect(card.getByTestId('matrix-contact-mxid')).toBeHidden();
  await account.click();
  await expect(card.getByTestId('matrix-contact-server')).toHaveText('example.test');
  await expect(card.getByTestId('matrix-contact-mxid')).toHaveText(room.peerMxid);
  await account.press('Escape');
  await expect(card.getByTestId('matrix-contact-server')).toBeHidden();
  await expect(card.getByTestId('matrix-agents-waiting')).toBeVisible();
  profiles = [];
  await page.evaluate(() => window.refreshRoster());
  await expect(received).toContainText('对方暂未共享 Agent。');
  profiles = friendAgentProfiles;
  await page.evaluate(() => window.refreshRoster());
  await expect(rows).toHaveCount(4);
  await expect(rows.filter({ hasText: '写作助手' })).toBeVisible();
  await expect(rows.filter({ hasText: '资料助手' })).toHaveCount(2);
  for (const state of ['available', 'offline', 'setup', 'busy']) {
    await expect(card.getByTestId('federated-agent-status').and(card.locator(`[data-status="${state}"]`))).toBeVisible();
  }
  const portrait = rows.filter({ has: page.getByTestId('federated-agent-status').and(page.locator('[data-status="offline"]')) })
    .getByTestId('im-avatar-image');
  await expect(portrait).toBeVisible();
  await expect.poll(() => portrait.evaluate(image => image.complete && image.naturalWidth > 0)).toBe(true);
  await expect(card.getByTestId('federated-agent-call-open')).toHaveCount(1);
  if (evidence) await card.screenshot({ path: resolve(evidence, 'friends-agent-roster-contacts.png') });
  await card.getByTestId('matrix-contact-send').click();
  await checkTargets('matrix-contact-agents-open');
  await page.getByTestId('matrix-contact-agents-open').click();
  const details = page.getByTestId('matrix-chat-details-panel');
  await expect(details.getByTestId('federated-agent-card')).toHaveCount(4);
  await expect(details.getByTestId('matrix-agent-panel-open')).toHaveCount(0);
  await expect(details.getByTestId('matrix-verify-open')).toBeVisible();
  await checkTargets('matrix-agent-friend-sharing-open');
  await details.getByTestId('matrix-agent-friend-sharing-open').click();
  await checkTargets('matrix-agent-share-edit');
  await details.getByTestId('matrix-agent-share-edit').click();
  await expect(details.getByTestId('matrix-agent-show-all-profiles')).toBeChecked();
  await checkTargets('matrix-agent-share-save');
  await expect(details.getByTestId('federated-agent-selector')).toHaveCount(0);
  await details.getByTestId('matrix-agent-show-all-profiles').uncheck();
  await details.getByTestId('matrix-agent-share-save').click();
  await expect(details.getByTestId('matrix-agent-show-all-profiles')).toHaveCount(0);
  assert.equal(shareCommands.length, 1);
  assert.equal(shareCommands[0].showAllFriendProfiles, false);
  assert.equal(Object.hasOwn(shareCommands[0], 'selections'), false);
  await page.getByTestId('personal-modal-close').click();
  const legacyMessage = page.getByTestId('matrix-message').and(page.locator('[data-message-id="$legacy"]'));
  const publishedMessage = page.getByTestId('matrix-message').and(page.locator('[data-message-id="$published"]'));
  const sharedDetails = page.getByTestId('matrix-agent-card-details');
  const access = sharedDetails.getByTestId('matrix-agent-card-access');
  const openCard = sharedDetails.getByTestId('matrix-agent-card-open');
  const composer = page.getByTestId('matrix-composer');
  const closeCard = page.getByTestId('personal-modal-close');
  await expect(page.getByTestId('matrix-mentioned-me')).toHaveText('提及了你');

  room.alias = '只在本机查找的备注';
  await page.evaluate(() => window.refreshRoster());
  await composer.fill('@只在本机查找的备注');
  const human = page.getByTestId('matrix-mention-option').filter({ hasText: room.alias });
  await expect(human).toContainText('提及好友');
  await expect(composer).toBeFocused();
  await composer.press('ArrowDown');
  await expect(composer).toHaveAttribute('aria-activedescendant', await human.getAttribute('id'));
  await composer.press('Enter');
  await expect(composer).toHaveValue('@Neo ');
  await checkTargets('matrix-person-mention');
  await page.getByTestId('matrix-person-mention').click();
  await expect(page.getByTestId('matrix-shared-contact-card')).toContainText(room.peerMxid);
  await closeCard.click();
  await composer.press('End');
  await composer.pressSequentially('你好');
  await page.getByTestId('matrix-send').click();
  await expect.poll(() => composerCommands.length).toBe(1);
  assert.deepEqual(composerCommands[0].mentionMxids, [room.peerMxid]);
  assert.equal(composerCommands[0].text, '@Neo 你好');
  assert.equal(composerCommands[0].contactCard, undefined);
  assert.deepEqual(composerCommands[0].displayMentions, [{ kind: 'person', start: 0, card: { name: 'Neo', mxid: room.peerMxid } }]);
  delete room.alias;
  await page.evaluate(() => window.refreshRoster());

  await composer.fill('@weekend');
  await page.getByTestId('matrix-mention-option').filter({ hasText: '周末顾问' }).click();
  await expect(page.getByTestId('matrix-agent-card-draft')).toBeVisible();
  await page.getByTestId('matrix-send').click();
  await expect.poll(() => composerCommands.length).toBe(2);
  assert.equal(composerCommands[1].action, 'send');
  assert.equal(composerCommands[1].agentCard.name, '周末顾问');

  await composer.fill('@weekend');
  await page.getByTestId('matrix-mention-option').filter({ hasText: '周末顾问' }).click();
  await composer.fill('帮我们想一个雨天方案');
  await expect(page.getByTestId('matrix-mention-question')).toContainText('请 周末顾问 在此聊天回答');
  await page.getByTestId('matrix-send').click();
  await expect.poll(() => composerCommands.length).toBe(3);
  assert.equal(composerCommands[2].action, 'own-agent-ask');
  assert.equal(composerCommands[2].agentId, 'local-codex-test');
  assert.equal(composerCommands[2].includeHistory, undefined);

  await composer.fill('@weekend');
  await page.getByTestId('matrix-mention-option').filter({ hasText: '周末顾问' }).click();
  await composer.fill('这是我上次说的助手');
  await page.getByTestId('matrix-mention-send-as-card').click();
  await expect(page.getByTestId('matrix-agent-card-draft')).toBeVisible();
  await page.getByTestId('matrix-send').click();
  await expect.poll(() => composerCommands.length).toBe(4);
  assert.equal(composerCommands[3].action, 'send');
  assert.equal(composerCommands[3].agentCard.name, '周末顾问');
  assert.equal(composerCommands[3].text, '这是我上次说的助手');
  await composer.fill('@Neo');
  await page.getByTestId('matrix-mention-option').filter({ hasText: 'Neo' }).click();
  await composer.press('End');
  await composer.pressSequentially('@Neo ');
  await composer.press('Escape');
  await composer.evaluate(field => field.setSelectionRange(0, 5));
  await composer.press('Backspace');
  await expect(composer).toHaveValue('@Neo ');
  await page.getByTestId('matrix-send').click();
  await expect.poll(() => composerCommands.length).toBe(5);
  assert.equal(composerCommands[4].text, '@Neo ');
  assert.equal(composerCommands[4].mentionMxids, undefined);
  accessReads.length = 0;

  await legacyMessage.getByTestId('matrix-agent-card').click();
  await expect(sharedDetails.getByTestId('matrix-agent-card-source')).toHaveText('由 Neo 分享');
  await expect(access).toContainText('当前仅分享了资料');
  await checkTargets('matrix-agent-card-ask');
  await expect(openCard).toHaveCount(0);
  assert.equal(accessReads.length, 0, 'A legacy name cannot select a matching live publication');
  await sharedDetails.getByTestId('matrix-agent-card-ask').click();
  await expect(composer).toBeFocused();
  await expect(composer).toHaveValue('可以分享一下怎么和「研究助手」对话吗？');
  await expect(page.getByTestId('matrix-composer-quote')).toBeVisible();
  await expect(page.getByTestId('matrix-message')).toHaveCount(messages.length);
  await composer.fill('还没写完的消息');
  await legacyMessage.getByTestId('matrix-agent-card').click();
  await sharedDetails.getByTestId('matrix-agent-card-ask').click();
  await expect(composer).toHaveValue('还没写完的消息');

  await publishedMessage.getByTestId('matrix-agent-card').click();
  await expect(openCard).toHaveText('申请对话');
  assert.equal(accessReads.at(-1).expectedAccount, snapshot.account.mxid);
  assert.equal(accessReads.at(-1).expectedDeviceId, snapshot.account.deviceId);
  assert.equal(accessReads.at(-1).roomId, room.id);
  assert.equal(calls.length, 0);
  const dialog = page.getByTestId('personal-modal');
  assert((await dialog.boundingBox()).height < 450, 'A sparse desktop card should fit its content');
  if (evidence) await page.screenshot({ path: resolve(evidence, 'shared-agent-card-desktop.png') });
  publicationAvailable = false;
  await openCard.click();
  await expect(access).toContainText('暂未找到对话权限');
  await expect(openCard).toHaveCount(0);
  await expect(sharedDetails.getByTestId('matrix-agent-card-ask')).toBeVisible();
  assert.equal(calls.length, 0, 'Revoking after opening the card must prevent navigation to a callable Agent');
  publicationAvailable = true;
  await sharedDetails.getByTestId('matrix-agent-card-retry').click();
  await expect(openCard).toHaveText('申请对话');
  await closeCard.click();

  await page.getByTestId('matrix-chat-contact').click();
  await expect(rows).toHaveCount(4);
  await expect(shared.getByTestId('matrix-contact-shared-agent')).toHaveCount(2);
  await page.setViewportSize({ width: 390, height: 720 });
  await expect(card).toBeVisible();
  assert(await card.evaluate(node => node.scrollWidth <= node.clientWidth), 'Friend roster should fit the narrow profile');
  if (evidence) await card.screenshot({ path: resolve(evidence, 'friends-agent-roster-chat.png') });
  await card.getByTestId('matrix-contact-send').click();
  await publishedMessage.getByTestId('matrix-agent-card').click();
  await expect(openCard).toHaveText('申请对话');
  await expect(openCard).toBeInViewport();
  assert(await sharedDetails.evaluate(node => node.scrollWidth <= node.clientWidth), 'Shared card should fit a narrow viewport');
  if (evidence) await page.screenshot({ path: resolve(evidence, 'shared-agent-card-narrow.png') });
  await openCard.click();
  assert.equal(calls.length, 0, 'Opening the Agent should not submit a call');
  const question = page.getByTestId('matrix-agent-call-purpose');
  const submit = page.getByTestId('matrix-agent-call-submit');
  await question.fill('请核对这份资料。');
  viewFailure = 'agent-view';
  await page.evaluate(() => window.refreshRoster());
  await expect(submit).toBeDisabled();
  await expect(question).toHaveValue('请核对这份资料。');
  await expect(reload).toBeInViewport();
  assert((await reload.boundingBox()).height >= 44);
  if (evidence) await page.screenshot({ path: resolve(evidence, 'agent-view-unavailable.png') });
  viewFailure = undefined;
  let release;
  let reads = 0;
  delayRead = () => {
    if (++reads === 1) return new Promise(resolve => { release = resolve; });
  };
  await reload.press('Enter');
  await expect.poll(() => reads).toBe(1);
  await expect(reload).toBeDisabled();
  await page.evaluate(() => { window.refreshRoster(); window.refreshRoster(); });
  assert.equal(reads, 1, 'Reads must not overlap');
  release();
  await expect.poll(() => reads, { timeout: 3500 }).toBe(2);
  delayRead = undefined;
  await expect(question).toHaveValue('请核对这份资料。');
  await expect(question).toBeFocused();
  // A later notification cannot postpone an observed failure until a slow follow-up finishes.
  let failRead, finishFollowUp;
  delayRead = () => !failRead
    ? new Promise((_, reject) => { failRead = () => reject(new Error('Synthetic delayed read failure')); })
    : new Promise(resolve => { finishFollowUp = resolve; });
  await page.evaluate(() => window.refreshRoster());
  await expect.poll(() => !!failRead).toBe(true);
  await page.evaluate(() => window.refreshRoster());
  failRead();
  await expect.poll(() => !!finishFollowUp).toBe(true);
  await expect(submit).toBeDisabled();
  await expect(reload).toBeDisabled();
  await expect(question).toHaveValue('请核对这份资料。');
  delayRead = undefined;
  finishFollowUp();
  await expect(submit).toBeEnabled();
  assert.equal(calls.length, 0, 'Checking permissions must not submit a draft');
  await submit.click();
  await expect(page.getByTestId('matrix-agent-call-result')).toContainText('等待对方审批');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].publicationId, publication.publicationId);
  await page.getByTestId('matrix-agent-chat-back').click();
  await publishedMessage.getByTestId('matrix-agent-card').click();
  await expect(openCard).toHaveText('查看申请');
  await closeCard.click();
  outgoing = outgoing.map(call => ({ ...call, state: 'succeeded' }));
  await publishedMessage.getByTestId('matrix-agent-card').click();
  await expect(openCard).toHaveText('继续对话');
  await closeCard.click();
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.getByTestId('matrix-room-row').filter({ hasText: group.title }).click();
  await expect(page.getByTestId('matrix-group-title').getByTestId('im-group-avatar-collage')).toBeVisible();
  await expect(page.getByTestId('matrix-message')).toHaveCount(4);
  await expect(page.getByTestId('matrix-message').nth(1)).toHaveAttribute('data-continued', 'true');
  await expect(page.getByTestId('matrix-group-message-sender-toggle')).toHaveCount(2);
  await expect(page.getByTestId('matrix-chat-date')).toHaveCount(1);
  const join = page.getByTestId('group-join').filter({ hasText: '小林' });
  const joinContact = join.getByTestId('group-join-contact');
  await expect(joinContact).toBeVisible();
  const memberCard = page.getByTestId('matrix-member-card');
  await joinContact.click();
  await expect(memberCard).toBeVisible();
  await expect(memberCard).toContainText('小林');
  const accountToggle = memberCard.getByTestId('matrix-member-account-toggle');
  await checkTargets('matrix-member-account-toggle', 'matrix-member-add', 'personal-modal-close');
  const fullAccount = memberCard.getByTestId('matrix-member-mxid');
  await expect(memberCard).not.toContainText(/ar_|roamorrow|pilein\.im|Matrix ID/);
  await expect(fullAccount).toHaveCount(0);
  if (evidence) await page.getByTestId('personal-modal').screenshot({ path: resolve(evidence, 'member-card.png') });
  await accountToggle.click();
  await expect(fullAccount).toHaveText(managed);
  assert.equal((await memberCard.innerText()).split(managed).length, 2);
  await accountToggle.click();
  await memberCard.getByTestId('matrix-member-add').dblclick();
  assert.equal(friendRequests.length, 0, 'A double click must not skip confirmation');
  await expect(memberCard).toHaveText('小林取消发送好友申请');
  const cancelFriend = memberCard.getByTestId('matrix-member-cancel');
  const addFriend = memberCard.getByTestId('matrix-member-add');
  await expect(cancelFriend).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(addFriend).toBeFocused();
  assert.equal(friendRequests.length, 0);
  await addFriend.press('Enter');
  await expect(cancelFriend).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(addFriend).toBeFocused();
  await addFriend.press('Enter');
  await expect(cancelFriend).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(accountToggle).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(page.getByTestId('personal-modal-close')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(addFriend).toBeFocused();
  await addFriend.press('Enter');
  await expect(cancelFriend).toBeFocused();
  await page.setViewportSize({ width: 320, height: 640 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(memberCard.getByTestId('matrix-member-confirm-send')).toBeInViewport();
  await checkTargets('matrix-member-cancel', 'matrix-member-confirm-send');
  const closeBox = await page.getByTestId('personal-modal-close').boundingBox();
  const moreBox = await accountToggle.boundingBox();
  assert.ok(closeBox && moreBox && Math.abs(closeBox.y - moreBox.y) <= 2, 'member card controls must share the same row');
  assert(await memberCard.evaluate(node => node.scrollWidth <= node.clientWidth));
  if (evidence) await page.getByTestId('personal-modal').screenshot({ path: resolve(evidence, 'member-confirm-dark.png') });
  await memberCard.getByTestId('matrix-member-cancel').click();
  await expect(addFriend).toBeFocused();
  assert.equal(friendRequests.length, 0);
  await page.keyboard.press('Escape');
  await expect(memberCard).toHaveCount(0);
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.getByTestId('group-join-contact').last()).toHaveText('成员');
  await page.getByTestId('group-join-contact').last().click();
  await expect(memberCard).toHaveText('成员添加好友');
  await page.getByTestId('personal-modal-close').click();
  await expect(memberCard).toHaveCount(0);
  const linMessage = page.getByTestId('matrix-message').filter({ hasText: '路线图我放在这儿了。' });
  await expect(linMessage.getByTestId('matrix-message-contact')).toBeVisible();
  const senderName = linMessage.getByTestId('matrix-group-sender-contact');
  await expect(senderName).toHaveText('小林');
  const senderAccount = linMessage.getByTestId('matrix-group-message-sender-toggle');
  await expect(senderAccount).toHaveAccessibleName('studio.test:8448 · 小林的完整 Matrix 账号');
  for (const target of [senderName, senderAccount, linMessage.getByTestId('matrix-message-contact')]) {
    const rect = await target.boundingBox();
    assert.ok(rect.width >= 44 && rect.height >= 44);
  }
  await senderName.focus();
  await page.keyboard.press('Tab');
  await expect(senderAccount).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(linMessage.getByTestId('matrix-group-message-sender-id')).toBeVisible();
  await expect(memberCard).toHaveCount(0);
  await page.keyboard.press('Space');
  await expect(senderAccount).toHaveAttribute('aria-expanded', 'false');
  await linMessage.getByTestId('matrix-message-contact').click();
  await expect(memberCard).toBeVisible();
  await expect(memberCard.getByTestId('matrix-member-add')).toBeVisible();
  await memberCard.getByTestId('matrix-member-add').click();
  await expect(memberCard.getByTestId('matrix-member-confirm')).toBeVisible();
  await expect(memberCard).toHaveText('小林取消发送好友申请');
  if (evidence) await page.getByTestId('personal-modal').screenshot({ path: resolve(evidence, 'member-confirm.png') });
  await memberCard.getByTestId('matrix-member-confirm-send').click();
  await expect(memberCard.getByTestId('matrix-member-status')).toHaveText('好友申请已发送');
  assert.equal(friendRequests.length, 1);
  assert.deepEqual(friendRequests[0], { action: 'friend-request', mxid: '@lin:studio.test:8448',
    expectedAccount: snapshot.account.mxid, expectedDeviceId: snapshot.account.deviceId });
  await page.getByTestId('personal-modal-close').click();
  await senderName.click();
  await expect(memberCard).toBeVisible();
  await expect(linMessage.getByTestId('matrix-group-message-sender-id')).toBeHidden();
  await page.getByTestId('personal-modal-close').click();
  if (evidence) await page.screenshot({ path: resolve(evidence, 'group-chat.png') });
  await page.getByTestId('matrix-group-title').click();
  await expect(page.getByTestId('matrix-group-intro')).toContainText('沿湖散步');
  await expect(page.getByTestId('matrix-group-examples')).toHaveCount(0);
  await expect(page.getByTestId('group-server-heading')).toHaveCount(2);
  await expect(page.getByTestId('group-sender-server').last()).toHaveText('studio.test:8448');
  await checkRosterScroll('group-scrolled.png');
  await page.getByTestId('group-member-search').fill('example.test');
  await expect(page.getByTestId('group-member-results')).toHaveJSProperty('scrollTop', 0);
  await page.getByTestId('group-member-search').fill('studio.test 小林');
  await expect(page.getByTestId('group-member-row')).toHaveCount(1);
  await page.getByTestId('group-account-toggle').click();
  await checkTargets('group-account-toggle');
  await expect(page.getByTestId('group-full-id')).toHaveText('@lin:studio.test:8448');
  await page.getByTestId('group-account-toggle').click();
  await page.getByTestId('group-member-search').clear();
  await expect(page.getByTestId('group-member-row')).toHaveCount(group.portraits.length);
  const avatar = await page.getByTestId('group-member-row').first().getByTestId('im-avatar').boundingBox();
  assert(avatar && avatar.width === avatar.height, 'Roster portraits stay square');
  if (evidence) await page.screenshot({ path: resolve(evidence, 'group-info.png') });
  await page.getByTestId('matrix-group-requests').click();
  await checkTargets('matrix-group-send-invite');
  await page.getByTestId('matrix-group-send-invite').click();
  await expect.poll(() => invites.length).toBe(1);
  assert.deepEqual(invites[0], { action: 'group-invite', roomId: group.id, mxid: '@new:example.test', requestId: '$knock',
    expectedAccount: snapshot.account.mxid, expectedDeviceId: snapshot.account.deviceId });
  await expect(page.getByTestId('matrix-group-send-invite')).toHaveCount(0);
  requestId = '$new-knock';
  await page.evaluate(() => window.refreshRoster());
  await page.getByTestId('matrix-group-send-invite').click();
  await expect.poll(() => invites.at(-1)?.requestId).toBe('$new-knock');
  await page.getByTestId('personal-modal-close').click();
  await page.getByTestId('matrix-group-title').click();
  await page.getByTestId('group-member-search').fill('小林');
  await expect(page.getByTestId('matrix-group-member-avatar')).toHaveCount(1);
  await checkTargets('matrix-group-member-avatar');
  await page.getByTestId('matrix-group-member-avatar').click();
  await expect(page.getByTestId('matrix-member-card')).toBeVisible();
  await page.getByTestId('personal-modal-close').click();
  await page.getByTestId('chat-history-open').click();
  await page.getByTestId('chat-history-links').click();
  await expect(page.getByTestId('chat-history-result')).toHaveCount(1);
  await page.getByTestId('chat-history-all').click();
  await page.getByTestId('chat-history-older').click();
  await expect(page.getByTestId('chat-history-result')).toHaveCount(5);
  if (evidence) await page.screenshot({ path: resolve(evidence, 'group-search.png') });
  await page.setViewportSize({ width: 390, height: 760 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.getByTestId('chat-history-query').fill('集合地点');
  if (evidence) await page.screenshot({ path: resolve(evidence, 'group-search-narrow.png') });
  await expect(page.getByTestId('chat-history-result')).toHaveCount(2);
  const history = page.getByTestId('chat-history');
  const hits = page.getByTestId('chat-history-result');
  const dateFilter = page.getByTestId('chat-history-date');
  const resetDate = page.getByTestId('chat-history-reset-date');
  const historyInk = await history.evaluate(node => getComputedStyle(node).color);
  await expect(hits.first()).toHaveCSS('color', historyInk);
  const transitions = await hits.first().evaluate(node => getComputedStyle(node).transitionProperty.split(', '));
  assert(!transitions.includes('color') && !transitions.includes('all'), 'History text switches with the dialog surface');
  await page.getByTestId('chat-history-audio').press('Tab');
  await expect(dateFilter).toBeFocused();
  await dateFilter.press('ArrowUp');
  await expect(dateFilter).toHaveCSS('opacity', '1');
  if (evidence) await page.screenshot({ path: resolve(evidence, 'group-search-keyboard-date.png') });
  for (const [width, height] of [[320, 640], [740, 360], [1180, 820]]) {
    await page.setViewportSize({ width, height });
    if (width === 320) await page.getByTestId('chat-history-links').click();
    await dateFilter.fill('2020-01-01');
    await expect(hits).toHaveCount(0);
    if (evidence) await page.screenshot({ path: resolve(evidence, `group-search-date-${width}.png`) });
    const dateBox = await dateFilter.boundingBox();
    const clearBox = await resetDate.boundingBox();
    assert(dateBox && clearBox && Math.min(clearBox.height, clearBox.width) >= 44, 'Clear date has a full touch target');
    assert(Math.abs(dateBox.y - clearBox.y) < 3, 'Date and its reset stay on the same line');
    await expect(resetDate).toBeInViewport({ ratio: 1 });
    if (width === 320) await resetDate.press('Enter');
    else await resetDate.click();
    await expect(dateFilter).toBeFocused();
    await expect(dateFilter).toHaveValue('');
    await expect(page.getByTestId('chat-history-query')).toHaveValue('集合地点');
    if (width === 320) {
      await expect(page.getByTestId('chat-history-links')).toHaveAttribute('aria-pressed', 'true');
      await expect(hits).toHaveCount(1);
      await page.getByTestId('chat-history-all').click();
    }
    await expect(hits).toHaveCount(2);
    await expect(hits.first()).toBeInViewport({ ratio: 0.5 });
  }
  await page.setViewportSize({ width: 390, height: 760 });
  if (evidence) await page.screenshot({ path: resolve(evidence, 'group-search-restored.png') });
  await page.getByTestId('chat-history-result').last().click();
  await expect(page.getByTestId('matrix-message').first()).toBeFocused();
  await expect(page.getByTestId('matrix-message').first()).toContainText('上次的集合地点');
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.emulateMedia({ colorScheme: 'light' });
  const older = page.getByTestId('matrix-message').first();
  await older.click({ button: 'right' });
  await older.getByTestId('im-message-pin').click();
  await page.getByTestId('im-chat-pins').click();
  await checkTargets('im-chat-pins', 'im-chat-pins-close');
  await expect(page.getByTestId('im-chat-pins-item')).toContainText('上次的集合地点');
  await page.getByTestId('im-chat-pins-close').click();
  await expect(older).toContainText('上次的集合地点');
  await composer.fill('@反馈小助手');
  await expect(page.getByTestId('matrix-mention-option').filter({ hasText: '反馈小助手' })).toHaveCount(0);
  await composer.fill('@Neo');
  const groupFriend = page.getByTestId('matrix-mention-option').filter({ hasText: 'Neo' });
  await expect(groupFriend).toContainText('提及好友');
  await groupFriend.click();
  await composer.pressSequentially(' 你有空吗？');
  await page.getByTestId('matrix-send').click();
  await expect.poll(() => composerCommands.length).toBe(6);
  assert.equal(composerCommands[5].roomId, group.id);
  assert.deepEqual(composerCommands[5].mentionMxids, [room.peerMxid]);

  await page.getByTestId('im-group-more').click();
  await expect(page.getByTestId('matrix-group-info-open')).toBeVisible();
  if (evidence) await page.screenshot({ path: resolve(evidence, 'encrypted-group-menu.png') });
  await page.getByTestId('matrix-group-info-open').click();
  await expect(page.getByTestId('matrix-group-info')).toBeVisible();
  await page.getByTestId('personal-modal-close').click();
  await page.getByTestId('im-group-more').click();
  viewFailure = 'group-agent-view';
  await page.getByTestId('matrix-group-agent-open').click();
  await expect(reload).toBeVisible();
  await expect(page.getByTestId('matrix-group-agent-offer')).toHaveCount(0);
  viewFailure = undefined;
  await reload.click();
  await expect(page.getByTestId('matrix-group-agent-call')).toBeVisible();
  assert.equal(settingCommands.length, 0);
  if (evidence) await page.screenshot({ path: resolve(evidence, 'agent-group-settings.png') });
  const toggle = page.getByTestId('matrix-group-proactive');
  const answer = page.getByTestId('matrix-group-agent-room-answer');
  const proactive = page.getByTestId('matrix-group-agent-proactive');
  const panel = page.getByTestId('matrix-group-agent-panel');
  await page.setViewportSize({ width: 360, height: 640 });
  await page.emulateMedia({ colorScheme: 'dark' });
  assert(await panel.evaluate(node => node.scrollWidth <= node.clientWidth));
  for (const control of [toggle, answer, proactive, panel.getByTestId('matrix-group-agent-call'), page.getByTestId('personal-modal-close')]) {
    const rect = await control.boundingBox();
    assert(rect.width >= 44 && rect.height >= 44, await control.getAttribute('data-testid'));
  }
  await expect(answer).toHaveAccessibleName(/周末顾问.*在群里回答/);
  await expect(proactive).toHaveAccessibleName(/周末顾问.*主动接话/);
  await expect(panel).toContainText('群里未开启');
  await expect(answer).toBeChecked();
  let completeFirst, completeSecond;
  delayGroupRead = () => new Promise(resolve => {
    if (!completeFirst) completeFirst = resolve;
    else completeSecond = resolve;
  });
  await answer.press('Space');
  await expect.poll(() => !!completeFirst).toBe(true);
  await page.evaluate(() => window.refreshRoster());
  completeFirst();
  await expect.poll(() => !!completeSecond).toBe(true);
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  assert(await toggle.isDisabled(), 'A queued group read must keep the action locked after a write');
  delayGroupRead = undefined;
  completeSecond();
  await expect(answer).toBeEnabled();
  await expect(proactive).toHaveCount(0);
  await expect(answer).not.toBeChecked();
  await answer.click();
  await expect(proactive).not.toBeChecked();
  await proactive.click();
  await expect(proactive).toBeChecked();
  await expect(toggle).not.toBeChecked();
  await expect(panel).toContainText('群里未开启');
  await expect(toggle).toBeEnabled();
  if (evidence) await page.screenshot({ path: resolve(evidence, 'agent-group-settings-dark.png') });
  await toggle.click();
  await expect(toggle).toBeChecked();
  await expect(panel).not.toContainText('群里未开启');
  await expect(proactive).toBeChecked();
  assert.deepEqual(settingCommands.map(command => [command.action, command.enabled, command.proactive]), [
    ['group-public-agent-set', false, undefined], ['group-public-agent-set', true, undefined],
    ['group-public-agent-set', true, true], ['group-participation-set', true, undefined],
  ]);
  for (const command of settingCommands) {
    assert.equal(command.roomId, group.id);
    assert.equal(command.expectedAccount, snapshot.account.mxid);
    assert.equal(command.expectedDeviceId, snapshot.account.deviceId);
  }
  await page.getByTestId('personal-modal-close').click();
  await page.emulateMedia({ colorScheme: 'light' });
  await page.setViewportSize({ width: 1180, height: 820 });

  await composer.fill('@周末');
  await page.getByTestId('matrix-mention-option').filter({ hasText: '群 Agent' }).click();
  await composer.press('End');
  await composer.pressSequentially('帮我们问 @研究');
  await page.getByTestId('matrix-mention-option').filter({ hasText: '研究助手' }).click();
  await composer.press('End');
  await composer.pressSequentially('和 @Neo');
  await page.getByTestId('matrix-mention-option').filter({ hasText: 'Neo' }).click();
  await composer.press('End');
  await composer.pressSequentially('一起给一个建议');
  await expect(page.getByTestId('matrix-room-agent-question')).toContainText('请 2 位 Agent 在群里回答');
  await expect(page.getByTestId('matrix-person-mention')).toHaveCount(1);
  if (evidence) await page.getByTestId('im-main').screenshot({ path: resolve(evidence, 'matrix-group-mention-chips.png') });
  await expect(page.getByTestId('matrix-agent-mention')).toHaveCount(2);
  await page.setViewportSize({ width: 320, height: 568 });
  for (const chip of await page.getByTestId('matrix-agent-mention').all()) {
    const rect = await chip.boundingBox();
    assert(rect && rect.height >= 44 && rect.x >= 0 && rect.x + rect.width <= 320);
  }
  await expect(page.getByTestId('matrix-send')).toBeInViewport({ ratio: 1 });
  if (evidence) await page.screenshot({ path: resolve(evidence, 'matrix-mentions-320.png') });
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.getByTestId('matrix-agent-mention').first().click();
  await expect(page.getByTestId('matrix-agent-card-details')).toBeVisible();
  await closeCard.click();
  await page.getByTestId('matrix-send').click();
  await expect.poll(() => composerCommands.length).toBe(7);
  assert.deepEqual(composerCommands[6].groupAgentTargets.map(target => target.agentId).sort(), ['local-codex-test', 'researcher']);
  assert.deepEqual(composerCommands[6].displayMentions.map(mention => mention.kind), ['agent', 'agent', 'person']);
  await composer.fill('@研究');
  await page.getByTestId('matrix-mention-option').filter({ hasText: '研究助手' }).click();
  await page.getByTestId('matrix-send').click();
  await expect.poll(() => composerCommands.length).toBe(8);
  assert.equal(composerCommands[7].agentCard.name, '研究助手');
  assert.equal(composerCommands[7].groupAgentTargets, undefined);

  roomRepliesEnabled = true;
  await page.getByTestId('matrix-room-row').filter({ hasText: room.title }).click();
  const cancelQuote = page.getByTestId('matrix-cancel-reply');
  if (await cancelQuote.isVisible()) {
    const beforeCancel = await composer.inputValue();
    const box = await cancelQuote.boundingBox();
    assert.ok(box && box.width >= 44 && box.height >= 44);
    await cancelQuote.click();
    await expect(composer).toBeFocused();
    await expect(composer).toHaveValue(beforeCancel);
  }
  await composer.fill('@研究');
  await page.getByTestId('matrix-mention-option').filter({ hasText: '好友 Agent' }).click();
  await composer.press('End');
  await composer.pressSequentially('请检索一个地方');
  await expect(page.getByTestId('matrix-room-agent-question')).toContainText('请 研究助手 在此聊天回答');
  await page.getByTestId('matrix-send').click();
  await expect.poll(() => composerCommands.length).toBe(9);
  assert.equal(composerCommands[8].action, 'agent-ask-in-room');
  assert.equal(composerCommands[8].text, '请检索一个地方');
  assert.equal(composerCommands[8].message.body, '@研究助手 请检索一个地方');
  assert.equal(composerCommands[8].publicationId, publication.publicationId);
  const roomReply = page.getByTestId('matrix-message').filter({ hasText: '研究助手的原会话回复 9' });
  await roomReply.hover();
  await roomReply.getByTestId('matrix-reply').click();
  await expect(page.getByTestId('matrix-room-agent-question')).toContainText('继续问 研究助手');
  await composer.fill('问'.repeat(2001));
  await expect(page.getByTestId('matrix-send')).toBeDisabled();
  assert.equal(composerCommands.length, 9, 'An oversized follow-up must stay editable');
  await composer.fill('附近还有什么？');
  await page.getByTestId('matrix-send').click();
  await expect.poll(() => composerCommands.length).toBe(10);
  assert.equal(composerCommands[9].action, 'agent-ask-in-room');
  assert.equal(composerCommands[9].replyTo, '$agent-answer-9');
  assert.equal(composerCommands[9].publicationId, publication.publicationId);

  // Simulate a linked community, including a later switch to a different Friends identity.
  group.title = '来都来了';
  canInvite = false;
  await page.evaluate(() => window.refreshRoster());
  await page.evaluate(({ id, mxid }) => {
    const original = window.agentStudioPersonal.request;
    window.agentStudioPersonal.request = async input => input.path === '/api/friends' ? {
      status: 200, body: { enabled: true, relationships: [], origin: 'https://app.pilein.im', profile: { code: 'test', name: '小雨' },
        auth: { signedIn: true }, communityRoomId: id, communityUserId: window.fixtureOwner ?? mxid },
    } : original(input);
    window.dispatchEvent(new Event('focus'));
  }, { id: group.id, mxid: snapshot.account.mxid });
  await page.getByTestId('matrix-room-row').filter({ hasText: group.title }).click();
  await composer.fill('@反馈小助手');
  await page.getByTestId('matrix-mention-option').filter({ hasText: 'Pile In 反馈小助手' }).click();
  await composer.pressSequentially('怎么加好友？');
  await page.getByTestId('matrix-send').click();
  await expect.poll(() => composerCommands.length).toBe(11);
  assert.deepEqual(composerCommands[10].mentionMxids, [feedbackMxid]);
  assert.equal(composerCommands[10].action, 'send');
  await page.getByTestId('matrix-group-title').click();
  if (evidence) await page.screenshot({ path: resolve(evidence, 'community-info.png'), animations: 'disabled' });
  await expect(page.getByTestId('matrix-group-invite')).toHaveCount(0);
  await checkRosterScroll('community-scrolled.png');
  await page.getByTestId('matrix-group-examples').click();
  await expect(page.getByTestId('group-example-row')).toHaveCount(6);
  await expect(page.getByTestId('group-member-row')).toHaveCount(0);
  if (evidence) await page.screenshot({ path: resolve(evidence, 'group-examples.png'), animations: 'disabled' });
  await page.setViewportSize({ width: 360, height: 720 });
  await page.emulateMedia({ colorScheme: 'dark' });
  assert(await page.getByTestId('matrix-group-info').evaluate(node => node.scrollWidth <= node.clientWidth));
  await checkRosterScroll('examples-scrolled-narrow.png');
  await checkTargets('matrix-group-members', 'matrix-group-examples', 'matrix-group-leave');
  if (evidence) await page.screenshot({ path: resolve(evidence, 'group-examples-narrow.png'), animations: 'disabled' });
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.getByTestId('matrix-group-members').click();
  await expect(page.getByTestId('group-member-row')).toHaveCount(group.portraits.length);
  await page.getByTestId('matrix-group-leave').click();
  await page.getByTestId('matrix-group-leave').click();
  await expect(page.getByTestId('matrix-room-row').filter({ hasText: group.title })).toHaveCount(0);
  await expect(page.getByTestId('im-community')).toHaveCount(0);
  await expect(page.getByTestId('im-group-connection')).toHaveCount(0);
  await page.evaluate(() => { window.fixtureOwner = '@other:example.test'; window.dispatchEvent(new Event('focus')); });
  await expect(page.getByTestId('im-community')).toBeVisible();
  assert.deepEqual(verificationCommands, [], 'Browsing the roster and requesting conversation should not initiate manual verification');
  assert.deepEqual(errors, []);
  console.log('PASS Friend roster, Agent cards and calls, and selected mentions in encrypted private and group chat');
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
