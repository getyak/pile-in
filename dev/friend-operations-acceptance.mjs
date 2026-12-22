import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createPersonalServer } from '../apps/personal/server/index.mjs';

const { chromium, expect } = createRequire(new URL('../apps/desktop/package.json', import.meta.url))('@playwright/test');
const dataDir = await mkdtemp(join(tmpdir(), 'pile-friend-ops-'));
const peer = '@alex:example.test';
let edge, serial = 0, browser, operationId;
const errors = [];
const app = await createPersonalServer({ dataDir, port: 0, staticDir: resolve('apps/personal/dist'), codexCommand: process.execPath,
  discoverLocalAgents: async () => ({ agents: [{ id: 'codex', name: 'Codex', installed: true, auth: { status: 'configured' }, execution: { supported: true } }] }),
  executeLocalAgent: async ({ toolSession }) => {
    const call = async (name, args) => {
      const response = await fetch(toolSession.endpoint, { method: 'POST',
        headers: { authorization: 'Bearer ' + toolSession.token, 'content-type': 'application/json' },
        body: JSON.stringify({ name, arguments: args, callId: 'friend-ops-' + ++serial }) });
      assert.equal(response.status, 200);
      return (await response.json()).result;
    };
    const person = { reference: peer };
    if (!edge) await call('request_friend', person);
    else {
      const { agents } = await call('list_friend_agents', person);
      const op = await call('delegate_to_agent', { ...person, agentRef: agents[0].agentRef, question: '京都和大阪，哪座城市更适合远程办公？' });
      operationId = op.operationId;
    }
    return { markdown: '请确认下方的申请。', identity: { id: 'codex', synthetic: true } };
  },
});
try {
  await app.listen();
  const origin = 'http://127.0.0.1:' + app.address().port;
  app.friendOperations.bindMatrix({ identity: () => ({ ownerMxid: '@me:example.test', sourceDeviceId: 'TEST', sourceGeneration: 'owner' }), lookup: () => edge });
  const api = async (path, body) => {
    const response = await fetch(origin + '/api' + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ clientId: 'browser-friend-ops-' + ++serial, ...body }) } : {});
    assert.ok(response.ok, path);
    return response.json();
  };
  await api('/contacts');
  await api('/workspace/onboarding', { action: 'complete', name: 'Test' });
  const actor = await api('/contacts', { kind: 'agent', name: '旅行规划师', handle: 'trip_planner', binding: { type: 'local', localAgentId: 'codex' } });
  const chat = await api('/chats', { kind: 'direct', memberIds: [actor.id] });
  browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
  const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1180, height: 820 } });
  page.setDefaultTimeout(10000);
  page.on('pageerror', e => errors.push(e.message));
  const invitations = [];
  await page.exposeFunction('syntheticMatrix', command => {
    if (command.action === 'friend-request') invitations.push(command.mxid);
    return { state: 'signed-out', rooms: [], connected: false };
  });
  await page.addInitScript(() => {
    window.agentStudioPersonal = {
      platform: 'darwin', version: 'fixture', matrix: command => window.syntheticMatrix(command),
      request: async ({ path, method, body }) => {
        const response = await fetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        return { status: response.status, body: await response.json() };
      },
      onChanged: () => () => {}, onCommand: () => () => {}, onMatrixChanged: () => () => {},
    };
  });
  const id = name => page.getByTestId(name);
  const send = async text => {
    await id('im-message-input').fill(text);
    await id('im-send').click();
    await expect.poll(() => app.store.require('thread', chat.id).runs.filter(run => run.status === 'completed').length).toBe(edge ? 2 : 1);
    await page.reload();
    await expect(id('friend-operation-approve')).toBeVisible();
  };
  await page.goto(origin + '/?thread=' + chat.id);
  await send('帮我加 ' + peer + '，通过后看看他分享的 Agent');
  await id('friend-operation-approve').click();
  await expect.poll(() => invitations.length).toBe(1);
  await expect(id('friend-operation-approve')).toHaveCount(0);
  edge = { key: 'test-channel', scope: { roomId: '!room:example.test' }, names: ['Researcher', 'Writer'],
    cards: [{ name: 'Researcher', availability: 'ready', publicationId: 'research', publicationVersion: 1, targetKey: 'key', delegation: true }],
    outgoing: () => null };
  await page.reload();
  await expect(id('friend-operation-open')).toHaveCount(1);
  await send('让 Researcher 帮我比较京都和大阪的远程办公条件');
  if (process.env.AGENTROOM_EVIDENCE_DIR) await page.screenshot({ path: join(process.env.AGENTROOM_EVIDENCE_DIR, 'approve.png') });
  await id('friend-operation-approve').click();
  await expect.poll(() => app.friendOperations.deliveries((_scope, input) => input).length).toBe(1);
  edge.outgoing = id => id === operationId && { receipt: { state: 'succeeded', result: '大阪的共享办公空间选择更多。' } };
  await page.reload();
  await expect(id('friend-operation-answer')).toContainText('大阪');
  await id('friend-operation-draft').click();
  await expect(id('im-message-input')).toHaveValue(/大阪/);
  assert.deepEqual(invitations, [peer]);
  assert.deepEqual(errors, []);
  console.log('Verified friend request, resumed directory, delegated review and explicit answer handoff.');
} catch (error) {
  console.error(errors);
  throw error;
} finally {
  await browser?.close();
  await app.close();
  await rm(dataDir, { recursive: true, force: true });
}
