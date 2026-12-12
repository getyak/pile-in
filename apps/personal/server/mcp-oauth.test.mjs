import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { APIError, PersonalStore, id } from './store.mjs';
import { MCPOAuth, unretryableRefusalCodes } from './mcp-oauth.mjs';

const base64url = value => createHash('sha256').update(value).digest('base64url');

async function syntheticService(t, { registration = true, pkce = true, challengeOrigin = null, tokenStatus = 200, metadataPath = '/.well-known/oauth-protected-resource/mcp', echoCode = false, tokenError = null, clientSecret = false, registeredAuthMethod = null, revocation = true, revokeStatus = 200 } = {}) {
  const valid = new Set(), calls = { token: 0, register: 0, revoke: 0, mcp: 0 };
  let challenge = null, issued = 0, blockMcp = false, reset = false;
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    let raw = ''; for await (const chunk of request) raw += chunk;
    const json = (status, body, headers = {}) => { response.writeHead(status, { 'content-type': 'application/json', ...headers }); response.end(JSON.stringify(body)); };
    const origin = `http://127.0.0.1:${server.address().port}`;
    if (url.pathname === '/mcp') {
      calls.mcp++;
      const token = (request.headers.authorization || '').slice(7);
      if (blockMcp || !valid.has(token)) {
        const resource = challengeOrigin ?? `${origin}${metadataPath}`;
        return json(401, { error: 'unauthorized' }, { 'www-authenticate': `Bearer error="invalid_request", resource_metadata="${resource}"` });
      }
      const rpc = JSON.parse(raw);
      if (rpc.method === 'notifications/initialized') { response.writeHead(202).end(); return; }
      const result = rpc.method === 'initialize' ? { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'synthetic' } }
        : rpc.method === 'tools/list' ? { tools: [{ name: 'synthetic_read', inputSchema: { type: 'object' } }] }
        : { content: [{ type: 'text', text: 'SYNTHETIC_OK' }] };
      return json(200, { jsonrpc: '2.0', id: rpc.id, result });
    }
    if (url.pathname === metadataPath) return json(200, { resource: `${origin}/mcp`, authorization_servers: [origin], scopes_supported: ['read', 'write'] });
    if (url.pathname === '/.well-known/oauth-authorization-server') {
      return json(200, { issuer: origin, authorization_endpoint: `${origin}/authorize`, token_endpoint: `${origin}/token`,
        ...(registration ? { registration_endpoint: `${origin}/register` } : {}), ...(revocation ? { revocation_endpoint: `${origin}/revoke` } : {}),
        ...(pkce ? { code_challenge_methods_supported: ['S256'] } : {}), token_endpoint_auth_methods_supported: [clientSecret ? 'client_secret_basic' : 'none'],
        response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'] });
    }
    if (url.pathname === '/register') {
      calls.register++;
      const body = JSON.parse(raw);
      assert.deepEqual(body.grant_types, ['authorization_code', 'refresh_token']);
      assert.equal(body.token_endpoint_auth_method, clientSecret ? 'client_secret_basic' : 'none');
      assert.match(body.redirect_uris[0], /^http:\/\/127\.0\.0\.1:\d+\/oauth\/callback$/);
      return json(201, { client_id: `synthetic-client-${calls.register}`, ...(registeredAuthMethod ? { token_endpoint_auth_method: registeredAuthMethod } : {}), ...(clientSecret && registeredAuthMethod !== 'none' ? { client_secret: 'synthetic-client-secret' } : {}) });
    }
    if (url.pathname === '/token') {
      calls.token++;
      // Drop the socket under the client, so it fails at once instead of
      // waiting for its own timeout.
      if (reset) { request.socket.destroy(); return; }
      if (tokenStatus !== 200) { response.writeHead(tokenStatus).end('synthetic upstream failure'); return; }
      const form = new URLSearchParams(raw);
      if (registeredAuthMethod === 'none') assert.equal(request.headers.authorization, undefined);
      assert.equal(form.get('resource'), `${origin}/mcp`);
      if (echoCode) return json(400, { error: `rejected ${form.get('code')}` });
      if (tokenError) return json(400, { error: tokenError });
      if (form.get('grant_type') === 'authorization_code') {
        assert.equal(form.get('code'), 'synthetic-code');
        if (challenge) assert.equal(base64url(form.get('code_verifier')), challenge);
      } else {
        assert.equal(form.get('grant_type'), 'refresh_token');
        assert.ok(valid.has(form.get('refresh_token')));
      }
      issued++;
      const accessToken = `synthetic-access-token-${issued}`, refreshToken = `synthetic-refresh-token-${issued}`;
      valid.add(accessToken); valid.add(refreshToken);
      return json(200, { access_token: accessToken, refresh_token: refreshToken, token_type: 'Bearer', expires_in: 3600, scope: 'read write' });
    }
    if (url.pathname === '/revoke') { calls.revoke++; response.writeHead(revokeStatus).end('{}'); return; }
    response.writeHead(404).end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  return { origin: `http://127.0.0.1:${server.address().port}`, url: `http://127.0.0.1:${server.address().port}/mcp`, calls, valid,
    rememberChallenge: value => { challenge = value; }, blockMcp: value => { blockMcp = value; }, resetToken: value => { reset = value; } };
}

async function fixture(t, serviceOptions, overrides = {}) {
  const service = await syntheticService(t, serviceOptions);
  const directory = await mkdtemp(join(tmpdir(), 'mcp-oauth-'));
  const store = new PersonalStore(directory);
  t.after(async () => { store.close(); await rm(directory, { recursive: true, force: true }); });
  const saveConnection = overrides.saveConnection ?? (async body => {
    const connection = { id: id('con'), name: body.name, type: 'mcp', url: body.url, createdAt: new Date().toISOString(), credentialVersion: 1 };
    connection.credentialRef = store.vault.create(body.token, connection);
    connection.credentialFingerprint = store.vault.fingerprint(body.token, connection.type, connection.url);
    store.put('connection', connection);
    return connection;
  });
  const verify = async connection => {
    const response = await fetch(connection.url, { method: 'POST', headers: { 'content-type': 'application/json',
      authorization: store.vault.authorization(connection).Authorization }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) });
    await response.body?.cancel().catch(() => {});
    if (!response.ok) throw new Error('synthetic verification failed');
    return { ...connection, protocolVersion: '2025-06-18', sessionId: null, initializedAt: new Date().toISOString() };
  };
  const oauth = new MCPOAuth(store, { saveConnection, verify, preset: () => null });
  t.after(() => oauth.close());
  const authorize = async flow => {
    const url = new URL(flow.authorizationUrl);
    service.rememberChallenge(url.searchParams.get('code_challenge'));
    const redirect = new URL(url.searchParams.get('redirect_uri'));
    redirect.search = new URLSearchParams({ code: 'synthetic-code', state: url.searchParams.get('state') }).toString();
    const response = await fetch(redirect);
    const page = await response.text();
    return { status: response.status, page, state: url.searchParams.get('state') };
  };
  const settled = async (flowId, attempts = 60) => {
    for (let attempt = 0; attempt < attempts; attempt++) {
      const status = oauth.status(flowId);
      if (!['waiting', 'exchanging'].includes(status.state)) return status;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    throw new Error('flow did not settle');
  };
  const secrets = async () => {
    const documents = store.db.prepare('SELECT body FROM documents').all();
    const receipts = store.db.prepare('SELECT body FROM idempotency').all();
    const files = [];
    for (const name of await readdir(join(directory, 'vault', 'credentials'))) files.push(await readFile(join(directory, 'vault', 'credentials', name), 'utf8'));
    return JSON.stringify({ documents, receipts, files });
  };
  return { service, store, oauth, authorize, settled, secrets };
}

test('discovers metadata, registers a client, completes PKCE authorization and keeps tokens out of stored records', async t => {
  const { service, store, oauth, authorize, settled, secrets } = await fixture(t);
  const flow = await oauth.start({ url: service.url, name: 'Synthetic' });
  const url = new URL(flow.authorizationUrl);
  assert.equal(url.searchParams.get('response_type'), 'code');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('resource'), `${service.origin}/mcp`);
  assert.equal(url.searchParams.get('scope'), 'read write');
  assert.equal(service.calls.register, 1);
  const callback = await authorize(flow);
  assert.equal(callback.status, 200);
  assert.ok(!callback.page.includes('synthetic-access-token'));
  const status = await settled(flow.id);
  assert.equal(status.state, 'ready', status.message);
  const connection = store.require('connection', status.connectionId);
  assert.equal(store.vault.authorization(connection).Authorization, 'Bearer synthetic-access-token-1');
  const metadata = store.require('mcp_oauth_connection', connection.id);
  assert.equal(metadata.status, 'authorized');
  assert.ok(metadata.expiresAt);
  const serialized = await secrets();
  assert.ok(!serialized.includes('synthetic-access-token-1'));
  assert.ok(!serialized.includes('synthetic-refresh-token-1'));
  const stored = JSON.stringify(store.get('mcp_oauth_flow', flow.id));
  assert.ok(!stored.includes('code_challenge'));
  assert.ok(!stored.includes(callback.state));
});

test('uses the registered public client when discovery advertised confidential authentication', async t => {
  const { service, store, oauth, authorize, settled } = await fixture(t, { clientSecret: true, registeredAuthMethod: 'none' });
  const flow = await oauth.start({ url: service.url });
  await authorize(flow);
  const status = await settled(flow.id);
  assert.equal(status.state, 'ready');
  assert.equal(store.require('mcp_oauth_connection', status.connectionId).authMethod, 'none');
});

test('rejects a callback whose state does not match and never exchanges a token', async t => {
  const { service, oauth, authorize, settled } = await fixture(t);
  const flow = await oauth.start({ url: service.url });
  const redirect = new URL(new URL(flow.authorizationUrl).searchParams.get('redirect_uri'));
  redirect.search = new URLSearchParams({ code: 'synthetic-code', state: 'forged-state' }).toString();
  const response = await fetch(redirect);
  assert.equal(response.status, 400);
  assert.equal(oauth.status(flow.id).state, 'waiting');
  assert.equal(service.calls.token, 0);
  await authorize(flow);
  assert.equal((await settled(flow.id)).state, 'ready');
});

test('a refusal in the browser settles without a token exchange and keeps the service text out of the record', async t => {
  const cases = [
    ['access_denied', '服务拒绝了这次授权。请在浏览器核对账号和访问权限后重试'],
    ['server_error', '服务没有完成这次授权，请重新发起'],
    ['temporarily_unavailable', '服务暂时无法完成这次授权，请稍后重新发起'],
    // An `error` parameter that is present but empty is still a refusal.
    ['', '服务没有完成这次授权，请重新发起'],
  ];
  // A request this app built wrongly fails the same way every time, so the
  // owner is told that starting again cannot help. Every code in that list is
  // walked, so a code added to it cannot slip through untested, and the list
  // itself is pinned, so dropping a code is a visible change rather than a
  // silent loss of coverage.
  assert.deepEqual([...unretryableRefusalCodes].sort(), ['invalid_request', 'invalid_scope', 'unauthorized_client', 'unsupported_response_type']);
  for (const code of unretryableRefusalCodes) cases.push([code, '服务不接受这次授权请求的范围或方式，重新发起也会得到同样的结果；请向服务方确认这个连接方式']);
  for (const [error, expected] of cases) {
    const { service, store, oauth, settled } = await fixture(t);
    const flow = await oauth.start({ url: service.url });
    const authorization = new URL(flow.authorizationUrl);
    const state = authorization.searchParams.get('state');
    const redirect = new URL(authorization.searchParams.get('redirect_uri'));
    const verifierRef = store.list('mcp_oauth_flow')[0].verifierRef;
    redirect.search = new URLSearchParams({ error, error_description: 'synthetic-service-words 请联系 synthetic-support', state }).toString();
    const response = await fetch(redirect);
    assert.equal(response.status, 200);
    assert.ok((await response.text()).includes('这次授权没有完成'), 'the browser is told the attempt did not complete');
    const status = await settled(flow.id);
    assert.equal(status.state, 'failed');
    // Our own words, never the text the service chose for this callback.
    assert.equal(status.message, expected);
    const code = error === '' ? undefined : error;
    assert.equal(status.errorCode, code, 'the bounded code is kept for diagnosis');
    assert.equal(status.retryable, code ? !unretryableRefusalCodes.includes(code) : undefined, 'the server says whether starting again can help');
    assert.equal(service.calls.token, 0, 'nothing was exchanged');
    assert.equal(store.list('connection').length, 0, 'no connection was saved');
    // The registration and the verifier belong to no live flow any more.
    assert.equal(store.list('mcp_oauth_client').length, 0);
    assert.throws(() => store.vault.authorization({ id: flow.id, type: 'mcp_oauth_flow', url: service.url, credentialVersion: 1, credentialRef: verifierRef }), /凭据/);
    const stored = JSON.stringify(store.get('mcp_oauth_flow', flow.id));
    assert.ok(!stored.includes('synthetic-service-words'));
    assert.ok(!stored.includes(state));
    // The callback listener is gone, so a later visit cannot reach this flow.
    let reachable = true;
    for (let attempt = 0; attempt < 40 && reachable; attempt++) {
      try { await fetch(redirect); } catch { reachable = false; break; }
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.equal(reachable, false, 'the loopback listener was closed');
  }
});

test('refuses services without dynamic registration, without declared PKCE or with cross-origin metadata', async t => {
  const withoutRegistration = await fixture(t, { registration: false });
  await assert.rejects(() => withoutRegistration.oauth.start({ url: withoutRegistration.service.url }), /自动注册/);
  const withoutPkce = await fixture(t, { pkce: false });
  await assert.rejects(() => withoutPkce.oauth.start({ url: withoutPkce.service.url }), /PKCE/);
  const crossOrigin = await fixture(t, { challengeOrigin: 'https://attacker.example/.well-known/oauth-protected-resource' });
  await assert.rejects(() => crossOrigin.oauth.start({ url: crossOrigin.service.url }), /同一站点/);
});

test('keeps an unknown token outcome without retrying', async t => {
  const { service, oauth, authorize, settled } = await fixture(t, { tokenStatus: 503 });
  const flow = await oauth.start({ url: service.url });
  await authorize(flow);
  const status = await settled(flow.id);
  assert.equal(status.state, 'unknown');
  assert.equal(service.calls.token, 1);
});

test('refreshes an expired access token once and rotates the stored credential', { timeout: 30_000 }, async t => {
  const { service, store, oauth, authorize, settled } = await fixture(t);
  const flow = await oauth.start({ url: service.url });
  await authorize(flow);
  const status = await settled(flow.id);
  const connectionId = status.connectionId;
  const before = store.require('connection', connectionId);
  const metadata = store.require('mcp_oauth_connection', connectionId);
  store.put('mcp_oauth_connection', { ...metadata, expiresAt: new Date(Date.now() - 1000).toISOString() });
  await Promise.all([oauth.ensureFresh(store.require('connection', connectionId)), oauth.ensureFresh(store.require('connection', connectionId))]);
  assert.equal(service.calls.token, 2);
  const after = store.require('connection', connectionId);
  assert.notEqual(after.credentialRef, before.credentialRef);
  assert.equal(store.vault.authorization(after).Authorization, 'Bearer synthetic-access-token-2');
  assert.equal(oauth.markUnauthorized(before), false);
  assert.equal(store.require('mcp_oauth_connection', connectionId).status, 'authorized');
  assert.throws(() => store.vault.authorization(before), /凭据/);
});

test('requires reauthorization when no refresh token exists', async t => {
  const { service, store, oauth, authorize, settled } = await fixture(t);
  const flow = await oauth.start({ url: service.url });
  await authorize(flow);
  const connectionId = (await settled(flow.id)).connectionId;
  const metadata = store.require('mcp_oauth_connection', connectionId);
  store.vault.remove(metadata.refreshRef);
  store.put('mcp_oauth_connection', { ...metadata, refreshRef: null, expiresAt: new Date(Date.now() - 1000).toISOString() });
  await assert.rejects(() => oauth.ensureFresh(store.require('connection', connectionId)), /重新授权/);
  assert.equal(store.require('mcp_oauth_connection', connectionId).status, 'reauthorization_required');
});

test('a rejected credential marks the connection and the next use renews it', { timeout: 30_000 }, async t => {
  const { service, store, oauth, authorize, settled } = await fixture(t);
  const flow = await oauth.start({ url: service.url });
  await authorize(flow);
  const connectionId = (await settled(flow.id)).connectionId;
  const connection = store.require('connection', connectionId);
  assert.equal(oauth.markUnauthorized(connection), true);
  assert.equal(store.require('mcp_oauth_connection', connectionId).status, 'reauthorization_required');
  assert.equal(oauth.markUnauthorized({ id: 'not-an-oauth-connection' }), false);

  // The grant is renewed on the next use, and the new credential is verified.
  service.valid.delete('synthetic-access-token-1');
  await oauth.ensureFresh(connection);
  assert.equal(service.calls.token, 2);
  assert.equal(store.require('mcp_oauth_connection', connectionId).status, 'authorized');

  // An unknown token outcome stays with the owner.
  const metadata = store.require('mcp_oauth_connection', connectionId);
  store.put('mcp_oauth_connection', { ...metadata, status: 'authorization_uncertain' });
  assert.equal(oauth.markUnauthorized(connection), false);
  assert.equal(store.require('mcp_oauth_connection', connectionId).status, 'authorization_uncertain');
});

test('removing a connection this module does not own reports nothing of its own', async t => {
  const { store, oauth } = await fixture(t);
  store.put('connection', { id: 'plain', name: 'Plain tools', type: 'mcp', url: 'https://tools.example/mcp' });
  // Another credential owner keeps the revocation field for its own answer.
  assert.deepEqual(await oauth.disconnect('plain'), {});
});

test('reports the remote revocation separately from local removal', async t => {
  const { service, store, oauth, authorize, settled } = await fixture(t);
  const flow = await oauth.start({ url: service.url });
  await authorize(flow);
  const connectionId = (await settled(flow.id)).connectionId;
  const receipt = await oauth.disconnect(connectionId);
  assert.equal(receipt.remoteRevocation, 'revoked');
  assert.equal(service.calls.revoke, 1);
  assert.ok(!store.get('mcp_oauth_connection', connectionId));
});

test('a refused revocation stays unconfirmed instead of claiming the grant is gone', async t => {
  for (const revokeStatus of [400, 404, 503]) {
    const { service, store, oauth, authorize, settled } = await fixture(t, { revokeStatus });
    const flow = await oauth.start({ url: service.url });
    await authorize(flow);
    const connectionId = (await settled(flow.id)).connectionId;
    const receipt = await oauth.disconnect(connectionId);
    assert.equal(receipt.remoteRevocation, 'unconfirmed', `revocation answered ${revokeStatus}`);
    assert.equal(service.calls.revoke, 1);
    assert.ok(!store.get('mcp_oauth_connection', connectionId));
  }
});

test('a service without a revocation endpoint says it was not asked, and is still removed locally', async t => {
  const { service, store, oauth, authorize, settled } = await fixture(t, { revocation: false });
  const flow = await oauth.start({ url: service.url });
  await authorize(flow);
  const connectionId = (await settled(flow.id)).connectionId;
  const receipt = await oauth.disconnect(connectionId);
  assert.equal(receipt.remoteRevocation, 'not_supported');
  assert.equal(service.calls.revoke, 0);
  assert.ok(!store.get('mcp_oauth_connection', connectionId));
});

test('a grant whose token can no longer be read says it was not asked, and is still removed locally', async t => {
  const { service, store, oauth, authorize, settled } = await fixture(t);
  const flow = await oauth.start({ url: service.url });
  await authorize(flow);
  const connectionId = (await settled(flow.id)).connectionId;
  store.vault.remove(store.require('mcp_oauth_connection', connectionId).refreshRef);
  const receipt = await oauth.disconnect(connectionId);
  assert.equal(receipt.remoteRevocation, 'not_supported');
  assert.equal(service.calls.revoke, 0);
  assert.ok(!store.get('mcp_oauth_connection', connectionId));
});

test('a rotated refresh token cannot be replayed after MCP verification fails', { timeout: 30_000 }, async t => {
  const { service, store, oauth, authorize, settled } = await fixture(t);
  const flow = await oauth.start({ url: service.url });
  await authorize(flow);
  const connectionId = (await settled(flow.id)).connectionId;
  const before = store.require('connection', connectionId);
  const metadata = store.require('mcp_oauth_connection', connectionId);
  store.put('mcp_oauth_connection', { ...metadata, expiresAt: new Date(Date.now() - 1000).toISOString() });
  // The service issues a new credential but stops answering tool discovery, so
  // the candidate cannot be proven. The old refresh token may be invalid.
  service.blockMcp(true);
  await assert.rejects(() => oauth.ensureFresh(store.require('connection', connectionId)), /重新授权/);
  assert.equal(service.calls.token, 2);
  assert.equal(store.require('mcp_oauth_connection', connectionId).status, 'authorization_uncertain');
  assert.equal(store.require('connection', connectionId).credentialRef, before.credentialRef);
  await assert.rejects(() => oauth.ensureFresh(before), /重新授权/);
  assert.equal(service.calls.token, 2);
});

test('a client registration lives only as long as its connection or its unsettled flow', { timeout: 30_000 }, async t => {
  const { service, store, oauth, authorize, settled } = await fixture(t);
  const cancelled = await oauth.start({ url: service.url });
  oauth.cancel(cancelled.id);
  assert.equal(store.list('mcp_oauth_client').length, 0);

  const flow = await oauth.start({ url: service.url });
  assert.equal(store.list('mcp_oauth_client').length, 1);
  await authorize(flow);
  const connectionId = (await settled(flow.id)).connectionId;
  assert.equal(store.list('mcp_oauth_client').length, 1);

  await oauth.disconnect(connectionId);
  assert.equal(store.list('mcp_oauth_client').length, 0);
  assert.equal(service.calls.register, 2);
});

test('a settled flow is forgotten after a day and takes its registration with it', async t => {
  const { service, store } = await fixture(t);
  const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60_000).toISOString();
  store.put('mcp_oauth_client', { id: 'old-client', issuer: `${service.origin}`, scope: '', authMethod: 'none', clientId: 'old', redirectUri: 'http://127.0.0.1:1/oauth/callback', createdAt: twoDaysAgo });
  store.put('mcp_oauth_flow', { id: 'old-flow', url: service.url, status: 'cancelled', clientRef: 'old-client', settledAt: twoDaysAgo });
  store.put('mcp_oauth_flow', { id: 'recent-flow', url: service.url, status: 'cancelled', settledAt: new Date().toISOString() });

  const revived = new MCPOAuth(store, { saveConnection: async () => {}, verify: async connection => connection, preset: () => null });
  t.after(() => revived.close());
  assert.equal(store.get('mcp_oauth_flow', 'old-flow'), null);
  assert.ok(store.get('mcp_oauth_flow', 'recent-flow'));
  assert.equal(store.get('mcp_oauth_client', 'old-client'), null);
});

test('a refused code exchange keeps the code and the state out of the stored record', async t => {
  const { service, store, oauth, authorize, settled } = await fixture(t, { echoCode: true });
  const flow = await oauth.start({ url: service.url });
  const state = await authorize(flow);
  const status = await settled(flow.id);
  assert.equal(status.state, 'failed');
  // The service's own error text is not echoed, and nothing it could carry
  // reaches the record or the renderer.
  assert.equal(status.message, '服务没有签发令牌（HTTP 400）');
  const stored = JSON.stringify(store.get('mcp_oauth_flow', flow.id));
  assert.ok(!stored.includes('synthetic-code'));
  assert.ok(!stored.includes(state.state));
  assert.ok(!stored.includes('synthetic-access-token'));
});


test('a token refusal reports its bounded code, and an unbounded one reports the status', async t => {
  const bounded = await fixture(t, { tokenError: 'invalid_grant' });
  const boundedFlow = await bounded.oauth.start({ url: bounded.service.url });
  await bounded.authorize(boundedFlow);
  const boundedStatus = await bounded.settled(boundedFlow.id);
  assert.equal(boundedStatus.state, 'failed');
  assert.equal(boundedStatus.message, '服务没有签发令牌（invalid_grant）');

  // A value the service wrote freely is not a code, so the status is reported
  // instead and nothing of it reaches the record.
  const unbounded = await fixture(t, { tokenError: 'rejected <script>synthetic-service-words</script>' });
  const unboundedFlow = await unbounded.oauth.start({ url: unbounded.service.url });
  await unbounded.authorize(unboundedFlow);
  const unboundedStatus = await unbounded.settled(unboundedFlow.id);
  assert.equal(unboundedStatus.state, 'failed');
  assert.equal(unboundedStatus.message, '服务没有签发令牌（HTTP 400）');
  assert.ok(!JSON.stringify(unbounded.store.get('mcp_oauth_flow', unboundedFlow.id)).includes('synthetic-service-words'));
});

test('a one-character authorization code cannot rewrite unrelated responses', async t => {
  const { service, store, oauth, settled } = await fixture(t, { echoCode: true });
  const flow = await oauth.start({ url: service.url });
  const url = new URL(flow.authorizationUrl);
  service.rememberChallenge(url.searchParams.get('code_challenge'));
  const redirect = new URL(url.searchParams.get('redirect_uri'));
  redirect.search = new URLSearchParams({ code: 'a', state: url.searchParams.get('state') }).toString();
  await fetch(redirect);
  assert.equal((await settled(flow.id)).state, 'failed');
  // The code is redacted where it is recorded, never added to the set that
  // rewrites every later response.
  assert.equal(store.vault.secrets.has('a'), false);
  assert.equal(store.vault.redactString('a plain message'), 'a plain message');
  assert.match(store.get('mcp_oauth_flow', flow.id).id, /flow/);
  // Redacting a one-character code would rewrite the record, so the record
  // keeps our own words instead of the service's text.
  assert.equal(store.get('mcp_oauth_flow', flow.id).message, '授权没有完成，请重新发起');
});

test('a token endpoint that cannot be reached leaves the connection authorized', { timeout: 30_000 }, async t => {
  const { service, store, oauth, authorize, settled } = await fixture(t);
  const flow = await oauth.start({ url: service.url });
  await authorize(flow);
  const connectionId = (await settled(flow.id)).connectionId;
  const metadata = store.require('mcp_oauth_connection', connectionId);
  // The request never reaches a server, so the saved grant is untouched.
  store.put('mcp_oauth_connection', { ...metadata, tokenEndpoint: 'http://127.0.0.1:1/token', expiresAt: new Date(Date.now() - 1000).toISOString() });
  await assert.rejects(() => oauth.ensureFresh(store.require('connection', connectionId)), /令牌端点/);
  assert.equal(store.require('mcp_oauth_connection', connectionId).status, 'authorized');
});

test('a token endpoint that resets the connection after receiving the request leaves the outcome unknown', { timeout: 30_000 }, async t => {
  const { service, store, oauth, authorize, settled } = await fixture(t);
  const flow = await oauth.start({ url: service.url });
  await authorize(flow);
  const connectionId = (await settled(flow.id)).connectionId;
  const metadata = store.require('mcp_oauth_connection', connectionId);
  // The service received the request and dropped the connection, so its
  // refresh token may already have been rotated.
  service.resetToken(true);
  store.put('mcp_oauth_connection', { ...metadata, expiresAt: new Date(Date.now() - 1000).toISOString() });
  const startedAt = Date.now();
  await assert.rejects(() => oauth.ensureFresh(store.require('connection', connectionId)), /重新授权/);
  // The stored status, not the message, tells a lapsed grant from an
  // unconfirmed one. It must be unconfirmed, and it must come from the reset
  // rather than from the request timing out.
  assert.equal(store.require('mcp_oauth_connection', connectionId).status, 'authorization_uncertain');
  assert.equal(service.calls.token, 2);
  assert.ok(Date.now() - startedAt < 5_000, 'the reset was not read as a timeout');
});

test('a client registration stays until its encrypted secret is really removed', async t => {
  const { service, store, oauth } = await fixture(t, { clientSecret: true });
  const flow = await oauth.start({ url: service.url });
  assert.ok(store.list('mcp_oauth_client')[0].secretRef);
  const remove = store.vault.remove;
  store.vault.remove = () => { throw new Error('synthetic cleanup failure'); };
  oauth.cancel(flow.id);
  // The record is the only pointer to that ciphertext, so it must survive.
  assert.equal(store.list('mcp_oauth_client').length, 1);
  store.vault.remove = remove;
  oauth.pruneClients();
  assert.equal(store.list('mcp_oauth_client').length, 0);
});
test('cancelling a flow closes the callback listener and drops the verifier', async t => {
  const { service, store, oauth } = await fixture(t);
  const flow = await oauth.start({ url: service.url });
  const redirect = new URL(new URL(flow.authorizationUrl).searchParams.get('redirect_uri'));
  const verifierRef = store.list('mcp_oauth_flow')[0].verifierRef;
  oauth.cancel(flow.id);
  await assert.rejects(async () => { await fetch(redirect); }, /fetch failed|ECONNREFUSED/);
  assert.equal(oauth.status(flow.id).state, 'cancelled');
  assert.throws(() => store.vault.authorization({ id: flow.id, type: 'mcp_oauth_flow', url: service.url, credentialVersion: 1, credentialRef: verifierRef }), /凭据/);
});
test('a service that refuses the credential this flow issued reports its own words', async t => {
  const { service, store, oauth, authorize, settled } = await fixture(t, {}, {
    saveConnection: async () => { throw new APIError(401, 'integration_auth_rejected', '服务没有接受这个访问令牌，请核对后重试，或改为浏览器授权'); },
  });
  const flow = await oauth.start({ url: service.url, name: 'Refused' });
  await authorize(flow);
  const status = await settled(flow.id);
  assert.equal(status.state, 'failed');
  // The owner is already in the browser route, so offering it again is noise.
  assert.equal(status.message, '服务没有接受这次授权签发的令牌，请重新授权');
  assert.equal(store.list('connection').length, 0);
});
