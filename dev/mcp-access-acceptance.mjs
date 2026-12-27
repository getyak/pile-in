// Synthetic account only: exercises actual Nango session assembly and scoped UI.
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createPersonalServer } from '../apps/personal/server/index.mjs';

const require = createRequire(new URL('../apps/desktop/package.json', import.meta.url));
const { chromium } = createRequire(require.resolve('@playwright/test'))('playwright');
const { expect } = require('@playwright/test');
const root = resolve(process.env.AGENTROOM_MCP_EVIDENCE_DIR || 'output/playwright/mcp-access');
await mkdir(root, { recursive: true }); const output = await mkdtemp(join(root, 'browser-'));
const syntheticKey = 'synthetic-nango-browser-admin', sessionToken = 'synthetic-nango-session-token';
let sessions = 0, toolCalls = 0, refuseRevocation = false; const creations = [], revocations = [];
const provider = http.createServer(async (request, response) => {
  let raw = ''; for await (const chunk of request) raw += chunk;
  const send = body => { response.setHeader('content-type', 'application/json'); response.end(JSON.stringify(body)); };
  if (request.url === '/sessions') {
    assert.equal(request.headers.authorization, `Bearer ${syntheticKey}`);
    creations.push(JSON.parse(raw)); const id = `session-${++sessions}`;
    return send({ data: { session_id: id, session_token: `${sessionToken}-${sessions}`, mcp_url: `http://127.0.0.1:${provider.address().port}/session/${id}/mcp`, expires_at: new Date(Date.now() + 3600_000).toISOString() } });
  }
  if (request.method === 'DELETE') { revocations.push(request.url); if (refuseRevocation) response.statusCode = 503; return send({ data: {} }); }
  const rpc = JSON.parse(raw);
  if (rpc.method === 'notifications/initialized') return response.writeHead(202).end();
  let result;
  if (rpc.method === 'initialize') result = { protocolVersion: '2025-11-25', capabilities: { tools: {} } };
  else if (rpc.method === 'tools/list') result = { tools: [{ name: 'read_trip', description: 'Synthetic trip read', inputSchema: { type: 'object' } }] };
  else { toolCalls++; return response.writeHead(400).end(); }
  send({ jsonrpc: '2.0', id: rpc.id, result });
});
await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
const app = await createPersonalServer({ dataDir: join(output, 'data'), port: 0, staticDir: resolve(process.env.AGENTROOM_PERSONAL_STATIC_DIR || 'apps/personal/dist'),
  discoverLocalAgents: async () => ({ agents: ['codex', 'claude'].map(id => ({ id, name: id, installed: true, auth: { status: 'configured' }, execution: { supported: true } })) }) });
let browser; const checks = [], errors = [];
const check = name => { checks.push(name); console.log(`PASS ${name}`); };
try {
  await app.listen(); const origin = `http://127.0.0.1:${app.address().port}`;
  let serial = 0;
  const api = async (path, body) => {
    const response = await fetch(`${origin}/api${path}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...body, clientId: `mcp-browser-${++serial}` }) } : {});
    const value = await response.json(); assert.equal(response.ok, true, JSON.stringify(value)); return value;
  };
  await api('/contacts');
  const planner = await api('/contacts', { kind: 'agent', name: '旅行规划师', handle: 'trip_planner', binding: { type: 'local', localAgentId: 'codex' } });
  const editor = await api('/contacts', { kind: 'agent', name: '旅行编辑', handle: 'trip_editor', binding: { type: 'local', localAgentId: 'claude' } });
  const otherPlanner = await api('/contacts', { kind: 'agent', name: '另一群伙伴', handle: 'other_planner', binding: { type: 'local', localAgentId: 'codex' } });
  const chat = await api('/chats', { kind: 'group', title: '合成旅行群', memberIds: [planner.id, editor.id] });
  const other = await api('/chats', { kind: 'group', title: '合成创作群', memberIds: [planner.id, otherPlanner.id] });
  await api('/workspace/onboarding', { action: 'complete', name: 'Synthetic MCP QA' });
  browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
  const page = await browser.newPage({ viewport: { width: 1100, height: 820 } });
  async function checkTargets(...controls) {
    for (const control of controls) {
      const { width, height } = await control.evaluate(node => (node.labels?.[0] || node).getBoundingClientRect().toJSON());
      assert.ok(width >= 44 && height >= 44, `${control} has a ${width} × ${height} target`);
    }
  }
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin);
  const preferences = async () => { await page.getByTestId('im-settings').click(); await page.getByTestId('personal-tab-connections').click(); };
  await preferences();
  await page.getByTestId('personal-nango-toggle').click();
  await page.getByTestId('personal-nango-base-url').fill(`http://127.0.0.1:${provider.address().port}`);
  await page.getByTestId('personal-nango-api-key').fill(syntheticKey);
  await page.getByTestId('personal-nango-integration-id').fill('trip');
  await page.getByTestId('personal-nango-connection-id').fill('synthetic-owned-trip');
  await page.getByTestId('personal-nango-save').click();
  await expect(page.getByTestId('personal-nango-notice')).toContainText('Nango 已连接');
  const connection = (await api('/connections')).connections.find(item => item.nango);
  assert.ok(connection?.nango.expiresAt); assert.equal(sessions, 1); assert.equal(toolCalls, 0);
  assert.deepEqual(creations[0].tenant.connections.pinned, [{ integration_id: 'trip', connection_id: 'synthetic-owned-trip' }]);
  assert.equal(creations[0].meta_tools.nango_proxy, false);
  assert.equal(creations[0].meta_tools.nango_create_connection, false);
  assert.ok(!JSON.stringify(await api('/bootstrap')).includes(syntheticKey));
  assert.ok(!JSON.stringify(await api('/connections')).includes(sessionToken));
  assert.ok(!(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).includes(syntheticKey));
  check('Nango form creates one pinned session and retains all secrets in the vault');
  const prefix = `personal-mcp-access-${connection.id}`;
  await page.getByTestId(`${prefix}-toggle`).click();
  await expect(page.getByTestId(`${prefix}-enabled`)).not.toBeChecked();
  await checkTargets(page.getByTestId(`${prefix}-enabled`), page.getByTestId(`${prefix}-contact-${planner.id}`));
  await page.getByTestId(`${prefix}-enabled`).check();
  await page.getByTestId(`${prefix}-contact-${planner.id}`).check();
  await page.getByTestId(`${prefix}-contact-${otherPlanner.id}`).check();
  await page.getByTestId(`${prefix}-thread-${chat.id}`).check();
  await page.getByTestId(`${prefix}-thread-${other.id}`).check();
  await page.getByTestId(`${prefix}-save`).click();
  await expect(page.getByTestId(`${prefix}-notice`)).toContainText('范围已保存');
  await page.reload(); await preferences(); await page.getByTestId(`${prefix}-toggle`).click();
  await expect(page.getByTestId(`${prefix}-enabled`)).toBeChecked();
  await expect(page.getByTestId(`${prefix}-contact-${planner.id}`)).toBeChecked();
  check('scope starts disabled and saves agent/chat selections across reload');

  const current = (await api('/mcp/access')).connections.find(item => item.id === connection.id).access;
  await api(`/mcp/access/${connection.id}`, { ...current, enabled: false, id: undefined, updatedAt: undefined });
  await page.getByTestId('personal-mcp-access-refresh').click();
  await expect(page.getByTestId(`${prefix}-enabled`)).not.toBeChecked();
  await page.getByTestId(`${prefix}-enabled`).check();
  const newer = (await api('/mcp/access')).connections.find(item => item.id === connection.id).access;
  await api(`/mcp/access/${connection.id}`, { ...newer, enabled: false, id: undefined, updatedAt: undefined });
  await expect(page.getByTestId(`${prefix}-version-changed`)).toBeVisible();
  await expect(page.getByTestId(`${prefix}-enabled`)).toBeChecked();
  await page.getByTestId(`${prefix}-reload`).click();
  await expect(page.getByTestId(`${prefix}-enabled`)).not.toBeChecked();
  check('clean refresh follows latest settings and version conflict preserves the unsaved draft');

  await page.getByTestId(`personal-nango-renew-${connection.id}`).click();
  await expect.poll(() => sessions).toBe(2);
  await expect.poll(async () => (await api('/connections')).connections.find(item => item.id === connection.id).url).toContain('/session/session-2/mcp');
  // The local connection commits before the remote revocation request arrives.
  await expect.poll(() => revocations).toContain('/sessions/session-1');
  check('explicit renewal keeps the local connection and revokes the old Nango session');
  refuseRevocation = true;
  await page.getByTestId(`personal-nango-renew-${connection.id}`).click();
  await expect(page.getByTestId(`personal-nango-renew-receipt-${connection.id}`)).toContainText('远端撤销尚未确认');
  await page.getByTestId('personal-integrations-refresh').click();
  await expect(page.getByTestId(`personal-nango-renew-receipt-${connection.id}`)).toContainText('远端撤销尚未确认');
  check('uncertain remote revocation remains visible after successful renewal and list refresh');
  await page.getByTestId('personal-modal-close').click();
  await page.getByTestId(`im-chat-${chat.id}`).click();
  await page.getByTestId('im-group-more').click();
  await page.getByTestId('im-results').click();
  await expect(page.getByTestId('personal-chat-mcp-access')).toBeVisible();
  await page.getByTestId(`${prefix}-toggle`).click();
  await page.getByTestId(`${prefix}-enabled`).check();
  await page.getByTestId(`${prefix}-contact-${planner.id}`).uncheck();
  await page.getByTestId(`${prefix}-contact-${editor.id}`).check();
  await page.getByTestId(`${prefix}-save`).click();
  await expect(page.getByTestId(`${prefix}-notice`)).toContainText('范围已保存');
  const scoped = (await api('/mcp/access')).connections.find(item => item.id === connection.id).access;
  assert.deepEqual(scoped.contactIds, [planner.id, otherPlanner.id]);
  assert.deepEqual(scoped.threadContactIds[chat.id], [editor.id]);
  assert.ok(scoped.threadIds.includes(other.id));
  check('chat-specific agent override preserves other conversations and default agents');
  await page.screenshot({ path: join(output, 'desktop.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByTestId(`${prefix}-save`)).toBeVisible();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await page.screenshot({ path: join(output, 'narrow.png') });
  await page.setViewportSize({ width: 1100, height: 820 });
  await page.getByTestId('personal-modal-close').click();
  await api(`/mcp/access/${connection.id}`, { ...scoped, id: undefined, updatedAt: undefined,
    toolNames: ['read_trip'], federatedContactIds: [planner.id, otherPlanner.id] });
  await page.getByTestId('im-profile').click();
  await page.getByTestId(`im-me-agent-${planner.id}`).click();
  let reads = 0, releaseRead;
  const held = new Promise(resolve => { releaseRead = resolve; });
  const holdCatalog = async route => {
    reads++;
    await held;
    await route.continue();
  };
  const refresh = page.getByTestId('im-agent-tools-refresh');
  await page.route('**/api/mcp/access', holdCatalog);
  try {
    await page.getByTestId('im-agent-tools-open').click();
    await expect.poll(() => reads).toBe(1);
    await refresh.click();
    await expect(refresh).toHaveAttribute('aria-busy', 'true');
  } finally { releaseRead(); }
  const agentTool = `im-agent-tool-${connection.id}`;
  await expect(page.getByTestId(`${agentTool}-toggle`)).toBeVisible();
  await expect(refresh).not.toHaveAttribute('aria-busy', 'true');
  await page.unroute('**/api/mcp/access', holdCatalog);
  assert.equal(reads, 1);
  check('manual refresh joins the initial tools request');
  await page.getByTestId(`${agentTool}-toggle`).click();
  await expect(page.getByTestId(`${agentTool}-chats`)).toContainText('合成创作群');
  const localDefault = page.getByTestId(`${agentTool}-default`);
  await expect(page.getByTestId(`${agentTool}-matrix`)).toContainText('本地聊天与 Matrix');
  await checkTargets(localDefault, refresh, page.getByTestId('im-agent-tools-open'));
  let writes = 0, releaseSave;
  const saveHeld = new Promise(resolve => { releaseSave = resolve; });
  const endpoint = `**/api/mcp/access/${connection.id}/agent/${planner.id}`;
  await page.route(endpoint, async route => { writes++; await saveHeld; await route.continue(); });
  try {
    await localDefault.click();
    await expect.poll(() => writes).toBe(1);
    await expect(localDefault).toBeFocused();
    await expect(localDefault).toHaveAttribute('aria-disabled', 'true');
    await page.keyboard.press('Space');
    await expect(localDefault).toBeChecked();
  } finally { releaseSave(); }
  await expect(page.getByTestId(`${agentTool}-notice`)).toContainText('默认权限已保存');
  await expect(localDefault).toBeFocused();
  assert.equal(writes, 1);
  await page.unroute(endpoint);
  await expect(page.getByTestId(`${agentTool}-default`)).not.toBeChecked();
  const afterPlanner = (await api('/mcp/access')).connections.find(item => item.id === connection.id).access;
  assert.deepEqual(afterPlanner.contactIds, [otherPlanner.id]);
  assert.deepEqual(afterPlanner.threadContactIds, scoped.threadContactIds);
  assert.deepEqual(afterPlanner.threadIds, scoped.threadIds);
  assert.deepEqual(afterPlanner.federatedContactIds, [planner.id, otherPlanner.id]);
  const summary = page.getByTestId(`${agentTool}-toggle`);
  const revoke = page.getByTestId(`${agentTool}-revoke`);
  await page.setViewportSize({ width: 320, height: 568 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(summary).toContainText('Matrix');
  await expect(page.getByTestId(`${agentTool}-matrix`)).toContainText('read_trip');
  await expect(revoke).toHaveText('撤销此 Agent 对该连接的访问');
  await checkTargets(summary, revoke, localDefault, refresh);
  await revoke.scrollIntoViewIfNeeded();
  assert.ok(await page.getByTestId('im-agent-tool-access').evaluate(node => node.scrollWidth <= node.clientWidth));
  await page.screenshot({ path: join(output, 'matrix-only-dark.png') });
  await api(`/mcp/access/${connection.id}`, { ...afterPlanner, id: undefined, updatedAt: undefined, enabled: false });
  await page.keyboard.press('Escape');
  await page.getByTestId(`im-me-agent-${planner.id}`).click();
  await page.getByTestId('im-agent-tools-open').click();
  await expect(summary).toContainText('连接访问关闭');
  await expect(summary).toContainText('Matrix');
  await summary.press('Enter');
  await expect(revoke).toBeVisible();
  const policy = async () => (await api('/mcp/access')).connections.find(item => item.id === connection.id).access;
  const setMatrix = (current, enabled) => api(`/mcp/access/${connection.id}`, { ...current, id: undefined, updatedAt: undefined,
    federatedContactIds: [planner.id, otherPlanner.id], enabled });
  await page.route(endpoint, async route => {
    const saved = await route.fetch();
    assert.equal(saved.status(), 200);
    await route.abort('failed');
  }, { times: 1 });
  await revoke.press('Enter');
  await expect(page.getByTestId(`${agentTool}-error`)).toBeVisible();
  const first = await policy();
  assert.equal(first.enabled, false);
  assert.deepEqual(first.federatedContactIds, [otherPlanner.id]);
  await setMatrix(first, true);
  const replay = page.waitForResponse(endpoint);
  await revoke.press('Enter');
  assert.equal((await replay).status(), 409);
  await expect(page.getByTestId(`${agentTool}-error`)).toContainText('权限已在别处更改');
  await expect(summary).not.toContainText('连接访问关闭');
  await expect(summary).toContainText('Matrix');
  await expect(page.getByTestId(`${agentTool}-notice`)).toHaveCount(0);
  await expect(revoke).toBeFocused();
  assert.deepEqual((await policy()).federatedContactIds, [planner.id, otherPlanner.id]);
  check('a lost revoke receipt followed by a new Matrix grant cannot report a stale success');
  let finishWrite, finishRead, written = false, read = false;
  const pendingWrite = new Promise(resolve => { finishWrite = resolve; });
  const pendingRead = new Promise(resolve => { finishRead = resolve; });
  await page.route(endpoint, async route => {
    const response = await route.fetch();
    written = true;
    await pendingWrite;
    await route.fulfill({ response });
  }, { times: 1 });
  const holdNewScope = async route => {
    const response = await route.fetch();
    read = true;
    await pendingRead;
    await route.fulfill({ response, headers: { ...response.headers(), 'x-scope-read': 'newer' } });
  };
  await page.route('**/api/mcp/access', holdNewScope);
  try {
    await revoke.press('Enter');
    await expect.poll(() => written).toBe(true);
    await setMatrix(await policy(), true);
    await refresh.click();
    await expect.poll(() => read).toBe(true);
    finishWrite();
    await expect(revoke).toHaveCount(0);
    const newRead = page.waitForResponse(response => response.headers()['x-scope-read'] === 'newer');
    finishRead();
    await (await newRead).finished();
  } finally { finishWrite(); finishRead(); }
  await page.unroute('**/api/mcp/access', holdNewScope);
  await expect(refresh).not.toHaveAttribute('aria-busy', 'true');
  await expect(refresh).toBeFocused();
  await expect(summary).toContainText('Matrix');
  await expect(page.getByTestId(`${agentTool}-notice`)).toHaveCount(0);
  check('a late Agent write does not discard a newer refresh or steal its focus');
  await revoke.press('Enter');
  await expect(page.getByTestId(`${agentTool}-notice`)).toContainText('已撤销');
  await expect(summary).toBeFocused();
  await expect(revoke).toHaveCount(0);
  await expect(summary).not.toContainText('Matrix');
  const revoked = (await api('/mcp/access')).connections.find(item => item.id === connection.id).access;
  assert.deepEqual(revoked.federatedContactIds, [otherPlanner.id]);
  assert.deepEqual(revoked.contactIds, afterPlanner.contactIds);
  assert.deepEqual(revoked.threadContactIds, scoped.threadContactIds);
  assert.deepEqual(revoked.toolNames, ['read_trip']);
  assert.equal(revoked.enabled, true);
  assert.equal(toolCalls, 0);
  check('a Matrix-only assignment remains discoverable and revocable after removing the local default');
  await page.setViewportSize({ width: 1100, height: 820 });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.getByTestId('personal-modal-close').last().click();
  await page.getByTestId(`im-me-agent-${editor.id}`).click();
  await page.getByTestId('im-agent-tools-open').click();
  await page.getByTestId(`${agentTool}-toggle`).click();
  await expect(page.getByTestId(`${agentTool}-chats`)).toContainText('聊天单独授权');
  await page.getByTestId(`${agentTool}-revoke`).click();
  await expect(page.getByTestId(`${agentTool}-notice`)).toContainText('已撤销');
  const afterEditor = (await api('/mcp/access')).connections.find(item => item.id === connection.id).access;
  assert.deepEqual(afterEditor.contactIds, [otherPlanner.id]);
  assert.deepEqual(afterEditor.federatedContactIds, [otherPlanner.id]);
  assert.deepEqual(afterEditor.threadContactIds, { [chat.id]: [] });
  assert.deepEqual(afterEditor.threadIds, scoped.threadIds);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('im-me')).toBeVisible();
  // A formerly local Agent may still have assignments. Delay an old refresh
  // through its last revoke to make sure that it cannot restore the row.
  let holdFormer = false, captured = false, releaseFormer;
  const formerGate = new Promise(resolve => { releaseFormer = resolve; });
  const withoutLocalBinding = async route => {
    const json = await api('/mcp/access');
    json.contacts = json.contacts.filter(contact => contact.id !== otherPlanner.id);
    if (holdFormer) { captured = true; await formerGate; }
    await route.fulfill({ json });
  };
  await page.route('**/api/mcp/access', withoutLocalBinding);
  try {
    await page.getByTestId(`im-me-agent-${otherPlanner.id}`).click();
    await page.getByTestId('im-agent-tools-open').click();
    await summary.click();
    await expect(localDefault).toBeDisabled();
    holdFormer = true;
    await refresh.click();
    await expect.poll(() => captured).toBe(true);
    await revoke.press('Enter');
    await expect(page.getByTestId('im-agent-tools-removed')).toContainText(connection.name);
    await expect(refresh).toBeFocused();
    await expect(summary).toHaveCount(0);
  } finally { releaseFormer(); }
  await expect(refresh).not.toHaveAttribute('aria-busy', 'true');
  await expect(summary).toHaveCount(0);
  await expect(page.getByTestId('im-agent-tools-removed')).toContainText('已撤销');
  await page.unroute('**/api/mcp/access', withoutLocalBinding);
  assert.deepEqual((await policy()).federatedContactIds, []);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('im-me')).toBeVisible();
  check('an older refresh cannot restore a removed row and focus moves to refresh when a former Agent loses its last assignment');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('im-me')).toHaveCount(0);
  check('My Agents scopes tool changes to the selected Agent, including an explicit chat grant');
  await preferences();
  {
    const remove = page.getByTestId(`personal-connection-remove-${connection.id}`);
    const confirmation = page.getByTestId('personal-removal-review');
    const cancel = page.getByTestId('personal-removal-cancel');
    const confirm = page.getByTestId('personal-removal-confirm');
    const beforeRevocations = revocations.length;
    await remove.press('Enter');
    await expect(confirmation).toContainText(connection.name);
    await expect(cancel).toBeFocused();
    await expect(confirmation).toContainText('工具权限');
    await page.screenshot({ path: join(output, 'review-removal.png') });
    await cancel.press('Escape');
    await expect(confirmation).toHaveCount(0);
    await expect(remove).toBeFocused();
    await page.setViewportSize({ width: 320, height: 480 });
    await page.emulateMedia({ colorScheme: 'dark' });
    await remove.click();
    const reviewDialog = page.getByTestId('personal-modal').filter({ has: confirmation }).last();
    assert((await reviewDialog.boundingBox()).height < 360, 'Short reviews should fit their content');
    for (const button of [cancel, confirm]) {
      await expect(button).toBeInViewport({ ratio: 1 });
      assert((await button.boundingBox()).height >= 44);
    }
    await page.screenshot({ path: join(output, 'review-removal-narrow-dark.png') });
    await cancel.click();
    await expect(remove).toBeFocused();
    assert.equal(revocations.length, beforeRevocations);
    assert((await api('/connections')).connections.some(item => item.id === connection.id));
    check('review and cancel leave local access and the remote grant untouched');
    await page.emulateMedia({ colorScheme: 'light' });
    await page.setViewportSize({ width: 1100, height: 820 });
    let releaseRemoval;
    const holdRemoval = new Promise(resolve => { releaseRemoval = resolve; });
    await page.route('**/api/connections/' + connection.id, async route => {
      assert.equal(route.request().method(), 'DELETE');
      await holdRemoval;
      return route.fulfill({ status: 409, json: { error: { code: 'connection_in_use', message: '合成任务仍在使用此连接。' } } });
    }, { times: 1 });
    await remove.click();
    await confirm.click();
    try {
      await expect(confirm).toHaveAttribute('aria-busy', 'true');
      await page.keyboard.press('Escape');
      await expect(confirmation).toBeVisible();
      await expect(reviewDialog.getByTestId('personal-modal-close')).toBeDisabled();
      await expect(cancel).toBeDisabled();
    } finally { releaseRemoval(); }
    await expect(confirmation).toContainText('合成任务仍在使用此连接。');
    await expect(cancel).toBeFocused();
    assert.equal(revocations.length, beforeRevocations);
    await cancel.click();
    await page.getByTestId('personal-modal-close').click();
    check('refused deletion keeps the named review open and returns focus to cancel');
  }
  // Intercept the initial read before mounting the settings panel. No button
  // that waits for the held read is needed to trigger the connection removal.
  const recoveryPath = '/api/integrations/nango/recovery';
  let releaseOld, oldReady = false;
  const oldGate = new Promise(resolve => { releaseOld = resolve; });
  await page.route('**' + recoveryPath, async route => {
    const snapshot = await route.fetch();
    oldReady = (await snapshot.json()).records.length === 1;
    await oldGate;
    await route.fulfill({ response: snapshot, headers: { ...snapshot.headers(), 'x-stale-fixture': '1' } });
  }, { times: 1 });
  let recoveries;
  try {
    await preferences();
    await expect.poll(() => oldReady).toBe(true);
    const remove = page.getByTestId(`personal-connection-remove-${connection.id}`);
    await remove.click();
    await page.getByTestId('personal-removal-confirm').click();
    await expect(page.getByTestId(`personal-nango-removal-receipt-${connection.id}`)).toContainText('远端会话撤销尚未确认');
    await expect(remove).toHaveCount(0);
    assert.equal((await api('/connections')).connections.some(item => item.id === connection.id), false);
    recoveries = (await api('/integrations/nango/recovery')).records;
    assert.equal(recoveries.length, 2);
    for (const { id } of recoveries) await expect(page.getByTestId(`personal-nango-recovery-record-${id}`)).toBeVisible();
    check('local removal reports unconfirmed remote revocation without hiding its receipt');
    const stale = page.waitForResponse(response => response.headers()['x-stale-fixture'] === '1');
    releaseOld();
    await (await stale).finished();
    // Check the next paint directly. A retrying assertion could pass after a
    // subsequent workspace notification restores the missing record.
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
    for (const { id } of recoveries) {
      assert.ok(await page.getByTestId(`personal-nango-recovery-record-${id}`).isVisible(),
        'a stale read hid a current recovery record');
    }
    check('a late pre-removal snapshot cannot hide an unconfirmed revocation');
  } finally { releaseOld(); }
  const recoveryRefresh = page.getByTestId('personal-nango-recovery-refresh');
  const [refreshReceipt] = await Promise.all([
    page.waitForResponse(response => response.request().method() === 'GET' &&
      new URL(response.url()).pathname === '/api/integrations/nango/recovery'),
    recoveryRefresh.click(),
  ]);
  assert.equal(refreshReceipt.status(), 200);
  await expect(recoveryRefresh).toBeEnabled();

  const revocationsBeforeRetire = revocations.length;
  for (const record of recoveries) {
    const retire = page.getByTestId(`personal-nango-recovery-retire-${record.id}`);
    const route = `/api/integrations/nango/recovery/${encodeURIComponent(record.id)}/retire`;
    await expect(retire).toBeEnabled();
    const retireClick = async () => {
      if (record !== recoveries[0]) return retire.click({ timeout: 10000 });
      // A workspace refresh can arrive between pointerdown and pointerup.
      // Hold the list read, but leave the retirement POST unobstructed.
      await retire.hover();
      await page.evaluate(path => {
        const fetch = window.fetch;
        let release;
        const gate = new Promise(resolve => { release = resolve; });
        window.recoveryProbe = {
          reading: false,
          restore() { window.fetch = fetch; release(); },
        };
        window.fetch = async (...args) => {
          const response = await fetch(...args);
          if (new URL(response.url).pathname === path) {
            window.recoveryProbe.reading = true;
            await gate;
          }
          return response;
        };
      }, recoveryPath);
      try {
        await page.mouse.down();
        await page.evaluate(() => window.dispatchEvent(new Event('focus')));
        await page.waitForFunction(() => window.recoveryProbe.reading);
        await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
        const enabled = await retire.isEnabled();
        await page.mouse.up();
        assert.ok(enabled, 'a background read interrupted a retirement click');
      } finally {
        await page.evaluate(() => window.recoveryProbe.restore());
      }
    };
    const [receipt] = await Promise.all([
      page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === route),
      retireClick(),
    ]);
    assert.equal(receipt.status(), 200, `Retirement response for ${record.id}`);
    const { id, retired } = await receipt.json();
    assert.deepEqual({ id, retired }, { id: record.id, retired: true });
    await expect(page.getByTestId(`personal-nango-recovery-record-${record.id}`)).toHaveCount(0);
    await expect(recoveryRefresh).toBeEnabled();
  }
  await expect.poll(async () => (await api('/integrations/nango/recovery')).records.length).toBe(0);
  assert.equal(revocations.length, revocationsBeforeRetire);
  check('background refresh preserves the owner retirement click without replaying remote calls');
  assert.equal(toolCalls, 0); assert.deepEqual(errors, []);
  check('narrow controls remain usable without overflow or accidental tool execution');
  await writeFile(join(output, 'result.json'), JSON.stringify({ synthetic: true, checks, errors }, null, 2));
  console.log(JSON.stringify({ synthetic: true, output, checks: checks.length }));
} finally { await browser?.close(); await app.close(); await new Promise(resolve => provider.close(resolve)); }
