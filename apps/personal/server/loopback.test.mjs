import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LOOPBACK_HOSTNAMES, isLoopbackHost } from './loopback.mjs';

const personalRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const canonicalLoopbackModule = join(personalRoot, 'server', 'loopback.mjs');

test('loopback hosts follow URL hostname parsing and reject everything else', () => {
  assert.deepEqual(LOOPBACK_HOSTNAMES, ['localhost', '127.0.0.1', '[::1]']);
  assert.equal(Object.isFrozen(LOOPBACK_HOSTNAMES), true);
  for (const url of ['http://localhost', 'http://localhost:18740', 'http://127.0.0.1', 'http://127.0.0.1:3000', 'http://[::1]', 'http://[::1]:8080']) {
    assert.equal(isLoopbackHost(new URL(url).hostname), true, url);
  }
  for (const value of [undefined, null, 1, true, {}, [], ['localhost'], new String('localhost'), '', ' ', '__proto__', 'constructor', 'toString', 'localhost.', 'LOCALHOST', '127.0.0.2', '127.0.0.1.', '[::2]', '0.0.0.0', '::1', 'example.com']) {
    assert.equal(isLoopbackHost(value), false, String(value));
  }
});

async function productionFiles(dir) {
  const files = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...await productionFiles(path));
    else if (/\.mjs$/.test(entry.name) && !/\.test\.mjs$/.test(entry.name)) files.push(path);
  }
  return files;
}

test('server production code does not hand-maintain the loopback hostname list outside loopback.mjs', async () => {
  const listPattern = /\[\s*(['"])(?:localhost|127\.0\.0\.1)\1\s*,\s*['"](?:localhost|127\.0\.0\.1)['"]/;
  const offenders = [];
  for (const path of await productionFiles(join(personalRoot, 'server'))) {
    if (path === canonicalLoopbackModule) continue;
    if (listPattern.test(await readFile(path, 'utf8'))) offenders.push(relative(personalRoot, path));
  }
  assert.deepEqual(offenders, []);
});
