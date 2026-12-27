// Exercises the built workspace and real local persistence against synthetic loopback services.
import { syntheticLocalProbe } from './fixtures/local-reply.mjs';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPersonalServer } from '../apps/personal/server/index.mjs';

const requireDesktop = createRequire(new URL('../apps/desktop/package.json', import.meta.url));
const { chromium, expect: playwrightExpect } = requireDesktop('@playwright/test');
const expect = playwrightExpect.configure({ timeout: 10000 });
const evidenceRoot = process.env.AGENTROOM_EVIDENCE_DIR || process.env.DEV_ARTIFACT_DIR;
assert.ok(evidenceRoot && isAbsolute(evidenceRoot), 'Set AGENTROOM_EVIDENCE_DIR or DEV_ARTIFACT_DIR to an absolute output path');
const staticDir = resolve(process.env.AGENTROOM_DISCOVERY_STATIC_DIR || fileURLToPath(new URL('../apps/personal/dist', import.meta.url)));
await access(join(staticDir, 'index.html'));
await mkdir(evidenceRoot, { recursive: true });
const evidence = await mkdtemp(join(evidenceRoot, 'discovery-browser-eval-'));
const dataDir = await mkdtemp(join(evidence, 'workspace-'));

const cardName = '合成行程助手';
const cardDescription = '为周末出行建议路线';
const trialPrompt = '给我一条合成测试的周末路线。';
const trialReply = '合成路线：先到车站，再步行到公园。';
const toolName = 'read_itinerary';
const nodeId = 'node_discovery_eval';
const nodeToken = 'synthetic-discovery-invitation-32-characters';
const nodeName = '合成测试设备';
const nodeAgentName = '合成设备助手';
const cardReads = [];
const trialCalls = [];
const nodeReads = [];
const mcpMethods = [];
const unexpectedCalls = [];
const pageErrors = [];
const checks = [];
let app, browser, page, providerOrigin;
let serial = 0;
let completed = false;
let mcpVersion = '2025-11-25';
let trialAllowed = false;
let expandedNodeRoster = false;
let failUpcomingNodeRead = false;
let step = 'start workspace';

const check = name => {
  checks.push(name);
  console.log(`PASS ${name}`);
};
function sendJson(response, body, status = 200) {
  response.writeHead(status, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify(body));
}
async function fixture(request, response) {
  const { method, url } = request;
  if (method === 'GET' && url === '/.well-known/agent-card.json') {
    cardReads.push(url);
    return sendJson(response, {
      name: cardName,
      description: cardDescription,
      version: '1.0.0',
      skills: [{ id: 'itinerary', name: '周末行程', description: '准备可步行的周末路线' }],
      capabilities: {},
      defaultInputModes: ['text/plain'],
      defaultOutputModes: ['text/plain'],
      supportedInterfaces: [{ url: `${providerOrigin}/rpc`, protocolBinding: 'JSONRPC', protocolVersion: '1.0' }],
    });
  }
  if (method === 'GET' && url === '/.well-known/agentroom-node.json') {
    const authorized = request.headers.authorization === `Bearer ${nodeToken}`;
    nodeReads.push(authorized);
    if (!authorized) return sendJson(response, {}, 401);
    if (failUpcomingNodeRead) {
      failUpcomingNodeRead = false;
      return sendJson(response, {}, 503);
    }
    return sendJson(response, {
      protocol: 'agentroom-node/1',
      id: nodeId,
      name: nodeName,
      kind: 'server',
      agents: [{
        id: 'codex', name: nodeAgentName, url: `${providerOrigin}/agents/codex`,
        taskIdScheme: 'messageId', availability: 'configured',
      }, ...(expandedNodeRoster ? [{
        id: 'pi', name: '后来共享的助手', url: `${providerOrigin}/agents/pi`,
        taskIdScheme: 'messageId', availability: 'configured',
      }] : [])],
    });
  }
  if (method === 'POST' && url === '/rpc' && trialAllowed) {
    let body = '';
    for await (const chunk of request) {
      body += chunk;
      if (body.length > 16000) return response.writeHead(413).end();
    }
    const rpc = JSON.parse(body);
    assert.equal(rpc.method, 'SendMessage');
    assert.match(JSON.stringify(rpc.params), new RegExp(trialPrompt, 'u'));
    trialCalls.push(rpc.method);
    return sendJson(response, { jsonrpc: '2.0', id: rpc.id, result: {
      message: { role: 'ROLE_AGENT', messageId: 'discovery-eval-reply', parts: [{ text: trialReply }] },
    } });
  }
  if (method === 'POST' && ['/mcp', '/mcp/search'].includes(url)) {
    if (url === '/mcp/search') assert.equal(request.headers.authorization, undefined);
    let size = 0;
    const chunks = [];
    for await (const chunk of request) {
      size += chunk.length;
      if (size > 16000) return response.writeHead(413).end();
      chunks.push(chunk);
    }
    const rpc = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    mcpMethods.push(rpc.method);
    if (rpc.method === 'notifications/initialized') return response.writeHead(202).end();
    if (rpc.method === 'initialize') {
      return sendJson(response, { jsonrpc: '2.0', id: rpc.id, result: {
        protocolVersion: mcpVersion,
        serverInfo: { name: 'Synthetic itinerary', version: '1.0.0' },
        capabilities: { tools: {} },
      } });
    }
    if (rpc.method === 'tools/list') {
      return sendJson(response, { jsonrpc: '2.0', id: rpc.id, result: {
        tools: [{ name: toolName, description: 'Read the synthetic itinerary', inputSchema: { type: 'object' } }],
      } });
    }
  }
  unexpectedCalls.push(`${method} ${url}`);
  response.writeHead(404).end();
}
const provider = createServer((request, response) => {
  void fixture(request, response).catch(() => {
    unexpectedCalls.push('Malformed fixture request');
    response.writeHead(400).end();
  });
});

let origin;
async function api(path, body) {
  const response = await fetch(`${origin}/api${path}`, body ? {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...body, clientId: `discovery-eval-${++serial}` }),
  } : undefined);
  const result = await response.json();
  assert.ok(response.ok, `${path} failed with ${response.status} ${result.error?.code || ''}`);
  return result;
}
async function workspacePage(options) {
  const tab = await browser.newPage(options);
  tab.on('pageerror', error => pageErrors.push(error.message));
  await tab.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await tab.goto(origin);
  await expect(tab).toHaveTitle('Pile In');
  await expect(tab.getByTestId('im-app')).toBeVisible();
  return tab;
}
async function openDiscovery(tab) {
  await tab.getByTestId('im-nav-more').click();
  await tab.getByTestId('im-more-discover').click();
  const search = tab.getByTestId('discovery-search');
  await expect(search).toBeVisible();
  return search;
}
async function paste(locator, text) {
  await locator.focus();
  await locator.evaluate((input, value) => {
    const data = new DataTransfer();
    data.setData('text/plain', value);
    input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);
}
function connectionIds() {
  return app.store.list('connection').map(connection => connection.id).sort();
}
function directChats(contactId) {
  return app.store.list('thread').filter(chat => chat.kind === 'direct' && chat.memberIds.includes(contactId));
}
async function openedChat(tab, name) {
  await expect(tab.getByTestId('im-chat-info')).toContainText(name);
  await expect(tab.getByTestId('im-message-input')).toBeVisible();
  const id = new URL(tab.url()).searchParams.get('thread');
  assert.ok(id, 'Opening a chat produces a thread URL');
  return id;
}
async function screenshot(name) {
  await page.screenshot({ path: join(evidence, `${name}.png`) });
}

try {
  provider.listen(0, '127.0.0.1');
  await once(provider, 'listening');
  providerOrigin = `http://127.0.0.1:${provider.address().port}`;
  app = await createPersonalServer({
    dataDir, staticDir, port: 0, friendsOrigin: '', assistantManager: false,
    codexCommand: process.execPath,
    toolPresets: [
      { id: 'deepwiki', name: 'DeepWiki', description: '合成公开文档', type: 'mcp', url: `${providerOrigin}/mcp` },
      { id: 'exa', name: 'Exa 搜索', category: 'research', description: '合成公开搜索', type: 'mcp', url: `${providerOrigin}/mcp/search` },
      { id: 'github', name: 'GitHub', description: 'Synthetic repository', type: 'mcp', category: 'development',
        auth: 'token', url: `${providerOrigin}/mcp/private` },
      { id: 'atlassian', name: 'Atlassian', description: 'Synthetic tasks', type: 'mcp', category: 'work', auth: 'oauth',
        registry: { name: 'test.example/atlassian', version: '1' }, url: `${providerOrigin}/mcp/community` },
    ],
    executeLocalProbe: syntheticLocalProbe, discoverLocalAgents: async () => ({ agents: [{
      id: 'codex', name: 'Codex', installed: true, auth: { status: 'configured' }, execution: { supported: true },
    }] }),
    integrationFetch: (url, init) => {
      assert.equal(new URL(url).origin, providerOrigin, 'Discovered metadata must remain on the synthetic fixture');
      return fetch(url, init);
    },
    executeLocalAgent: async () => {
      unexpectedCalls.push('Local Agent task');
      throw new Error('This Eval never executes a local Agent');
    },
  });
  origin = `http://127.0.0.1:${(await app.listen()).port}`;
  await api('/contacts');
  await api('/workspace/onboarding', { action: 'complete', name: '合成发现验收' });

  browser = await chromium.launch({
    headless: true,
    ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}),
  });
  page = await workspacePage({ viewport: { width: 1280, height: 880 }, colorScheme: 'light' });
  const search = await openDiscovery(page);

  step = 'start a ready local Agent in one click';
  const localContact = app.store.require('contact', 'agent_codex');
  const localOpen = page.getByTestId(`discovery-open-local-${localContact.id}`);
  await expect(localOpen).toBeVisible();
  await screenshot('desktop-discovery');
  const baselineConnections = connectionIds();
  const baselineLocalChatCount = directChats(localContact.id).length;
  await localOpen.click();
  const localChatId = await openedChat(page, localContact.name);
  assert.deepEqual(connectionIds(), baselineConnections);
  assert.equal(directChats(localContact.id).length, Math.max(1, baselineLocalChatCount));
  assert.equal(app.store.require('thread', localChatId).runs.length, 0);
  check('one click opens the ready local Agent chat without executing or adding a service');

  step = 'filter the directory by Chinese capability';
  await openDiscovery(page);
  await page.getByTestId('discovery-tab-personal').click();
  await expect(page.getByTestId('personal-service-connect-muse')).toBeVisible();
  await expect(page.getByTestId('discovery-result-vuelo')).toHaveCount(0);
  await page.getByTestId('discovery-tab-a2a').click();
  await expect(page.getByTestId('discovery-result-vuelo')).toBeVisible();
  await expect(page.getByTestId('discovery-services')).toHaveCount(0);
  await expect(localOpen).toHaveCount(0);
  await page.getByTestId('discovery-tab-all').click();
  check('personal assistants and the full A2A directory can be browsed separately');
  await search.fill('这个能力没有匹配条目');
  const hubVibe = page.getByTestId('discovery-result-hubvibe');
  const glyphCall = page.getByTestId('discovery-result-glyphcall');
  await expect(hubVibe).toHaveCount(0);
  await expect(glyphCall).toHaveCount(0);
  await search.fill('生图');
  await expect(hubVibe).toBeVisible();
  await expect(glyphCall).toBeVisible();
  await expect(hubVibe).toContainText('图像生成');
  await expect(glyphCall).toContainText('图像生成');
  await page.getByTestId('im-nav-chats').click();
  await openDiscovery(page);
  await expect(search).toHaveValue('生图');
  await screenshot('desktop-capability-matches');
  check('a Chinese capability query shows the matching skill in both entries and survives navigation');

  step = 'recover a rejected address';
  const badAddress = 'file:///discovery-eval-unavailable';
  await search.fill(badAddress);
  await search.press('Enter');
  await expect(page.getByTestId('discovery-error')).toBeVisible();
  await expect(search).toHaveValue(badAddress);
  await search.fill('生图');
  await expect(hubVibe).toBeVisible();
  await expect(glyphCall).toBeVisible();
  assert.deepEqual(cardReads, []);
  assert.deepEqual(connectionIds(), baselineConnections);
  check('a rejected address remains editable and search works immediately after correction');

  step = 'read A2A metadata and dismiss the preview';
  const cardAddress = `${providerOrigin}/.well-known/agent-card.json`;
  const preview = page.getByTestId('discovery-preview');
  const confirm = preview.getByTestId('discovery-preview-confirm');
  await paste(search, cardAddress);
  await expect(preview).toBeVisible();
  await expect(preview).toContainText(cardName);
  await expect(preview).toContainText(cardDescription);
  await expect(confirm).toBeEnabled();
  assert.equal(cardReads.length, 1, 'one paste should read the explicit Card URL one time before confirmation');
  assert.deepEqual(connectionIds(), baselineConnections);
  assert.equal(app.store.list('contact').filter(contact => contact.name === cardName).length, 0);
  assert.equal(app.store.list('thread').filter(thread => thread.title === cardName).length, 0);
  await screenshot('desktop-a2a-preview');
  await preview.getByTestId('discovery-preview-close').click();
  await expect(preview).toBeHidden();
  await expect(search).toHaveValue('生图');
  await expect(glyphCall).toBeVisible();
  assert.deepEqual(connectionIds(), baselineConnections);
  check('one paste previews published metadata, and dismissal restores the capability search without saving a connection or contact');

  step = 'confirm the A2A connection and reopen the same chat';
  await search.fill(cardAddress);
  await search.press('Enter');
  await expect(preview).toContainText(cardName);
  assert.deepEqual(connectionIds(), baselineConnections);
  await confirm.click();
  const agentChatId = await openedChat(page, cardName);
  const [a2a] = app.store.list('connection').filter(connection => connection.name === cardName);
  assert.equal(a2a?.type, 'a2a');
  const connectedContact = app.store.require('contact', `connection_${a2a.id}`);
  assert.deepEqual(directChats(connectedContact.id).map(chat => chat.id), [agentChatId]);
  const savedIds = connectionIds();
  assert.deepEqual(savedIds, [...baselineConnections, a2a.id].sort());

  await openDiscovery(page);
  await paste(search, cardAddress);
  await expect(preview).toContainText(cardName);
  await confirm.click();
  assert.equal(await openedChat(page, cardName), agentChatId);
  assert.deepEqual(connectionIds(), savedIds);
  assert.deepEqual(directChats(connectedContact.id).map(chat => chat.id), [agentChatId]);
  assert.equal(app.store.require('thread', agentChatId).runs.length, 0);
  check('one explicit confirmation opens the named A2A chat and reconnecting reuses the same identity and thread');

  step = 'send one explicit message over the connected synthetic A2A route';
  trialAllowed = true;
  await page.getByTestId('im-message-input').fill(trialPrompt);
  await page.getByTestId('im-send').click();
  await expect(page.getByTestId('im-message-content').filter({ hasText: trialReply })).toBeVisible();
  assert.deepEqual(trialCalls, ['SendMessage']);
  trialAllowed = false;
  check('the normal composer dispatches one A2A message and shows the correlated synthetic reply');

  step = 'attach a discovered MCP service to the current chat';
  await openDiscovery(page);
  await search.fill('');
  await paste(search, providerOrigin + '/mcp');
  await confirm.click();
  await expect(page.getByTestId('personal-connection-url')).toHaveValue(providerOrigin + '/mcp');
  assert.deepEqual(connectionIds(), savedIds);
  mcpVersion = '2025-06-18';
  await page.getByTestId('personal-connection-save').click();
  await expect(page.getByTestId('personal-integrations-error')).toBeVisible();
  assert.deepEqual(connectionIds(), savedIds);
  mcpVersion = '2025-11-25';
  await page.getByTestId('personal-connection-cancel').click();
  await openDiscovery(page);
  check('Integrations rejects a changed MCP protocol after handoff from Discover');
  await localOpen.click();
  assert.equal(await openedChat(page, localContact.name), localChatId);
  const otherFriend = await api('/contacts', { kind: 'human', name: '对照成员', handle: 'discovery_control' });
  const otherAgent = await api('/contacts', { kind: 'agent', name: '合成编辑', handle: 'discovery_editor',
    binding: { type: 'local', localAgentId: 'codex' } });
  const otherChat = await api('/chats', {
    kind: 'group', title: '工具范围对照会话', memberIds: [localContact.id, otherFriend.id, otherAgent.id],
  });
  const draft = '比较这两条路线，暂时不要发送。';
  const editor = page.getByTestId('im-message-input');
  await editor.fill(draft);
  await page.getByTestId('im-open-quick-chat-tools').click();
  const tools = page.getByTestId('im-quick-chat-tools');
  await expect(tools).toBeVisible();
  await expect(tools.getByTestId('im-quick-chat-tool-preset-deepwiki')).toBeVisible();
  await expect(tools.getByTestId('im-quick-chat-tool-preset-exa')).toBeVisible();
  await screenshot('desktop-chat-tool-presets');
  const chatSource = tools.getByTestId('im-quick-chat-tool-source');
  const toolSearch = tools.getByTestId('im-quick-chat-tool-search');
  await chatSource.selectOption('community');
  await toolSearch.fill('Jira');
  await expect(tools.getByTestId('im-quick-chat-tool-preset-atlassian')).toBeVisible();
  await expect(tools.getByTestId('im-quick-chat-tool-preset-exa')).toHaveCount(0);
  await chatSource.selectOption('official');
  await toolSearch.fill('GitHub');
  await tools.getByTestId('im-quick-chat-tool-preset-github').click();
  await expect(tools.getByTestId('im-quick-chat-tool-confirm')).toBeDisabled();
  await tools.getByTestId('im-quick-chat-tool-preset-token').fill('only-for-synthetic-preset');
  await expect(tools.getByTestId('im-quick-chat-tool-confirm')).toBeEnabled();
  await toolSearch.clear();
  await chatSource.selectOption('all');
  await expect(tools.getByTestId('im-quick-chat-tool-preset-token')).toHaveCount(0);
  await expect(tools.getByTestId('im-quick-chat-tool-token')).toHaveValue('');
  check('quick search filters by source and task and keeps custom and preset credentials separate');

  const startRoute = '**/api/integrations/oauth/start';
  const cancelRoute = '**/api/integrations/oauth/flows/synthetic-delayed/cancel';
  let releaseGrant;
  const grantResponse = new Promise(resolve => { releaseGrant = resolve; });
  await page.route(startRoute, async route => {
    await grantResponse;
    await route.fulfill({ status: 201, json: { id: 'synthetic-delayed', state: 'waiting' } });
  });
  await page.route(cancelRoute, route => route.fulfill({ json: { state: 'cancelled' } }));
  const starting = page.waitForRequest(startRoute);
  await tools.getByTestId('im-quick-chat-tool-preset-atlassian').click();
  await starting;
  await page.getByTestId('personal-modal-close').click();
  await expect(tools).toHaveCount(0);
  const cancelled = page.waitForResponse(cancelRoute);
  releaseGrant();
  await cancelled;
  await page.unroute(startRoute);
  await page.unroute(cancelRoute);
  await page.getByTestId('im-open-quick-chat-tools').click();
  check('closing chat tools before authorization starts releases the unclaimed flow');
  await paste(tools.getByTestId('im-quick-chat-tool-address'), `${providerOrigin}/mcp`);
  await expect(tools.getByTestId('im-quick-chat-tool-preview-result')).toContainText(toolName);
  const toolConfirm = tools.getByTestId('im-quick-chat-tool-confirm');
  await expect(toolConfirm).toBeEnabled();
  assert.ok(mcpMethods.includes('tools/list'));
  assert.deepEqual(connectionIds(), savedIds);
  await toolConfirm.click();
  await expect.poll(() => app.store.list('connection').filter(connection => connection.type === 'mcp').length).toBe(1);
  const [mcp] = app.store.list('connection').filter(connection => connection.type === 'mcp');
  assert.ok(mcp, 'confirmation saves the MCP service');
  await expect.poll(() => app.store.get('mcp_access', mcp.id)?.threadIds).toEqual([localChatId]);
  const accessPolicy = app.store.require('mcp_access', mcp.id);
  assert.equal(accessPolicy.enabled, true);
  assert.deepEqual(accessPolicy.contactIds, []);
  assert.deepEqual(accessPolicy.threadContactIds, { [localChatId]: [localContact.id] });
  assert.ok(!accessPolicy.threadIds.includes(otherChat.id));
  const enabled = tools.getByTestId(`im-quick-chat-tool-enabled-${mcp.id}`);
  await expect(enabled).toBeVisible();
  await expect(tools.getByTestId('im-quick-chat-tool-preset-deepwiki')).toHaveCount(0);
  await screenshot('desktop-chat-tools');
  const dialog = page.getByTestId('personal-modal').filter({ has: tools });
  await dialog.getByTestId('personal-modal-close').click();
  await expect(tools).toBeHidden();
  await expect(editor).toHaveValue(draft);
  await page.reload();
  await expect(editor).toHaveValue(draft);
  await page.getByTestId('im-open-quick-chat-tools').click();
  await expect(enabled).toBeVisible();
  assert.equal(app.store.require('thread', localChatId).runs.length, 0);
  check('one paste previews MCP and one confirmation limits access to the current chat while preserving the draft');

  step = 'find a saved connection on the Plugins rail and inspect access without changing it';
  await dialog.getByTestId('personal-modal-close').click();
  const recoveryRoute = '**/api/integrations/nango/recovery';
  await page.route(recoveryRoute, route => route.fulfill({ json: { records: [{
    id: 'pending', integrationId: 'fixture', status: 'needs_reconciliation',
  }] } }));
  await page.getByTestId('im-nav-more').click();
  await page.getByTestId('im-more-plugins').click();
  const plugins = page.getByTestId('im-plugins');
  await expect(plugins.getByTestId('im-plugins-all')).toHaveAttribute('aria-pressed', 'true');
  await plugins.getByTestId('im-plugins-category-research').click();
  await expect(plugins.getByTestId('im-plugin-mcp-exa')).toBeVisible();
  await expect(plugins.getByTestId('im-plugin-mcp-github')).toHaveCount(0);
  await plugins.getByTestId('im-plugins-category-any').click();
  await plugins.getByTestId('im-plugins-source').selectOption('community');
  await expect(plugins.getByTestId('im-plugin-mcp-atlassian')).toContainText('test.example/atlassian');
  await plugins.getByTestId('im-plugins-source').selectOption('custom');
  await expect(plugins.getByTestId('personal-nango-toggle')).toBeVisible();
  await expect(plugins.getByTestId('im-plugins-add-address')).toBeVisible();
  await plugins.getByTestId('im-plugins-history').click();
  await expect(plugins.getByTestId('im-tool-activity')).toBeVisible();
  await plugins.getByTestId('im-plugins-saved').click();
  await expect(plugins.getByTestId('personal-nango-recovery-record-pending')).toBeVisible();
  await expect(plugins.getByTestId('personal-nango-toggle')).toBeHidden();
  await page.unroute(recoveryRoute);
  await expect(plugins.getByTestId('personal-preset-connected-deepwiki')).toBeVisible();
  await expect(plugins.getByTestId('im-plugin-mcp-exa')).toHaveCount(0);
  await plugins.getByTestId('personal-preset-connected-deepwiki').click();
  await expect(plugins.getByTestId(`personal-mcp-access-${mcp.id}-form`)).toBeVisible();
  await expect(plugins.getByTestId(`personal-mcp-access-${mcp.id}-toggle`)).toContainText(providerOrigin + '/mcp');
  const enabledAccess = plugins.getByTestId(`personal-mcp-access-${mcp.id}-enabled`);
  await expect(enabledAccess).toBeChecked();
  await enabledAccess.uncheck();
  const pluginSearch = plugins.getByTestId('im-plugins-search');
  await pluginSearch.fill('no such plugin');
  await expect(enabledAccess).toBeHidden();
  await pluginSearch.clear();
  await expect(enabledAccess).not.toBeChecked();
  await plugins.getByTestId('im-plugins-all').click();
  await pluginSearch.fill('nango');
  await expect(plugins.getByTestId('personal-nango-toggle')).toBeVisible();
  await expect(plugins.getByTestId('im-plugins-empty')).toHaveCount(0);
  await plugins.getByTestId('im-plugins-access').click();
  await expect(enabledAccess).not.toBeChecked();
  await plugins.getByTestId('im-plugins-all').click();
  await expect(plugins.getByTestId('personal-service-connect-muse')).toHaveCount(0);
  await expect(plugins.getByTestId(`im-plugin-custom-${a2a.id}`)).toHaveCount(0);
  await plugins.getByTestId('im-plugins-skills').click();
  await pluginSearch.fill('review');
  await expect(plugins.getByTestId('catalog-item-tasks')).toHaveCount(0);
  await plugins.getByTestId('catalog-item-review').click();
  await page.getByTestId('catalog-agent').selectOption(localContact.id);
  await page.getByTestId('catalog-install').click();
  await expect(page.getByTestId('catalog-done')).toBeVisible();
  await page.getByTestId('personal-modal-close').click();
  await plugins.getByTestId('im-plugins-packs').click();
  await plugins.getByTestId('catalog-item-shipping').click();
  await page.getByTestId('catalog-install').click();
  await expect(page.getByTestId('catalog-done')).toBeVisible();
  await expect(page.getByTestId('catalog-install')).toBeDisabled();
  await page.getByTestId('personal-modal-close').click();
  const index = await api(`/contacts/${localContact.id}/workspace/index`);
  for (const path of ['skills/pile-review/SKILL.md', 'skills/pile-release/SKILL.md']) {
    assert.equal(index.files.find(file => file.path === path)?.revision, 1);
  }
  const existingConnections = connectionIds();
  await plugins.getByTestId('catalog-item-research').click();
  await page.getByTestId('catalog-tool-exa').click();
  await expect(plugins.getByTestId('im-plugin-mcp-exa')).toBeVisible();
  assert.deepEqual(connectionIds(), existingConnections);
  check('Skills and Packs add only missing workspace files and optional tools remain unconnected');
  await pluginSearch.fill('EXA');
  await expect(plugins.getByTestId('im-plugin-mcp-exa')).toBeVisible();
  await expect(plugins.getByTestId('im-plugin-mcp-deepwiki')).toHaveCount(0);
  await plugins.getByTestId('personal-add-mcp').click();
  await expect(plugins.getByTestId('personal-connection-name')).toBeFocused();
  await plugins.getByTestId('personal-connection-cancel').click();
  await expect(plugins.getByTestId('personal-add-mcp')).toBeFocused();
  assert.deepEqual(app.store.require('mcp_access', mcp.id), accessPolicy);
  await page.getByTestId('im-nav-chats').click();
  await expect(editor).toHaveValue(draft);
  check('Plugins finds a saved tool and preserves chat drafts and access while filtering or cancelling');

  step = 'reject quick authorization after the reviewed MCP endpoint changes';
  await page.goto(`${origin}/?thread=${otherChat.id}`);
  await page.getByTestId('im-open-quick-chat-tools').click();
  await paste(tools.getByTestId('im-quick-chat-tool-address'), `${providerOrigin}/mcp`);
  await expect(tools.getByTestId('im-quick-chat-tool-preview-result')).toContainText(toolName);
  await tools.getByTestId(`im-quick-chat-tool-preview-agent-${localContact.id}`).check();
  const originalTool = app.store.require('connection', mcp.id);
  app.store.put('connection', { ...originalTool, url: `${providerOrigin}/mcp-replaced`,
    credentialVersion: (originalTool.credentialVersion || 0) + 1 });
  try {
    await toolConfirm.click();
    await expect(tools.getByTestId('im-quick-chat-tool-error')).toBeVisible();
    assert.deepEqual(app.store.require('mcp_access', mcp.id).threadIds, [localChatId]);
  } finally {
    app.store.put('connection', originalTool);
  }
  check('authorizing an already discovered tool rejects an endpoint or credential change after preview');

  step = 'select a built-in MCP preset and attach it to one Agent in the current group';
  await tools.getByTestId('im-quick-chat-tool-refresh').click();
  await expect(tools.getByTestId('im-quick-chat-tool-preset-deepwiki')).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await tools.getByTestId('im-quick-chat-tool-token-toggle').click();
  await tools.getByTestId('im-quick-chat-tool-token').fill('synthetic-custom-only-token');
  const presetConnection = () => app.store.list('connection').find(connection => connection.url === `${providerOrigin}/mcp/search`);
  const beforeSelection = mcpMethods.length;
  await tools.getByTestId('im-quick-chat-tool-preset-exa').click();
  await expect(toolConfirm).toBeDisabled();
  assert.equal(mcpMethods.length, beforeSelection);
  await tools.getByTestId(`im-quick-chat-tool-preview-agent-${otherAgent.id}`).check();
  await expect(toolConfirm).toBeEnabled();
  await screenshot('narrow-chat-tool-preset');
  const catalogRoute = '**/api/mcp/access';
  await page.route(catalogRoute, async route => {
    const connection = presetConnection();
    if (connection) app.store.delete('connection', connection.id);
    await route.continue();
  });
  await toolConfirm.click();
  await expect(tools.getByTestId('im-quick-chat-tool-error')).toContainText('请重新选择');
  await expect(toolConfirm).toHaveCount(0);
  await page.unroute(catalogRoute);
  await tools.getByTestId('im-quick-chat-tool-preset-exa').click();
  await tools.getByTestId(`im-quick-chat-tool-preview-agent-${otherAgent.id}`).check();
  const beforePreset = mcpMethods.length;
  await toolConfirm.click();
  await expect.poll(() => app.store.get('mcp_access', presetConnection()?.id || '')?.threadContactIds).toEqual({
    [otherChat.id]: [otherAgent.id],
  });
  assert.deepEqual(app.store.require('mcp_access', presetConnection().id).threadIds, [otherChat.id]);
  const presetEnabled = tools.getByTestId(`im-quick-chat-tool-enabled-${presetConnection().id}`);
  await expect(presetEnabled).toBeVisible();
  await expect(tools.getByTestId('im-quick-chat-tool-preset-exa')).toHaveCount(0);
  assert.deepEqual(mcpMethods.slice(beforePreset), ['initialize', 'notifications/initialized', 'tools/list']);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  check('built-in presets require no URL or token and save only the selected Agent in the current group after confirmation');

  step = 'use Plugins to reconnect a preset without granting chat access';
  await dialog.getByTestId('personal-modal-close').click();
  await page.setViewportSize({ width: 1100, height: 720 });
  await page.getByTestId('im-nav-more').click();
  await page.getByTestId('im-more-plugins').click();
  await plugins.getByTestId('personal-preset-disconnect-exa').click();
  await expect(page.getByTestId('personal-removal-review')).toContainText(/Exa/i);
  await page.getByTestId('personal-removal-confirm').click();
  await expect.poll(presetConnection).toBeUndefined();
  await plugins.getByTestId('im-plugins-all').click();
  await plugins.getByTestId('personal-preset-connect-exa').click();
  await expect(plugins.getByTestId('personal-preset-connected-exa')).toBeVisible();
  assert.ok(!app.store.get('mcp_access', presetConnection().id)?.enabled);
  const saved = { ...presetConnection(), name: '项目资料检索' };
  app.store.put('connection', saved);
  await plugins.getByTestId('im-plugins-refresh').click();
  await expect(plugins).toContainText(saved.name);
  await page.route('**/api/connections/' + saved.id, async route => {
    assert.equal(route.request().method(), 'DELETE');
    const response = await route.fetch();
    assert(response.ok());
    await route.fulfill({ response, json: { ...await response.json(), remoteRevocation: 'unconfirmed' } });
  }, { times: 1 });
  await page.getByTestId('im-settings').click();
  const settings = page.getByTestId('personal-preference-panel');
  await settings.getByTestId('personal-preset-disconnect-exa').click();
  await expect(page.getByTestId('personal-removal-review')).toContainText(saved.name);
  await page.getByTestId('personal-removal-confirm').click();
  await expect(settings.getByTestId(`personal-nango-removal-receipt-${saved.id}`)).toContainText(saved.name);
  await expect(settings.getByTestId('personal-preset-connect-exa')).toBeVisible();
  await page.getByTestId('personal-modal-close').click();
  await expect(plugins.getByTestId('personal-preset-connect-exa')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 560 });
  await expect(plugins.getByTestId('im-plugins-search')).toBeInViewport();
  assert.ok(await plugins.getByTestId('im-plugins-scroll').evaluate(node => node.scrollWidth <= node.clientWidth + 1));
  check('a new connection does not silently authorize chats and the catalog fits a narrow window');

  step = 'check the narrow dark discovery layout';
  page = await workspacePage({ viewport: { width: 390, height: 844 }, colorScheme: 'dark', hasTouch: true });
  const narrowSearch = await openDiscovery(page);
  await expect(narrowSearch).toBeInViewport();
  await narrowSearch.fill('生图');
  await expect(page.getByTestId('discovery-result-hubvibe')).toBeVisible();
  await expect(page.getByTestId('discovery-result-glyphcall')).toBeVisible();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), '390px layout must not overflow horizontally');
  assert.ok(await page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches));
  await screenshot('mobile-dark-capability-matches');
  await paste(narrowSearch, cardAddress);
  const narrowPreview = page.getByTestId('discovery-preview');
  const narrowConfirm = narrowPreview.getByTestId('discovery-preview-confirm');
  await expect(narrowConfirm).toBeInViewport();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), '390px preview must not overflow horizontally');
  await screenshot('mobile-dark-a2a-preview');
  await narrowPreview.getByTestId('discovery-preview-close').click();
  await expect(narrowSearch).toHaveValue('生图');
  check('390px dark layout exposes search results and connection confirmation with no horizontal overflow');

  step = 'confirm a synthetic device invitation';
  const beforeNodeConnect = connectionIds();
  await narrowSearch.fill('');
  await narrowSearch.pressSequentially(JSON.stringify({ url: providerOrigin, token: nodeToken }));
  await expect(narrowSearch).toHaveAttribute('type', 'password');
  assert.deepEqual(connectionIds(), beforeNodeConnect);
  await narrowSearch.press('Enter');
  await expect(narrowPreview).toContainText(nodeName);
  await expect(narrowPreview).toContainText(nodeAgentName);
  await expect(narrowPreview).not.toContainText(nodeToken);
  assert.ok(!(await narrowSearch.inputValue()).includes(nodeToken));
  assert.deepEqual(nodeReads, [true], 'preview uses one authenticated manifest read');
  assert.deepEqual(connectionIds(), beforeNodeConnect);
  assert.equal(app.store.get('remote_node', nodeId), null);
  expandedNodeRoster = true;
  await narrowConfirm.click();
  await expect(page.getByTestId('discovery-error')).toBeVisible();
  assert.deepEqual(connectionIds(), beforeNodeConnect);
  failUpcomingNodeRead = true;
  await page.getByTestId('discovery-preview-retry').click();
  await expect(page.getByTestId('discovery-error')).toBeVisible();
  await page.getByTestId('discovery-preview-retry').click();
  await expect(page.getByTestId('discovery-device-agent-codex')).toBeChecked();
  await expect(page.getByTestId('discovery-device-agent-pi')).not.toBeChecked();
  await narrowConfirm.click();
  await expect.poll(() => app.store.get('remote_node', nodeId)?.id).toBe(nodeId);
  assert.equal(app.store.list('connection').filter(connection => connection.node?.id === nodeId).length, 1);
  assert.ok(nodeReads.length >= 4 && nodeReads.every(Boolean));
  check('an authenticated device invitation hides its token and a changed roster requires reconfirmation without widening the selection');

  assert.deepEqual(unexpectedCalls, [], 'only metadata discovery and the explicitly sent synthetic A2A trial may contact the fixtures');
  assert.deepEqual(pageErrors, [], 'browser page errors');
  check('no browser exceptions, background dispatch, or tool execution');
  completed = true;
} catch (error) {
  await screenshot('failure').catch(() => {});
  throw new Error(`Discovery browser Eval failed at "${step}" (evidence: ${evidence})`, { cause: error });
} finally {
  const shutdown = await Promise.allSettled([browser?.close(), app?.close()]);
  const shutdownErrors = shutdown.flatMap(outcome => outcome.status === 'rejected'
    ? [outcome.reason instanceof Error ? outcome.reason.message : 'Shutdown failed'] : []);
  if (shutdownErrors.length) {
    completed = false;
    step = 'shutdown';
    process.exitCode = 1;
  } else if (completed) check('browser and workspace close cleanly with an active event stream');
  provider.closeAllConnections();
  if (provider.listening) {
    await new Promise(resolveClose => provider.close(resolveClose));
  }
  await rm(dataDir, { recursive: true, force: true });
  await writeFile(join(evidence, 'report.json'), JSON.stringify({
    synthetic: true, completed, ...(completed ? {} : { failedStep: step }), checks,
    a2aMetadataReads: cardReads.length, a2aTrialRequests: trialCalls.length, authenticatedNodeReads: nodeReads.filter(Boolean).length, mcpMethods, unexpectedCalls, pageErrors, shutdownErrors,
  }, null, 2) + '\n');
  console.log(`Evidence: ${evidence}`);
}
