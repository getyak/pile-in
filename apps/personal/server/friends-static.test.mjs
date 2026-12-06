import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';
import { openFriendsService } from './friends-service.mjs';

test('the old Web entry redirects while existing API and encrypted origins stay isolated', async t => {
  const root = await mkdtemp(join(tmpdir(), 'agentroom-friends-domains-'));
  const origin = 'https://app.example.test';
  const legacyOrigin = 'https://friends.legacy.test';
  const matrixWebOrigin = 'https://encrypted.example.test';
  const legacyMatrixWebOrigin = 'https://encrypted.legacy.test';
  await writeFile(join(root, 'web.html'), '<!doctype html><title>Web</title>');
  await writeFile(join(root, 'friends.html'), '<!doctype html><title>Friends</title>');
  const service = await openFriendsService({
    origin, legacyOrigin, matrixWebOrigin, legacyMatrixWebOrigin, staticDir: root,
    dataDir: join(root, 'data'), iosAppId: 'TESTTEAM12.com.getyak.agentroom.ios',
  });
  t.after(async () => { await service.close(); await rm(root, { recursive: true, force: true }); });
  const call = (site, path, headers = {}, method = 'GET') => new Promise((resolve, reject) => {
    const request = http.request({
      hostname: '127.0.0.1', port: service.port, path, method, headers: { Host: new URL(site).host, ...headers },
    }, response => {
      response.resume();
      response.on('end', () => resolve(response));
      response.on('error', reject);
    });
    request.on('error', reject);
    request.end();
  });
  const app = await call(origin, '/app?view=agents');
  assert.equal(app.statusCode, 200);
  const redirect = await call(legacyOrigin, '/app?view=agents');
  assert.equal(redirect.statusCode, 302);
  assert.equal(redirect.headers.location, origin + '/app?view=agents');
  assert.equal(redirect.headers['cache-control'], 'no-store');
  assert.equal((await call(legacyOrigin, '/friends', {}, 'HEAD')).headers.location, origin + '/friends');
  const desktopCard = await call(legacyOrigin, '/friends', { 'User-Agent': 'Electron AgentRoomCardWindow/1' });
  assert.equal(desktopCard.statusCode, 200);
  for (const site of [origin, legacyOrigin]) {
    const api = await call(site, '/api/friends');
    assert.equal(api.statusCode, 200);
    const association = await call(site, '/.well-known/apple-app-site-association');
    assert.equal(association.statusCode, 200);
  }
  const preflight = (site, frame) => call(site, '/api/friends/matrix-web/authorize', {
    Origin: frame, 'Sec-Fetch-Site': 'same-site',
    'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type',
  }, 'OPTIONS');
  for (const [site, frame] of [[origin, matrixWebOrigin], [legacyOrigin, legacyMatrixWebOrigin]]) {
    const reply = await preflight(site, frame);
    assert.equal(reply.statusCode, 204);
    assert.equal(reply.headers['access-control-allow-origin'], frame);
  }
  const crossed = await preflight(legacyOrigin, matrixWebOrigin);
  assert.equal(crossed.statusCode, 403);
  assert.equal(crossed.headers['access-control-allow-origin'], undefined);
});

test('the web client is served compressed only when the browser accepts gzip', async t => {
  const root = await mkdtemp(join(tmpdir(), 'agentroom-friends-static-'));
  const dist = join(root, 'dist');
  await mkdir(join(dist, 'assets'), { recursive: true });
  const html = '<!doctype html><title>web</title><p>' + 'y'.repeat(4096) + '</p>';
  const script = 'window.ASSET_OK=true;const filler="' + 'x'.repeat(4096) + '";';
  const photo = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  await writeFile(join(dist, 'web.html'), html);
  await writeFile(join(dist, 'assets/app.js'), script);
  await writeFile(join(dist, 'assets/app-DNiim3Op.js'), script);
  await writeFile(join(dist, 'assets/people-anime-green-288.png'), photo);
  await writeFile(join(dist, 'assets/photo.png'), photo);
  const service = await openFriendsService({ dataDir: join(root, 'data'), staticDir: dist });
  t.after(async () => { await service.close(); await rm(root, { recursive: true, force: true }); });
  const read = (path, encoding) => new Promise((resolve, reject) => {
    const request = http.request(service.origin + path, { headers: encoding ? { 'accept-encoding': encoding } : {} }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks) }));
    });
    request.on('error', reject);
    request.end();
  });

  const page = await read('/app', 'gzip, deflate, br');
  assert.equal(page.status, 200);
  assert.equal(page.headers['content-encoding'], 'gzip');
  assert.equal(page.headers.vary, 'Accept-Encoding');
  assert.match(page.headers['content-type'], /text\/html/);
  assert.equal(gunzipSync(page.body).toString('utf8'), html);
  assert.ok(page.body.length < html.length / 2, `the page shrinks on the wire: ${page.body.length} of ${html.length}`);

  const bundle = await read('/assets/app.js', 'gzip');
  assert.equal(bundle.status, 200);
  assert.equal(bundle.headers['content-encoding'], 'gzip');
  assert.equal(bundle.headers['cache-control'], 'public, max-age=86400');
  assert.equal(gunzipSync(bundle.body).toString('utf8'), script);

  // A content-hashed asset never changes in place, so a returning reader keeps it for good; the page itself never caches.
  const hashed = await read('/assets/app-DNiim3Op.js', 'gzip');
  assert.equal(hashed.status, 200);
  assert.equal(hashed.headers['cache-control'], 'public, max-age=31536000, immutable');
  assert.equal(page.headers['cache-control'], 'no-store');
  // A name that only looks hashed keeps the one-day cache.
  const lookalike = await read('/assets/people-anime-green-288.png', 'identity');
  assert.equal(lookalike.headers['cache-control'], 'public, max-age=86400');

  const refused = await read('/assets/app.js', 'gzip;q=0, identity');
  assert.equal(refused.status, 200);
  assert.equal(refused.headers['content-encoding'], undefined);
  assert.equal(refused.body.toString('utf8'), script);

  const weighted = await read('/assets/app.js', 'gzip;q=0.5');
  assert.equal(weighted.headers['content-encoding'], 'gzip');
  assert.equal(gunzipSync(weighted.body).toString('utf8'), script);

  // A coding named twice keeps its last weight, and x-gzip is the same coding under an old name.
  const repeated = await read('/assets/app.js', 'gzip, gzip;q=0');
  assert.equal(repeated.headers['content-encoding'], undefined, 'a later q=0 refuses gzip');
  assert.equal(repeated.body.toString('utf8'), script);
  const aliasRefused = await read('/assets/app.js', 'x-gzip, gzip;q=0');
  assert.equal(aliasRefused.headers['content-encoding'], undefined, 'x-gzip does not outvote a later refusal');
  const aliasAccepted = await read('/assets/app.js', 'gzip;q=0, x-gzip');
  assert.equal(aliasAccepted.headers['content-encoding'], 'gzip', 'a later x-gzip accepts gzip');

  // A weight outside the qvalue grammar makes the element unusable, and "*" covers a coding that is not named.
  const unparsable = await read('/assets/app.js', 'gzip;q=abc');
  assert.equal(unparsable.headers['content-encoding'], undefined, 'an unparsable weight refuses gzip');
  assert.equal(unparsable.body.toString('utf8'), script);
  const tooPrecise = await read('/assets/app.js', 'gzip;q=1.0000');
  assert.equal(tooPrecise.headers['content-encoding'], undefined, 'a weight outside the qvalue grammar refuses gzip');
  const wildcard = await read('/assets/app.js', '*');
  assert.equal(wildcard.headers['content-encoding'], 'gzip', '* accepts gzip');
  const namedRefusal = await read('/assets/app.js', '*, gzip;q=0');
  assert.equal(namedRefusal.headers['content-encoding'], undefined, 'a named refusal outranks *');

  const plain = await read('/assets/app.js', 'identity');
  assert.equal(plain.status, 200);
  assert.equal(plain.headers['content-encoding'], undefined);
  assert.equal(plain.headers.vary, 'Accept-Encoding');
  assert.equal(plain.body.toString('utf8'), script);

  const image = await read('/assets/photo.png', 'gzip');
  assert.equal(image.status, 200);
  assert.equal(image.headers['content-encoding'], undefined);
  assert.equal(image.headers.vary, undefined);
  assert.deepEqual(image.body, photo);
});
