import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, open, rm, writeFile, lstat } from 'node:fs/promises';
import { constants } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { createHash, scrypt } from 'node:crypto';
import { promisify } from 'node:util';

const deriveBinding = promisify(scrypt);
import { isLoopbackHost } from './loopback.mjs';

const providerId = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/;
const supportedApis = new Set(['openai-completions', 'openai-responses', 'anthropic-messages', 'google-generative-ai']);
const catalogRoutes = new Map([['deepseek', { api: 'openai-completions', baseUrl: 'https://api.deepseek.com' }]]);
const unsafeKeys = new Set(['oauth', 'env', '__proto__', 'constructor', 'prototype']);
const allowedEnv = new Set(['PATH', 'TMPDIR', 'TMP', 'TEMP', 'LANG', 'LC_ALL', 'HTTPS_PROXY', 'HTTP_PROXY', 'ALL_PROXY', 'NO_PROXY',
  'https_proxy', 'http_proxy', 'all_proxy', 'no_proxy', 'SSL_CERT_FILE', 'SSL_CERT_DIR']);
const record = value => value && typeof value === 'object' && !Array.isArray(value);
const literal = value => typeof value === 'string' && value.length > 0 && !/[\u0000-\u001f\u007f$]/u.test(value) && !value.startsWith('!');
const unsupported = () => new Error('Pi 的联邦执行需要固定凭据和可隔离的模型提供商配置');

async function readConfig(directory, name, auth = false) {
  let file;
  try {
    file = await open(join(directory, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const info = await file.stat();
    if (!info.isFile() || info.size > 524288 || (info.mode & (auth ? 0o077 : 0o022)) || (process.getuid && info.uid !== process.getuid())) throw unsupported();
    const value = JSON.parse((await file.readFile('utf8')).replace(/^\uFEFF/, ''));
    if (!record(value)) throw unsupported();
    return value;
  } catch (error) {
    if (error?.code === 'ENOENT') return {};
    throw unsupported();
  } finally { await file?.close(); }
}

function endpoint(value) {
  if (!literal(value)) return false;
  try {
    const url = new URL(value);
    return !url.username && !url.password && !url.hash && (url.protocol === 'https:' ||
      (url.protocol === 'http:' && isLoopbackHost(url.hostname)));
  } catch { return false; }
}

const fields = (value, schema) => record(value) && Object.entries(value).every(([key, field]) => Object.hasOwn(schema, key) && schema[key](field));
const boolean = value => typeof value === 'boolean';
const finite = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const positive = value => Number.isSafeInteger(value) && value > 0;
const modelId = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:/@+-]{0,159}$/.test(value);
const headers = value => record(value) && Object.entries(value).every(([name, header]) => /^[A-Za-z0-9-]{1,80}$/.test(name) && literal(header));
const api = value => supportedApis.has(value);
const modelFields = {
  id: modelId, name: value => literal(value) && value.length <= 160, api, baseUrl: endpoint, headers, authHeader: boolean,
  thinkingLevelMap: value => record(value) && Object.entries(value).every(([key, level]) =>
    ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].includes(key) && (level === null || level === key)),
  reasoning: boolean, input: value => Array.isArray(value) && value.every(type => ['text', 'image'].includes(type)),
  contextWindow: positive, maxTokens: positive,
  cost: value => fields(value, { input: finite, output: finite, cacheRead: finite, cacheWrite: finite }),
  compat: value => fields(value, { supportsStrictMode: boolean, requiresReasoningContentOnAssistantMessages: boolean,
    thinkingFormat: value => typeof value === 'string' && /^[a-zA-Z0-9-]{1,32}$/.test(value) }),
};
const modelOverrides = Object.fromEntries(Object.entries(modelFields).filter(([key]) => !['id', 'api', 'baseUrl'].includes(key)));
const providerFields = {
  name: value => literal(value) && value.length <= 160,
  api, baseUrl: endpoint, apiKey: literal, headers, authHeader: boolean,
  models: value => Array.isArray(value) && value.length <= 1000 && value.every(model => fields(model, modelFields) && modelId(model.id)),
  modelOverrides: value => record(value) && Object.entries(value).every(([id, model]) => modelId(id) && !unsafeKeys.has(id) && fields(model, modelOverrides)),
};

function route(provider, definition, model) {
  const fallback = catalogRoutes.get(provider);
  const api = model?.api ?? definition?.api ?? fallback?.api;
  const baseUrl = model?.baseUrl ?? definition?.baseUrl ?? fallback?.baseUrl;
  if (supportedApis.has(api) && endpoint(baseUrl)) return { api, baseUrl: new URL(baseUrl).href };
}

// Some CC Switch profiles refer to a shared-credential helper. Never execute it.
// Accept only a private, declarative Pi route identical to the provider record.
// The database returns a boolean, never credentials or provider configuration.
async function pinnedCatalogKey(home, directory, provider, definition, credential) {
  if (directory !== join(home, '.pi/agent') || !provider.startsWith('cc-switch-') ||
      !literal(definition?.apiKey) || credential?.type !== 'api_key' || typeof credential.key !== 'string' ||
      Object.keys(credential).length !== 2) return false;
  const prefix = '!' + join(directory, 'bin/shared-credential') + ' ';
  if (!credential.key.startsWith(prefix) || !providerId.test(credential.key.slice(prefix.length))) return false;
  let db;
  try {
    const path = join(home, '.cc-switch/cc-switch.db');
    for (const file of [path, join(directory, 'models.json')]) {
      const info = await lstat(file);
      if (!info.isFile() || info.uid !== process.getuid() || (info.mode & (file === path ? 0o022 : 0o077)) ||
          info.size > 128 * 1024 * 1024) return false;
    }
    db = new DatabaseSync(path, { readOnly: true, enableLoadExtension: false });
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=80; BEGIN');
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='providers'").get()) return false;
    return Boolean(db.prepare("SELECT 1 FROM providers WHERE app_type='pi' AND id=? AND json(settings_config)=json(?)")
      .get(provider, JSON.stringify(definition)));
  } catch { return false; }
  finally { db?.close(); }
}

// The owner's offline Pi catalog can contain a default model absent from
// the guest's bundled catalog. Never import the cache, a transport or an
// arbitrary model. Pin the exact model on the already supported public route.
async function cachedDefaultModel(directory, provider, definition) {
  if (provider !== 'deepseek') return;
  const id = 'deepseek-flash';
  if (definition?.models?.some(model => model.id === id)) return;
  const settings = await readConfig(directory, 'settings.json');
  if (settings.defaultProvider !== provider || settings.defaultModel !== id) return;
  const pinned = catalogRoutes.get(provider);
  const configured = route(provider, definition);
  if (configured?.api !== pinned.api || configured.baseUrl !== new URL(pinned.baseUrl).href ||
      definition?.modelOverrides?.[id]) throw unsupported();
  const cache = await readConfig(directory, 'models-store.json', true);
  const models = cache.deepseek?.models;
  if (!Array.isArray(models) || models.length > 1000) throw unsupported();
  const matches = models.filter(model => model?.id === id);
  if (matches.length !== 1) throw unsupported();
  const model = matches[0];
  const schema = {
    id: value => value === id, provider: value => value === provider, type: value => value === 'chat',
    api: value => value === pinned.api, baseUrl: value => endpoint(value) && new URL(value).href === configured.baseUrl,
    name: modelFields.name, input: modelFields.input, reasoning: boolean, thinkingLevelMap: modelFields.thinkingLevelMap,
    contextWindow: positive, maxTokens: positive, cost: modelFields.cost,
    compat: value => fields(value, { supportsStore: boolean, supportsDeveloperRole: boolean, supportsStrictMode: boolean,
      requiresReasoningContentOnAssistantMessages: boolean, maxTokensField: field => field === 'max_tokens',
      thinkingFormat: format => format === 'deepseek' }),
    inputLimits: value => fields(value, { images: images => fields(images, { resize: resize => fields(resize,
      { maxWidth: positive, maxHeight: positive, maxBytes: positive, jpegQuality: positive }) }) }),
  };
  if (!fields(model, schema) || !schema.provider(model.provider) || !schema.api(model.api) ||
      !schema.baseUrl(model.baseUrl) || !schema.type(model.type) || !model.input?.includes('text') ||
      !boolean(model.reasoning) || !positive(model.contextWindow) || !positive(model.maxTokens)) throw unsupported();
  const { input, reasoning, thinkingLevelMap, contextWindow, maxTokens, cost, compat } = model;
  return { id, ...pinned, input, reasoning, thinkingLevelMap, contextWindow, maxTokens, cost, compat };
}

async function guestConfigs(deps) {
  const env = deps.env || process.env;
  const directory = env.PI_CODING_AGENT_DIR || join(deps.home || homedir(), '.pi/agent');
  const [auth, catalog] = await Promise.all([readConfig(directory, 'auth.json', true), readConfig(directory, 'models.json')]);
  const definitions = record(catalog.providers) ? catalog.providers : {};
  const configs = new Map();
  for (const provider of new Set([...Object.keys(auth), ...Object.keys(definitions)])) {
    if (!providerId.test(provider) || unsafeKeys.has(provider)) continue;
    let credential = Object.hasOwn(auth, provider) ? auth[provider] : undefined;
    const definition = Object.hasOwn(definitions, provider) ? definitions[provider] : undefined;
    if (definition !== undefined && !fields(definition, providerFields)) continue;
    if (!catalogRoutes.has(provider) && !definition?.models?.length) continue;
    if ((definition?.models ?? []).some(model => !route(provider, definition, model)) ||
        (catalogRoutes.has(provider) && !route(provider, definition))) continue;
    if (await pinnedCatalogKey(deps.home || homedir(), directory, provider, definition, credential)) {
      credential = { type: 'api_key', key: definition.apiKey };
    }
    // Pin the same credential precedence as Pi, with file-backed API keys.
    if (credential !== undefined && (!record(credential) || credential.type !== 'api_key' || Object.keys(credential).some(key => !['type', 'key'].includes(key)) || !literal(credential.key))) continue;
    if (!credential && !literal(definition?.apiKey)) continue;
    let cached;
    try { cached = await cachedDefaultModel(directory, provider, definition); } catch { continue; }
    if (cached) {
      // The new catalog binding must be reproducible by a separate runner
      // process. Scope the derivation to the public, validated model metadata.
      const key = await deriveBinding(JSON.stringify({ provider, credential, definition }),
        'pile-in/pi/catalog/v1/' + JSON.stringify(cached), 32);
      configs.set(provider, { credential, definition, cached, fingerprint: key.toString('hex') });
      key.fill(0);
      continue;
    }
    // Keep the existing identity format for configurations that do not
    // import a catalog entry, including previously paired devices.
    const fingerprint = createHash('sha256').update(JSON.stringify({ provider, credential, definition })).digest('hex');
    configs.set(provider, { credential, definition, fingerprint });
  }
  return configs;
}

export async function piGuestBindings(deps = {}) {
  return new Map([...await guestConfigs(deps)].map(([provider, config]) => [provider, config.fingerprint]));
}

export async function guestPiSession(workspace, deps, execution, expectedFingerprint) {
  const provider = execution?.provider;
  const config = (await guestConfigs(deps)).get(provider);
  if (!config || config.fingerprint !== expectedFingerprint || typeof execution?.model !== 'string') throw unsupported();
  const definition = config.cached?.id === execution.model
    ? { ...config.definition, models: [...(config.definition?.models || []), config.cached] } : config.definition;
  const selectedModel = definition?.models?.find(model => model.id === execution.model);
  if (!selectedModel && !catalogRoutes.has(provider)) throw unsupported();
  const selectedRoute = route(provider, definition, selectedModel);
  if (!selectedRoute) throw unsupported();
  const home = await mkdtemp(join(workspace, 'guest-home-'));
  const close = () => rm(home, { recursive: true, force: true });
  try {
    const settings = { defaultProvider: provider, defaultModel: execution.model, defaultThinkingLevel: execution.thinking };
    const auth = config.credential ? { [provider]: config.credential } : {};
    const models = definition ? { providers: { [provider]: definition } } : {};
    for (const [name, value] of [['settings.json', settings], ['auth.json', auth], ['models.json', models]]) {
      await writeFile(join(home, name), JSON.stringify(value), { mode: 0o600, flag: 'wx' });
    }
    const env = Object.fromEntries(Object.entries(deps.env || process.env).filter(([name]) => allowedEnv.has(name)));
    return { deps: { ...deps, assistantManager: undefined, piGuest: { provider, model: execution.model, ...selectedRoute }, home,
      env: { ...env, HOME: home, PI_CODING_AGENT_DIR: home, PI_CODING_AGENT_SESSION_DIR: join(home, 'sessions') } }, close };
  } catch (error) { await close(); throw error; }
}
