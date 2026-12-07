import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { A2ADirectory } from './agent-directory-a2a.mjs';

const cardURL = 'https://reader.example/catalog/agent.json';
const reader = { id: 'reader', url: cardURL, featured: true, site: 'https://reader.example/help' };

function card(overrides = {}) {
  return Response.json({
    name: 'Reader',
    description: 'Find references',
    supportedInterfaces: [
      { url: '/a2a', protocolBinding: 'HTTP+JSON', protocolVersion: '1.0' },
    ],
    capabilities: { extendedAgentCard: true },
    defaultInputModes: ['text/plain'],
    defaultOutputModes: ['text/plain'],
    skills: [{ id: 'lookup', name: 'Lookup', description: 'Find a reference', examples: ['Find an article'] }],
    ...overrides,
  });
}

function fixture(t, initial, fetch) {
  const temporary = mkdtempSync(join(tmpdir(), 'pile-in-a2a-directory-'));
  const file = join(temporary, 'a2a.json');
  const write = value => writeFileSync(file, JSON.stringify(value));
  if (initial !== undefined) write(initial);
  let now = Date.parse('2026-12-07T01:00:00.000Z');
  let nextUpdate = Promise.withResolvers();
  const directory = new A2ADirectory({
    file, fetch, now: () => now,
    notify() {
      nextUpdate.resolve();
      nextUpdate = Promise.withResolvers();
    },
  });
  t.after(() => {
    directory.close();
    rmSync(temporary, { recursive: true, force: true });
  });
  return {
    directory, write, file,
    advance: (ms = 60_000) => { now += ms; },
    nextUpdate: () => nextUpdate.promise,
  };
}

test('loads only public Agent Card metadata and returns before coalesced discovery completes', async t => {
  const release = Promise.withResolvers();
  const requests = [];
  const f = fixture(t, [reader], async (url, init) => {
    requests.push({ url, redirect: init.redirect, method: init.method, headers: new Headers(init.headers) });
    await release.promise;
    return card({
      securitySchemes: { access: { httpAuthSecurityScheme: { scheme: 'Bearer' } } },
      securityRequirements: [{ schemes: { access: [] } }],
      metadata: { registryPaymentModel: 'paid' },
      internal: 'not part of the catalog',
    });
  });
  const finished = f.nextUpdate();
  const first = await f.directory.snapshot();
  assert.equal(first.source.refreshing, true);
  assert.equal(first.entries[0].url, cardURL);
  await Promise.all(Array.from({ length: 8 }, () => f.directory.snapshot({ refresh: true })));
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, cardURL);
  assert.equal(requests[0].method ?? 'GET', 'GET');
  assert.equal(requests[0].redirect, 'error');
  assert.equal(requests[0].headers.get('authorization'), null);
  assert.equal(requests[0].headers.get('cookie'), null);
  release.resolve();
  await finished;
  const result = await f.directory.snapshot();
  assert.equal(result.source.status, 'fresh');
  assert.equal(result.source.refreshing, undefined);
  assert.equal(result.entries[0].checkedAt, '2026-12-07T01:00:00.000Z');
  const { checkedAt, ...entry } = result.entries[0];
  assert.deepEqual(entry, { id: 'a2a_reader', kind: 'a2a', name: 'Reader', description: 'Find references',
    url: cardURL, featured: true, site: 'https://reader.example/help', requiresAuth: true, paymentDeclared: true,
    skills: [{ name: 'Lookup', description: 'Find a reference', examples: ['Find an article'] }] });
  assert.equal(requests.length, 1, 'does not read the declared extended card or task endpoint');
});

test('retains the last good profile during a temporary failure and prunes removed authorities', async t => {
  let available = true;
  const f = fixture(t, [reader], async () => available ? card() : new Response(null, { status: 503 }));
  let finished = f.nextUpdate();
  await f.directory.snapshot();
  await finished;

  available = false;
  f.advance();
  finished = f.nextUpdate();
  await f.directory.snapshot({ refresh: true });
  await finished;
  const stale = await f.directory.snapshot();
  assert.equal(stale.source.status, 'cached');
  assert.equal(stale.entries[0].name, 'Reader');
  assert.equal(stale.entries[0].unavailable, true);
  assert.equal(stale.entries[0].checkedAt, '2026-12-07T01:00:00.000Z');

  const replacement = { id: 'reader', url: 'https://different.example/card.json', name: 'Replacement' };
  finished = f.nextUpdate();
  f.write([replacement]);
  const changed = await f.directory.snapshot();
  assert.deepEqual(changed.entries, [{ id: 'a2a_reader', kind: 'a2a', name: 'Replacement', description: '',
    url: 'https://different.example/card.json', unavailable: true }]);
  await finished;

  f.write([]);
  assert.deepEqual(await f.directory.snapshot(), { entries: [], source: { status: 'unavailable', checkedAt: null } });
});

test('a revoked queued entry is never fetched and an obsolete in-flight response cannot republish it', async t => {
  const entries = Array.from({ length: 8 }, (_, i) => ({ id: 'entry-' + i, url: `https://catalog.example/${i}.json` }));
  const started = [];
  const response = Promise.withResolvers();
  const f = fixture(t, entries, (url, { signal }) => {
    started.push(url);
    return Promise.race([response.promise.then(() => card({ supportedInterfaces: [
      { url: '/a2a', protocolBinding: 'HTTP+JSON', protocolVersion: '1.0' },
    ] })), new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))]);
  });
  await f.directory.snapshot();
  assert(started.length > 0 && started.length < entries.length, 'limits simultaneous fetches');
  const count = started.length;
  f.write([]);
  assert.deepEqual((await f.directory.snapshot()).entries, []);
  response.resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual((await f.directory.snapshot()).entries, []);
  assert.equal(started.length, count);
});

test('rejects malformed, oversized, duplicate and credential-bearing operator catalogs before any network access', async t => {
  let requests = 0;
  const f = fixture(t, undefined, () => { requests += 1; });
  assert.deepEqual(await f.directory.snapshot({ refresh: true }), { entries: [], source: { status: 'unavailable', checkedAt: null } });
  const invalidCatalogs = [
    [{ id: 'reader', url: 'http://reader.example/card.json' }],
    [{ id: 'reader', url: 'https://user:password@reader.example/card.json' }],
    [{ id: 'reader', url: 'https://reader.example/card.json?token=value' }],
    [{ id: 'reader', url: 'https://reader.example/ambiguous-service-route' }],
    [{ ...reader, site: 'javascript:alert(1)' }],
    [reader, { ...reader, url: 'https://different.example/card.json' }],
    Array.from({ length: 21 }, (_, i) => ({ ...reader, id: 'entry-' + i })),
    [{ ...reader, ignored: 'x'.repeat(128_000) }],
  ];
  for (const badConfig of invalidCatalogs) {
    f.write(badConfig);
    const result = await f.directory.snapshot({ refresh: true });
    assert.deepEqual(result.entries, []);
    assert.equal(result.source.status, 'unavailable');
    assert.equal(typeof result.source.error, 'string');
    assert(!result.source.error.includes(f.file));
  }
  assert.equal(requests, 0);
});

test('a daily recheck recovers an unavailable card without an explicit refresh', async t => {
  let available = false;
  const f = fixture(t, [reader], async () => available ? card() : new Response(null, { status: 404 }));
  let finished = f.nextUpdate();
  await f.directory.snapshot();
  await finished;
  assert.equal((await f.directory.snapshot()).source.status, 'unavailable');

  f.advance(24 * 60 * 60 * 1000);
  available = true;
  finished = f.nextUpdate();
  const refreshing = await f.directory.snapshot();
  assert.equal(refreshing.source.refreshing, true);
  await finished;
  assert.equal((await f.directory.snapshot()).source.status, 'fresh');
});

test('the background timer reads the catalog again with no active viewer', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const requests = [];
  const f = fixture(t, [reader], async url => {
    requests.push(url);
    return card();
  });
  let finished = f.nextUpdate();
  await f.directory.snapshot();
  await finished;

  const replacement = 'https://different.example/card.json';
  f.write([{ id: 'alternate', url: replacement }]);
  finished = f.nextUpdate();
  t.mock.timers.tick(24 * 60 * 60 * 1000);
  await finished;
  assert.deepEqual(requests, [cardURL, replacement]);
  assert.deepEqual((await f.directory.snapshot()).entries.map(entry => entry.id), ['a2a_alternate']);
});

test('closing aborts discovery and suppresses its completion notification', async t => {
  const aborted = Promise.withResolvers();
  const f = fixture(t, [reader], (_url, { signal }) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => {
      aborted.resolve();
      reject(signal.reason);
    }, { once: true });
  }));
  await f.directory.snapshot();
  f.directory.close();
  await aborted.promise;
  const timeout = Symbol('still stopped');
  assert.equal(await Promise.race([f.nextUpdate(), new Promise(resolve => setImmediate(() => resolve(timeout)))]), timeout);
  assert.equal((await f.directory.snapshot({ refresh: true })).source.refreshing, undefined);
});
