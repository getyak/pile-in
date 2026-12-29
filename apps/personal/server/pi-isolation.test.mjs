import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import nodeTest from 'node:test';
import { guestPiSession, piGuestBindings } from './pi-isolation.mjs';
// A Pi guest config is proven private with POSIX permission bits and uid ownership, which Windows cannot express.
const test = process.platform === 'win32'
  ? (name, fn) => nodeTest(name, { skip: 'Pi guest isolation requires POSIX permission bits' }, fn)
  : nodeTest;

test('Pi guest keeps the selected transport and credential in a private home', async t => {
  const root = await mkdtemp(join(tmpdir(), 'agentroom-pi-guest-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const owner = join(root, 'owner'), work = join(root, 'work');
  await mkdir(owner, { mode: 0o700 }); await mkdir(work, { mode: 0o700 });
  const credential = { type: 'api_key', key: 'synthetic-owner-token' };
  const route = { api: 'openai-completions', baseUrl: 'https://api.fixture.test/v1', models: [{ id: 'selected' }] };
  const write = (name, value) => writeFile(join(owner, name), JSON.stringify(value), { mode: 0o600 });
  await write('auth.json', { selected: credential, unrelated: { type: 'api_key', key: 'synthetic-other-token' } });
  await write('models.json', { providers: { selected: route, unrelated: { apiKey: 'synthetic-catalog-token' } } });
  await write('settings.json', { packages: ['untrusted-plugin'], theme: 'private-theme' });
  const deps = { env: { PI_CODING_AGENT_DIR: owner, PATH: '/usr/bin', PI_CODING_AGENT_SESSION_DIR: '/private/history', OWNER_SECRET: 'synthetic-secret' } };
  const proof = (await piGuestBindings(deps)).get('selected');
  // Existing installations without a cached model keep their original pairing.
  assert.equal(proof, '9f1981c0a4a791b3570c8e9f97bc160087533f4cada2e33ac5c429c650ac46bc');
  const session = await guestPiSession(work, deps, { provider: 'selected', model: 'selected', thinking: 'low' }, proof);
  const read = async name => JSON.parse(await readFile(join(session.deps.home, name), 'utf8'));
  assert.deepEqual(await read('auth.json'), { selected: credential });
  assert.deepEqual(await read('models.json'), { providers: { selected: route } });
  assert.deepEqual(await read('settings.json'), { defaultProvider: 'selected', defaultModel: 'selected', defaultThinkingLevel: 'low' });
  assert.equal((await stat(join(session.deps.home, 'auth.json'))).mode & 0o777, 0o600);
  assert.equal(session.deps.env.OWNER_SECRET, undefined);
  assert.equal(session.deps.env.PI_CODING_AGENT_SESSION_DIR, join(session.deps.home, 'sessions'));
  await session.close();
  await assert.rejects(stat(session.deps.home), { code: 'ENOENT' });
  await write('models.json', { providers: { selected: { ...route, baseUrl: 'https://changed.fixture.test/v1' } } });
  await assert.rejects(guestPiSession(work, deps, { provider: 'selected', model: 'selected' }, proof));
});

test('Pi guest requires declarative credentials and endpoint configuration', async t => {
  const root = await mkdtemp(join(tmpdir(), 'agentroom-pi-guest-invalid-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'auth.json'), JSON.stringify({ commands: { type: 'api_key', key: '!hidden' },
    override: { type: 'api_key', key: 'synthetic' } }), { mode: 0o600 });
  await writeFile(join(root, 'models.json'), JSON.stringify({ providers: {
    commands: { apiKey: 'would-be-fallback' }, override: { headers: { Authorization: '$ENV' } },
    nested: { apiKey: 'synthetic', models: [{ id: 'nested', baseUrl: 'file:///not-an-api' }] },
    sampling: { apiKey: 'synthetic', modelOverrides: { model: { samplingParams: { tools: ['undeclared'] } } } },
    unknown: { apiKey: 'synthetic-literal' },
    declarative: { apiKey: 'synthetic-literal', api: 'openai-completions', baseUrl: 'https://public.fixture.test/v1', models: [{ id: 'test' }] },
  } }), { mode: 0o600 });
  const bindings = await piGuestBindings({ env: { PI_CODING_AGENT_DIR: root } });
  assert.deepEqual([...bindings.keys()], ['declarative']);
});

test('Pi can pin a matching private CC Switch catalog without executing any credential helper', async t => {
  const { DatabaseSync } = await import('node:sqlite');
  const home = await mkdtemp(join(tmpdir(), 'pile-catalog-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const directory = join(home, '.pi/agent');
  await mkdir(directory, { recursive: true });
  await mkdir(join(home, '.cc-switch'));
  const id = 'cc-switch-fixture';
  const definition = { name: 'Test provider', apiKey: 'synthetic-key', api: 'openai-completions',
    baseUrl: 'https://provider.test/v1', models: [{ id: 'demo', thinkingLevelMap: { medium: null, high: 'high' } }] };
  const key = '!' + join(directory, 'bin/shared-credential') + ' synthetic';
  const auth = value => writeFile(join(directory, 'auth.json'), JSON.stringify({ [id]: { type: 'api_key', key: value } }), { mode: 0o600 });
  await auth(key);
  await writeFile(join(directory, 'models.json'), JSON.stringify({ providers: { [id]: definition } }), { mode: 0o600 });
  const check = async () => (await piGuestBindings({ home, env: {} })).get(id);
  assert.equal(await check(), undefined);
  const db = new DatabaseSync(join(home, '.cc-switch/cc-switch.db'));
  t.after(() => db.close());
  db.exec('CREATE TABLE providers(id TEXT, app_type TEXT, settings_config TEXT)');
  db.prepare("INSERT INTO providers VALUES(?, 'pi', ?)").run(id, JSON.stringify(definition));
  assert.match(await check(), /^[a-f0-9]{64}$/);
  await auth(key + ' extra');
  assert.equal(await check(), undefined);
  await auth(key);
  db.prepare('UPDATE providers SET settings_config=?').run(JSON.stringify({ ...definition, apiKey: 'rotated' }));
  assert.equal(await check(), undefined);
});

async function cachedFixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'pi-cached-model-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const owner = join(root, 'owner'), work = join(root, 'work');
  await mkdir(owner, { mode: 0o700 });
  await mkdir(work, { mode: 0o700 });
  const execution = { provider: 'deepseek', model: 'deepseek-flash', thinking: 'low' };
  const deps = { env: { PI_CODING_AGENT_DIR: owner } };
  const write = (file, data) => writeFile(join(owner, file), JSON.stringify(data), { mode: 0o600 });
  const route = { api: 'openai-completions', baseUrl: 'https://api.deepseek.com' };
  const model = { ...route, id: execution.model, provider: execution.provider, type: 'chat', name: 'Untrusted label',
    reasoning: true, input: ['text', 'image'], contextWindow: 8192, maxTokens: 1024,
    cost: { input: 0.2, output: 0.5, cacheRead: 0.01, cacheWrite: 0 },
    thinkingLevelMap: { minimal: null, low: 'low', medium: null, high: 'high', max: 'max' },
    compat: { supportsStore: false, supportsDeveloperRole: false, maxTokensField: 'max_tokens',
      requiresReasoningContentOnAssistantMessages: true, thinkingFormat: 'deepseek', supportsStrictMode: true },
    inputLimits: { images: { resize: { maxWidth: 512, maxHeight: 512, maxBytes: 1024, jpegQuality: 80 } } } };
  const cache = models => write('models-store.json', { deepseek: { models, etag: 'irrelevant' },
    other: { models: [{ ...model, provider: 'other', headers: { authorization: 'never-copy' } }] } });
  const proof = async () => (await piGuestBindings(deps)).get(execution.provider);
  await write('settings.json', { defaultProvider: execution.provider, defaultModel: execution.model });
  await write('auth.json', { deepseek: { type: 'api_key', key: 'synthetic' } });
  await cache([model, { ...model, id: 'unselected', headers: { authorization: 'never-copy' } }]);
  return { owner, execution, model, write, cache, proof, open: fingerprint => guestPiSession(work, deps, execution, fingerprint) };
}

test('the paired Pi guest receives only its pinned default model and a changed catalog invalidates dispatch', async t => {
  const f = await cachedFixture(t);
  const fingerprint = await f.proof();
  assert.match(fingerprint, /^[a-f0-9]{64}$/);
  const guest = await f.open(fingerprint);
  t.after(() => guest.close());
  const { id, api, baseUrl, reasoning, input, thinkingLevelMap, contextWindow, maxTokens, cost, compat } = f.model;
  const projected = { id, api, baseUrl, reasoning, input, thinkingLevelMap, contextWindow, maxTokens, cost, compat };
  assert.deepEqual(JSON.parse(await readFile(join(guest.deps.home, 'models.json'), 'utf8')),
    { providers: { deepseek: { models: [projected] } } });
  assert.deepEqual(guest.deps.piGuest, { provider: 'deepseek', model: id, api, baseUrl: baseUrl + '/' });
  await assert.rejects(stat(join(guest.deps.home, 'models-store.json')), { code: 'ENOENT' });
  await f.cache([{ ...f.model, name: 'Different label' }]);
  assert.equal(await f.proof(), fingerprint);
  await f.write('auth.json', { deepseek: { type: 'api_key', key: 'changed-fixture' } });
  assert.notEqual(await f.proof(), fingerprint);
  await assert.rejects(f.open(fingerprint));
  await f.write('auth.json', { deepseek: { type: 'api_key', key: 'synthetic' } });
  assert.equal(await f.proof(), fingerprint);
  await f.cache([{ ...f.model, cost: { ...cost, output: 0.7 } }]);
  assert.notEqual(await f.proof(), fingerprint);
  await assert.rejects(f.open(fingerprint));
});

test('a missing, ambiguous, redirected or executable Pi catalog entry never authorizes an isolated model', async t => {
  const f = await cachedFixture(t);
  const fingerprint = await f.proof();
  for (const models of [[], [f.model, f.model], ...[
    { provider: 'other' }, { type: 'other' }, { api: 'openai-responses' }, { baseUrl: 'https://other.invalid' },
    { headers: { authorization: 'forbidden' } }, { apiKey: 'forbidden' }, { samplingParams: { tools: [] } },
    { cost: { input: -1 } }, { compat: { thinkingFormat: 'chat-template' } }, { override: 'unknown' },
  ].map(change => [{ ...f.model, ...change }])]) {
    await f.cache(models);
    assert.equal(await f.proof(), undefined);
    await assert.rejects(f.open(fingerprint));
  }
  await f.cache([f.model]);
  await f.write('models.json', { providers: { deepseek: { baseUrl: 'https://other.invalid' } } });
  assert.equal(await f.proof(), undefined);
  await f.write('models.json', { providers: { deepseek: { modelOverrides: { [f.model.id]: { reasoning: false } } } } });
  assert.equal(await f.proof(), undefined);
});
