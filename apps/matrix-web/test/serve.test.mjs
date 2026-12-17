import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from 'node:http';
import { createEncryptedWebServer, readSites } from '../serve.mjs';

const definitions = new Map([['encrypted.test', { directory: 'dist', parent: 'https://friends.test' }]]);
const policy = ['/*', '  Content-Security-Policy: default-src \'none\'; frame-ancestors https://friends.test',
  '  Cache-Control: no-store', '  X-Content-Type-Options: nosniff', ''].join('\n');

test('a missing file is a 404 and does not stop the next request', async t => {
  const release = await mkdtemp(join(tmpdir(), 'pile-in-web-serve-'));
  t.after(() => rm(release, { recursive: true, force: true }));
  await mkdir(join(release, 'dist', 'assets'), { recursive: true });
  await writeFile(join(release, 'dist', '_headers'), policy);
  await writeFile(join(release, 'dist', 'index.html'), '<!doctype html><title>synthetic</title>');
  await writeFile(join(release, 'dist', 'assets', 'entry.js'), 'console.log("synthetic")');
  const sites = await readSites(release, definitions);
  const server = createEncryptedWebServer(sites);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const port = server.address().port;
  const get = (path, host) => new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, headers: { Host: host } }, response => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', chunk => { body += chunk; });
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
  const missing = await get('/favicon.ico', 'encrypted.test');
  assert.equal(missing.status, 404);
  assert.equal(missing.headers['cache-control'], 'no-store');
  const index = await get('/', 'encrypted.test');
  assert.equal(index.status, 200);
  assert.match(index.body, /synthetic/);
  assert.equal((await get('/assets/missing.js', 'encrypted.test')).status, 404);
  assert.equal((await get('/assets/entry.js', 'encrypted.test')).status, 200);
  assert.equal((await get('/', 'other.test')).status, 404);

  await writeFile(join(release, 'dist', 'assets', 'new-entry.js'), 'console.log("new synthetic")');
  await writeFile(join(release, 'dist', 'index.html'), '<!doctype html><title>replaced synthetic</title>');
  assert.equal((await get('/assets/new-entry.js', 'encrypted.test')).status, 200);
  assert.match((await get('/', 'encrypted.test')).body, /replaced synthetic/);
});
