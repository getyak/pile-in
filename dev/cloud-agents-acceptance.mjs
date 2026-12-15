import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { openFriendsService } from '../apps/personal/server/friends-service.mjs';

const evidence = process.env.AGENTROOM_EVIDENCE_DIR;
assert.ok(evidence, 'Set AGENTROOM_EVIDENCE_DIR to a managed isolated artifact');
const requireDesktop = createRequire(new URL('../apps/desktop/package.json', import.meta.url));
const { chromium, expect } = requireDesktop('@playwright/test');
await mkdir(evidence, { recursive: true, mode: 0o700 });
const dataDir = await mkdtemp(join(evidence, 'cloud-agents-'));
const codes = new Map();
let clock = Date.now();
let service, browser;
const secret = randomBytes(32).toString('hex');
const inputs = [];
try {
  service = await openFriendsService({
    dataDir, clock: () => clock, staticDir: resolve(process.env.AGENTROOM_FRIENDS_STATIC_DIR || 'apps/personal/dist'),
    cloudOptions: { fetch: async (url, request) => {
      assert.equal(request.headers.Authorization === 'Bearer ' + secret, true);
      if (url === 'https://api.openai.com/v1/models') return Response.json({ data: [{ id: 'gpt-test' }] });
      assert.equal(url, 'https://api.openai.com/v1/responses');
      const body = JSON.parse(request.body);
      assert.equal(body.store, false);
      assert.equal(body.model, 'gpt-test');
      inputs.push(body.input);
      return Response.json({ output: [{ type: 'message', content: [{ type: 'output_text', text: 'Plan ' + inputs.length }] }] });
    } },
    sendCode: async (email, code) => { codes.set(email, code); },
  });
  browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
  const call = async (context, action, fields, token) => {
    const response = await context.request.post(service.origin + '/api/friends', {
      headers: { Origin: service.origin, ...(token && { Authorization: 'Bearer ' + token }) },
      data: { action, ...fields },
    });
    assert.equal(response.status(), 200, action);
    return response.json();
  };
  async function login(tag, native = false) {
    const context = await browser.newContext({ locale: "zh-CN", viewport: { width: 390, height: 844 } });
    const email = tag + '@example.test';
    const device = native ? randomBytes(32).toString('base64url') : undefined;
    const { challengeId } = await call(context, 'auth-start', { email }, device);
    const signed = await call(context, 'auth-verify', { challengeId, code: codes.get(email), name: tag }, device);
    assert.equal(signed.auth.signedIn, true);
    return { context, email, code: signed.profile.code, token: signed.sessionToken };
  }
  const owner = await login('agent-owner');
  const viewer = await login('agent-recipient');
  const { relationship } = await call(owner.context, 'request', { actorCode: owner.code, code: viewer.code, version: 0 });
  await call(viewer.context, 'respond', { actorCode: viewer.code, code: owner.code, version: relationship.version, decision: 'accept' });
  const page = await owner.context.newPage();
  page.setDefaultTimeout(9000);
  const agentsURL = service.origin + '/app?view=agents';
  const item = id => page.getByTestId('cloud-' + id);
  await page.goto(agentsURL);
  await item('new').click();
  await item('key').fill(secret);
  await item('load').click();
  await item('name').fill('旅行规划师');
  await item('role').fill('Plan short trips');
  await page.screenshot({ path: join(evidence, 'create.png'), fullPage: true });
  await item('create').click();
  await item('message').fill('Owner only');
  await item('send').click();
  await expect(item('history')).toContainText('Plan 1', { timeout: 10000 });
  await item('share').click();
  await item('friend').selectOption(viewer.code);
  await page.screenshot({ path: join(evidence, 'share.png'), fullPage: true });
  await item('invite').click();
  await expect(item('grant')).toHaveCount(1);
  clock += 120000;
  const native = await login('agent-owner', true);
  const list = () => call(native.context, 'cloud-list', { actorCode: owner.code }, native.token);
  const state = await list();
  assert.equal(JSON.stringify(state).includes(secret), false);
  assert.equal(state.shares[0].expiresAt, clock - 120000 + 7 * 86400000);
  await item('renew').click();
  await expect.poll(async () => (await list()).shares[0].expiresAt).toBe(clock - 120000 + 14 * 86400000);
  await page.close();
  const peer = await viewer.context.newPage();
  peer.setDefaultTimeout(8000);
  await peer.setViewportSize({ width: 1280, height: 880 });
  const guest = id => peer.getByTestId(id);
  await peer.goto(agentsURL);
  await guest('received-agent-accept').click();
  if (new URL(peer.url()).pathname === '/app') {
    await guest('received-agent-open').or(guest('agent-share-message-input')).or(guest('agent-share-start')).first().waitFor();
    if (await guest('received-agent-open').isVisible()) await guest('received-agent-open').click();
  }
  await guest('agent-share-message-input').or(guest('agent-share-start')).first().waitFor();
  if (await guest('agent-share-start').isVisible()) await guest('agent-share-start').click();
  const ask = async text => {
    const input = guest('agent-share-message-input');
    await input.fill(text);
    await input.press('Enter');
  };
  await ask('A weekend in Singapore');
  await expect(guest('agent-share-timeline')).toContainText('Plan 2', { timeout: 12000 });
  assert.equal(inputs[1].length, 1);
  await peer.reload();
  await ask('And on Sunday?');
  await expect(guest('agent-share-timeline')).toContainText('Plan 3', { timeout: 12000 });
  assert.equal(inputs[2].length, 3);
  await peer.screenshot({ path: join(evidence, 'friend.png') });
  const other = await native.context.request.post(service.origin + '/api/friends', {
    headers: { Origin: service.origin, Authorization: 'Bearer ' + native.token },
    data: { action: 'cloud-list', actorCode: viewer.code },
  });
  assert.notEqual(other.status(), 200);
  clock += 14 * 86400000;
  await peer.goto(agentsURL);
  await guest('cloud-request-renewal').click();
  await expect(guest('cloud-request-renewal')).toBeDisabled();
  await expect.poll(async () => (await list()).shares[0].requested).toBe(true);
  const manage = await owner.context.newPage();
  await manage.goto(agentsURL);
  await manage.getByTestId('cloud-contact').click();
  await expect(manage.getByTestId('cloud-history')).not.toContainText('Plan 2');
  await manage.getByTestId('cloud-share').click();
  await manage.getByTestId('cloud-renew').click();
  await expect.poll(async () => (await list()).shares[0].requested).toBe(false);
  await peer.reload();
  await guest('received-agent-open').click();
  await expect(guest('agent-share-timeline')).toContainText('Plan 3');
  await manage.getByTestId('cloud-revoke').click();
  await expect(manage.getByTestId('cloud-grant')).toHaveCount(0);
  await peer.reload();
  await expect(guest('agent-share-error')).toBeVisible();
  assert.equal(inputs.length, 3);
  console.log('Cloud creation, owner chat, native listing, renewal, independent friend chat, reload, history isolation and revocation passed');
} finally {
  await browser?.close();
  await service?.close();
  await rm(dataDir, { recursive: true, force: true });
}
