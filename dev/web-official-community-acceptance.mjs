import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes, X509Certificate } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { createServer as createHttpsServer } from 'node:https';
import { request } from 'node:http';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { extname, isAbsolute, join, resolve } from 'node:path';
import { openFriendsService } from '../apps/personal/server/friends-service.mjs';
import { welcomeContactCaption } from '../apps/desktop/src/shared/official-welcome.ts';
import { openMatrixFixture } from './agentroom-ios-matrix-fixture.mjs';

const root = process.env.DEV_ARTIFACT_DIR;
const python = process.env.AGENTROOM_SYNAPSE_PYTHON;
assert(root && python && isAbsolute(root) && isAbsolute(python));
assert.equal((await stat(root)).mode & 0o777, 0o700);
const output = await mkdtemp(join(root, 'web-official-community-'));
const { chromium, expect } = createRequire(new URL('../apps/desktop/package.json', import.meta.url))('@playwright/test');
const closers = [];
const addCloser = close => closers.unshift(close);
const listen = async server => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server.address().port;
};
const allocatePort = async () => {
  const socket = createServer();
  const port = await listen(socket);
  await new Promise((resolve, reject) => socket.close(error => error ? reject(error) : resolve()));
  return port;
};
const welcomePath = '/api/friends/matrix-web/welcome-session';
const leases = [];
const relay = (req, res, target) => {
  const upstreamOrigin = new URL(target);
  if (upstreamOrigin.hostname !== '127.0.0.1' || upstreamOrigin.protocol !== 'http:' || !upstreamOrigin.port ||
      !req.url?.startsWith('/') || req.url.startsWith('//') || req.url.includes('\\')) return res.writeHead(403).end();
  const path = new URL(req.url, upstreamOrigin);
  const upstream = request({ hostname: '127.0.0.1', port: upstreamOrigin.port,
    path: path.pathname + path.search, method: req.method, headers: req.headers }, response => {
    res.writeHead(response.statusCode, response.headers);
    // Chromium may evict an out-of-process iframe's response body before Playwright can read it.
    // Observe the same bytes at the loopback proxy and retain only the fields needed for assertions.
    if (path.pathname === welcomePath && req.method === 'POST' && response.statusCode === 200) {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.once('end', () => {
        let body;
        try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
        catch { throw new Error('Invalid welcome session JSON'); }
        const { roomId, userId, deviceId, validForMs } = body;
        leases.push({ roomId, userId, deviceId, validForMs, hasRefreshToken: Object.hasOwn(body, 'refresh_token') });
      });
    }
    response.pipe(res);
  });
  upstream.on('error', () => res.destroy());
  res.on('close', () => upstream.destroy());
  req.pipe(upstream);
};

try {
  const cert = join(output, 'cert.pem'), key = join(output, 'key.pem');
  execFileSync('/usr/bin/openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=friends.pile.test',
    '-addext', 'subjectAltName=DNS:friends.pile.test,DNS:encrypted.pile.test,IP:127.0.0.1', '-keyout', key, '-out', cert], { stdio: 'ignore' });
  const tls = { cert: await readFile(cert), key: await readFile(key) };
  const pin = createHash('sha256').update(new X509Certificate(tls.cert).publicKey.export({ type: 'spki', format: 'der' })).digest('base64');
  const https = async (host, handler) => {
    const server = createHttpsServer(tls, handler);
    const port = await listen(server);
    addCloser(() => new Promise(resolve => {
      server.close(resolve);
      server.closeAllConnections();
    }));
    return 'https://' + host + ':' + port;
  };
  await mkdir(join(output, 'synapse'), { mode: 0o700 });
  const matrix = await openMatrixFixture(join(output, 'synapse'), python, allocatePort, { federated: true, welcomeAppservice: true });
  addCloser(() => matrix.close());
  const room = await matrix.officialWelcomeFixture();
  const matrixOrigin = await https('127.0.0.1', (req, res) => relay(req, res, room.homeserver));
  let friends, frameCsp;
  const frameBuild = join(output, 'frame');
  const friendsOrigin = await https('friends.pile.test', (req, res) => relay(req, res, 'http://127.0.0.1:' + friends.port));
  const frameOrigin = await https('encrypted.pile.test', async (req, res) => {
    const path = new URL(req.url, 'https://encrypted.pile.test').pathname;
    const file = path === '/' ? 'index.html' : /^\/assets\/[a-zA-Z0-9_.-]+$/.test(path) && path.slice(1);
    const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8', '.wasm': 'application/wasm', '.map': 'application/json' };
    try {
      if (!file || !mime[extname(file)]) throw new Error('Not found');
      const data = await readFile(join(frameBuild, file));
      res.writeHead(200, { 'Content-Type': mime[extname(file)], 'Content-Security-Policy': frameCsp });
      res.end(data);
    } catch { res.writeHead(404).end(); }
  });
  execFileSync('pnpm', ['--filter', '@agentstudio/matrix-web', 'exec', 'vite', 'build', '--outDir', frameBuild], {
    env: { ...process.env, AGENTROOM_MATRIX_WEB_ORIGIN: frameOrigin, AGENTROOM_MATRIX_WEB_FRIENDS_ORIGIN: friendsOrigin,
      AGENTROOM_MATRIX_WEB_HOMESERVERS: matrixOrigin, AGENTROOM_MATRIX_WEB_WELCOME_FRAME: '1' },
    stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000,
  });
  frameCsp = (await readFile(join(frameBuild, '_headers'), 'utf8')).split('\n').find(line =>
    line.trim().startsWith('Content-Security-Policy:')).trim().split(': ').slice(1).join(': ');
  assert.match(frameCsp, new RegExp('frame-ancestors ' + friendsOrigin));
  // Verify the AS account namespace in the actual homeserver, without printing its token.
  const outside = await fetch(room.homeserver + '/_matrix/client/v3/login', {
    method: 'POST', headers: { Authorization: 'Bearer ' + room.appserviceToken, 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'm.login.application_service', identifier: { type: 'm.id.user', user: 'iphone' }, refresh_token: true }),
  });
  assert.equal(outside.status, 403);
  await outside.body?.cancel();
  const codes = new Map();
  let clockOffset = 0;
  friends = await openFriendsService({
    clock: () => Date.now() + clockOffset,
    origin: friendsOrigin, matrixWebOrigin: frameOrigin, dataDir: join(output, 'friends'),
    staticDir: resolve(process.env.AGENTROOM_FRIENDS_STATIC_DIR || 'apps/personal/dist'),
    sendCode: async (email, code) => { codes.set(email, code); },
    welcomeMatrix: { ...room, homeserver: matrixOrigin, loopbackPort: new URL(room.homeserver).port },
    welcomeNativeDevices: true,
    webAgents: [{ id: 'built-in-example', name: '内置验收 Agent', url: 'http://127.0.0.1:1', audience: 'registered' }],
  });
  addCloser(() => friends.close());
  async function deviceSession(address) {
    const auth = 'Bearer ' + randomBytes(32).toString('base64url');
    const post = async (path, bearer, body) => {
      const reply = await fetch('http://127.0.0.1:' + friends.port + '/api/friends' + path, {
        method: 'POST', headers: { Authorization: bearer, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      assert.equal(reply.status, 200, path || body.action);
      return reply.json();
    };
    const { challengeId } = await post('', auth, { action: 'auth-start', email: address });
    const login = await post('', auth, { action: 'auth-verify', challengeId, code: codes.get(address), name: 'Native' });
    assert.equal(login.managedMatrix, true);
    assert.equal(login.communityRoomId, room.roomId);
    return async prefix => {
      const deviceId = prefix + crypto.randomUUID().replaceAll('-', '').toUpperCase();
      const grant = await post('/matrix-session', 'Bearer ' + login.sessionToken, { deviceId });
      assert.equal(grant.deviceId, deviceId);
      assert.equal(grant.homeserver, matrixOrigin);
      assert(!Object.hasOwn(grant, 'refreshToken'));
      const headers = { Authorization: 'Bearer ' + grant.accessToken };
      const who = await (await fetch(room.homeserver + '/_matrix/client/v3/account/whoami', { headers })).json();
      assert.equal(who.user_id, grant.userId);
      assert.equal(who.device_id, deviceId);
      const rooms = await (await fetch(room.homeserver + '/_matrix/client/v3/joined_rooms', { headers })).json();
      return { userId: who.user_id, joined: rooms.joined_rooms.includes(room.roomId) };
    };
  }
  const native = await deviceSession('native-first@example.test');
  const mac = await native('');
  assert(mac.joined);
  await room.joined(mac.userId, welcomeContactCaption);
  assert.deepEqual(await native('AGENTROOMIOS'), mac);
  console.log('PASS native-first registration, two devices, same room and account.');
  const browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' && !process.env.CI ? { channel: 'chrome' } : {}),
    args: ['--no-proxy-server', '--host-resolver-rules=MAP *.pile.test 127.0.0.1', '--ignore-certificate-errors-spki-list=' + pin] });
  addCloser(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 } });
  const browserErrors = [];
  page.on('pageerror', error => browserErrors.push(error.message));
  const isWelcomeSession = response => response.url() === friendsOrigin + welcomePath &&
    response.request().method() === 'POST';
  await page.goto(friendsOrigin + '/app');
  assert.ok((await page.title()).includes('Pile In'));
  const email = 'community-web@example.test';
  const emailOption = page.getByTestId('friends-account-email-option');
  if (await emailOption.count()) await emailOption.click();
  await page.getByTestId('friends-account-email').fill(email);
  await page.getByTestId('friends-account-start').click();
  await expect(page.getByTestId('friends-account-code')).toBeVisible();
  await page.getByTestId('friends-account-name').fill('跨服新朋友');
  await page.getByTestId('friends-account-code').fill(codes.get(email));
  // The inbox link can paint before the encrypted frame completes its 8s binding and 12s grant requests.
  const [sessionResponse] = await Promise.all([
    page.waitForResponse(isWelcomeSession, { timeout: 45_000 }),
    page.getByTestId('friends-account-verify').click(),
  ]);
  assert.equal(sessionResponse.status(), 200, 'The embedded frame must acquire its welcome session');
  await expect.poll(() => leases.length).toBeGreaterThan(0);
  const [grant] = leases;
  const community = page.getByTestId('web-official-welcome-link');
  await expect(community).toHaveAttribute('data-membership', 'joined', { timeout: 45_000 });
  await expect(community).toContainText('来都来了');
  const guide = page.getByTestId('web-scout-conversation');
  const badge = row => row.getByTestId('web-agent-unread');
  await expect(badge(guide)).toHaveText('1');
  await expect(badge(community)).toHaveText('1');
  await expect(community.getByTestId('im-group-artwork')).toBeVisible();
  await page.screenshot({ path: join(output, 'welcome-inbox.png') });
  await guide.click();
  await expect(badge(guide)).toHaveCount(0);
  await expect(badge(community)).toHaveText('1');
  await page.getByTestId('web-chat-filter-unread').click();
  await expect(guide).toHaveCount(0);
  await expect(community).toBeVisible();
  await page.getByTestId('web-chat-filter-unread').click();
  await community.click();
  await expect(page.getByTestId('web-community-greeting')).toContainText('欢迎入群');
  await expect(badge(community)).toHaveCount(0);
  assert.equal(grant.roomId, room.roomId);
  const localId = grant.userId, deviceId = grant.deviceId;
  assert.equal(grant.hasRefreshToken, false);
  assert(grant.validForMs > 0 && grant.validForMs <= 120_000);
  await room.joined(localId, welcomeContactCaption);
  await expect(page).toHaveURL(/\/app\?community=official$/);
  let frame = page.frameLocator('[data-testid=web-community-frame]');
  await expect(frame.getByTestId('matrix-web-message-input')).toBeVisible();
  await expect(frame.getByTestId('matrix-web-login')).toBeHidden();
  await room.send(localId, '从另一台服务器发来的欢迎');
  await expect(frame.getByTestId('matrix-web-timeline')).toContainText('从另一台服务器发来的欢迎', { timeout: 25_000 });
  const source = 'https://news.pile.test/report';
  let opened = 0;
  await page.context().route(source, route => {
    opened++;
    return route.fulfill({ contentType: 'text/html', body: '<p>source</p>' });
  });
  await room.send(localId, 'AI 新闻 · 12:30\n新模型发布\n' + source);
  const article = frame.getByTestId('matrix-message-source');
  await expect(article).toHaveText(source, { timeout: 25_000 });
  assert.equal(opened, 0);
  const [popup] = await Promise.all([page.waitForEvent('popup'), article.click()]);
  await popup.waitForLoadState();
  assert.equal(popup.url(), source);
  assert.equal(opened, 1);
  assert.ok(await popup.evaluate(() => !window.opener && !document.referrer));
  await popup.close();
  console.log('PASS encrypted source opens only on click, without referrer or opener.');
  const input = frame.getByTestId('matrix-web-message-input');
  const send = frame.getByTestId('matrix-web-send');
  const joins = frame.getByTestId('matrix-web-joins').first();
  await expect(joins).toHaveAttribute('aria-expanded', 'false');
  await joins.click();
  await expect(joins).toHaveAttribute('aria-expanded', 'true');
  await joins.click();
  await expect(send).toBeDisabled();
  await input.fill('你好');
  await frame.getByTestId('im-composer-emoji').click();
  await frame.getByTestId('im-composer-emoji-👍🏽').click();
  await expect(input).toHaveValue('你好👍🏽');
  await input.press('Shift+Enter');
  await expect(input).toHaveValue('你好👍🏽\n');
  await input.fill('网页新用户已加入同一个群');
  await frame.getByTestId('chat-history-open').click();
  await frame.getByTestId('chat-history-query').fill('另一台服务器');
  await expect(frame.getByTestId('chat-history-result')).toHaveCount(1);
  const original = frame.getByTestId('chat-history-result').filter({ hasText: '从另一台服务器发来的欢迎' });
  await original.focus();
  await room.send(localId, '另一台服务器的新消息');
  await expect(frame.getByTestId('chat-history-result')).toHaveCount(2, { timeout: 25_000 });
  await expect(original).toBeFocused();
  await original.press('Enter');
  await expect(frame.getByTestId('matrix-web-message').filter({ hasText: '从另一台服务器发来的欢迎' })).toBeFocused();
  await expect(frame.getByTestId('matrix-web-message-input')).toHaveValue('网页新用户已加入同一个群');
  await expect(frame.getByTestId('matrix-web-send')).toBeEnabled();
  await input.press('Enter');
  try {
    await room.received(localId, '网页新用户已加入同一个群');
  } catch (error) {
    await page.screenshot({ path: join(output, 'community-send-failure.png') });
    console.error('Browser send state', {
      note: await frame.getByTestId('matrix-web-chat-note').textContent(),
      access: await frame.getByTestId('matrix-web-access-status').textContent(),
      pending: await frame.getByTestId('matrix-web-pending-retry').count(),
    });
    throw error;
  }
  await expect(input).toHaveValue('');
  await expect(frame.getByTestId('matrix-web-pending-message')).toHaveCount(0);
  await page.mouse.move(0, 0);
  await page.screenshot({ path: join(output, 'community-joined.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(frame.getByTestId('matrix-web-message-input')).toBeInViewport();
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const inputBox = await frame.getByTestId('matrix-web-message-input').boundingBox();
  const sendBox = await frame.getByTestId('matrix-web-send').boundingBox();
  assert(inputBox && sendBox && sendBox.y >= inputBox.y + inputBox.height - 1);
  await page.screenshot({ path: join(output, 'community-joined-mobile.png') });

  await page.emulateMedia({ colorScheme: 'dark' });
  await input.fill('大家好 👋');
  await expect(send).toBeEnabled();
  await page.evaluate(() => Promise.all(document.getAnimations().filter(a => a.effect?.getTiming().iterations === 1).map(a => a.finished.catch(() => {}))));
  assert(await input.evaluate(node => node.ownerDocument.documentElement.scrollWidth <= node.ownerDocument.documentElement.clientWidth));
  await page.screenshot({ path: join(output, 'community-dark.png') });
  await input.fill('');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.getByTestId('web-community-agents').click();
  await expect(page.getByTestId('web-scout-agent')).toBeVisible();
  await expect(page.getByTestId('web-builtin-agent')).toContainText('内置验收 Agent');
  await page.getByTestId('web-scout-agent').click();
  await expect(page.getByTestId('web-welcome')).toBeVisible();
  await page.getByTestId('web-welcome-group-open').click();
  await expect(page.getByTestId('web-community-frame')).toBeVisible();
  await page.reload();
  frame = page.frameLocator('[data-testid=web-community-frame]');
  await expect(frame.getByTestId('matrix-web-message-input')).toBeVisible({ timeout: 25_000 });
  assert(leases.every(lease => lease.userId === localId && lease.deviceId === deviceId), 'Reload restores the same room identity and browser device.');
  await expect(community).toHaveAttribute('data-membership', 'joined');
  await expect(badge(guide)).toHaveCount(0);
  await expect(badge(community)).toHaveCount(0);
  await frame.getByTestId('im-group-more').click();
  await expect(frame.getByTestId('matrix-group-info')).toBeVisible();
  await frame.getByTestId('matrix-group-close').click();
  await frame.getByTestId('matrix-group-info-open').click();
  await expect(frame.getByTestId('group-server-heading')).toHaveCount(2);
  await expect(frame.getByTestId('group-server-heading').first()).toContainText(room.serverName);
  await expect(frame.getByTestId('group-server-heading').last()).toContainText(room.via[0]);
  await expect(frame.getByTestId('group-member-row')).toHaveCount(3);
  assert(await frame.getByTestId('matrix-group-info').evaluate(node => node.scrollWidth <= node.clientWidth));
  await page.screenshot({ path: join(output, 'community-info.png') });
  await frame.getByTestId('matrix-group-examples').click();
  await expect(frame.getByTestId('group-member-row')).toHaveCount(0);
  await expect(frame.getByTestId('group-example-row')).toHaveCount(6);
  await page.screenshot({ path: join(output, 'community-examples.png') });
  await frame.getByTestId('group-member-search').fill('Pixel studio.example');
  await expect(frame.getByTestId('group-example-row')).toHaveCount(1);
  await frame.getByTestId('matrix-group-members').click();
  await expect(frame.getByTestId('group-example-row')).toHaveCount(0);
  await frame.getByTestId('group-member-search').fill(room.serverName + ' 跨服新朋友');
  await frame.getByTestId('group-account-toggle').click();
  await expect(frame.getByTestId('group-full-id')).toHaveText(localId);
  await expect(frame.getByTestId('group-member-row')).toHaveCount(1);
  await frame.getByTestId('matrix-group-leave').click();
  await expect(frame.getByTestId('matrix-group-leave')).toHaveText('确认退出群聊');
  await frame.getByTestId('matrix-group-leave').click();
  await room.left(localId);
  await expect(frame.getByTestId('matrix-web-access-status')).toHaveText('你已退出官方群。');
  await page.reload();
  await expect(page.frameLocator('[data-testid=web-community-frame]').getByTestId('matrix-web-access-status'))
    .toHaveText('你已退出官方群。', { timeout: 25_000 });
  clockOffset += 61_000; // Separate the second email login from the browser signup.
  const returning = await deviceSession(email);
  assert.deepEqual(await returning('AGENTROOMIOS'), { userId: localId, joined: false });
  assert.deepEqual(browserErrors, [], 'No uncaught browser errors.');
  console.log('PASS signup and automatic welcome join in Pile In, same room with a distinct homeserver, Megolm both ways, Agent entries, reload and leave.');
  console.log('Screenshot: ' + join(output, 'community-joined.png'));
} finally {
  for (const close of closers) await close();
  // The managed artifact keeps the screenshot and the isolated server logs for acceptance.
  await rm(join(output, 'key.pem'), { force: true });
}
// Matrix SDK timers can outlive closed clients in the test process.
process.exit(0);
