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

const room = { id: '!friend:example.test', title: 'Neo', kind: 'contact', membership: 'join', accepted: true, encrypted: true,
  peerMxid: '@neo:example.test', peerMembership: 'join', updatedAt: Date.now() };
const snapshot = { state: 'ready', account: { mxid: '@owner:example.test', deviceId: 'SYNTHETIC', homeserver: 'https://example.test' }, rooms: [room] };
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
  const errors = [], calls = [], shareCommands = [], verificationCommands = [];
  page.on('pageerror', error => errors.push(error.message));
  const peerMessage = { sender: room.peerMxid, senderName: room.title, sentAt: Date.now() };
  const agentCard = { name: publication.name, description: '整理项目资料，归纳文档要点。',
    details: { origin: 'local', model: 'gpt-6-sol', provider: 'openai', portrait: { brand: 'codex' } } };
  const messages = [
    { ...peerMessage, id: '$legacy', text: `分享了 Agent 名片 · ${agentCard.name}`, agentCard },
    { ...peerMessage, id: '$published', sentAt: Date.now() + 1, text: `分享了 Agent 名片 · ${agentCard.name}`,
      agentCard: { ...agentCard, publicationId: publication.publicationId } },
  ];
  let profiles;
  let publicationAvailable = true;
  const accessReads = [];
  let outgoing = [];
  let showAllFriendProfiles = true;
  await page.exposeFunction('fixtureMatrix', command => {
    if (command.action === 'agent-view' && command.expectedAccount) accessReads.push(command);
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
    return { ...snapshot, messages: command.action === 'timeline' ? messages : [], ...(['agent-view', 'agent-share', 'agent-call'].includes(command.action) &&
      { agents: { ...roster, cards: profiles?.length && publicationAvailable ? roster.cards : [], friendAgentProfiles: profiles, outgoing, showAllFriendProfiles } }) };
  });
  await page.addInitScript(() => {
    const listeners = new Set();
    window.refreshRoster = () => listeners.forEach(listener => listener());
    window.agentStudioPersonal = {
      platform: 'darwin',
      version: 'fixture',
      matrix: command => window.fixtureMatrix(command),
      request: async ({ path }) => ({ status: 200, body: path === '/api/bootstrap?discover=0'
        ? { threads: [], connections: [], memories: [], settings: { defaultMode: 'local' }, workspace: { onboardingCompleted: true } }
        : path === '/api/contacts' ? { contacts: [] } : path === '/api/approvals' ? { approvals: [] }
          : path === '/api/contact-labels' ? { revision: 0, labels: [], assignments: {} } : { enabled: false, relationships: [] } }),
      onCommand: () => () => {},
      onChanged: () => () => {},
      onMatrixChanged: listener => { listeners.add(listener); return () => listeners.delete(listener); },
    };
  });
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  await page.getByTestId('im-nav-contacts').click();
  await page.getByTestId('matrix-contact-row').click();
  const card = page.getByTestId('matrix-contact-card');
  const received = card.getByTestId('matrix-contact-agents-received');
  const shared = card.getByTestId('matrix-contact-agents-shared');
  const rows = received.getByTestId('federated-agent-card');
  await expect(received).toContainText('对方共享给我');
  await expect(shared).toContainText('我共享给对方');
  await expect(shared.getByTestId('matrix-contact-shared-agent')).toHaveText(['我的资料管理员', '我的行程助手']);
  await expect(shared.getByTestId('federated-agent-call-open')).toHaveCount(0);
  const account = card.getByTestId('matrix-contact-account-toggle');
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
  await page.getByTestId('matrix-contact-agents-open').click();
  const details = page.getByTestId('matrix-chat-details-panel');
  await expect(details.getByTestId('federated-agent-card')).toHaveCount(4);
  await expect(details.getByTestId('matrix-agent-panel-open')).toHaveCount(0);
  await expect(details.getByTestId('matrix-verify-open')).toBeVisible();
  await details.getByTestId('matrix-agent-friend-sharing-open').click();
  await details.getByTestId('matrix-agent-share-edit').click();
  await expect(details.getByTestId('matrix-agent-show-all-profiles')).toBeChecked();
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

  await legacyMessage.getByTestId('matrix-agent-card').click();
  await expect(sharedDetails.getByTestId('matrix-agent-card-source')).toHaveText('由 Neo 分享');
  await expect(access).toContainText('当前仅分享了资料');
  await expect(openCard).toHaveCount(0);
  assert.equal(accessReads.length, 0, 'A legacy name cannot select a matching live publication');
  await sharedDetails.getByTestId('matrix-agent-card-ask').click();
  await expect(composer).toBeFocused();
  await expect(composer).toHaveValue('可以分享一下怎么和「研究助手」对话吗？');
  await expect(page.getByTestId('matrix-composer-quote')).toBeVisible();
  await expect(page.getByTestId('matrix-message')).toHaveCount(2);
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
  await page.getByTestId('matrix-agent-call-purpose').fill('请核对这份资料。');
  await page.getByTestId('matrix-agent-call-submit').click();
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
  assert.deepEqual(verificationCommands, [], 'Browsing the roster and requesting conversation should not initiate manual verification');
  assert.deepEqual(errors, []);
  console.log('PASS Accepted friend roster and pending approval from Contacts and chat without manual Matrix verification');
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
