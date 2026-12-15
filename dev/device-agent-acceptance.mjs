import { syntheticLocalProbe } from './fixtures/local-reply.mjs';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { openFriendsService } from '../apps/personal/server/friends-service.mjs';
import { createPersonalServer } from '../apps/personal/server/index.mjs';
import { digest } from '../apps/personal/server/store.mjs';

const evidence = process.env.AGENTROOM_EVIDENCE_DIR;
assert.ok(evidence, 'Set AGENTROOM_EVIDENCE_DIR to an isolated evidence directory');
const requireDesktop = createRequire(new URL('../apps/desktop/package.json', import.meta.url));
const { chromium, expect } = requireDesktop('@playwright/test');
const check = expect.configure({ timeout: 60_000 });
await mkdir(evidence, { recursive: true, mode: 0o700 });
const directory = await mkdtemp(join(evidence, 'device-agent-'));
const codes = new Map();
let clock = Date.now(), calls = 0;
let friends, source, browser;

async function successful(response, label) {
  assert.equal(response.status(), 200, label);
  return response.json();
}

try {
  friends = await openFriendsService({ dataDir: join(directory, 'friends'), clock: () => clock,
    staticDir: resolve(process.env.AGENTROOM_FRIENDS_STATIC_DIR || 'apps/personal/dist'),
    sendCode: (email, code) => { codes.set(email, code); } });
  const endpoint = friends.origin + '/api/friends';
  const ownerEmail = 'device-owner@example.test';
  const sourceName = '验收 Mac';
  const sourceId = randomUUID();
  const agentId = 'agent_pi';
  const otherAgentId = 'agent_codex';
  const ownerToken = randomBytes(32).toString('base64url');
  async function bootstrap(action, input) {
    const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json',
      Origin: friends.origin, Authorization: 'Bearer ' + ownerToken }, body: JSON.stringify({ action, ...input }) });
    assert.equal(response.status, 200, action);
    return response.json();
  }
  const enrollment = await bootstrap('auth-start', { email: ownerEmail });
  const enrolled = await bootstrap('auth-verify', { challengeId: enrollment.challengeId, code: codes.get(ownerEmail) });
  const actorCode = enrolled.profile.code;
  clock += 61_000;
  source = await createPersonalServer({ dataDir: join(directory, 'source'), port: 0, friendsOrigin: friends.origin,
    executeLocalProbe: syntheticLocalProbe, discoverLocalAgents: async () => ({ agents: ['pi', 'codex'].map(id => ({ id, name: id === 'pi' ? 'Pi' : 'Codex', installed: true,
      auth: { status: 'configured' }, execution: { supported: true } })) }),
    executeLocalAgent: async () => { calls++; return { markdown: 'Isolated Agent reply' }; },
    mobileCompanion: { port: 0, publicOrigin: 'https://local-room-source.example.test', sourceId, ownerCode: actorCode,
      pairingCodeHash: digest(randomBytes(32).toString('base64url')), sourceName, agentIds: [agentId, otherAgentId],
      allowWebChats: true } });
  const local = await source.listen();
  async function mac(path, fields) {
    const response = await fetch(`http://127.0.0.1:${local.port}/api${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(fields) });
    assert.ok(response.ok, `${path} returned ${response.status}`);
    return response.json();
  }
  const macChallenge = await mac('/friends', { action: 'auth-start', email: ownerEmail });
  await mac('/friends', { action: 'auth-verify', challengeId: macChallenge.challengeId, code: codes.get(ownerEmail) });
  await mac('/contacts/local', { agentIds: ['pi', 'codex'], clientId: randomUUID() });

  clock += 61_000;

  browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
  async function signedBrowser(email) {
    const context = await browser.newContext({ viewport: { width: 430, height: 780 } });
    const post = (action, input) => context.request.post(endpoint, { headers: { Origin: friends.origin }, data: { action, ...input } });
    const { challengeId } = await successful(await post('auth-start', { email }), 'Start browser sign-in');
    const { auth, profile } = await successful(await post('auth-verify', { challengeId, code: codes.get(email) }), 'Verify browser sign-in');
    assert.equal(auth.signedIn, true);
    return { context, post, code: profile.code };
  }
  const owner = await signedBrowser(ownerEmail);
  assert.equal(owner.code, actorCode);
  await check.poll(async () => {
    const catalog = await successful(await owner.post('owned-agent-sources', { actorCode }), 'Read owned source');
    return catalog.sources.find(item => item.id === sourceId)?.webChat?.online;
  }, { timeout: 14_000 }).toBe(true);
  const page = await owner.context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));

  const { devicePeers } = await (await owner.context.request.get(endpoint)).json();
  const macSession = devicePeers.find(d => d.sourceIds.includes(sourceId));
  assert.ok(macSession);
  await page.goto(friends.origin + '/app');
  await page.getByTestId('my-devices').click({ timeout: 12_000 });
  await page.getByTestId('my-device-' + macSession.code).click();
  await page.getByTestId('friends-message-input').fill('Draft for Agent');
  await page.getByTestId('device-agents').click();
  await page.getByTestId('device-agent-' + sourceId + '-' + agentId).click({ timeout: 16_000 });
  await page.getByTestId('device-insert-draft').click({ timeout: 25_000 });
  await check(page.getByTestId('web-owned-chat-input')).toHaveValue('Draft for Agent');
  assert.equal(calls, 0);
  await page.getByTestId('web-owned-chat-send').click();
  await check(page.getByTestId('web-owned-workspace-chat')).toContainText('Isolated Agent reply');
  assert.equal(calls, 1);
  assert.deepEqual(errors, []);
  console.log('PASS Agent draft handoff, user send and remote reply');
} finally {
  try { await browser?.close(); }
  finally {
    try { await source?.close(); }
    finally {
      try { await friends?.close(); }
      finally { await rm(directory, { recursive: true, force: true }); }
    }
  }
}
