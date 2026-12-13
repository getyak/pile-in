import { createServer } from 'node:http';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { APIError, id, now } from './store.mjs';
import { validateBearerToken } from './vault.mjs';
import { integrationURL } from './integrations.mjs';
import { t } from './i18n.mjs';

// OAuth 2.1 authorization code with PKCE for remote MCP servers. This utility
// owns discovery, dynamic registration, the loopback callback and the tokens.
// The renderer only receives a flow id and the authorization address.
const callbackPath = '/oauth/callback';
export const mobileOAuthCallbackPath = '/api/mobile/v1/mcp/oauth/callback';
const flowLifetimeMs = 10 * 60_000;
// A settled flow only has to stay readable long enough for its last poll.
const flowRetentionMs = 24 * 60 * 60_000;
const refreshWindowMs = 120_000;
const maxMetadataBytes = 64_000;
const loopbackHosts = ['127.0.0.1', 'localhost', '[::1]'];

const invalidInput = () => new APIError(400, 'invalid_oauth_request', t('serverconnect.oauth.requestInvalid'));
const metadataUnavailable = () => new APIError(502, 'oauth_metadata_unavailable', t('serverconnect.oauth.metadataUnavailable'));
const crossOrigin = () => new APIError(400, 'oauth_metadata_cross_origin', t('serverconnect.oauth.metadataCrossOrigin'));
const supportedAuthMethods = ['none', 'client_secret_basic', 'client_secret_post'];
const registrationUnavailable = () => new APIError(400, 'oauth_registration_unavailable', t('serverconnect.oauth.registrationUnavailable'));
const tokenUnknown = () => new APIError(502, 'oauth_token_outcome_unknown', t('serverconnect.oauth.tokenOutcomeUnknown'));
const reauthorizationRequired = () => new APIError(401, 'mcp_authorization_required', t('serverconnect.oauth.authorizationExpired'));

function secureURL(value) {
  let url;
  try { url = new URL(value); } catch { throw metadataUnavailable(); }
  const loopback = url.protocol === 'http:' && loopbackHosts.includes(url.hostname);
  if (!(url.protocol === 'https:' || loopback) || url.username || url.password || url.search || url.hash) throw metadataUnavailable();
  return url;
}
const sameOrigin = (left, right) => left.origin === right.origin;
const sha256 = value => createHash('sha256').update(value).digest('hex');
const safeText = (value, limit = 300) => typeof value === 'string' && value.length <= limit && !/[\u0000-\u001f\u007f]/.test(value) ? value : null;
const matches = (left, right) => left.length === right.length && timingSafeEqual(Buffer.from(left), Buffer.from(right));
// A callback that carries `error` is the service's own text, so none of it is
// echoed into our record or the renderer. The code itself is a bounded token:
// it is kept for diagnosis, and it decides what the owner is told next,
// because a request this app built wrongly fails the same way every time.
const boundedErrorCode = value => (typeof value === 'string' && /^[A-Za-z0-9_.-]{1,64}$/.test(value) ? value : null);
const unretryableRefusals = new Set(['invalid_scope', 'unsupported_response_type', 'unauthorized_client', 'invalid_request']);
const denialMessage = error => error === 'access_denied'
  ? t('serverconnect.oauth.deniedByService')
  : unretryableRefusals.has(error)
    ? t('serverconnect.oauth.requestRefused')
    : error === 'temporarily_unavailable'
      ? t('serverconnect.oauth.serviceTemporarilyUnavailable')
      : t('serverconnect.oauth.serviceIncomplete');

async function readBoundedJSON(response, limit = maxMetadataBytes) {
  const reader = response.body?.getReader();
  if (!reader) return null;
  let size = 0; const chunks = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) return null;
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch { return null; }
  finally { void reader.cancel().catch(() => {}); }
}

function parseChallenge(header) {
  if (typeof header !== 'string') return null;
  const match = /resource_metadata\s*=\s*(?:"([^"]+)"|([^\s,]+))/i.exec(header);
  return match?.[1] ?? match?.[2] ?? null;
}

// The page carries no token, code or state; it only tells the browser to return.
function callbackPage(accepted) {
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
    t('serverconnect.oauth.pageHead') +
    '<style>body{font:16px/1.6 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;margin:12vh auto;max-width:32rem;padding:0 24px;color:#1c1c1e}h1{font-size:20px}p{color:#48484a}</style>' +
    `</head><body><h1>${accepted ? t('serverconnect.oauth.pageAccepted') : t('serverconnect.oauth.pageIncomplete')}</h1>` +
    `<p>${accepted ? t('serverconnect.oauth.pageReturnAccepted') : t('serverconnect.oauth.pageReturnFailed')}</p></body></html>`;
}

function defaultListen(port) {
  return new Promise((resolve, reject) => {
    const server = createServer();
    const onError = error => { server.removeListener('error', onError); reject(error); };
    server.once('error', onError);
    server.listen(port, '127.0.0.1', () => {
      server.removeListener('error', onError);
      resolve({ port: server.address().port, server, close: () => new Promise(done => { server.closeAllConnections?.(); server.close(() => done()); }) });
    });
  });
}

/** Remote MCP authorization for one workspace. Tokens never leave the vault. */
export class MCPOAuth {
  constructor(store, { fetch: fetcher = globalThis.fetch, saveConnection, verify, preset, onSettled, timeoutMs = 15_000, listen = defaultListen } = {}) {
    this.store = store; this.fetch = fetcher; this.saveConnection = saveConnection; this.verify = verify; this.preset = preset; this.onSettled = onSettled;
    this.timeoutMs = timeoutMs; this.listen = listen;
    this.flows = new Map(); this.refreshing = new Map(); this.activeConnections = new Set();
    this.pendingStarts = new Set();
    this.exchanges = new Set();
    this.recover();
  }

  // ---- discovery -------------------------------------------------------

  async probe(url, signal) {
    const timeout = AbortSignal.timeout(this.timeoutMs);
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'pile-in', version: '1' } } });
    let response;
    try {
      response = await this.fetch(url, { method: 'POST', redirect: 'error', signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body });
    } catch { throw metadataUnavailable(); }
    const resourceMetadata = response.status === 401 ? parseChallenge(response.headers.get('www-authenticate')) : null;
    await response.body?.cancel().catch(() => {});
    return { status: response.status, resourceMetadata };
  }

  async readMetadata(url, signal) {
    const timeout = AbortSignal.timeout(this.timeoutMs);
    let response;
    try { response = await this.fetch(url, { redirect: 'error', signal: signal ? AbortSignal.any([timeout, signal]) : timeout, headers: { accept: 'application/json' } }); }
    catch { return null; }
    if (!response.ok || !/\bjson\b/i.test(response.headers.get('content-type') || '')) { await response.body?.cancel().catch(() => {}); return null; }
    return await readBoundedJSON(response);
  }

  async authorizationServerMetadata(issuer, signal) {
    const base = issuer.href.replace(/\/+$/, ''), path = issuer.pathname.replace(/\/+$/, '');
    const candidates = [`${issuer.origin}/.well-known/oauth-authorization-server${path}`, `${base}/.well-known/oauth-authorization-server`,
      `${issuer.origin}/.well-known/openid-configuration${path}`, `${base}/.well-known/openid-configuration`];
    for (const candidate of candidates) {
      const metadata = await this.readMetadata(candidate, signal);
      if (metadata) return metadata;
    }
    return null;
  }

  async discover(url, signal) {
    const endpoint = new URL(integrationURL(url));
    const probe = await this.probe(endpoint.href, signal);
    if (probe.status !== 401) throw new APIError(400, 'oauth_not_advertised', t('serverconnect.oauth.browserNotRequired'));
    const candidates = [];
    if (probe.resourceMetadata) candidates.push(probe.resourceMetadata);
    candidates.push(`${endpoint.origin}/.well-known/oauth-protected-resource${endpoint.pathname.replace(/\/+$/, '')}`,
      `${endpoint.origin}/.well-known/oauth-protected-resource`);
    let protectedResource = null;
    for (const candidate of candidates) {
      const metadataURL = secureURL(candidate);
      if (!sameOrigin(metadataURL, endpoint)) throw crossOrigin();
      protectedResource = await this.readMetadata(metadataURL.href, signal);
      if (protectedResource) break;
    }
    const issuerValue = (Array.isArray(protectedResource?.authorization_servers) ? protectedResource.authorization_servers : []).find(value => safeText(value, 2048));
    if (!issuerValue) throw metadataUnavailable();
    const issuer = secureURL(issuerValue);
    const metadata = await this.authorizationServerMetadata(issuer, signal);
    if (!metadata || typeof metadata !== 'object' || !safeText(metadata.issuer, 2048)) throw metadataUnavailable();
    if (metadata.issuer.replace(/\/+$/, '') !== issuer.href.replace(/\/+$/, '')) throw metadataUnavailable();
    if (!metadata.registration_endpoint) throw registrationUnavailable();
    const authorizationEndpoint = secureURL(metadata.authorization_endpoint), tokenEndpoint = secureURL(metadata.token_endpoint);
    const registrationEndpoint = secureURL(metadata.registration_endpoint);
    const revocationEndpoint = metadata.revocation_endpoint ? secureURL(metadata.revocation_endpoint) : null;
    for (const candidate of [authorizationEndpoint, tokenEndpoint, registrationEndpoint, revocationEndpoint]) {
      if (candidate && !sameOrigin(candidate, issuer)) throw crossOrigin();
    }
    // The specification requires refusing to continue without declared PKCE support.
    if (!Array.isArray(metadata.code_challenge_methods_supported) || !metadata.code_challenge_methods_supported.includes('S256')) {
      throw new APIError(400, 'oauth_pkce_unsupported', t('serverconnect.oauth.pkceUnsupported'));
    }
    const methods = Array.isArray(metadata.token_endpoint_auth_methods_supported) ? metadata.token_endpoint_auth_methods_supported : ['none'];
    const authMethod = supportedAuthMethods.find(method => methods.includes(method));
    if (!authMethod) throw new APIError(400, 'oauth_client_auth_unsupported', t('serverconnect.oauth.clientAuthUnsupported'));
    const resource = secureURL(safeText(protectedResource?.resource, 2048) ?? endpoint.href);
    if (!sameOrigin(resource, endpoint)) throw crossOrigin();
    const scopes = (Array.isArray(protectedResource?.scopes_supported) ? protectedResource.scopes_supported : []).filter(value => safeText(value, 100)).slice(0, 20);
    return { endpoint: endpoint.href, issuer: issuer.href.replace(/\/+$/, ''), authorizationEndpoint: authorizationEndpoint.href,
      tokenEndpoint: tokenEndpoint.href, registrationEndpoint: registrationEndpoint.href, revocationEndpoint: revocationEndpoint?.href ?? null,
      resource: resource.href, scope: scopes.join(' '), authMethod };
  }

  // ---- dynamic client registration -------------------------------------

  /**
   * Every authorization registers its own client, because the loopback redirect
   * URI carries an ephemeral port. A registration only lives as long as the
   * connection or the unsettled flow that owns it; see pruneClients.
   */
  async registerClient(discovery, redirectUri, signal) {
    const body = { client_name: 'Pile In', redirect_uris: [redirectUri], grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'], token_endpoint_auth_method: discovery.authMethod, ...(discovery.scope ? { scope: discovery.scope } : {}) };
    const timeout = AbortSignal.timeout(this.timeoutMs);
    let response;
    try {
      response = await this.fetch(discovery.registrationEndpoint, { method: 'POST', redirect: 'error', signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
        headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body) });
    } catch { throw new APIError(502, 'oauth_registration_failed', t('serverconnect.oauth.registrationOutcomeUnknown')); }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      const message = response.status === 401 || response.status === 403
        ? t('serverconnect.oauth.registrationNotAllowed', { status: response.status })
        : t('serverconnect.oauth.registrationRejected', { status: response.status });
      throw new APIError(502, 'oauth_registration_rejected', message);
    }
    const registration = await readBoundedJSON(response);
    const clientId = safeText(registration?.client_id, 512);
    if (!clientId) throw new APIError(502, 'oauth_registration_rejected', t('serverconnect.oauth.clientIdMissing'));
    // The registration response describes the client the server actually
    // created. Some providers register a public PKCE client even when their
    // metadata only advertises confidential clients.
    const authMethod = registration.token_endpoint_auth_method ?? discovery.authMethod;
    if (!supportedAuthMethods.includes(authMethod)) {
      throw new APIError(502, 'oauth_registration_rejected', t('serverconnect.oauth.clientAuthMethodUnsupported'));
    }
    const record = { id: id('mcp_oauth_client'), issuer: discovery.issuer, scope: discovery.scope, authMethod,
      clientId, redirectUri, createdAt: now() };
    if (authMethod !== 'none') {
      let secret = null;
      try { secret = validateBearerToken(registration.client_secret); } catch { secret = null; }
      if (!secret) throw new APIError(502, 'oauth_registration_rejected', t('serverconnect.oauth.clientSecretMissing'));
      this.store.vault.secrets.add(secret);
      record.secretRef = this.store.vault.create(secret, { id: record.id, type: 'mcp_oauth_client', url: discovery.issuer, credentialVersion: 1 });
    }
    return record;
  }

  clientSecret(client) {
    if (!client?.secretRef) return null;
    return this.store.vault.authorization({ id: client.id, type: 'mcp_oauth_client', url: client.issuer, credentialVersion: 1, credentialRef: client.secretRef }).Authorization.slice(7);
  }

  // ---- authorization flow ----------------------------------------------

  async start(input = {}, signal, mobile = null) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalidInput();
    if (Object.keys(input).some(key => !['presetId', 'url', 'name', 'connectionId'].includes(key))) throw invalidInput();
    let url = input.url, name = input.name, presetId;
    if (input.presetId) {
      const preset = this.preset?.(input.presetId);
      if (!preset) throw new APIError(400, 'unknown_integration', t('serverconnect.preset.unavailable'));
      url = preset.url; name = name || preset.name; presetId = preset.presetId;
    }
    if (name !== undefined && !safeText(name, 100)) throw invalidInput();
    // Reauthorization never takes an address from the renderer: the saved
    // connection owns the endpoint it was approved against.
    const replaced = input.connectionId ? this.store.require('connection', input.connectionId) : null;
    if (replaced) {
      if (replaced.type !== 'mcp') throw new APIError(409, 'oauth_connection_mismatch', t('serverconnect.oauth.reauthorizeOnlyMcp'));
      if (url === undefined) url = replaced.url;
      else if (replaced.url !== integrationURL(url)) throw new APIError(409, 'oauth_connection_mismatch', t('serverconnect.oauth.reauthorizeAddressMismatch'));
    }
    if (typeof url !== 'string' || !url) throw invalidInput();
    // Two grants for one address leave two connections that only differ by
    // credential, and every surface then points at the newest one. The saved
    // connection is renewed through its own reauthorization entry instead.
    if (!replaced) {
      const endpoint = integrationURL(url);
      const existing = this.store.list('connection').some(item => item.type === 'mcp' && item.url === endpoint && this.store.get('mcp_oauth_connection', item.id));
      if (existing) throw new APIError(409, 'oauth_connection_exists', t('serverconnect.oauth.connectionExists'));
    }
    const endpoint = integrationURL(url);
    const active = this.mobileFlow(mobile?.deviceId);
    if (active) {
      if (active.flow.url === endpoint) return this.mobileStatus(active.flow.id, mobile.deviceId);
      throw new APIError(409, 'oauth_flow_busy', t('serverconnect.oauth.deviceBusy'));
    }
    const keys = [endpoint, ...(mobile ? [mobile.deviceId] : [])];
    const busy = keys.some(key => this.pendingStarts.has(key)) || this.store.list('mcp_oauth_flow').some(flow =>
      (flow.status === 'waiting' || flow.status === 'exchanging') &&
      (flow.url === endpoint || (mobile && flow.mobileDeviceId === mobile.deviceId)));
    if (busy) throw new APIError(409, 'oauth_flow_busy', t('serverconnect.oauth.flowBusy'));
    for (const key of keys) this.pendingStarts.add(key);
    let listener, client, verifierRef;
    try {
      const discovery = await this.discover(endpoint, signal);
      mobile?.check();
      listener = mobile ? null : await this.openListener();
      const redirectUri = mobile ? mobile.redirectUri : `http://127.0.0.1:${listener.port}${callbackPath}`;
      client = await this.registerClient(discovery, redirectUri, signal);
      mobile?.check();
      const verifier = randomBytes(32).toString('base64url'), state = randomBytes(32).toString('base64url');
      const flow = { id: id('mcp_oauth_flow'), url: discovery.endpoint, name: name || new URL(discovery.endpoint).hostname, presetId: presetId ?? null,
        replaces: replaced?.id ?? null, issuer: discovery.issuer, authorizationEndpoint: discovery.authorizationEndpoint, tokenEndpoint: discovery.tokenEndpoint,
        revocationEndpoint: discovery.revocationEndpoint, resource: discovery.resource, scope: discovery.scope, authMethod: client.authMethod,
        clientRef: client.id, redirectUri, stateHash: sha256(state), status: 'waiting', ...(mobile && { mobileDeviceId: mobile.deviceId }), createdAt: now(), expiresAt: new Date(Date.now() + flowLifetimeMs).toISOString() };
      verifierRef = this.store.vault.create(verifier, { id: flow.id, type: 'mcp_oauth_flow', url: flow.url, credentialVersion: 1 });
      flow.verifierRef = verifierRef;
      this.store.transaction(() => {
        this.store.put('mcp_oauth_client', client);
        this.store.put('mcp_oauth_flow', flow);
      });
      const authorization = new URL(discovery.authorizationEndpoint);
      authorization.search = new URLSearchParams({ response_type: 'code', client_id: client.clientId, redirect_uri: redirectUri, state,
        code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', resource: discovery.resource,
        ...(discovery.scope ? { scope: discovery.scope } : {}) }).toString();
      const active = { flow, listener, state, authorizationUrl: authorization.href, consumed: false, timer: setTimeout(() => this.expire(flow.id), flowLifetimeMs) };
      active.timer.unref?.();
      this.flows.set(flow.id, active);
      listener?.server.on('request', (request, response) => this.handleCallback(active, request, response));
      return mobile ? this.mobileStatus(flow.id, mobile.deviceId) : this.status(flow.id);
    } catch (error) {
      await listener?.close();
      if (client?.secretRef && !this.store.get('mcp_oauth_client', client.id)) this.store.vault.remove(client.secretRef);
      if (verifierRef) this.dropVerifier({ verifierRef });
      throw error;
    } finally {
      for (const key of keys) this.pendingStarts.delete(key);
    }
  }

  async openListener() {
    try { return await this.listen(0); }
    catch { throw new APIError(503, 'oauth_callback_unavailable', t('serverconnect.oauth.callbackUnavailable')); }
  }

  handleCallback(active, request, response) {
    const expectedHost = `127.0.0.1:${active.listener.port}`;
    let url = null;
    try { url = new URL(request.url, `http://${expectedHost}`); } catch { url = null; }
    if (request.method !== 'GET' || request.headers.host !== expectedHost || !url || url.pathname !== callbackPath) {
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end();
      return;
    }
    if (active.consumed) { response.writeHead(409, { 'content-type': 'text/plain; charset=utf-8' }).end(); return; }
    const hash = this.callbackState(url);
    if (!hash || !matches(hash, active.flow.stateHash)) {
      response.writeHead(400, { 'cache-control': 'no-store' }).end();
      return;
    }
    this.respondToCallback(response, url);
    this.exchange(active, url.searchParams);
  }

  callbackState(url) {
    const states = url.searchParams.getAll('state');
    return states.length === 1 && states[0] ? sha256(states[0]) : null;
  }

  respondToCallback(response, url) {
    const code = url.searchParams.get('code');
    const accepted = Boolean(code && safeText(code, 4096)) && !url.searchParams.has('error');
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'", 'referrer-policy': 'no-referrer' });
    response.end(callbackPage(accepted));
  }

  mobileFlow(deviceId) {
    return deviceId ? [...this.flows.values()].find(({ flow }) => flow.mobileDeviceId === deviceId) : undefined;
  }

  mobileProgress(deviceId) {
    const active = this.mobileFlow(deviceId);
    if (active) return this.mobileStatus(active.flow.id, deviceId);
    const exchanging = this.store.list('mcp_oauth_flow').find(flow =>
      flow.mobileDeviceId === deviceId && flow.status === 'exchanging');
    return exchanging ? this.mobileStatus(exchanging.id, deviceId) : null;
  }

  receiveMobileCallback(url, response, redirectUri) {
    const hash = this.callbackState(url);
    const active = hash && [...this.flows.values()].find(({ flow }) => flow.mobileDeviceId &&
      flow.redirectUri === redirectUri && matches(hash, flow.stateHash));
    if (!active || active.callback) {
      response.writeHead(active ? 409 : 400, { 'cache-control': 'no-store' }).end();
      return;
    }
    active.callback = url.searchParams;
    this.respondToCallback(response, url);
  }

  mobileStatus(flowId, deviceId) {
    const flow = this.store.get('mcp_oauth_flow', flowId);
    if (flow?.mobileDeviceId !== deviceId) throw new APIError(404, 'not_found', t('serverconnect.oauth.flowNotFound'));
    const active = this.flows.get(flowId);
    const progress = active?.callback
      ? this.publicFlow({ ...flow, status: 'callback_received' })
      : this.status(flowId);
    return { ...progress, ...(flow.presetId && { presetId: flow.presetId }) };
  }

  async completeMobile(flowId, deviceId, check, revalidate) {
    const current = this.mobileStatus(flowId, deviceId);
    if (current.state === 'callback_received') {
      const active = this.flows.get(flowId);
      await this.exchange(active, active.callback, check, revalidate);
    }
    return this.mobileStatus(flowId, deviceId);
  }

  exchange(active, params, check, revalidate) {
    const work = this.receive(active, params, check, revalidate);
    this.exchanges.add(work);
    void work.then(() => this.exchanges.delete(work), () => this.exchanges.delete(work));
    return work;
  }

  async receive(active, params, check = () => {}, revalidate = async () => {}) {
    if (active.consumed) return;
    active.consumed = true;
    const { flow } = active;
    if (params.has('error')) { this.finish(active, 'failed', denialMessage(params.get('error')), boundedErrorCode(params.get('error'))); return; }
    const code = params.get('code');
    if (!code || !safeText(code, 4096)) { this.finish(active, 'failed', t('serverconnect.oauth.callbackCodeMissing')); return; }
    this.finish(active, 'exchanging');
    let verifier;
    try { verifier = this.store.vault.authorization({ id: flow.id, type: 'mcp_oauth_flow', url: flow.url, credentialVersion: 1, credentialRef: flow.verifierRef }).Authorization.slice(7); }
    catch { this.record(flow.id, 'failed', t('serverconnect.oauth.verifierExpired')); return; }
    try {
      const client = this.store.require('mcp_oauth_client', flow.clientRef);
      const tokens = await this.requestTokens(flow, client, { grant_type: 'authorization_code', code, redirect_uri: flow.redirectUri, code_verifier: verifier });
      check();
      const connection = flow.replaces ? await this.replace(flow, client, tokens, check, revalidate) : await this.install(flow, client, tokens, check, revalidate);
      this.record(flow.id, 'ready', null, connection.id);
    } catch (cause) {
      const unknown = cause instanceof APIError && cause.code === 'oauth_token_outcome_unknown';
      // The service refused the credential this flow just issued. The handshake
      // message offers a browser route the owner is already taking, so this
      // flow reports its own words.
      const refused = cause instanceof APIError && ['integration_auth_required', 'integration_auth_rejected'].includes(cause.code);
      // A service may echo the code in its own error text. A long code is
      // redacted for this record only, so it never enters the workspace-wide
      // set. A short one would rewrite every matching character of the record,
      // so that record keeps our own words and no service text at all.
      const short = code.length < 8;
      const own = unknown ? tokenUnknown().message : refused ? t('serverconnect.oauth.tokenNotAccepted') : t('serverconnect.oauth.incomplete');
      const message = short || refused ? own : (cause instanceof APIError ? cause.message : t('serverconnect.oauth.incomplete'));
      this.record(flow.id, unknown ? 'unknown' : 'failed', message, null, short ? null : code);
    } finally {
      this.dropVerifier(flow);
    }
  }

  finish(active, status, message = null, errorCode = null) {
    clearTimeout(active.timer);
    this.flows.delete(active.flow.id);
    void active.listener?.close();
    this.record(active.flow.id, status, message, null, null, errorCode);
    // The verifier is still needed while the code is being exchanged.
    if (status !== 'exchanging') this.dropVerifier(active.flow);
  }

  record(flowId, status, message = null, connectionId = null, extraToken = null, errorCode = null) {
    const flow = this.store.get('mcp_oauth_flow', flowId);
    // A service may echo a credential in its own error text, so the stored
    // record and the renderer only ever see the redacted form.
    const text = message ? this.store.vault.redactString(message, extraToken || undefined) : null;
    if (flow) this.store.put('mcp_oauth_flow', { ...flow, status, message: text, connectionId, ...(errorCode ? { errorCode } : {}), settledAt: now() });
    if (!['waiting', 'exchanging'].includes(status)) { this.pruneClients(); this.onSettled?.({ flowId, status, connectionId }); }
  }

  /** A client registration belongs to a live connection or an unsettled flow. */
  pruneClients() {
    const referenced = new Set();
    for (const metadata of this.store.list('mcp_oauth_connection')) if (metadata.clientRef) referenced.add(metadata.clientRef);
    for (const flow of this.store.list('mcp_oauth_flow')) if (['waiting', 'exchanging'].includes(flow.status) && flow.clientRef) referenced.add(flow.clientRef);
    for (const client of this.store.list('mcp_oauth_client')) {
      if (referenced.has(client.id)) continue;
      // The record is the only pointer to its encrypted secret, so it stays
      // until the ciphertext is really gone and a later prune can retry.
      if (client.secretRef) { try { this.store.vault.remove(client.secretRef); } catch { continue; } }
      this.store.delete('mcp_oauth_client', client.id);
    }
  }

  dropVerifier(flow) {
    if (!flow.verifierRef) return;
    try { this.store.vault.remove(flow.verifierRef); } catch { /* a retry of removal stays possible */ }
  }

  expire(flowId) {
    const active = this.flows.get(flowId);
    if (active) this.finish(active, 'expired', t('serverconnect.oauth.timedOut'));
  }

  cancel(flowId) {
    const active = this.flows.get(flowId);
    if (!active) throw new APIError(404, 'not_found', t('serverconnect.oauth.flowNotFound'));
    this.finish(active, 'cancelled', t('serverconnect.oauth.cancelled'));
    return { id: flowId, state: 'cancelled' };
  }

  status(flowId) {
    const active = this.flows.get(flowId);
    if (active) return this.publicFlow({ ...active.flow, authorizationUrl: active.authorizationUrl });
    const flow = this.store.get('mcp_oauth_flow', flowId);
    if (!flow) throw new APIError(404, 'not_found', t('serverconnect.oauth.flowNotFound'));
    return this.publicFlow(flow);
  }

  publicFlow(flow) {
    return { id: flow.id, state: flow.status, expiresAt: flow.expiresAt, ...(flow.authorizationUrl ? { authorizationUrl: flow.authorizationUrl } : {}),
      ...(flow.connectionId ? { connectionId: flow.connectionId } : {}), ...(flow.message ? { message: flow.message } : {}),
      // The renderer must not keep its own copy of which refusals cannot
      // succeed again, so this module says whether starting again can help.
      ...(flow.errorCode ? { errorCode: flow.errorCode, retryable: !unretryableRefusals.has(flow.errorCode) } : {}) };
  }

  // ---- tokens ----------------------------------------------------------

  async requestTokens(target, client, params) {
    const body = new URLSearchParams({ ...params, client_id: client.clientId, resource: target.resource });
    if (target.scope && params.grant_type === 'refresh_token') body.set('scope', target.scope);
    const headers = { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' };
    const secret = this.clientSecret(client);
    if (target.authMethod === 'client_secret_basic') {
      if (!secret) throw reauthorizationRequired();
      headers.authorization = `Basic ${Buffer.from(`${encodeURIComponent(client.clientId)}:${encodeURIComponent(secret)}`).toString('base64')}`;
    } else if (target.authMethod === 'client_secret_post') {
      if (!secret) throw reauthorizationRequired();
      body.set('client_secret', secret);
    }
    let response;
    try { response = await this.fetch(target.tokenEndpoint, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(this.timeoutMs), headers, body: body.toString() }); }
    catch (cause) {
      // A timeout may have been processed, and so may a connection the
      // service reset after it received the request. Both stay unknown. A
      // request that never reached the endpoint leaves the grant as it was,
      // and the next use can try again.
      if (cause?.name === 'TimeoutError' || cause?.name === 'AbortError' || ['UND_ERR_SOCKET', 'ECONNRESET', 'EPIPE'].includes(cause?.cause?.code)) throw tokenUnknown();
      throw new APIError(503, 'oauth_token_endpoint_unreachable', t('serverconnect.oauth.tokenEndpointUnreachable'));
    }
    if (response.status >= 500) { await response.body?.cancel().catch(() => {}); throw tokenUnknown(); }
    if (!response.ok) {
      // A refusal carries a code that says more than the status does. The body
      // is read under the same limit as every other response, and the code is
      // only used when it is a plain bounded token, so nothing a service wrote
      // freely reaches the record or the renderer.
      const refused = await readBoundedJSON(response);
      throw new APIError(401, 'oauth_token_rejected', t('servererrors.oauth_token_rejected', { code: boundedErrorCode(refused?.error) ?? `HTTP ${response.status}` }));
    }
    const payload = await readBoundedJSON(response);
    if (!payload || typeof payload !== 'object') throw tokenUnknown();
    let accessToken = null, refreshToken = null;
    try { accessToken = validateBearerToken(payload.access_token); if (payload.refresh_token) refreshToken = validateBearerToken(payload.refresh_token); }
    catch { throw new APIError(502, 'oauth_token_rejected', t('serverconnect.oauth.tokenFormatUnsupported')); }
    if (!accessToken) throw new APIError(502, 'oauth_token_rejected', t('serverconnect.oauth.accessTokenMissing'));
    // Only a validated secret enters the workspace-wide redaction set, so a
    // service cannot rewrite unrelated responses with a short or malformed
    // value it chose itself.
    for (const value of [accessToken, refreshToken]) if (value) this.store.vault.secrets.add(value);
    const expiresIn = Number(payload.expires_in);
    const expiresAt = Number.isFinite(expiresIn) && expiresIn > 0 && expiresIn <= 31_536_000 ? new Date(Date.now() + expiresIn * 1000).toISOString() : null;
    return { accessToken, refreshToken, expiresAt };
  }

  async install(flow, client, tokens, check, revalidate) {
    const connection = await this.saveConnection({ name: flow.name, type: 'mcp', url: flow.url, token: tokens.accessToken, clientId: flow.id },
      { verifyTools: true, check, revalidate, ...(flow.presetId ? { presetId: flow.presetId } : {}) });
    this.saveMetadata(connection.id, flow, client, tokens);
    return connection;
  }

  saveMetadata(connectionId, target, client, tokens, previous = {}) {
    const refreshRef = tokens.refreshToken
      ? this.store.vault.create(tokens.refreshToken, { id: connectionId, type: 'mcp_oauth_refresh', url: target.url, credentialVersion: 1 })
      : previous.refreshRef ?? null;
    return this.store.put('mcp_oauth_connection', { id: connectionId, issuer: target.issuer, tokenEndpoint: target.tokenEndpoint,
      revocationEndpoint: target.revocationEndpoint, resource: target.resource, scope: target.scope, authMethod: target.authMethod,
      clientRef: client.id, refreshRef, expiresAt: tokens.expiresAt, status: 'authorized', createdAt: previous.createdAt ?? now(), updatedAt: now() });
  }

  /** Verify the candidate credential before it replaces a working connection. */
  async rotate(connectionId, target, client, tokens, previous, check = () => {}, revalidate = async () => {}) {
    const current = this.store.require('connection', connectionId);
    const candidate = { ...current, credentialVersion: (current.credentialVersion || 0) + 1 };
    const credentialRef = this.store.vault.create(tokens.accessToken, candidate);
    const fingerprint = this.store.vault.fingerprint(tokens.accessToken, candidate.type, candidate.url);
    const refreshRef = tokens.refreshToken
      ? this.store.vault.create(tokens.refreshToken, { id: connectionId, type: 'mcp_oauth_refresh', url: current.url, credentialVersion: 1 })
      : previous?.clientRef === client.id ? previous.refreshRef : null;
    let verified;
    try {
      verified = await this.verify({ ...candidate, credentialRef, credentialFingerprint: fingerprint, protocolVersion: null, sessionId: null, initializedAt: null });
      await revalidate();
      check();
    } catch (error) {
      this.store.vault.remove(credentialRef);
      if (tokens.refreshToken && refreshRef) this.store.vault.remove(refreshRef);
      throw error;
    }
    const metadata = { id: connectionId, issuer: target.issuer, tokenEndpoint: target.tokenEndpoint, revocationEndpoint: target.revocationEndpoint,
      resource: target.resource, scope: target.scope, authMethod: target.authMethod, clientRef: client.id, refreshRef, expiresAt: tokens.expiresAt,
      status: 'authorized', createdAt: previous?.createdAt ?? now(), updatedAt: now() };
    this.store.transaction(() => {
      this.store.put('connection', { ...verified, id: connectionId, credentialRef, credentialFingerprint: fingerprint, checkedAt: now() });
      this.store.put('mcp_oauth_connection', metadata);
    });
    if (current.credentialRef && current.credentialRef !== credentialRef) this.store.vault.remove(current.credentialRef);
    if (previous?.refreshRef && previous.refreshRef !== refreshRef) this.store.vault.remove(previous.refreshRef);
    return { ...verified, id: connectionId };
  }

  async replace(flow, client, tokens, check, revalidate) {
    const connectionId = flow.replaces;
    if (this.activeConnections.has(connectionId)) throw new APIError(409, 'oauth_connection_busy', t('serverconnect.oauth.connectionBusy'));
    this.activeConnections.add(connectionId);
    try { return await this.rotate(connectionId, flow, client, tokens, this.store.get('mcp_oauth_connection', connectionId), check, revalidate); }
    finally { this.activeConnections.delete(connectionId); }
  }

  // ---- refresh and revocation ------------------------------------------

  /**
   * A service rejected a credential that was not near expiry: the grant was
   * revoked or invalidated on its side. The connection must stop looking
   * healthy. An uncertain token outcome is left alone, because only the owner
   * can resolve it.
   */
  markUnauthorized(connection) {
    const current = connection?.id ? this.store.get('connection', connection.id) : null;
    if (!current || current.credentialRef !== connection.credentialRef) return false;
    const metadata = this.store.get('mcp_oauth_connection', current.id);
    if (!metadata || metadata.status !== 'authorized') return false;
    this.store.put('mcp_oauth_connection', { ...metadata, status: 'reauthorization_required', updatedAt: now() });
    this.onSettled?.({ connectionId: connection.id, status: 'reauthorization_required' });
    return true;
  }

  async ensureFresh(connection, signal) {
    if (!connection?.id || typeof this.store.get !== 'function') return;
    // A rotation verifies its candidate credential before saving it. That
    // verification reaches this hook with the candidate, and waiting for the
    // rotation that is verifying it would never finish.
    const saved = this.store.get('connection', connection.id);
    if (saved && saved.credentialRef !== connection.credentialRef) return;
    const metadata = this.store.get('mcp_oauth_connection', connection.id);
    if (!metadata) return;
    const expiresAt = metadata.expiresAt ? Date.parse(metadata.expiresAt) : NaN;
    const stale = Number.isFinite(expiresAt) && expiresAt - refreshWindowMs <= Date.now();
    if (metadata.status === 'authorized' && !stale) return;
    if (metadata.status === 'authorization_uncertain') throw reauthorizationRequired();
    if (!metadata.refreshRef) {
      this.store.put('mcp_oauth_connection', { ...metadata, status: 'reauthorization_required', updatedAt: now() });
      throw reauthorizationRequired();
    }
    const pending = this.refreshing.get(connection.id);
    if (pending) return await pending;
    const work = this.refresh(connection.id, metadata).finally(() => this.refreshing.delete(connection.id));
    this.refreshing.set(connection.id, work);
    return await work;
  }

  async refresh(connectionId, metadata) {
    if (this.activeConnections.has(connectionId)) throw new APIError(409, 'oauth_connection_busy', t('serverconnect.oauth.connectionBusy'));
    this.activeConnections.add(connectionId);
    let refreshTokenRotated = false;
    try {
      const connection = this.store.require('connection', connectionId);
      const client = this.store.require('mcp_oauth_client', metadata.clientRef);
      const refreshToken = this.store.vault.authorization({ id: connectionId, type: 'mcp_oauth_refresh', url: connection.url, credentialVersion: 1, credentialRef: metadata.refreshRef }).Authorization.slice(7);
      const tokens = await this.requestTokens({ ...metadata, url: connection.url }, client, { grant_type: 'refresh_token', refresh_token: refreshToken });
      refreshTokenRotated = Boolean(tokens.refreshToken && tokens.refreshToken !== refreshToken);
      return await this.rotate(connectionId, { ...metadata, url: connection.url }, client, tokens, metadata);
    } catch (error) {
      const code = error instanceof APIError ? error.code : null;
      const refused = code === 'oauth_token_rejected' || code === 'mcp_authorization_required';
      // Once the server issues a different refresh token, the previous token
      // may be invalid even if MCP verification later fails. Do not retry it.
      const unknown = code === 'oauth_token_outcome_unknown' || refreshTokenRotated;
      const current = this.store.get('mcp_oauth_connection', connectionId);
      if (current && (refused || unknown)) this.store.put('mcp_oauth_connection', { ...current, status: unknown ? 'authorization_uncertain' : 'reauthorization_required', updatedAt: now() });
      if (refused || unknown) throw reauthorizationRequired();
      throw error;
    } finally { this.activeConnections.delete(connectionId); }
  }

  async revoke(metadata, connection, token) {
    if (!metadata.revocationEndpoint || !token) return 'not_supported';
    const client = this.store.get('mcp_oauth_client', metadata.clientRef);
    if (!client) return 'unconfirmed';
    const body = new URLSearchParams({ token, client_id: client.clientId });
    const headers = { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' };
    const secret = this.clientSecret(client);
    if (metadata.authMethod === 'client_secret_basic' && secret) headers.authorization = `Basic ${Buffer.from(`${encodeURIComponent(client.clientId)}:${encodeURIComponent(secret)}`).toString('base64')}`;
    else if (metadata.authMethod === 'client_secret_post' && secret) body.set('client_secret', secret);
    try {
      const response = await this.fetch(metadata.revocationEndpoint, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(this.timeoutMs), headers, body: body.toString() });
      await response.body?.cancel().catch(() => {});
      // RFC 7009 answers 200 both for a token it revoked and for one it does
      // not know. Every other status means the request was refused, not that
      // the grant is gone, so it stays unconfirmed.
      return response.ok ? 'revoked' : 'unconfirmed';
    } catch { return 'unconfirmed'; }
  }

  async disconnect(connectionId) {
    const metadata = this.store.get('mcp_oauth_connection', connectionId);
    // Without an OAuth grant there is nothing of ours to revoke, and no result
    // to report: another credential owner keeps the field for its own answer.
    if (!metadata) return {};
    if (this.activeConnections.has(connectionId) || this.refreshing.has(connectionId)) {
      throw new APIError(409, 'oauth_connection_busy', t('serverconnect.oauth.authorizationBusy'));
    }
    const connection = this.store.get('connection', connectionId);
    let token = null;
    try {
      if (metadata.refreshRef && connection) token = this.store.vault.authorization({ id: connectionId, type: 'mcp_oauth_refresh', url: connection.url, credentialVersion: 1, credentialRef: metadata.refreshRef }).Authorization.slice(7);
      else if (connection?.credentialRef) token = this.store.vault.authorization(connection).Authorization.slice(7);
    } catch { token = null; }
    const remoteRevocation = connection ? await this.revoke(metadata, connection, token) : 'unconfirmed';
    this.store.delete('mcp_oauth_connection', connectionId);
    if (metadata.refreshRef) { try { this.store.vault.remove(metadata.refreshRef); } catch { /* connection cleanup retries */ } }
    this.pruneClients();
    return { remoteRevocation };
  }

  recover() {
    for (const flow of this.store.list('mcp_oauth_flow')) {
      if (['waiting', 'exchanging'].includes(flow.status)) {
        this.store.put('mcp_oauth_flow', { ...flow, status: flow.status === 'exchanging' ? 'unknown' : 'expired',
          message: flow.status === 'exchanging' ? t('serverconnect.oauth.exchangeInterrupted') : t('serverconnect.oauth.timedOut'), settledAt: now() });
        this.dropVerifier(flow);
      } else if (flow.settledAt && Date.parse(flow.settledAt) + flowRetentionMs < Date.now()) {
        // Authorization endpoints of an old attempt no longer need to stay here.
        this.store.delete('mcp_oauth_flow', flow.id);
      }
    }
    this.pruneClients();
  }

  async close() {
    for (const [flowId, active] of [...this.flows]) {
      clearTimeout(active.timer);
      this.flows.delete(flowId);
      await active.listener?.close();
      this.dropVerifier(active.flow);
      this.record(flowId, 'cancelled', t('serverconnect.oauth.appClosed')); 
    }
    await Promise.allSettled(this.exchanges);
  }
}

// The set itself stays private: callers get a frozen copy, so nothing outside
// this module can add or drop a code and change what the owner is told.
const unretryableRefusalCodes = Object.freeze([...unretryableRefusals]);
export { callbackPath, unretryableRefusalCodes };
