import { syntheticCodex } from './fixtures/local-reply.mjs';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchDesktopTest } from './desktop-test-env.mjs';

// A synthetic authorization server and MCP service stand in for Notion or
// Linear, so the hidden desktop window exercises the real discovery,
// registration, PKCE, loopback callback, cancellation and revocation paths
// without any account.
const requireDesktop = createRequire(new URL('../apps/desktop/package.json', import.meta.url));
const { _electron, expect } = requireDesktop('@playwright/test');
const evidence = process.env.AGENTROOM_EVIDENCE_DIR || process.env.DEV_ARTIFACT_DIR;
assert.ok(evidence && isAbsolute(evidence), 'Set an absolute evidence directory');
await mkdir(evidence, { recursive: true });
const profile = await mkdtemp(join(evidence, 'oauth-native-profile-'));
// A synthetic CLI answers only the local registration challenge.
const codexStub = join(profile, 'codex');
await writeFile(codexStub, syntheticCodex);
await chmod(codexStub, 0o755);
const desktopRoot = fileURLToPath(new URL('../apps/desktop/', import.meta.url));
const base64url = value => createHash('sha256').update(value).digest('base64url');
const tool = { name: 'synthetic_read', description: 'Read synthetic record', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, additionalProperties: false } };
const tools = [tool,
  { name: 'synthetic_write', description: 'Write synthetic record', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, additionalProperties: false } },
  { name: 'synthetic_search', description: 'Search synthetic records', inputSchema: { type: 'object', properties: { query: { type: 'string' } }, additionalProperties: false } },
  { name: 'synthetic_list', description: 'List synthetic records', inputSchema: { type: 'object', properties: {}, additionalProperties: false } }];

const valid = new Set(), calls = { token: 0, register: 0, revoke: 0 };
let challenge = null, issued = 0, agentCardChallenge = false;
const service = createServer(async (request, response) => {
  const url = new URL(request.url, 'http://127.0.0.1');
  let raw = ''; for await (const chunk of request) raw += chunk;
  const origin = `http://127.0.0.1:${service.address().port}`;
  const json = (status, body, headers = {}) => { response.writeHead(status, { 'content-type': 'application/json', ...headers }); response.end(JSON.stringify(body)); };
  // Two endpoints share one authorization server, so a second address can
  // start its own flow while the first connection stays saved.
  const endpoint = ['/mcp', '/mcp-two'].includes(url.pathname) ? url.pathname : null;
  if (endpoint) {
    const token = (request.headers.authorization || '').slice(7);
    if (!valid.has(token)) return json(401, { error: 'unauthorized' }, { 'www-authenticate': `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource${endpoint}"` });
    const rpc = JSON.parse(raw);
    if (rpc.method === 'notifications/initialized') { response.writeHead(202).end(); return; }
    const result = rpc.method === 'initialize' ? { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'synthetic-oauth' } }
      : rpc.method === 'tools/list' ? { tools }
      : { content: [{ type: 'text', text: 'SYNTHETIC_OK' }] };
    return json(200, { jsonrpc: '2.0', id: rpc.id, result });
  }
  const resource = url.pathname.startsWith('/.well-known/oauth-protected-resource') ? url.pathname.slice('/.well-known/oauth-protected-resource'.length) : null;
  if (['/mcp', '/mcp-two'].includes(resource)) return json(200, { resource: `${origin}${resource}`, authorization_servers: [origin], scopes_supported: ['read'] });
  if (url.pathname === '/.well-known/oauth-authorization-server') {
    return json(200, { issuer: origin, authorization_endpoint: `${origin}/authorize`, token_endpoint: `${origin}/token`, registration_endpoint: `${origin}/register`,
      revocation_endpoint: `${origin}/revoke`, code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'] });
  }
  if (url.pathname === '/register') { calls.register++; return json(201, { client_id: `synthetic-client-${calls.register}` }); }
  if (url.pathname === '/token') {
    calls.token++;
    const form = new URLSearchParams(raw);
    assert.ok([`${origin}/mcp`, `${origin}/mcp-two`].includes(form.get('resource')), `unexpected resource ${form.get('resource')}`);
    if (form.get('grant_type') === 'authorization_code') assert.equal(base64url(form.get('code_verifier')), challenge);
    issued++;
    const accessToken = `synthetic-access-token-${issued}`, refreshToken = `synthetic-refresh-token-${issued}`;
    valid.add(accessToken); valid.add(refreshToken);
    return json(200, { access_token: accessToken, refresh_token: refreshToken, token_type: 'Bearer', expires_in: 3600 });
  }
  if (url.pathname === '/revoke') { calls.revoke++; response.writeHead(200).end('{}'); return; }
  // An Agent Card that demands a token shares the refusal code with an MCP
  // handshake, but has no browser route.
  if (agentCardChallenge && url.pathname.startsWith('/.well-known/agent')) return json(401, { error: 'unauthorized' });
  response.writeHead(404).end();
});

let application, serviceUrl, secondServiceUrl;
try {
  service.listen(0, '127.0.0.1');
  await once(service, 'listening');
  serviceUrl = `http://127.0.0.1:${service.address().port}/mcp`;
  secondServiceUrl = `http://127.0.0.1:${service.address().port}/mcp-two`;
  application = await launchDesktopTest(_electron, {
    args: [desktopRoot],
    env: {
      ...process.env,
      AGENTSTUDIO_WORKSPACE: 'personal',
      AGENTSTUDIO_USER_DATA_DIR: profile,
      AGENTSTUDIO_MOCK_KEYCHAIN: '1',
      AGENTSTUDIO_CODEX_BIN: codexStub,
      AGENTSTUDIO_CLAUDE_BIN: join(profile, 'no-claude'),
      AGENTSTUDIO_PI_BIN: join(profile, 'no-pi'),
      AGENTSTUDIO_GEMINI_BIN: join(profile, 'no-gemini'),
      AGENTSTUDIO_OPENCODE_BIN: join(profile, 'no-opencode'),
    },
    timeout: 30_000,
  });
  const page = await application.firstWindow();
  await expect(page.getByTestId('im-app')).toBeVisible();
  const request = async (path, body) => page.evaluate(({ path, body }) => window.agentStudioPersonal.request({
    path: '/api' + path, method: body ? 'POST' : 'GET', ...(body && { body }),
  }), { path, body });
  const onboarding = await request('/workspace/onboarding', { action: 'complete', name: '授权验收', clientId: 'synthetic-native-oauth-onboarding' });
  assert.equal(onboarding.status, 200, onboarding.body?.error?.code);

  await page.getByTestId('im-settings').click();
  await page.getByTestId('personal-tab-connections').click();
  await expect(page.getByTestId('personal-preset-authorize-notion')).toBeVisible();
  await expect(page.getByTestId('personal-preset-authorize-linear')).toBeVisible();
  await expect(page.getByTestId('personal-preset-authorize-gitlab')).toBeVisible();
  await expect(page.getByTestId('personal-preset-authorize-sentry')).toBeVisible();
  await expect(page.getByTestId('personal-preset-authorize-supabase')).toBeVisible();
  await expect(page.getByTestId('personal-preset-token-github')).toBeVisible();
  await expect(page.getByTestId('personal-preset-connect-deepwiki')).toBeVisible();
  console.log('PASS the service catalog offers browser authorization, a token form and public connects');

  const flow = page.getByTestId('personal-oauth-flow');
  const authorize = async ({ settleWaitMs = 0 } = {}) => {
    await expect(flow).toBeVisible();
    await flow.locator('summary').click();
    const authorization = new URL(await page.getByTestId('personal-oauth-link').inputValue());
    assert.equal(authorization.origin, new URL(serviceUrl).origin, 'authorization must stay on the service origin');
    challenge = authorization.searchParams.get('code_challenge');
    assert.ok(challenge, 'PKCE challenge is required');
    const redirect = new URL(authorization.searchParams.get('redirect_uri'));
    assert.equal(redirect.hostname, '127.0.0.1', 'callback must stay on loopback');
    redirect.search = new URLSearchParams({ code: 'synthetic-code', state: authorization.searchParams.get('state') }).toString();
    if (settleWaitMs) await new Promise(resolve => setTimeout(resolve, settleWaitMs));
    const callback = await fetch(redirect);
    assert.equal(callback.status, 200);
    assert.ok(!(await callback.text()).includes('synthetic-access-token'));
    await expect(flow).toContainText('授权完成', { timeout: 20_000 });
  };

  await page.getByTestId('personal-add-mcp').click();
  await page.getByTestId('personal-connection-name').fill('合成授权服务');
  await page.getByTestId('personal-connection-url').fill(serviceUrl);
  await page.getByTestId('personal-mcp-authorize').click();
  // A person needs longer than one poll interval to finish in the browser, so
  // the panel has to keep polling while it waits.
  await authorize({ settleWaitMs: 4000 });
  console.log('PASS the hidden desktop window runs discovery, registration, PKCE and the loopback callback');

  const connections = (await request('/connections')).body.connections;
  const connection = connections.find(item => item.type === 'mcp');
  assert.ok(connection, 'the authorized service is saved');
  assert.equal(connection.auth.configured, true);
  assert.equal(connection.oauth, true);
  assert.ok(!JSON.stringify(connections).includes('synthetic-access-token'), 'no token in the public connection list');
  assert.equal(calls.token, 1);
  await expect(page.getByTestId(`personal-connection-reauthorize-${connection.id}`)).toBeVisible();
  await page.screenshot({ path: join(evidence, 'oauth-native-authorized.png') });

  // The owner revokes the grant on the service side. A hand-added connection
  // has no catalog row, so its own row has to report the state and offer to
  // authorize again.
  valid.delete('synthetic-access-token-1');
  const lapsed = await request(`/connections/${connection.id}/tools`);
  assert.equal(lapsed.status, 401, lapsed.body?.error?.code);
  await expect(page.getByTestId(`personal-connection-stale-${connection.id}`)).toBeVisible({ timeout: 15_000 });
  await page.screenshot({ path: join(evidence, 'oauth-native-lapsed.png') });

  // The chat tools panel is the other place a connection is offered, and it
  // needs a chat with a local Agent.
  const added = await request('/contacts/local', { agentIds: ['codex'], clientId: 'synthetic-native-oauth-agent' });
  assert.equal(added.status, 200, added.body?.error?.code);
  const chat = await request('/chats', { kind: 'direct', memberIds: ['agent_codex'], clientId: 'synthetic-native-oauth-chat' });
  assert.equal(chat.status, 201, chat.body?.error?.code);
  await page.keyboard.press('Escape');
  await page.locator('button.im-chat-row', { hasText: chat.body.title }).first().click();
  await page.getByTestId('im-open-quick-chat-tools').click();
  await expect(page.getByTestId('im-quick-chat-tools')).toBeVisible();
  await expect(page.getByTestId('im-quick-chat-tool-stale-hint')).toContainText(connection.name);
  await expect(page.getByTestId(`im-quick-chat-tool-stale-${connection.id}`)).toBeVisible();
  await page.screenshot({ path: join(evidence, 'oauth-native-chat-tools-lapsed.png') });

  // A pasted address that needs a grant has no other way out of this panel.
  await page.getByTestId('im-quick-chat-tool-address').fill(secondServiceUrl);
  await page.getByTestId('im-quick-chat-tool-preview').click();
  await expect(page.getByTestId('im-quick-chat-tool-error')).toContainText('浏览器授权');
  await expect(page.getByTestId('im-quick-chat-tool-authorize-settings')).toBeVisible();
  // The address travels with the hand-off, so Settings does not ask for it twice.
  await page.getByTestId('im-quick-chat-tool-authorize-settings').click();
  await expect(page.getByTestId('personal-connection-url')).toHaveValue(secondServiceUrl);
  await page.getByTestId('personal-tab-connections').click();
  await expect(page.getByTestId(`personal-connection-stale-${connection.id}`)).toBeVisible();
  console.log('PASS the chat tools panel reports the lapsed authorization and carries the pasted address into settings');

  await page.getByTestId(`personal-connection-reauthorize-${connection.id}`).click();
  await authorize();
  await expect(page.getByTestId(`personal-connection-stale-${connection.id}`)).toBeHidden({ timeout: 15_000 });
  assert.equal(calls.token, 2);
  assert.equal(calls.register, 2);
  assert.equal((await request('/connections')).body.connections.filter(item => item.type === 'mcp').length, 1);
  console.log('PASS a lapsed hand-added connection reports its state and is authorized again from its own row');

  // With the grant renewed, the same panel attaches the connection to the chat.
  await page.keyboard.press('Escape');
  await page.locator('button.im-chat-row', { hasText: chat.body.title }).first().click();
  await page.getByTestId('im-open-quick-chat-tools').click();
  await page.getByTestId(`im-quick-chat-tool-attach-${connection.id}`).click();
  await expect(page.getByTestId(`im-quick-chat-tool-enabled-${connection.id}`)).toBeVisible();
  await page.screenshot({ path: join(evidence, 'oauth-native-chat-tools-attached.png') });
  console.log('PASS the chat tools panel attaches the reauthorized connection to this chat');

  // An Agent Card that demands a token answers with the same refusal code as an
  // MCP handshake, and only the MCP one can be authorized in a browser.
  agentCardChallenge = true;
  await page.getByTestId('im-quick-chat-tool-address').fill(`${new URL(serviceUrl).origin}/agent`);
  await page.getByTestId('im-quick-chat-tool-preview').click();
  await expect(page.getByTestId('im-quick-chat-tool-error')).toContainText('访问令牌');
  await expect(page.getByTestId('im-quick-chat-tool-authorize-settings')).toBeHidden();
  agentCardChallenge = false;
  console.log('PASS an Agent Card that demands a token is not offered browser authorization');
  await page.keyboard.press('Escape');
  await page.getByTestId('im-settings').click();
  await page.getByTestId('personal-tab-connections').click();

  // Narrowing a scope by typing names is impractical without the catalog the
  // service itself offers.
  const editor = `personal-mcp-access-${connection.id}`;
  await page.getByTestId(`${editor}-toggle`).click();
  await page.getByTestId(`${editor}-tools-toggle`).click();
  await page.getByTestId(`${editor}-tools-load`).click();
  await expect(page.getByTestId(`${editor}-tool-synthetic_read`)).toBeVisible({ timeout: 15_000 });
  // A service with more than a few tools can be narrowed by name or description.
  await page.getByTestId(`${editor}-tools-filter`).fill('write');
  await expect(page.getByTestId(`${editor}-tool-synthetic_write`)).toBeVisible();
  await expect(page.getByTestId(`${editor}-tool-synthetic_read`)).toBeHidden();
  // The filter only hides rows; a ticked tool is still the one that is saved.
  await page.getByTestId(`${editor}-tool-synthetic_write`).check();
  await expect(page.getByTestId(`${editor}-tools`)).toHaveValue('synthetic_write');
  await page.getByTestId(`${editor}-tool-synthetic_write`).uncheck();
  await expect(page.getByTestId(`${editor}-tools`)).toHaveValue('');
  // An empty list allows every tool, so the editor says so when it happens,
  // and stops saying so once a tool is ticked again.
  await expect(page.getByTestId(`${editor}-tools-emptied`)).toBeVisible();
  await page.getByTestId(`${editor}-tool-synthetic_write`).check();
  await expect(page.getByTestId(`${editor}-tools-emptied`)).toHaveCount(0);
  await page.getByTestId(`${editor}-tool-synthetic_write`).uncheck();
  await expect(page.getByTestId(`${editor}-tools-emptied`)).toBeVisible();
  await page.getByTestId(`${editor}-tools-filter`).fill('');
  await expect(page.getByTestId(`${editor}-tool-synthetic_read`)).toBeVisible();
  // A name the service does not offer is ticked nowhere and permits nothing.
  // Removing the only names in the list would allow every tool instead, so
  // that one click is not offered.
  await page.getByTestId(`${editor}-tools`).fill('not_offered');
  await expect(page.getByTestId(`${editor}-tools-emptied`)).toHaveCount(0);
  await expect(page.getByTestId(`${editor}-tools-unlisted-all`)).toBeVisible();
  await expect(page.getByTestId(`${editor}-tools-unlisted-remove`)).toHaveCount(0);
  await page.getByTestId(`${editor}-tools`).fill('synthetic_read\nnot_offered');
  await expect(page.getByTestId(`${editor}-tools-unlisted`)).toContainText('not_offered');
  await page.getByTestId(`${editor}-tools-unlisted-remove`).click();
  await expect(page.getByTestId(`${editor}-tools`)).toHaveValue('synthetic_read');
  await expect(page.getByTestId(`${editor}-tools-unlisted`)).toHaveCount(0);
  // Every panel that shows the same scope has to hear about a save.
  await page.evaluate(() => { window.syntheticAccessChanged = 0; window.addEventListener('agentroom:mcp-access-changed', () => { window.syntheticAccessChanged++; }); });
  await page.getByTestId(`${editor}-tool-synthetic_read`).check();
  await expect(page.getByTestId(`${editor}-tools`)).toHaveValue('synthetic_read');
  await page.getByTestId(`${editor}-save`).click();
  await expect.poll(async () => (await request('/mcp/access')).body.connections.find(item => item.id === connection.id)?.access.toolNames, { timeout: 15_000 }).toEqual(['synthetic_read']);
  await expect.poll(() => page.evaluate(() => window.syntheticAccessChanged)).toBe(1);
  await page.screenshot({ path: join(evidence, 'oauth-native-tool-scope.png') });
  console.log('PASS the scope editor reads the service catalog and narrows the allowed tools by name');

  // A second authorization of the same address would leave two connections
  // that differ only by credential.
  await page.getByTestId('personal-add-mcp').click();
  await page.getByTestId('personal-connection-url').fill(serviceUrl);
  await page.getByTestId('personal-mcp-authorize').click();
  await expect(page.getByTestId('personal-integrations-error')).toContainText('已有浏览器授权的连接');
  assert.equal(calls.register, 2, 'a refused start registers nothing');
  assert.equal((await request('/connections')).body.connections.filter(item => item.type === 'mcp').length, 1);
  console.log('PASS a second authorization of the same address is refused');

  await page.getByTestId('personal-connection-name').fill('要取消的授权');
  await page.getByTestId('personal-connection-url').fill(secondServiceUrl);
  await page.getByTestId('personal-mcp-authorize').click();
  await expect(page.getByTestId('personal-oauth-cancel')).toBeVisible();
  await page.getByTestId('personal-oauth-cancel').click();
  await expect(page.getByTestId('personal-oauth-flow')).toBeHidden();
  // A cancelled attempt must not cost the address the user pasted.
  await expect(page.getByTestId('personal-connection-url')).toHaveValue(secondServiceUrl);
  assert.equal((await request('/connections')).body.connections.filter(item => item.type === 'mcp').length, 1);
  console.log('PASS cancelling a flow leaves no second connection and keeps the address');

  // A refusal in the browser has to read as a refusal: our own words, no
  // ready styling, nothing exchanged, and a way to start again from the same
  // panel.
  const tokensBeforeDenial = calls.token;
  const inView = () => flow.evaluate(node => { const box = node.getBoundingClientRect(); return box.top >= 0 && box.bottom <= window.innerHeight; });
  const scrollTop = () => page.evaluate(() => document.querySelector('.preferences-content')?.scrollTop ?? -1);
  await page.getByTestId('personal-connection-name').fill('被拒绝的授权');
  await page.getByTestId('personal-connection-url').fill(secondServiceUrl);
  await page.getByTestId('personal-mcp-authorize').click();
  await expect(flow).toBeVisible();
  await flow.locator('summary').click();
  const denied = new URL(await page.getByTestId('personal-oauth-link').inputValue());
  const deniedRedirect = new URL(denied.searchParams.get('redirect_uri'));
  deniedRedirect.search = new URLSearchParams({ error: 'access_denied', error_description: 'synthetic-service-words', state: denied.searchParams.get('state') }).toString();
  // Put the panel out of view first, so the assertion after the refusal can
  // only pass if the app itself brought it back.
  await page.evaluate(() => document.querySelector('.preferences-content')?.scrollTo({ top: 0 }));
  assert.equal(await scrollTop(), 0, 'the settings area starts at the top');
  assert.equal(await inView(), false, 'the waiting panel starts out of view');
  assert.equal((await fetch(deniedRedirect)).status, 200);
  await expect(flow).toContainText('请在浏览器核对账号和访问权限后重试', { timeout: 20_000 });
  await expect(page.getByTestId('personal-oauth-error-code')).toContainText('access_denied');
  await expect(flow).not.toContainText('synthetic-service-words');
  assert.ok(await flow.evaluate(node => node.classList.contains('flow-failed')), 'a refused attempt is not styled as ready');
  await expect(page.getByTestId('personal-oauth-retry')).toBeVisible();
  // The restored address form sits above the catalog, so the panel that says
  // why the attempt ended has to bring itself into view.
  await expect.poll(inView, { timeout: 10_000 }).toBe(true);
  assert.ok((await scrollTop()) > 0, 'the app scrolled the settled panel into view');
  await page.screenshot({ path: join(evidence, 'oauth-native-denied.png') });
  assert.equal(calls.token, tokensBeforeDenial, 'a refusal exchanges nothing');
  assert.equal((await request('/connections')).body.connections.filter(item => item.type === 'mcp').length, 1);
  await page.getByTestId('personal-oauth-retry').click();
  await expect(page.getByTestId('personal-oauth-cancel')).toBeVisible();
  await page.getByTestId('personal-oauth-cancel').click();
  await expect(page.getByTestId('personal-oauth-flow')).toBeHidden();
  await expect(page.getByTestId('personal-connection-url')).toHaveValue(secondServiceUrl);

  // A refusal this app caused cannot succeed on a second attempt, so it is not
  // offered as something to start again.
  await page.getByTestId('personal-connection-name').fill('范围不被接受的授权');
  await page.getByTestId('personal-connection-url').fill(secondServiceUrl);
  await page.getByTestId('personal-mcp-authorize').click();
  await expect(flow).toBeVisible();
  await flow.locator('summary').click();
  const refused = new URL(await page.getByTestId('personal-oauth-link').inputValue());
  const refusedRedirect = new URL(refused.searchParams.get('redirect_uri'));
  refusedRedirect.search = new URLSearchParams({ error: 'invalid_scope', state: refused.searchParams.get('state') }).toString();
  assert.equal((await fetch(refusedRedirect)).status, 200);
  await expect(flow).toContainText('重新发起也会得到同样的结果', { timeout: 20_000 });
  await expect(page.getByTestId('personal-oauth-error-code')).toContainText('invalid_scope');
  await expect(page.getByTestId('personal-oauth-retry')).toHaveCount(0);
  assert.equal(calls.token, tokensBeforeDenial, 'a refusal exchanges nothing');
  assert.equal((await request('/connections')).body.connections.filter(item => item.type === 'mcp').length, 1);
  await flow.getByRole('button', { name: '关闭授权进度' }).click();
  await expect(page.getByTestId('personal-oauth-flow')).toBeHidden();
  console.log('PASS a refusal in the browser says so, keeps the service text out and can be started again');


  // A pasted address that refuses the handshake has to say what is missing and
  // offer the browser route, instead of reporting an unconfirmed result.
  await page.getByTestId('personal-connection-name').fill('需要授权的服务');
  await page.getByTestId('personal-connection-url').fill(secondServiceUrl);
  await page.getByTestId('personal-connection-save').click();
  await expect(page.getByTestId('personal-integrations-error')).toContainText('浏览器授权');
  await expect(page.getByTestId('personal-mcp-authorize-error')).toBeVisible();
  await expect(page.getByTestId('personal-mcp-authorize')).toBeHidden();
  await page.screenshot({ path: join(evidence, 'oauth-native-handshake-refused.png') });
  await page.getByTestId('personal-mcp-authorize-error').click();
  await expect(page.getByTestId('personal-oauth-flow')).toBeVisible();
  await page.getByTestId('personal-oauth-cancel').click();
  await expect(page.getByTestId('personal-oauth-flow')).toBeHidden();
  assert.equal((await request('/connections')).body.connections.filter(item => item.type === 'mcp').length, 1);
  console.log('PASS a refused handshake offers browser authorization instead of an unconfirmed result');

  // Editing the address must not leave the browser route offered for the old one.
  await page.getByTestId('personal-connection-name').fill('再次被拒的服务');
  await page.getByTestId('personal-connection-save').click();
  await expect(page.getByTestId('personal-mcp-authorize-error')).toBeVisible();
  await page.getByTestId('personal-connection-url').fill(serviceUrl);
  await expect(page.getByTestId('personal-mcp-authorize-error')).toBeHidden();
  await expect(page.getByTestId('personal-integrations-error')).toBeHidden();
  await expect(page.getByTestId('personal-mcp-authorize')).toBeVisible();
  await page.getByTestId('personal-connection-cancel').click();
  console.log('PASS editing the address clears the refusal and the route it offered');

  // The automatic form cannot authorize in a browser, so it hands the address
  // to the typed form instead of promising a route it does not have.
  await page.getByTestId('personal-own-service').click();
  await page.getByTestId('personal-own-service-url').fill(secondServiceUrl);
  await page.getByTestId('personal-own-service-save').click();
  await expect(page.getByTestId('personal-integrations-error')).toContainText('浏览器授权');
  await expect(page.getByTestId('personal-own-service-authorize')).toBeVisible();
  await page.getByTestId('personal-own-service-authorize').click();
  await expect(page.getByTestId('personal-connection-url')).toHaveValue(secondServiceUrl);
  await expect(page.getByTestId('personal-mcp-authorize')).toBeVisible();
  await page.getByTestId('personal-connection-cancel').click();
  console.log('PASS the automatic form hands a browser-authorized address to the typed MCP form');

  // The scope editor is the other place a lapsed grant shows up. A warning
  // without a way out leaves the owner to guess where the button is.
  valid.delete('synthetic-access-token-2');
  const lapsedAgain = await request(`/connections/${connection.id}/tools`);
  assert.equal(lapsedAgain.status, 401, lapsedAgain.body?.error?.code);
  const scopeEditor = `personal-mcp-access-${connection.id}`;
  // The editor is a disclosure the scope step above left open, so opening it
  // again would close it.
  if (!(await page.getByTestId(`${scopeEditor}-form`).isVisible())) await page.getByTestId(`${scopeEditor}-toggle`).click();
  await expect(page.getByTestId(`${scopeEditor}-stale`)).toBeVisible({ timeout: 15_000 });
  // The renderer reaches the workspace through the preload bridge, so a new
  // flow is found in the workspace's own store instead of on the wire.
  const storePath = join(profile, 'personal', 'personal.sqlite');
  assert.ok(existsSync(storePath), `a new flow is recorded in the workspace store: ${storePath}`);
  const waitingFlow = () => {
    try {
      const db = new DatabaseSync(storePath, { readOnly: true });
      try {
        return db.prepare("SELECT body FROM documents WHERE kind='mcp_oauth_flow'").all()
          .map(row => JSON.parse(row.body)).filter(flow => flow.status === 'waiting' && flow.replaces === connection.id).at(-1) ?? null;
      } finally { db.close(); }
    } catch { return null; }
  };
  await page.getByTestId(`${scopeEditor}-reauthorize`).click();
  await expect(page.getByTestId(`${scopeEditor}-reauthorize`)).toHaveText('正在等待浏览器授权…');
  await expect.poll(waitingFlow, { timeout: 15_000 }).toBeTruthy();
  const started = waitingFlow();
  const renewed = new URL((await request(`/integrations/oauth/flows/${started.id}`)).body.authorizationUrl);
  assert.equal(renewed.origin, new URL(serviceUrl).origin, 'authorization must stay on the service origin');
  challenge = renewed.searchParams.get('code_challenge');
  const renewedCallback = new URL(renewed.searchParams.get('redirect_uri'));
  renewedCallback.search = new URLSearchParams({ code: 'synthetic-code', state: renewed.searchParams.get('state') }).toString();
  assert.equal((await fetch(renewedCallback)).status, 200);
  await expect(page.getByTestId(`${scopeEditor}-stale`)).toBeHidden({ timeout: 20_000 });
  await expect.poll(() => page.evaluate(() => window.syntheticAccessChanged)).toBe(2);
  console.log('PASS the scope editor offers to authorize a lapsed grant again, not only the warning');

  // A flow started in the editor keeps its loopback listener open until it
  // settles, so it can be ended there too.
  valid.delete(`synthetic-access-token-${issued}`);
  const lapsedTwice = await request(`/connections/${connection.id}/tools`);
  assert.equal(lapsedTwice.status, 401, lapsedTwice.body?.error?.code);
  await expect(page.getByTestId(`${scopeEditor}-stale`)).toBeVisible({ timeout: 15_000 });
  await page.getByTestId(`${scopeEditor}-reauthorize`).click();
  await expect(page.getByTestId(`${scopeEditor}-reauthorize`)).toHaveText('正在等待浏览器授权…');
  await page.getByTestId(`${scopeEditor}-reauthorize-cancel`).click();
  await expect(page.getByTestId(`${scopeEditor}-reauthorize`)).toHaveText('重新授权');
  await expect.poll(waitingFlow, { timeout: 15_000 }).toBeNull();
  // A poll that outlived the cancellation would report the settled flow as an
  // error here, so the absence is checked after more than one poll interval.
  await page.waitForTimeout(2500);
  await expect(page.getByTestId(`${scopeEditor}-reauthorize-error`)).toHaveCount(0);
  await expect(page.getByTestId(`${scopeEditor}-stale`)).toBeVisible();
  console.log('PASS the scope editor can end the authorization it started');
  await page.getByTestId(`personal-connection-remove-${connection.id}`).click();
  assert.equal(calls.revoke, 0, 'opening a review must not revoke a grant');
  await page.getByTestId('personal-removal-confirm').click();
  await expect.poll(async () => (await request('/connections')).body.connections.filter(item => item.type === 'mcp').length, { timeout: 15_000 }).toBe(0);
  assert.equal(calls.revoke, 1, 'the remote grant is revoked once');
  console.log('PASS removing the connection revokes the remote grant');
} finally {
  await application?.close();
  service.closeAllConnections();
  if (service.listening) await new Promise(resolve => service.close(resolve));
  await rm(profile, { recursive: true, force: true });
}
