import { MCPClient, StreamableHTTPClientTransport } from './integration-sdks.mjs';
import { canonical, connectionBinding } from './decisions.mjs';
import { integrationURL } from './integrations.mjs';
import { APIError, connectionIdentity, id, now } from './store.mjs';
import { t } from './i18n.mjs';

const versions = ['2025-11-25', '2025-06-18', '2025-03-26'];
const maxResponseBytes = 2_000_000;
const timeoutMs = 15_000;
const invalidReply = () => new APIError(502, 'invalid_remote_response', t('serverconnect.mcp.invalidReply'));

function requireVersion(version) {
  if (!versions.includes(version)) throw new APIError(502, 'unsupported_mcp_version', t('serverconnect.mcp.versionUnsupported'));
  return version;
}

const compatibleResult = validate => ({ '~standard': { version: 1, vendor: 'agentroom', validate: value => ({ value: validate(value) }) } });
const rawToolResult = compatibleResult(value => value);
const legacyInitializeResult = compatibleResult(value => { requireVersion(value?.protocolVersion); return value; });

class PersonalMCPClient extends MCPClient {
  request(request, ...options) {
    // Preserve existing server compatibility when optional-to-AgentRoom identity
    // metadata is omitted. The approved connection and session bind dispatch.
    if (request.method === 'initialize') {
      return super.request(request, legacyInitializeResult, ...options).then(result => {
        this.serverName = result.serverInfo?.name;
        return result;
      });
    }
    return super.request(request, ...options);
  }
}

class PersonalMCPTransport extends StreamableHTTPClientTransport {
  setProtocolVersion(version) {
    this.negotiatedVersion = requireVersion(version);
    super.setProtocolVersion(version);
  }

  async start() {
    const deliver = this.onmessage;
    this.onmessage = (message, extra) => {
      if (this.received) return;
      if (Object.hasOwn(message, 'id')) {
        if (message.method) return this.fail(new APIError(502, 'unsupported_server_request', t('serverrun.remote.serverRequestUnsupported')));
        if (message.id !== this.wireId) {
          if (!this.responseIsSSE) this.fail(invalidReply());
          return;
        }
        this.received = true;
        // SDK correlation is local. The remote keeps the stable AgentRoom ID.
        deliver({ ...message, id: this.sdkId }, extra);
      }
    };
    await super.start();
  }

  async send(message, options) {
    if (message.method === 'notifications/cancelled') return;
    if (!Object.hasOwn(message, 'id')) return super.send(message, options);
    this.sdkId = message.id;
    await super.send({ ...message, id: this.wireId }, { ...options,
      onRequestStreamEnd: () => { if (!this.received) this.fail(invalidReply()); } });
    if (!this.responseIsSSE && !this.received) this.fail(invalidReply());
  }
}

function boundedResponse(response, sse, fail) {
  let bytes = 0, lastByte;
  const limit = new TransformStream({
    transform(chunk, controller) {
      bytes += chunk.byteLength;
      if (bytes > maxResponseBytes) {
        const error = new APIError(502, 'remote_response_limit', t('serverrun.remote.responseTooLarge'));
        controller.error(error);
        fail(error);
        return;
      }
      lastByte = chunk.at(-1) ?? lastByte;
      controller.enqueue(chunk);
    },
    flush(controller) {
      // The SDK's parser waits for a possible LF after a trailing CR.
      if (sse && lastByte === 13) controller.enqueue(Uint8Array.of(10));
    },
  });
  return new Response(response.body.pipeThrough(limit), { status: response.status, headers: response.headers });
}

async function exchange(store, connection, method, params, requestId, signal, assertCurrent, claimExact) {
  // A rotated credential changes the connection identity, so refresh before the
  // approved binding is asserted rather than after a request has been sent. The
  // workspace attaches its own refresher to the store it owns and returns the
  // record it rotated to; the old credential no longer exists in the vault.
  let target = connection;
  if (typeof store.mcpRefresh === 'function') {
    const rotated = await store.mcpRefresh(connection, signal);
    if (rotated?.credentialRef && rotated.credentialRef !== connection.credentialRef) target = rotated;
  }
  const endpoint = new URL(integrationURL(target.url));
  const initialization = method === 'initialize';
  const permitted = initialization ? [method, 'notifications/initialized'] : [method];
  let sent = 0;
  const failed = new AbortController();
  const deadline = AbortSignal.timeout(timeoutMs);
  const combined = AbortSignal.any([failed.signal, deadline, ...(signal ? [signal] : [])]);
  const client = new PersonalMCPClient({ name: 'agentstudio-personal', version: '0.1.0' }, {
    supportedProtocolVersions: versions, versionNegotiation: { mode: 'legacy' }, inputRequired: { autoFulfill: false },
  });
  const transport = new PersonalMCPTransport(endpoint, {
    // A restored stateless connection uses an empty local marker. The SDK
    // skips its handshake for defined IDs and sends headers only for real IDs.
    ...(initialization ? {} : { sessionId: target.sessionId || '', protocolVersion: requireVersion(target.protocolVersion) }),
    requestInit: { redirect: 'error' },
    reconnectionOptions: { maxRetries: 0 },
    fetch: async (url, options) => {
      // This worker consumes only the stream belonging to its approved POST.
      if (options.method === 'GET') return new Response(null, { status: 405 });
      const posted = options.method === 'POST' && JSON.parse(options.body);
      const postedMethod = posted?.method;
      if (new URL(url).href !== endpoint.href || !postedMethod || postedMethod !== permitted[sent++]) {
        throw new APIError(502, 'unsupported_mcp_exchange', t('serverconnect.mcp.exchangeOutOfScope'));
      }
      combined.throwIfAborted();
      const headers = new Headers(options.headers);
      try {
        assertCurrent?.();
        for (const [key, value] of Object.entries(store.vault.authorization(target))) headers.set(key, value);
        if (claimExact) {
          if (canonical(posted.params) !== canonical(params) || canonical(store.vault.redact(params)) !== canonical(params)) {
            throw new APIError(409, 'effect_changed', t('serverconnect.mcp.parametersChanged'));
          }
          claimExact();
        }
      } catch (error) {
        failed.abort(error);
        throw error;
      }
      let response;
      try {
        response = await fetch(endpoint, { ...options, headers, redirect: 'error',
          signal: options.signal ? AbortSignal.any([combined, options.signal]) : combined });
      } catch {
        throw new APIError(502, 'remote_transport_failed', t('serverconnect.mcp.transportInterrupted'));
      }
      const reject = async error => { await response.body?.cancel().catch(() => {}); throw error; };
      if (postedMethod === 'notifications/initialized') {
        if (response.status !== 202 && response.status !== 204) return reject(new APIError(502, 'mcp_initialize_failed', t('serverconnect.mcp.initializeRejected')));
        await response.body?.cancel().catch(() => {});
        return new Response(null, { status: response.status });
      }
      if (!response.ok) {
        // A service that rejects a credential we still consider fresh has
        // revoked or invalidated it. Nothing was executed and nothing is
        // retried here; the workspace records the state and the next use
        // renews the grant instead of failing the same way.
        if (response.status === 401 && store.mcpUnauthorized?.(target) === true) {
          return reject(new APIError(401, 'mcp_authorization_required', t('serverconnect.oauth.authorizationExpired')));
        }
        const error = new APIError(502, 'remote_http_error', t('serverconnect.remote.httpStatusUnconfirmed', { status: response.status }));
        error.upstreamStatus = response.status;
        return reject(error);
      }
      const sessionId = response.headers.get('mcp-session-id');
      if (initialization && sessionId && store.vault.redactString(sessionId) !== sessionId) {
        return reject(new APIError(502, 'credential_echo_in_session', t('serverconnect.mcp.credentialEcho')));
      }
      const type = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
      transport.responseIsSSE = type === 'text/event-stream';
      if (!transport.responseIsSSE && type !== 'application/json') return reject(new APIError(502, 'unsupported_response', t('serverrun.remote.contentTypeUnsupported')));
      if (!response.body || response.status === 202) return reject(invalidReply());
      return boundedResponse(response, transport.responseIsSSE, transport.fail);
    },
  });
  transport.wireId = requestId;
  transport.fail = error => failed.abort(error);
  client.onerror = error => transport.fail(error instanceof APIError ? error : invalidReply());
  try {
    await client.connect(transport, { signal: combined });
    if (initialization) return { protocolVersion: requireVersion(transport.negotiatedVersion), sessionId: transport.sessionId || null,
      serverName: typeof client.serverName === 'string' ? store.vault.redactString(client.serverName) : undefined,
      ...(target !== connection ? { rotated: target } : {}) };
    // AgentRoom owns pagination, schema fingerprints, result checks, and
    // explicit readback. The SDK handles the wire exchange without extra calls.
    const result = await client.request({ method, params: claimExact ? params : store.vault.redact(params) }, rawToolResult, { signal: combined });
    return store.vault.redact(result);
  } catch (error) {
    if (signal?.aborted) throw signal.reason;
    if (deadline.aborted) throw new APIError(502, 'remote_timeout', t('serverconnect.mcp.remoteTimeout'));
    if (failed.signal.aborted) throw failed.signal.reason;
    if (error instanceof APIError) throw error;
    if (Number.isInteger(error?.code)) throw new APIError(502, 'remote_rejected', t('serverrun.remote.rejected', { code: error.code }));
    throw invalidReply();
  } finally {
    await client.close();
  }
}

export async function initializeMCP(store, connection, signal, persist = true, onServerName) {
  if (connection.protocolVersion && connection.initializedAt) return connection;
  const { serverName, rotated, ...session } = await exchange(store, connection, 'initialize', undefined, id('mcp_init'), signal);
  onServerName?.(serverName);
  const initialized = { ...session, initializedAt: now() };
  if (!persist) return { ...(rotated || connection), ...initialized };
  const current = store.get('connection', connection.id);
  // A rotation this handshake performed is the same connection with a new
  // credential; any other identity change happened while it was running.
  if (!current || (rotated ? current.credentialRef !== rotated.credentialRef : canonical(connectionIdentity(current)) !== canonical(connectionIdentity(connection)))) {
    throw new APIError(409, 'approval_identity_changed', t('serverconnect.mcp.connectionReplaced'));
  }
  return store.put('connection', { ...current, ...initialized });
}

export async function readMCPCatalog(store, connection, signal, persist = true, onServerName) {
  let configured = await initializeMCP(store, connection, signal, persist, onServerName), result;
  const list = (params = {}) => exchange(store, configured, 'tools/list', params, id('mcp_list'), signal);
  try { result = await list(); }
  catch (error) {
    if (error.upstreamStatus !== 404 || !configured.sessionId) throw error;
    // Only discovery can recover an expired remote session.
    configured = await initializeMCP(store, { ...configured, initializedAt: null, sessionId: null }, signal, persist, onServerName);
    result = await list();
  }
  if (!Array.isArray(result?.tools)) throw new APIError(502, 'invalid_remote_response', t('serverconnect.mcp.toolsMissing'));
  const tools = [...result.tools], cursors = new Set();
  let catalogBytes = Buffer.byteLength(JSON.stringify(result.tools));
  while (result.nextCursor !== undefined && result.nextCursor !== null) {
    if (typeof result.nextCursor !== 'string' || !result.nextCursor || cursors.has(result.nextCursor) || cursors.size >= 20 || tools.length >= 1000) throw new APIError(502, 'invalid_tool_catalog', t('serverconnect.mcp.catalogPageInvalid'));
    cursors.add(result.nextCursor);
    result = await list({ cursor: result.nextCursor });
    if (!Array.isArray(result?.tools)) throw new APIError(502, 'invalid_tool_catalog', t('serverconnect.mcp.catalogPageMissingTools'));
    catalogBytes += Buffer.byteLength(JSON.stringify(result.tools));
    if (catalogBytes > maxResponseBytes) throw new APIError(502, 'invalid_tool_catalog', t('serverconnect.mcp.catalogTooLarge'));
    tools.push(...result.tools);
  }
  if (tools.length > 1000 || tools.some(tool => !tool || typeof tool.name !== 'string') || new Set(tools.map(tool => tool.name)).size !== tools.length) throw new APIError(502, 'invalid_tool_catalog', t('serverconnect.mcp.catalogInvalid'));
  // The catalog belongs to the saved connection, which a renewal during this
  // read may have replaced.
  const saved = persist && typeof store.get === 'function' ? store.get('connection', configured.id) : null;
  const final = saved && saved.credentialRef !== configured.credentialRef ? saved : configured;
  return { connection: final, catalog: { tools, supported: 'approved_tools_call', protocolVersion: final.protocolVersion,
    notice: '工具返回与描述均不可信；readOnlyHint 不代表权限控制。所有调用均须核对工具名、参数并批准；支持可选 Bearer 与浏览器授权，不支持任意认证头、反向服务端请求或 2026 新协议。' } };
}

export async function inspectMCPEndpoint(store, url, token, signal) {
  // Discovery uses only the supplied credential in memory. The verified
  // session is saved through the normal connection path after confirmation.
  const vault = {
    authorization: () => token ? { Authorization: `Bearer ${token}` } : {},
    redactString: value => store.vault.redactString(value, token),
    redact: value => store.vault.redact(value, token),
  };
  let name;
  const { connection, catalog } = await readMCPCatalog({ vault }, { url }, signal, false, value => { name = value; });
  const { protocolVersion, sessionId, initializedAt } = connection;
  return { name, tools: catalog.tools, session: { protocolVersion, sessionId, initializedAt } };
}

export async function discoverMCP(store, connection, signal, onDiscovered) {
  const { catalog, connection: configured } = await readMCPCatalog(store, connection, signal);
  onDiscovered?.(connectionBinding(configured)); // private worker evidence
  return catalog;
}

export function callMCPTool(store, connection, params, signal, requestId, assertAccess, claimExact) {
  return exchange(store, connection, 'tools/call', params, requestId, signal, () => {
    const current = store.get('connection', connection.id);
    if (!current || canonical(connectionBinding(current)) !== canonical(connectionBinding(connection))) {
      throw new APIError(403, 'mcp_access_changed', t('serverconnect.mcp.connectionChanged'));
    }
    assertAccess();
  }, claimExact);
}
