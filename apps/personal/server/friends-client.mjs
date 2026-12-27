import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { hostname } from 'node:os';
import { promisify } from 'node:util';
import { APIError, digest } from './store.mjs';
import { directImageBodyLimit, directImageInput, directImagePath, friendsOrigin, readFriendAction } from './friends-service.mjs';
import { isManagedDeviceId, isManagedMatrixUserId, managedMatrixPath, readManagedMatrixOrigin, readManagedMatrixResponse, revokeManagedMatrixDevice } from './friends-managed-matrix.mjs';
import { friendsLoginDeviceHeader, loginDeviceName } from './friends-login-device.mjs';
import { validateBearerToken } from './vault.mjs';
import { t, activeServerLocale } from './i18n.mjs';

const signInActions = new Set(['auth-start', 'auth-verify', 'auth-provider-start', 'auth-provider-finish']);
const signInCompletions = new Set(['auth-verify', 'auth-provider-finish']);
const signInStarts = new Set(['register', 'auth-start', 'auth-provider-start']);
const verifiedActorActions = new Set([
  'device-rename', 'desktop-directory-publish',
  'media-start', 'media-append', 'media-abandon', 'media-read',
  'card-received', 'card-received-answer', 'card-received-handoff', 'contact-preferences-set', 'read-position', 'message-history',
  'card-sent-requests', 'card-sent-request-open', 'card-sent-request-withdraw', 'card-owned-shares',
  'conversation-preferences-set', 'conversation-pins-swap', 'conversation-read', 'conversation-draft', 'conversation-draft-set', 'conversation-draft-clear', 'group-share-excerpt',
  'owned-agent-sources', 'owned-agent-thread-index', 'owned-history-read', 'owned-workspace-submit', 'owned-workspace-result',
  'owned-workspace-send-enqueue', 'owned-workspace-send-status', 'owned-workspace-send-cancel',
  'owned-workspace-send-claim', 'owned-workspace-send-finish',
  'owned-history-append', 'owned-workspace-claim', 'owned-workspace-authorize-answer', 'owned-workspace-finish', 'owned-workspace-withdraw',
]);

const notConnected = () => new APIError(503, 'friends_not_configured', t('serverfriends.service.notConfigured'));
const unreachable = () => new APIError(503, 'friends_unreachable', t('serverfriends.client.unreachable'));
function withFriendsDiagnostics(error, origin, response) {
  const valid = value => typeof value === 'string' && /^[a-z0-9-]{1,64}$/i.test(value) ? value : undefined;
  error.serviceOrigin = origin;
  error.requestId = valid(response?.headers.get('x-request-id'));
  error.rayId = valid(response?.headers.get('cf-ray'));
  return error;
}
const loginRequired = () => new APIError(401, 'friend_login_required', t('servercore.friends.loginRequired'));
const loginChanged = () => new APIError(409, 'friend_login_changed', t('contactprefs.prefs.loginChanged'));
const managedMatrixError = status => new APIError(status, 'managed_matrix_unavailable',
  status === 429 ? t('serverfriends.client.matrixBusy') : t('serverfriends.matrix.messageUnavailable'));

const runFile = promisify(execFile);
let macDevice;

async function readMacLoginDevice() {
  let name;
  try {
    const { stdout } = await runFile('/usr/sbin/scutil', ['--get', 'ComputerName'], { timeout: 500 });
    name = loginDeviceName(stdout.trim());
  } catch {
    // Some Macs only have a local host name configured.
  }
  name ??= loginDeviceName(hostname().replace(/\.local$/i, ''));
  return name ? 'mac:' + encodeURIComponent(name) : 'mac';
}

function managedAccountKey(origin, session) {
  if (!origin || !session?.credentialRef || typeof session.profileCode !== 'string' ||
    !/^AR(?:-[0-9A-F]{4}){3}$/.test(session.profileCode)) return null;
  return digest(JSON.stringify(['managed-matrix-account-v1', origin, session.profileCode]));
}

const liveActivityEndpoint = '/api/friends/live-activity';

async function boundedResponse(response, limit) {
  let bytes = 0;
  const chunks = [];
  for await (const chunk of response.body) {
    bytes += chunk.byteLength;
    if (bytes > limit) throw unreachable();
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

export class FriendsClient {
  constructor(store, { origin, fetch: fetchRequest = fetch, onSessionChanged } = {}) {
    this.store = store;
    this.fetch = fetchRequest;
    this.onSessionChanged = onSessionChanged;
    this.sessionExpired = false;
    try { this.origin = origin ? friendsOrigin(origin) : null; } catch { this.origin = null; }
    this.endpoint = this.origin && `${this.origin}/api/friends`;
  }

  get sessionID() { return `friend-login-${digest(this.origin)}`; }
  get legacyID() { return `friend-${digest(this.origin)}`; }
  get legacyProfileCode() { return this.origin ? this.store.get('friends_identity', this.legacyID)?.claimedProfileCode : undefined; }
  get session() { return this.origin ? this.store.get('friends_identity', this.sessionID) : undefined; }

  managedMatrixAccount() {
    return managedAccountKey(this.origin, this.session);
  }

  async openManagedMatrix(deviceId) {
    if (!this.origin) throw notConnected();
    if (!isManagedDeviceId(deviceId)) throw new APIError(400, 'invalid_input', t('serverfriends.client.invalidDeviceId'));
    const session = this.session;
    const accountKey = managedAccountKey(this.origin, session);
    if (!accountKey) throw loginRequired();
    const headers = this.store.vault.authorization(session);
    const sameSession = () => {
      const active = this.session;
      return active?.credentialRef === session.credentialRef && managedAccountKey(this.origin, active) === accountKey;
    };
    let response;
    try {
      response = await this.fetch(this.origin + managedMatrixPath, {
        method: 'POST', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000),
        headers: { ...headers, 'Content-Type': 'application/json', 'Accept-Language': activeServerLocale() }, body: JSON.stringify({ deviceId }),
      });
    } catch { throw sameSession() ? managedMatrixError(503) : loginChanged(); }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      if (!sameSession()) throw loginChanged();
      if (response.status === 401) {
        this.setSession(null, undefined, undefined, true);
        throw loginRequired();
      }
      throw managedMatrixError(response.status);
    }
    let credentials;
    try {
      const { homeserver, userId, deviceId: returnedDevice, accessToken } = await readManagedMatrixResponse(response);
      if (returnedDevice !== deviceId || !isManagedMatrixUserId(userId) || !validateBearerToken(accessToken)) throw managedMatrixError(502);
      credentials = { accountKey, homeserver: readManagedMatrixOrigin(homeserver), userId, deviceId, accessToken };
    } catch { throw sameSession() ? managedMatrixError(502) : loginChanged(); }
    if (!sameSession()) {
      void revokeManagedMatrixDevice(credentials);
      throw loginChanged();
    }
    return credentials;
  }

  credential(action) {
    if (!this.origin) throw notConnected();
    if (this.session && !signInActions.has(action)) return this.store.vault.authorization(this.session);
    const id = this.legacyID;
    let account = this.store.get('friends_identity', id);
    if (!account && signInStarts.has(action)) {
      account = { id, type: 'friend-session', url: this.origin, credentialVersion: 1 };
      account.credentialRef = this.store.vault.create(randomBytes(32).toString('base64url'), account);
      this.store.put('friends_identity', account);
    }
    return account ? this.store.vault.authorization(account) : {};
  }

  setSession(token, profileCode, legacyLinked, expired = false) {
    const previous = this.session;
    if (token) {
      const legacy = legacyLinked && this.store.get('friends_identity', this.legacyID);
      if (legacy) this.store.put('friends_identity', { ...legacy, claimedProfileCode: profileCode });
      const next = { id: this.sessionID, type: 'friend-account-session', url: this.origin, credentialVersion: 1, profileCode };
      next.credentialRef = this.store.vault.create(token, next);
      this.store.put('friends_identity', next);
    } else {
      this.store.delete('friends_identity', this.sessionID);
    }
    if (previous?.credentialRef) this.store.vault.remove(previous.credentialRef);
    this.sessionExpired = expired;
    if (previous || token) this.onSessionChanged?.();
  }

  requireSessionActor(actorCode) {
    const session = this.session;
    if (!session?.credentialRef) throw loginRequired();
    if (typeof actorCode !== 'string' || session.profileCode !== actorCode) throw loginChanged();
    return session.credentialRef;
  }

  async openReceivedCard({ actorCode, token, conversationId }) {
    return this.act({ action: 'card-received-handoff', actorCode, token, conversationId });
  }

  async call(input, signal, fixedPath, expectedSessionRef) {
    const verifiedActor = input?.action?.startsWith('feedback-') || input?.action?.startsWith('cloud-') || Boolean(fixedPath) || verifiedActorActions.has(input?.action) ||
      (input?.action === 'respond' && input.actorCode !== undefined && Boolean(this.session));
    const sessionRef = verifiedActor ? this.requireSessionActor(input.actorCode) : this.session?.credentialRef;
    if (expectedSessionRef !== undefined && sessionRef !== expectedSessionRef) throw loginChanged();
    const usesProvider = ['auth-provider-start', 'auth-provider-finish'].includes(input?.action) ||
      (['auth-start', 'auth-verify'].includes(input?.action) && ('providerReceipt' in input || 'providerVerifier' in input));
    if (sessionRef && usesProvider) throw loginChanged();
    const checksSession = expectedSessionRef !== undefined || verifiedActor || usesProvider || !input || ['lookup-email', 'set-email-discovery', 'auth-logout', 'card-handoff'].includes(input.action);
    const assertSameSession = () => {
      if (this.session?.credentialRef !== sessionRef) throw loginChanged();
    };
    if (input?.action === 'cloud-bot' && typeof input.request?.text === 'string') {
      input = { ...input, request: { ...input.request, text: this.store.vault.redactString(input.request.text) } };
    }
    if (input?.action === 'feedback-send' && typeof input.text === 'string') {
      input = { ...input, text: this.store.vault.redactString(input.text) };
    }
    const headers = this.credential(input?.action);
    const reportsDevice = process.platform === 'darwin' && (signInCompletions.has(input?.action) || (!input && sessionRef));
    const device = reportsDevice ? await (macDevice ??= readMacLoginDevice()) : undefined;
    let response;
    const timeout = AbortSignal.timeout(input?.action === 'watch' ? 14000 : 8000);
    const timeoutError = () => new APIError(504, 'friends_timeout', t('friendsign.error.timeout'));
    const networkError = () => new APIError(503, 'friends_network', t('friendsign.error.network'));
    try {
      response = await this.fetch(fixedPath ? this.origin + fixedPath : this.endpoint, {
        method: input ? 'POST' : 'GET', redirect: 'error', signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        headers: { ...headers, 'Accept-Language': activeServerLocale(),
          ...(device && { [friendsLoginDeviceHeader]: device }),
          ...(input && { 'Content-Type': 'application/json', Origin: this.origin }) },
        ...(input && { body: JSON.stringify(input) }),
      });
    } catch (error) {
      if (checksSession) assertSameSession();
      if (signal?.aborted) throw unreachable();
      throw withFriendsDiagnostics(timeout.aborted || error?.name === 'TimeoutError' ? timeoutError() : networkError(), this.origin);
    }
    const payload = await (fixedPath ? boundedResponse(response, fixedPath === directImagePath ? directImageBodyLimit : 8192)
      : response.json()).catch(error => {
      if (checksSession) assertSameSession();
      if (signal?.aborted) throw unreachable();
      if (timeout.aborted || error?.name === 'TimeoutError') throw withFriendsDiagnostics(timeoutError(), this.origin, response);
      if (response.ok && error instanceof TypeError) throw withFriendsDiagnostics(networkError(), this.origin, response);
      return null;
    });
    if (checksSession) assertSameSession();
    if (response.status === 408 && !payload?.error?.code) {
      throw withFriendsDiagnostics(new APIError(408, 'friends_timeout', t('friendsign.error.timeout')), this.origin, response);
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      const error = response.ok ? unreachable() : new APIError(response.status,
        response.status >= 500 ? 'friends_service_unavailable' : 'friends_http_error',
        response.status === 429 ? t('friendsign.error.rateLimited') :
          response.status >= 500 ? t('friendsign.error.serviceUnavailable') : t('friendsign.error.unhandled'));
      throw withFriendsDiagnostics(error, this.origin, response);
    }
    const { sessionToken, legacyLinked, ...result } = payload;
    if (!response.ok) {
      const error = this.store.vault.redact(result.error);
      throw withFriendsDiagnostics(new APIError(response.status, error?.code || 'friends_unreachable',
        error?.message || unreachable().message), this.origin, response);
    }
    if (input?.action === 'card-inbox' && this.session?.credentialRef !== sessionRef) return { requests: [] };
    if (signInCompletions.has(input?.action)) {
      if (typeof sessionToken !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(sessionToken) || !result.auth?.signedIn || !result.profile?.code) throw unreachable();
      assertSameSession();
      this.setSession(sessionToken, result.profile.code, legacyLinked === true);
    }
    if (input?.action === 'auth-logout') this.setSession(null);
    if (!input && sessionRef && this.session?.credentialRef === sessionRef && result.enabled === true &&
      result.auth?.required === true && result.auth.signedIn === false && result.profile === null && Array.isArray(result.relationships)) {
      this.setSession(null, undefined, undefined, true);
    }
    return this.store.vault.redact(result);
  }

  async state() {
    if (!this.origin) return { enabled: false, profile: null, relationships: [], invitation: null };
    const state = await this.call();
    return { ...state, origin: this.origin, ...(this.sessionExpired && !state.auth?.signedIn && { sessionExpired: true }) };
  }

  async actForProfile(input, expectedProfileCode) {
    const session = this.session;
    const sessionRef = session?.credentialRef;
    if (input?.action === 'respond' && sessionRef) {
      if (session.profileCode !== expectedProfileCode ||
          (input.actorCode !== undefined && input.actorCode !== expectedProfileCode)) throw loginChanged();
      return this.call(readFriendAction(input), undefined, undefined, sessionRef);
    }
    const state = await this.state();
    if (state.profile?.code !== expectedProfileCode || this.session?.credentialRef !== sessionRef) throw loginChanged();
    if (typeof input === 'function') input = input(state);
    let expectedSessionRef = sessionRef;
    try {
      const result = await this.act(input);
      if (input.action === 'auth-logout') expectedSessionRef = undefined;
      return result;
    } finally {
      if (this.session?.credentialRef !== expectedSessionRef) throw loginChanged();
    }
  }

  act(input, signal) {
    const request = readFriendAction(input);
    if (request.action === 'card-inbox' && !this.session) return Promise.resolve({ requests: [] });
    return this.call(request, signal);
  }

  directImage(input, signal) {
    return this.call(directImageInput(input), signal, directImagePath);
  }

  liveActivity(input) {
    return this.call(input, undefined, liveActivityEndpoint);
  }
}
