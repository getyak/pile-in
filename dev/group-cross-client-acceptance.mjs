import assert from 'node:assert/strict';
import { mkdtemp, rm, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openFriendsService } from '../apps/personal/server/friends-service.mjs';
import { launchDesktopTest } from './desktop-test-env.mjs';
import { seedLegacyAgentContacts } from './legacy-agent-fixture.mjs';

const require = createRequire(new URL('../apps/desktop/package.json', import.meta.url));
const { expect, _electron, chromium } = require('@playwright/test');
const root = await mkdtemp(join(tmpdir(), 'pile-in-friends-group-'));
const output = process.env.AGENTROOM_EVIDENCE_DIR;
if (output) await mkdir(output, { recursive: true });
const codes = new Map();
let service, app, browser;
try {
  service = await openFriendsService({ dataDir: join(root, 'friends'),
    staticDir: resolve(process.env.AGENTROOM_FRIENDS_STATIC_DIR || 'apps/personal/dist'),
    sendCode: async (email, value) => { codes.set(email, value); } });
  browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' && { channel: 'chrome' }) });
  const web = await browser.newPage({ viewport: { width: 1270, height: 850 } });
  const request = async (action, fields = {}) => {
    const response = await web.request.post(service.origin + '/api/friends', { headers: { Origin: service.origin }, data: { action, ...fields } });
    assert.equal(response.status(), 200, action);
    return response.json();
  };
  const webEmail = 'web@example.test';
  const login = await request('auth-start', { email: webEmail });
  const { profile: peer } = await request('auth-verify', { challengeId: login.challengeId, code: codes.get(webEmail), name: 'Morgan' });
  const profile = join(root, 'profile');
  seedLegacyAgentContacts(join(profile, 'personal'));
  const packaged = process.env.AGENTSTUDIO_PACKAGED_APP;
  const env = { ...process.env, AGENTSTUDIO_USER_DATA_DIR: profile, AGENTSTUDIO_MOCK_KEYCHAIN: '1',
    AGENTROOM_FRIENDS_URL: service.origin, AGENTSTUDIO_WORKSPACE: 'personal', TMPDIR: root };
  for (const agent of ['CODEX', 'CLAUDE', 'PI', 'GEMINI', 'OPENCODE']) env['AGENTSTUDIO_' + agent + '_BIN'] = join(root, 'missing-' + agent);
  app = await launchDesktopTest(_electron, {
    args: packaged ? [] : [resolve('apps/desktop')],
    executablePath: packaged ? join(packaged, 'Contents/MacOS/AgentRoom') : require('electron'), env,
  });
  const mac = await app.firstWindow();
  const m = id => mac.getByTestId(id), w = id => web.getByTestId(id);
  await expect(m('im-app')).toBeVisible({ timeout: 20000 });
  const api = async (action, fields = {}) => {
    const result = await mac.evaluate(body => window.agentStudioPersonal.request({ path: '/api/friends', method: 'POST', body }), { action, ...fields });
    assert.equal(result.status, 200, action);
    return result.body;
  };
  const email = 'mac@example.test';
  const { challengeId } = await api('auth-start', { email });
  const { profile: owner } = await api('auth-verify', { challengeId, code: codes.get(email), name: 'Alex' });
  const { relationship } = await request('request', { code: owner.code, version: 0 });
  await api('respond', { code: peer.code, version: relationship.version, decision: 'accept' });
  const roster = async (page, name, file) => {
    const ui = id => page.getByTestId(id);
    for (const id of ['friends-group-title', 'friends-group-roster-toggle']) {
      await ui(id).click();
      await expect(ui('friends-group-members')).toBeVisible();
      await expect(ui('group-member-row')).toHaveCount(2, { timeout: 15000 });
      await expect(ui('friends-group-members')).toContainText(name);
      await expect(ui('friends-group-leave')).toBeInViewport({ ratio: 1 });
      if (output && id === 'friends-group-roster-toggle') await page.screenshot({ path: join(output, file + '.png') });
      await page.keyboard.press('Escape');
      await expect(ui('group-member-row').first()).toBeHidden();
    }
  };
  const send = async (page, text) => {
    await page.getByTestId('friends-group-input').fill(text);
    await page.getByTestId('friends-group-send').click();
    await expect(page.getByTestId('friends-group-message').last()).toContainText(text, { timeout: 15000 });
  };
  await web.goto(service.origin + '/app');
  await w('web-nav-contacts').click();
  await w('friends-group-new').click();
  await w('friends-group-title').fill('Web weekend');
  await w('friends-group-pick-' + owner.code).check();
  await w('friends-group-create').click();
  await expect(w('friends-group-title')).toContainText('Web weekend');
  const current = async title => {
    const response = await web.request.get(service.origin + '/api/friends');
    const state = await response.json();
    return state.rooms.find(room => room.title === title)?.id;
  };
  const webId = await current('Web weekend');
  assert.ok(webId);
  await api('group-answer', { groupId: webId, decision: 'join' });
  await send(web, 'Hello from Web');
  await expect(w('friends-group-title').getByTestId('im-group-member-avatar')).toHaveAttribute('data-member-id', owner.code);
  await roster(web, owner.name, 'web-members');
  await mac.reload();
  await m('im-friends-group-' + webId).click();
  await expect(m('friends-group-message').last()).toContainText('Hello from Web');
  await send(mac, 'Mac received Web');
  await expect(w('friends-group-message').last()).toContainText('Mac received Web', { timeout: 20000 });
  console.log('PASS Web creation, invite, delivery, members and ellipsis, Mac receipt and reply');
  await mac.reload();
  await m('im-new').click();
  await m('im-new-group').click();
  await m('im-group-filter-human').click();
  await m('im-member-friend-' + peer.code).check();
  await m('im-group-name').fill('Mac weekend');
  await m('im-group-save').click();
  await expect(m('friends-group-title')).toContainText('Mac weekend', { timeout: 12000 });
  await expect(m('im-friends-group-pane')).toBeVisible();
  const macId = await current('Mac weekend');
  assert.ok(macId && macId !== webId);
  await request('group-answer', { groupId: macId, decision: 'join' });
  await send(mac, 'Hello from Mac');
  for (const surface of [m('friends-group-title'), m('im-friends-group-' + macId)]) {
    await expect(surface.getByTestId('im-group-member-avatar')).toHaveAttribute('data-member-id', peer.code);
  }
  await roster(mac, peer.name, 'mac-members');
  await m('friends-group-back').click();
  await expect(m('im-friends-group-pane')).toHaveCount(0);
  await m('im-friends-group-' + macId).click();
  await expect(m('friends-group-message').last()).toContainText('Hello from Mac');
  await web.goto(service.origin + '/app?group=' + macId);
  await expect(w('friends-group-message').last()).toContainText('Hello from Mac');
  await send(web, 'Web received Mac');
  await expect(m('friends-group-message').last()).toContainText('Web received Mac', { timeout: 20000 });
  await web.reload();
  await expect(w('friends-group-message')).toHaveCount(2);
  console.log('PASS Mac creation, invite, delivery, members and ellipsis, Web receipt, reply and reload');

  const leaving = Promise.withResolvers();
  const release = Promise.withResolvers();
  await web.route(service.origin + '/api/friends', async route => {
    const req = route.request();
    if (req.method() === 'POST' && req.postDataJSON()?.decision === 'leave') {
      leaving.resolve();
      await release.promise;
    }
    await route.continue();
  });
  await w('friends-group-roster-toggle').click();
  await w('friends-group-leave').click();
  const receipt = web.waitForResponse(response => response.url() === service.origin + '/api/friends' &&
    response.request().method() === 'POST' && response.request().postDataJSON()?.decision === 'leave');
  await w('friends-group-leave-confirm').click();
  await Promise.race([leaving.promise, receipt]);
  await w('web-group-conversation').filter({ hasText: 'Web weekend' }).click();
  await expect(w('friends-group-title')).toContainText('Web weekend');
  release.resolve();
  assert.equal((await receipt).status(), 200);
  await expect(w('web-group-conversation')).toHaveCount(1);
  await expect(w('friends-group-title')).toContainText('Web weekend');
  console.log('PASS a delayed leave receipt keeps the next conversation open');
} finally {
  await app?.close();
  await browser?.close();
  await service?.close();
  await rm(root, { force: true, recursive: true });
}
