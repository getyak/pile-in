import { isManagedMatrixUserId, readManagedMatrixOrigin, readManagedMatrixResponse, revokeManagedMatrixDevice } from './friends-managed-matrix.mjs';
import { APIError } from './store.mjs';
import { validateBearerToken } from './vault.mjs';
import { t } from './i18n.mjs';

export const welcomeSessionPath = '/api/friends/matrix-web/welcome-session';
export const welcomeAttemptPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
export const maxWelcomeLease = 120_000;
const loginType = 'm.login.application_service';
const unavailable = () => new APIError(502, 'welcome_matrix_unavailable', t('serverfriends.matrix.welcomeUnavailable'));

export function welcomeMatrixFromEnv(env) {
  const { AGENTROOM_WELCOME_MATRIX_URL: homeserver, AGENTROOM_WELCOME_MATRIX_SERVER_NAME: serverName,
    AGENTROOM_WELCOME_MATRIX_AS_TOKEN: appserviceToken, AGENTROOM_WELCOME_ROOM_ID: roomId,
    AGENTROOM_WELCOME_ROOM_VIA: servers } = env;
  return homeserver || serverName || appserviceToken
    ? { homeserver, serverName, appserviceToken, roomId, via: servers?.split(',') } : undefined;
}

export function readWelcomeMatrixConfig(value) {
  if (value === undefined) return null;
  try {
    const { homeserver, serverName, appserviceToken, roomId } = value;
    const via = [...new Set(value.via.map(server => server.trim()))];
    const home = readManagedMatrixOrigin(homeserver);
    const validServer = server => isManagedMatrixUserId('@ar_' + '0'.repeat(64) + ':' + server);
    if (!home.startsWith('https:') || !validServer(serverName) || !validateBearerToken(appserviceToken) ||
        typeof roomId !== 'string' || roomId.length > 255 || !/^![A-Za-z0-9._~-]+(?::[A-Za-z0-9.-]+(?::[0-9]+)?)?$/.test(roomId) ||
        !via.length || via.length > 3 || via.some(server => !validServer(server))) throw new Error();
    return { homeserver: home, serverName, appserviceToken, roomId, via };
  } catch { throw new Error('Invalid official welcome Matrix configuration'); }
}

export class FriendsWelcomeMatrix {
  constructor(accounts, config, request = fetch) {
    this.accounts = accounts;
    this.config = config;
    this.request = request;
    this.pending = new Map();
    const { db } = accounts;
    db.exec(`CREATE TABLE IF NOT EXISTS friend_welcome_matrix_accounts (
      server TEXT NOT NULL, code TEXT NOT NULL REFERENCES friend_accounts(code), PRIMARY KEY(server, code)
    )`);
    this.enrolled = db.prepare('SELECT 1 FROM friend_welcome_matrix_accounts WHERE server=? AND code=?');
    this.remember = db.prepare('INSERT OR IGNORE INTO friend_welcome_matrix_accounts VALUES (?, ?)');
  }

  lease(session, sessionBinding, attempt, signal) {
    const deviceId = 'ARWEB_' + this.accounts.mac('official-welcome-web-device-v1', sessionBinding, attempt).slice(0, 32);
    const prior = this.pending.get(deviceId);
    if (prior) return prior;
    const ticket = this.issue(session, deviceId, signal).finally(() => this.pending.delete(deviceId));
    this.pending.set(deviceId, ticket);
    return ticket;
  }

  async issue(session, deviceId, signal) {
    const { homeserver, serverName, appserviceToken, roomId, via } = this.config;
    // Use the same per-instance mapping as the native grant. Email addresses are never sent to Matrix.
    const localpart = 'ar_' + this.accounts.mac('managed-matrix-user-v1', session.code);
    const userId = '@' + localpart + ':' + serverName;
    const started = Date.now();
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(10_000)]);
    const headers = { Authorization: 'Bearer ' + appserviceToken, 'Content-Type': 'application/json' };
    const post = (path, body) => this.request(homeserver + path, {
      method: 'POST', redirect: 'error', headers, signal: deadline, body: JSON.stringify(body),
    });
    let credentials;
    try {
      const needsRegistration = !this.enrolled.get(serverName, session.code);
      let registered = false;
      if (needsRegistration) {
        const response = await post('/_matrix/client/v3/register', { type: loginType, username: localpart, inhibit_login: true });
        const data = await readManagedMatrixResponse(response);
        registered = response.ok && data.user_id === userId;
        if (!registered && (response.status !== 400 || data.errcode !== 'M_USER_IN_USE')) throw unavailable();
      }
      const response = await post('/_matrix/client/v3/login', {
        type: loginType, identifier: { type: 'm.id.user', user: userId },
        device_id: deviceId, initial_device_display_name: 'Pile In Web', refresh_token: true,
      });
      if (!response.ok) { await response.body?.cancel(); throw unavailable(); }
      const grant = await readManagedMatrixResponse(response);
      const accessToken = validateBearerToken(grant.access_token);
      if (!accessToken || accessToken.length > 4096 || accessToken === appserviceToken || accessToken === grant.refresh_token ||
          grant.user_id !== userId || grant.device_id !== deviceId) throw unavailable();
      credentials = { homeserver, userId, deviceId, accessToken };
      // Never give a browser a refresh token or an unbounded Matrix token.
      const expiresAt = started + grant.expires_in_ms;
      if (!validateBearerToken(grant.refresh_token) || !Number.isSafeInteger(grant.expires_in_ms) ||
          grant.expires_in_ms > maxWelcomeLease || expiresAt - Date.now() < 30_000) throw unavailable();
      if (registered) {
        const update = await this.request(homeserver + '/_matrix/client/v3/profile/' + encodeURIComponent(userId) + '/displayname', {
          method: 'PUT', redirect: 'error', signal: deadline,
          headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' },
          body: JSON.stringify({ displayname: session.name }),
        }).catch(() => undefined);
        await update?.body?.cancel();
      }
      if (needsRegistration) this.remember.run(serverName, session.code);
      return { ...credentials, roomId, via, expiresAt };
    } catch {
      if (credentials) void revokeManagedMatrixDevice(credentials);
      throw unavailable();
    }
  }
}
