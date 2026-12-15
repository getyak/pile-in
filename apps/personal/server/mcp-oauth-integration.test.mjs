import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPersonalServer } from './index.mjs';
import { callMCPTool } from './mcp-sdk.mjs';

const base64url = value => createHash('sha256').update(value).digest('base64url');
const tool = { name: 'synthetic_read', description: 'Read synthetic record', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, additionalProperties: false } };

async function syntheticService(t, { expiresIn = 3600, rejectRefresh = false } = {}) {
  const valid = new Set(), calls = { token: 0, register: 0, revoke: 0, tool: 0 };
  let challenge = null, issued = 0;
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    let raw = ''; for await (const chunk of request) raw += chunk;
    const origin = `http://127.0.0.1:${server.address().port}`;
    const json = (status, body, headers = {}) => { response.writeHead(status, { 'content-type': 'application/json', ...headers }); response.end(JSON.stringify(body)); };
    if (url.pathname === '/mcp') {
      const token = (request.headers.authorization || '').slice(7);
      if (!valid.has(token)) {
        return json(401, { error: 'unauthorized' }, { 'www-authenticate': `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"` });
      }
      const rpc = JSON.parse(raw);
      if (rpc.method === 'notifications/initialized') { response.writeHead(202).end(); return; }
      if (rpc.method === 'tools/call') calls.tool++;
      const result = rpc.method === 'initialize' ? { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'synthetic-oauth' } }
        : rpc.method === 'tools/list' ? { tools: [tool] }
        : { content: [{ type: 'text', text: 'SYNTHETIC_OK' }] };
      return json(200, { jsonrpc: '2.0', id: rpc.id, result });
    }
    if (url.pathname === '/.well-known/oauth-protected-resource/mcp') return json(200, { resource: `${origin}/mcp`, authorization_servers: [origin], scopes_supported: ['read'] });
    if (url.pathname === '/.well-known/oauth-authorization-server') {
      return json(200, { issuer: origin, authorization_endpoint: `${origin}/authorize`, token_endpoint: `${origin}/token`, registration_endpoint: `${origin}/register`,
        revocation_endpoint: `${origin}/revoke`, code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'] });
    }
    if (url.pathname === '/register') { calls.register++; return json(201, { client_id: `synthetic-client-${calls.register}` }); }
    if (url.pathname === '/token') {
      calls.token++;
      const form = new URLSearchParams(raw);
      assert.equal(form.get('resource'), `${origin}/mcp`);
      if (form.get('grant_type') === 'authorization_code') assert.equal(base64url(form.get('code_verifier')), challenge);
      if (form.get('grant_type') === 'refresh_token' && rejectRefresh) return json(400, { error: 'invalid_grant' });
      issued++;
      const accessToken = `synthetic-access-token-${issued}`, refreshToken = `synthetic-refresh-token-${issued}`;
      valid.add(accessToken); valid.add(refreshToken);
      return json(200, { access_token: accessToken, refresh_token: refreshToken, token_type: 'Bearer', expires_in: expiresIn });
    }
    if (url.pathname === '/revoke') { calls.revoke++; response.writeHead(200).end('{}'); return; }
    response.writeHead(404).end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  return { url: `http://127.0.0.1:${server.address().port}/mcp`, calls, valid, rememberChallenge: value => { challenge = value; } };
}

test('the workspace API authorizes a remote MCP service end to end and revokes it on removal', { timeout: 30_000 }, async t => {
  const service = await syntheticService(t);
  const dataDir = await mkdtemp(join(tmpdir(), 'mcp-oauth-api-'));
  const app = await createPersonalServer({ dataDir, port: 0, codexCommand: '/synthetic/no-real-cli', discoverLocalAgents: async () => ({ agents: [] }) });
  await app.listen();
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const api = async (path, body, method) => {
    const response = await fetch(`http://127.0.0.1:${app.address().port}/api${path}`,
      body === undefined && !method ? {} : { method: method ?? 'POST', headers: { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, body: await response.json() };
  };

  const started = await api('/integrations/oauth/start', { url: service.url, name: 'Synthetic OAuth' });
  assert.equal(started.status, 201);
  const authorization = new URL(started.body.authorizationUrl);
  service.rememberChallenge(authorization.searchParams.get('code_challenge'));
  const redirect = new URL(authorization.searchParams.get('redirect_uri'));
  redirect.search = new URLSearchParams({ code: 'synthetic-code', state: authorization.searchParams.get('state') }).toString();
  const page = await fetch(redirect);
  assert.equal(page.status, 200);
  assert.ok(!(await page.text()).includes('synthetic-access-token'));

  let settled = null;
  for (let attempt = 0; attempt < 100 && !settled; attempt++) {
    const status = await api(`/integrations/oauth/flows/${started.body.id}`);
    if (!['waiting', 'exchanging'].includes(status.body.state)) settled = status.body;
    else await new Promise(resolve => setTimeout(resolve, 25));
  }
  assert.equal(settled?.state, 'ready');
  assert.equal(service.calls.token, 1);

  const connections = (await api('/connections')).body.connections;
  const connection = connections.find(item => item.id === settled.connectionId);
  assert.ok(connection);
  assert.equal(connection.auth.configured, true);
  assert.equal(connection.oauth, true);
  assert.equal(connection.authorization, undefined);
  assert.ok(!JSON.stringify(connections).includes('synthetic-access-token'));

  const tools = await api(`/connections/${connection.id}/tools`);
  assert.equal(tools.status, 200);
  assert.ok(tools.body.tools.some(item => item.name === 'synthetic_read'));
  const approved = app.store.require('connection', connection.id);
  const result = await callMCPTool(app.store, approved, { name: 'synthetic_read', arguments: { id: 'synthetic' } },
    undefined, 'synthetic-approved-read', () => assert.equal(approved.id, connection.id));
  assert.equal(result.content[0].text, 'SYNTHETIC_OK');
  assert.equal(service.calls.tool, 1);

  const integrations = await api('/integrations');
  assert.equal(integrations.body.presets.find(item => item.id === 'notion').auth, 'oauth');
  assert.equal(integrations.body.presets.find(item => item.id === 'github').auth, 'token');
  const rejected = await api('/integrations/connect', { presetId: 'notion' });
  assert.equal(rejected.status, 400);
  assert.equal(rejected.body.error.code, 'preset_requires_oauth');

  const removed = await api(`/connections/${connection.id}`, undefined, 'DELETE');
  assert.equal(removed.status, 200);
  assert.equal(removed.body.remoteRevocation, 'revoked');
  assert.equal(service.calls.revoke, 1);
  assert.ok(!(await api('/connections')).body.connections.some(item => item.id === connection.id));
});
test('a lapsed authorization is reported on the catalog instead of being offered for chats', { timeout: 30_000 }, async t => {
  const service = await syntheticService(t, { expiresIn: 1, rejectRefresh: true });
  const dataDir = await mkdtemp(join(tmpdir(), 'mcp-oauth-stale-'));
  const toolPresets = [{ id: 'synthetic', name: 'Synthetic OAuth', description: '合成服务', type: 'mcp', url: service.url, account: '需要浏览器授权', auth: 'oauth' }];
  const app = await createPersonalServer({ dataDir, port: 0, codexCommand: '/synthetic/no-real-cli', toolPresets, discoverLocalAgents: async () => ({ agents: [] }) });
  await app.listen();
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const api = async (path, body, method) => {
    const response = await fetch(`http://127.0.0.1:${app.address().port}/api${path}`,
      body === undefined && !method ? {} : { method: method ?? 'POST', headers: { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, body: await response.json() };
  };

  const started = await api('/integrations/oauth/start', { presetId: 'synthetic' });
  assert.equal(started.status, 201);
  const authorization = new URL(started.body.authorizationUrl);
  service.rememberChallenge(authorization.searchParams.get('code_challenge'));
  const redirect = new URL(authorization.searchParams.get('redirect_uri'));
  redirect.search = new URLSearchParams({ code: 'synthetic-code', state: authorization.searchParams.get('state') }).toString();
  assert.equal((await fetch(redirect)).status, 200);

  let settled = null;
  for (let attempt = 0; attempt < 100 && !settled; attempt++) {
    const status = await api(`/integrations/oauth/flows/${started.body.id}`);
    if (!['waiting', 'exchanging'].includes(status.body.state)) settled = status.body;
    else await new Promise(resolve => setTimeout(resolve, 25));
  }
  assert.equal(settled?.state, 'ready', settled?.message);
  const connectionId = settled.connectionId;

  const fresh = await api('/mcp/access');
  assert.equal(fresh.body.connections.find(item => item.id === connectionId).authorization, undefined);
  assert.equal(fresh.body.presets.find(item => item.id === 'synthetic').connectionId, connectionId);
  assert.equal(fresh.body.presets.find(item => item.id === 'synthetic').authorization, undefined);

  // The access token already sits inside the refresh window, so the next use
  // renews it; the service refuses and the connection must say so.
  const tools = await api(`/connections/${connectionId}/tools`);
  assert.equal(tools.status, 401);
  assert.equal(tools.body.error.code, 'mcp_authorization_required');
  assert.equal(service.calls.token, 2);

  const lapsed = await api('/mcp/access');
  assert.equal(lapsed.body.connections.find(item => item.id === connectionId).authorization, 'reauthorization_required');
  // A hand-added connection has no catalog row, so its own row reports the state.
  const lapsedRow = (await api('/connections')).body.connections.find(item => item.id === connectionId);
  assert.equal(lapsedRow.oauth, true);
  assert.equal(lapsedRow.authorization, 'reauthorization_required');
  const refused = await api(`/mcp/access/${connectionId}/agent/planner`, { version: 0, action: 'default-allow' });
  assert.equal(refused.status, 401);
  assert.equal(refused.body.error.code, 'mcp_authorization_required');
  assert.equal(lapsed.body.presets.find(item => item.id === 'synthetic').authorization, 'reauthorization_required');
  const integrations = await api('/integrations');
  assert.equal(integrations.body.presets.find(item => item.id === 'synthetic').authorization, 'reauthorization_required');
  assert.ok(!JSON.stringify(lapsed.body).includes('synthetic-access-token'));
});
test('a service that rejects a fresh credential is reported and recovers on the next use', { timeout: 30_000 }, async t => {
  const service = await syntheticService(t);
  const dataDir = await mkdtemp(join(tmpdir(), 'mcp-oauth-rejected-'));
  const app = await createPersonalServer({ dataDir, port: 0, codexCommand: '/synthetic/no-real-cli', discoverLocalAgents: async () => ({ agents: [] }) });
  await app.listen();
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const api = async (path, body, method) => {
    const response = await fetch(`http://127.0.0.1:${app.address().port}/api${path}`,
      body === undefined && !method ? {} : { method: method ?? 'POST', headers: { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, body: await response.json() };
  };

  const started = await api('/integrations/oauth/start', { url: service.url, name: 'Rejected Credential' });
  const authorization = new URL(started.body.authorizationUrl);
  service.rememberChallenge(authorization.searchParams.get('code_challenge'));
  const redirect = new URL(authorization.searchParams.get('redirect_uri'));
  redirect.search = new URLSearchParams({ code: 'synthetic-code', state: authorization.searchParams.get('state') }).toString();
  assert.equal((await fetch(redirect)).status, 200);
  let settled = null;
  for (let attempt = 0; attempt < 100 && !settled; attempt++) {
    const status = await api(`/integrations/oauth/flows/${started.body.id}`);
    if (!['waiting', 'exchanging'].includes(status.body.state)) settled = status.body;
    else await new Promise(resolve => setTimeout(resolve, 25));
  }
  assert.equal(settled?.state, 'ready', settled?.message);
  const connectionId = settled.connectionId;

  // The owner revokes the grant on the service side; our copy is still fresh.
  service.valid.delete('synthetic-access-token-1');
  const rejected = await api(`/connections/${connectionId}/tools`);
  assert.equal(rejected.status, 401);
  assert.equal(rejected.body.error.code, 'mcp_authorization_required');
  assert.equal(service.calls.token, 1, 'a rejected request is not retried with the same credential');
  const catalog = await api('/mcp/access');
  assert.equal(catalog.body.connections.find(item => item.id === connectionId).authorization, 'reauthorization_required');

  const recovered = await api(`/connections/${connectionId}/tools`);
  assert.equal(recovered.status, 200, JSON.stringify(recovered.body));
  assert.ok(recovered.body.tools.some(item => item.name === 'synthetic_read'));
  assert.equal(service.calls.token, 2);
  const renewed = await api('/mcp/access');
  assert.equal(renewed.body.connections.find(item => item.id === connectionId).authorization, undefined);
});
test('a token preset connects only with its own access token', async t => {
  const expected = 'synthetic-preset-token';
  const server = http.createServer(async (request, response) => {
    let raw = ''; for await (const chunk of request) raw += chunk;
    const json = (status, body) => { response.writeHead(status, { 'content-type': 'application/json' }); response.end(JSON.stringify(body)); };
    if ((request.headers.authorization || '').slice(7) !== expected) return json(401, { error: 'unauthorized' });
    const rpc = JSON.parse(raw);
    if (rpc.method === 'notifications/initialized') { response.writeHead(202).end(); return; }
    const result = rpc.method === 'initialize' ? { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'synthetic-token' } }
      : rpc.method === 'tools/list' ? { tools: [tool] }
      : { content: [{ type: 'text', text: 'SYNTHETIC_OK' }] };
    return json(200, { jsonrpc: '2.0', id: rpc.id, result });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const dataDir = await mkdtemp(join(tmpdir(), 'mcp-token-preset-'));
  const toolPresets = [{ id: 'synthetic-token', name: 'Synthetic Token', description: '合成令牌服务', type: 'mcp',
    url: `http://127.0.0.1:${server.address().port}/mcp`, account: '需要访问令牌', auth: 'token' }];
  const app = await createPersonalServer({ dataDir, port: 0, codexCommand: '/synthetic/no-real-cli', toolPresets, discoverLocalAgents: async () => ({ agents: [] }) });
  await app.listen();
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const api = async (path, body, method) => {
    const response = await fetch(`http://127.0.0.1:${app.address().port}/api${path}`,
      body === undefined && !method ? {} : { method: method ?? 'POST', headers: { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, body: await response.json() };
  };

  const missing = await api('/integrations/connect', { presetId: 'synthetic-token' });
  assert.equal(missing.status, 401);
  assert.equal(missing.body.error.code, 'integration_auth_required');

  // A token preset never takes an address of its own.
  const redirected = await api('/integrations/connect', { presetId: 'synthetic-token', url: 'https://elsewhere.example/mcp', token: expected });
  assert.equal(redirected.status, 400);
  assert.equal((await api('/connections')).body.connections.length, 0);

  const wrong = await api('/integrations/connect', { presetId: 'synthetic-token', token: 'synthetic-wrong-token' });
  assert.ok(wrong.status >= 400, 'a rejected token must not create a connection');
  assert.equal((await api('/connections')).body.connections.length, 0);

  const connected = await api('/integrations/connect', { presetId: 'synthetic-token', token: expected, clientId: 'synthetic-token-preset-1' });
  assert.equal(connected.status, 201, JSON.stringify(connected.body));
  assert.ok(!JSON.stringify(connected.body).includes(expected), 'the token is not echoed');
  const catalog = await api('/mcp/access');
  assert.equal(catalog.body.presets.find(item => item.id === 'synthetic-token').connectionId, connected.body.id);
  const tools = await api(`/connections/${connected.body.id}/tools`);
  assert.equal(tools.status, 200);
  assert.ok(tools.body.tools.some(item => item.name === 'synthetic_read'));
});
test('reauthorizing a lapsed connection keeps the connection and its approvals scope', { timeout: 30_000 }, async t => {
  const service = await syntheticService(t);
  const dataDir = await mkdtemp(join(tmpdir(), 'mcp-oauth-reauth-'));
  const app = await createPersonalServer({ dataDir, port: 0, codexCommand: '/synthetic/no-real-cli', discoverLocalAgents: async () => ({ agents: [] }) });
  await app.listen();
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const api = async (path, body, method) => {
    const response = await fetch(`http://127.0.0.1:${app.address().port}/api${path}`,
      body === undefined && !method ? {} : { method: method ?? 'POST', headers: { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, body: await response.json() };
  };
  const authorize = async started => {
    const authorization = new URL(started.body.authorizationUrl);
    service.rememberChallenge(authorization.searchParams.get('code_challenge'));
    const redirect = new URL(authorization.searchParams.get('redirect_uri'));
    redirect.search = new URLSearchParams({ code: 'synthetic-code', state: authorization.searchParams.get('state') }).toString();
    assert.equal((await fetch(redirect)).status, 200);
    let settled = null;
    for (let attempt = 0; attempt < 100 && !settled; attempt++) {
      const status = await api(`/integrations/oauth/flows/${started.body.id}`);
      if (!['waiting', 'exchanging'].includes(status.body.state)) settled = status.body;
      else await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.equal(settled?.state, 'ready', settled?.message);
    return settled;
  };

  const first = await authorize(await api('/integrations/oauth/start', { url: service.url, name: 'Reauthorized' }));
  const connectionId = first.connectionId;
  const before = (await api('/connections')).body.connections.find(item => item.id === connectionId);

  service.valid.delete('synthetic-access-token-1');
  assert.equal((await api(`/connections/${connectionId}/tools`)).status, 401);
  assert.equal((await api('/mcp/access')).body.connections.find(item => item.id === connectionId).authorization, 'reauthorization_required');

  // The owner authorizes again from the settings row; the address comes from
  // the saved connection, never from the renderer.
  const again = await api('/integrations/oauth/start', { connectionId });
  assert.equal(again.status, 201, JSON.stringify(again.body));
  const renewed = await authorize(again);
  assert.equal(renewed.connectionId, connectionId);
  assert.equal((await api('/connections')).body.connections.filter(item => item.type === 'mcp').length, 1);
  assert.equal((await api('/mcp/access')).body.connections.find(item => item.id === connectionId).authorization, undefined);
  const tools = await api(`/connections/${connectionId}/tools`);
  assert.equal(tools.status, 200, JSON.stringify(tools.body));
  assert.ok(!JSON.stringify(before).includes('synthetic-access-token'));
});

test('a second authorization of the same address is refused while the saved connection exists', { timeout: 30_000 }, async t => {
  const service = await syntheticService(t);
  const dataDir = await mkdtemp(join(tmpdir(), 'mcp-oauth-duplicate-'));
  const app = await createPersonalServer({ dataDir, port: 0, codexCommand: '/synthetic/no-real-cli', discoverLocalAgents: async () => ({ agents: [] }) });
  await app.listen();
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const api = async (path, body, method) => {
    const response = await fetch(`http://127.0.0.1:${app.address().port}/api${path}`,
      body === undefined && !method ? {} : { method: method ?? 'POST', headers: { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, body: await response.json() };
  };
  const authorize = async started => {
    const authorization = new URL(started.body.authorizationUrl);
    service.rememberChallenge(authorization.searchParams.get('code_challenge'));
    const redirect = new URL(authorization.searchParams.get('redirect_uri'));
    redirect.search = new URLSearchParams({ code: 'synthetic-code', state: authorization.searchParams.get('state') }).toString();
    assert.equal((await fetch(redirect)).status, 200);
    let settled = null;
    for (let attempt = 0; attempt < 100 && !settled; attempt++) {
      const status = await api(`/integrations/oauth/flows/${started.body.id}`);
      if (!['waiting', 'exchanging'].includes(status.body.state)) settled = status.body;
      else await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.equal(settled?.state, 'ready', settled?.message);
    return settled;
  };

  const first = await authorize(await api('/integrations/oauth/start', { url: service.url, name: 'Duplicate' }));
  const connectionId = first.connectionId;
  const again = await api('/integrations/oauth/start', { url: service.url });
  assert.equal(again.status, 409);
  assert.equal(again.body.error.code, 'oauth_connection_exists');
  assert.equal(service.calls.register, 1, 'a refused start registers nothing');
  assert.equal((await api('/connections')).body.connections.filter(item => item.type === 'mcp').length, 1);
  // The saved connection keeps its own reauthorization entry.
  assert.equal((await api('/integrations/oauth/start', { connectionId })).status, 201);
});

test('an approved call that triggers a credential rotation is refused instead of running under another credential', { timeout: 30_000 }, async t => {
  const service = await syntheticService(t, { expiresIn: 1 });
  const dataDir = await mkdtemp(join(tmpdir(), 'mcp-oauth-rotation-'));
  const app = await createPersonalServer({ dataDir, port: 0, codexCommand: '/synthetic/no-real-cli', discoverLocalAgents: async () => ({ agents: [] }) });
  await app.listen();
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const api = async (path, body, method) => {
    const response = await fetch(`http://127.0.0.1:${app.address().port}/api${path}`,
      body === undefined && !method ? {} : { method: method ?? 'POST', headers: { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, body: await response.json() };
  };

  const started = await api('/integrations/oauth/start', { url: service.url, name: 'Rotated' });
  const authorization = new URL(started.body.authorizationUrl);
  service.rememberChallenge(authorization.searchParams.get('code_challenge'));
  const redirect = new URL(authorization.searchParams.get('redirect_uri'));
  redirect.search = new URLSearchParams({ code: 'synthetic-code', state: authorization.searchParams.get('state') }).toString();
  assert.equal((await fetch(redirect)).status, 200);
  let settled = null;
  for (let attempt = 0; attempt < 100 && !settled; attempt++) {
    const status = await api(`/integrations/oauth/flows/${started.body.id}`);
    if (!['waiting', 'exchanging'].includes(status.body.state)) settled = status.body;
    else await new Promise(resolve => setTimeout(resolve, 25));
  }
  assert.equal(settled?.state, 'ready', settled?.message);
  const connectionId = settled.connectionId;
  const approved = app.store.require('connection', connectionId);

  // The approval names the credential it was granted for. Renewal happens
  // before the call, so the call fails instead of running under another one.
  await assert.rejects(() => callMCPTool(app.store, approved, { name: 'synthetic_read', arguments: { id: 'synthetic' } }, undefined, 'approved-run', () => {}, undefined),
    error => error.code === 'mcp_access_changed' && error.status === 403);
  assert.equal(service.calls.token, 2);
  assert.equal(service.calls.tool, 0);

  // Discovery of the same connection continues with the rotated credential.
  const tools = await api(`/connections/${connectionId}/tools`);
  assert.equal(tools.status, 200, JSON.stringify(tools.body));
  assert.ok(tools.body.tools.some(item => item.name === 'synthetic_read'));
});
