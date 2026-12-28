import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import https from 'node:https';
import { Readable } from 'node:stream';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
const moduleRoot = process.env.DSH_TEST_DESKTOP === '1' ? '../../desktop/out/main/personal/' : './';
const { createPersonalServer } = await import(moduleRoot + 'index.mjs');
const { profileInput, invokeWorker } = await import(moduleRoot + 'dsh.mjs');

const trip = { name: 'read_trip', description: 'Read trip', inputSchema: { type: 'object', properties: {}, additionalProperties: false } };
const key = 'only-for-this-test-' + randomUUID();
const binding = modelProfileId => ({ type: 'local', localAgentId: 'dsh', modelProfileId });

test('model routes reject insecure remote URLs, embedded credentials and unknown protocols', () => {
  const input = { provider: 'custom', protocol: 'openai-completions', model: 'test', key };
  for (const url of ['http://example.com', 'https://token@example.com', 'https://example.com/?key=value']) {
    assert.throws(() => profileInput({ ...input, url }), { code: 'invalid_endpoint' });
  }
  assert.throws(() => profileInput({ ...input, url: 'https://example.com', protocol: 'unknown' }), { code: 'invalid_endpoint' });
  assert.equal(profileInput({ ...input, provider: 'deepseek', url: 'https://example.com' }).url, 'https://api.deepseek.com/v1');
});

test('DSH worker environment follows supplied proxies and scrubs unrelated variables', async () => {
  const { dshWorkerEnv } = await import(moduleRoot + 'dsh.mjs');
  const env = dshWorkerEnv({ PATH: '/bin', HTTPS_PROXY: 'http://127.0.0.1:7897', NO_PROXY: 'corp.example', SECRET_TOKEN: 'private' });
  assert.equal(env.ELECTRON_RUN_AS_NODE, '1');
  assert.equal(env.NODE_USE_ENV_PROXY, '1');
  assert.equal(env.HTTPS_PROXY, 'http://127.0.0.1:7897');
  assert.equal(env.NO_PROXY, 'corp.example,localhost,127.0.0.1,[::1]');
  assert.equal(env.no_proxy, env.NO_PROXY);
  assert.equal(env.SECRET_TOKEN, undefined);
  const direct = dshWorkerEnv({ PATH: '/bin' });
  assert.equal(direct.HTTPS_PROXY, undefined);
  assert.equal(direct.NODE_USE_ENV_PROXY, undefined);
});

test('DSH provider failures map to public categories and statuses only', async () => {
  const { dshProviderFailure } = await import(moduleRoot + 'dsh.mjs');
  assert.deepEqual(dshProviderFailure('TRANSPORT', undefined), ['provider_unreachable', '无法连接模型服务。请检查网络或代理设置。']);
  assert.deepEqual(dshProviderFailure(undefined, 401), ['provider_authentication_failed', '模型服务拒绝了认证。请检查 API Key 或重新连接模型。']);
  assert.deepEqual(dshProviderFailure('INVALID_REQUEST', 400), ['dsh_provider_error', '模型请求被拒绝 (HTTP 400)。请检查模型与请求内容。']);
  assert.deepEqual(dshProviderFailure('SERVER', 503), ['dsh_provider_error', '模型服务暂时不可用 (HTTP 503)，请稍后重试。']);
  assert.equal(dshProviderFailure('CONSTRUCTOR', 400)[0], 'dsh_provider_error');
});

test('DSH transport failures report provider_unreachable without connection details', async () => {
  const profile = { id: 'model_unreachable', type: 'dsh', provider: 'custom', protocol: 'openai-completions',
    model: 'probe', url: 'http://127.0.0.1:1/v1' };
  await assert.rejects(invokeWorker({ profile, key, tools: [], prompt: 'hi', call: async () => '{}' }),
    error => error.code === 'provider_unreachable' && !/ECONNREFUSED|127\.0\.0\.1/.test(error.message));
});

// Real DSH and pi-ai, with a deterministic local streaming provider and MCP peer.
async function fixture(t, decisionClock, options = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'pile-native-test-'));
  let app, calls = 0, requests = 0, error;
  const events = new EventEmitter();
  const childGate = Promise.withResolvers();
  const remote = createServer(async (req, res) => {
    try {
      if (req.url === '/v1/models') {
        if (req.headers.authorization !== 'Bearer ' + key) return res.writeHead(401).end(key);
        return res.end(JSON.stringify({ data: [{ id: 'vendor/one' }, { id: 'second' }, { id: 'vendor/one' }, { id: key }, { id: 'invalid model' }, null] }));
      }
      if (req.url === '/redirect/models') return res.writeHead(302, { Location: '/v1/models' }).end();
      let raw = ''; for await (const chunk of req) raw += chunk;
      const data = JSON.parse(raw);
      if (req.url === '/mcp' || req.url === '/exa') {
        assert.equal(req.headers.authorization, undefined);
        const web = req.url === '/exa';
        if (data.method === 'notifications/initialized') return res.writeHead(202).end();
        let result;
        if (data.method === 'initialize') result = { protocolVersion: '2025-11-25', capabilities: { tools: {} } };
        else if (data.method === 'tools/list') result = { tools: web ? [
          { name: 'web_search_exa', inputSchema: { type: 'object', required: ['query', 'objective'] } },
          { name: 'web_fetch_exa', inputSchema: { type: 'object', required: ['urls'] } },
        ] : [trip] };
        else if (data.method === 'tools/call') {
          calls++;
          result = { content: [{ type: 'text', text: web ? data.params.name === 'web_search_exa' ? 'https://example.com/' : 'Example Domain' : 'TRIP_OK' }] };
        } else throw Error('unexpected rpc');
        res.setHeader('content-type', 'application/json');
        return res.end(JSON.stringify({ jsonrpc: '2.0', id: data.id, result }));
      }
      assert.equal(req.url, '/v1/chat/completions');
      assert.equal(req.headers.authorization, 'Bearer ' + key);
      assert(!raw.includes(key));
      requests++;
      const { messages, tools = [] } = data;
      const names = tools.map(tool => tool.function.name);
      const last = messages.at(-1);
      const id = 'call_' + requests;
      const call = (name, args) => {
        assert(names.includes(name), 'missing tool ' + name);
        return { tool_calls: [{ index: 0, id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] };
      };
      let delta;
      if (raw.includes('REVIEW_POLICY')) {
        assert.deepEqual(names, []);
        if (raw.includes('REVIEW_ERROR')) {
          res.writeHead(400, { 'content-type': 'application/json' });
          return res.end(JSON.stringify({ error: { message: 'synthetic-provider-detail' } }));
        }
        delta = { content: raw.includes('REVIEW_INVALID') ? 'invalid' : JSON.stringify(raw.includes('REVIEW_DENY')
          ? { risk: 'high', decision: 'deny' } : { risk: 'low', decision: 'allow' }) };
      } else if (raw.includes('REVIEW_TEST')) {
        assert(!raw.includes('synthetic-provider-detail'), 'review failure reached the model');
        delta = last.role === 'tool' ? { content: 'Finished' } : call('browser_use', {
          url: 'https://example.com/', steps: raw.includes('REVIEW_CLICK') ? [{ action: 'click', role: 'button', name: 'Send' }] : [],
        });
      } else if (names.includes('verify_connection')) {
        delta = last.role !== 'tool' ? call('verify_connection', {}) : { content: data.model === 'broken' ? 'wrong' : last.content };
      } else if (raw.includes('BOT_PUBLIC_SKILL_TEST')) {
        assert(names.includes('skill'));
        if (last.role !== 'tool') delta = call('skill', { name: 'getting-started' });
        else {
          assert.match(last.content, /第一件事/);
          delta = { content: 'Public skill loaded' };
        }
      } else if (raw.includes('NO_TOOLS_CHECK')) {
        assert.deepEqual(names, []);
        delta = { content: 'Checked without tools' };
      } else if (raw.includes('SCHEDULE_TEST')) {
        if (names.includes('schedule_propose')) {
          if (last.role !== 'tool') delta = call('schedule_propose', { goal: 'SCHEDULE_TEST check my itinerary', mode: 'autonomous', intervalMinutes: 30 });
          else {
            assert.match(last.content, /pending_approval/);
            delta = { content: 'Draft ready' };
          }
        } else {
          assert(names.includes('schedule_checkpoint') && !names.includes('subagent') && !names.includes('list_contacts'));
          const resumed = raw.includes('Resume from this recorded operation');
          const step = messages.filter(m => m.role === 'tool').length + (resumed ? 2 : 0);
          if (!step) delta = call('mcp_search', { query: 'trip' });
          else if (step === 1) {
            const info = JSON.parse(last.content).tools[0];
            delta = call('pile_mcp_call', { connectionId: info.connectionId, catalogFingerprint: info.catalogFingerprint, toolName: trip.name, arguments: {} });
          } else if (step === 2) {
            assert.match(JSON.stringify(last.content), /succeeded/);
            delta = call('schedule_checkpoint', { goalStatus: 'completed', reason: 'Trip confirmed' });
          } else {
            assert.match(last.content, /staged/);
            delta = { content: 'Scheduled check completed' };
          }
        }
      } else if (raw.includes('FOLLOWUP_AFTER_READ')) {
        delta = { content: 'chat available' };
      } else if (raw.includes('INTERRUPTED_PAGE_TEST')) {
        if (raw.includes('Resume from this recorded operation') || last.role === 'tool') {
          assert.match(raw, /deliveryState/);
          delta = { content: 'read interrupted' };
        } else delta = call('web_fetch', { url: 'https://example.com/' });
      } else if (raw.includes('LOCAL_PAGE_TEST')) {
        if (raw.includes('Resume from this recorded operation')) {
          assert.match(raw, /Example Domain/);
          delta = { content: 'local evidence' };
        } else if (last.role !== 'tool') delta = call('web_fetch', { url: raw.includes('NEXT_PAGE') ? 'https://example.org/new' : 'https://example.com/' });
        else {
          const receipt = JSON.parse(last.content);
          assert.equal(receipt.status, 'succeeded');
          assert.match(receipt.result.content[0].text, /Example Domain/);
          delta = { content: 'local evidence' };
        }
      } else if (raw.includes('PIN_SEARCH_TEST')) {
        assert(!names.includes('web_fetch'));
        const search = tools.find(t => t.function.name === 'web_search');
        assert.deepEqual(search.function.parameters.properties.provider.enum, ['deepseek']);
        if (last.role !== 'tool') delta = call('web_search', { query: 'fixture query' });
        else {
          assert.match(last.content, /fixture evidence/);
          delta = { content: 'verified sources' };
        }
      } else if (raw.includes('WEB_TEST')) {
        const count = messages.filter(m => m.role === 'tool').length;
        if (!count) delta = call('web_search', { query: 'IANA example domain' });
        else if (JSON.parse(last.content).status !== 'succeeded') delta = { content: 'no evidence' };
        else if (count === 1) {
          const source = JSON.parse(last.content).result.content[0].text;
          assert.equal(source, 'https://example.com/');
          delta = call('web_fetch', { url: source, provider: 'exa' });
        } else {
          assert(last.content.includes('Example Domain'));
          delta = { content: 'Example Domain https://example.com/' };
        }
      } else if (raw.includes('FORK_TEST')) {
        assert.equal(data.model, 'second');
        assert(raw.includes('Next edition'));
        assert(!raw.includes('Third edition'));
        delta = { content: 'FORK_READY' };
      } else if (raw.includes('COMPOSE_TEST')) {
        const count = messages.filter(message => message.role === 'tool').length;
        const result = count ? JSON.parse(last.content) : null;
        if (!count) delta = call('pile_capabilities', {});
        if (count === 1) {
          assert.equal(result.services.length, 1);
          assert.deepEqual(result.webProviders, { web_search: ['exa'], web_fetch: ['local', 'exa'] });
          assert(result.tools.includes('pile_mcp_call'));
          delta = call('pile_mcp_describe', { connectionId: result.services[0].connectionId, toolName: trip.name });
        }
        if (count === 2) delta = call('pile_mcp_call', { connectionId: result.connectionId,
          catalogFingerprint: result.catalogFingerprint, toolName: result.name, arguments: {} });
        if (count === 3) delta = call('pile_operation_status', { operationId: result.operationId });
        if (count === 4) delta = call('pile_read_result', { operationId: result.operationId });
        if (count === 5) {
          assert(result.text.includes('TRIP_OK'));
          delta = call('pile_cite', { operationId: result.operationId, quote: 'TRIP_OK' });
        }
        if (count === 6) {
          assert.equal(result.matched, true);
          delta = call('pile_skill_draft', { name: 'trip', description: 'Trips', instructions: 'Check available data.' });
        }
        if (count === 7) {
          assert.equal(result.status, 'staged');
          delta = { content: 'draft ready' };
        }
      } else if (raw.includes('ARTIFACT_TEST')) {
        const count = messages.filter(message => message.role === 'tool').length;
        if (names.includes('creation_propose')) {
          delta = count ? { content: 'proposed' } : call('creation_propose', { kind: 'document', title: 'ARTIFACT_TEST',
            goal: 'ARTIFACT_TEST', task: 'Write brief', writePaths: ['**'], dependsOnContacts: [] });
        } else {
          assert(!names.includes('mcp_search'));
          assert(!names.includes('web_search') && !names.includes('web_fetch'));
          if (count === 0) delta = call('artifact_write', { path: 'main.md', text: 'Artifact', expectedHash: null });
          if (count === 1) delta = call('artifact_submit', { summary: 'Ready', entryPath: 'main.md' });
          if (count === 2) delta = call('task_complete', { summary: 'Written' });
          if (count === 3) delta = { content: 'work complete' };
        }
        if (last.role === 'tool') assert.doesNotMatch(last.content, /^Error:/);
      } else if (options.modelReply) {
        delta = { content: await options.modelReply(data) };
      } else if (raw.includes('TRIP_OK')) {
        delta = { content: 'confirmed trip' };
      } else if (raw.includes('DELEGATION_TEST')) {
        if (raw.includes('CHILD_PROOF')) delta = { content: 'delegation completed' };
        else if (raw.includes('SLOW_CHILD') && !messages.some(m => m.tool_calls)) {
          await childGate.promise;
          delta = { content: 'CHILD_PROOF' };
        } else if (last.role === 'tool') {
          delta = { content: 'working' };
          childGate.resolve();
        } else delta = call('subagent', { description: 'test delegated task', prompt: 'DELEGATION_TEST SLOW_CHILD' });
      } else if (last.role !== 'tool') {
        assert(names.includes('list_contacts') && names.includes('skill'));
        delta = call('mcp_search', { query: 'trip' });
      } else {
        const info = JSON.parse(last.content).tools[0];
        delta = call('pile_mcp_call', { connectionId: info.connectionId, catalogFingerprint: info.catalogFingerprint, toolName: trip.name, arguments: {} });
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      for (const [content, finish] of [[{ role: 'assistant', ...delta }, null], [{}, delta.tool_calls ? 'tool_calls' : 'stop']]) {
        res.write('data: ' + JSON.stringify({ id, object: 'chat.completion.chunk', model: data.model, created: 1,
          choices: [{ index: 0, delta: content, finish_reason: finish }] }) + '\n\n');
      }
      res.end('data: [DONE]\n\n');
    } catch (cause) { error = cause; res.writeHead(400).end(); events.emit('change'); }
  });
  await new Promise(resolve => remote.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + remote.address().port;
  const start = async () => {
    app = await createPersonalServer({ dataDir, port: 0, maxConcurrentRuns: 1, decisionClock, ...options,
      toolPresets: [{ id: 'exa', name: 'Exa', type: 'mcp', auth: 'none', url: url + '/exa' }],
      discoverLocalAgents: async () => ({ agents: [] }), onChange: () => events.emit('change') });
    await app.listen();
  };
  t.after(async () => {
    await app?.close();
    remote.closeAllConnections();
    remote.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  await start();
  const api = async (path, body, method = body ? 'POST' : 'GET') => {
    const response = await fetch('http://127.0.0.1:' + app.address().port + '/api' + path, {
      method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify({ clientId: randomUUID(), ...body }),
    });
    const value = await response.json();
    if (error) throw error;
    assert(!JSON.stringify(value).includes(key));
    if (!response.ok) throw Object.assign(Error(value.error?.message || value.error), { status: response.status, code: value.error?.code || value.code });
    return value;
  };
  const model = model => api('/model-profiles', { provider: 'custom', protocol: 'openai-completions', key, url: url + '/v1', model });
  const profile = await model('first');
  assert(!JSON.stringify(app.store.list('dsh_profile')).includes(key));
  await api('/contacts');
  const agent = await api('/contacts', { name: 'Agent', kind: 'agent', handle: 'native', binding: binding(profile.id) });
  const chat = await api('/chats', { kind: 'direct', memberIds: [agent.id] });
  const connection = await api('/connections', { name: 'Trip', type: 'mcp', url: url + '/mcp' });
  await api('/mcp/access/' + connection.id, { enabled: true, version: 0, contactIds: [agent.id], threadIds: [chat.id], toolNames: [trip.name] });
  const read = (id = chat.id) => app.store.require('thread', id);
  const wait = (predicate, threadId) => new Promise((resolve, reject) => {
    const check = () => {
      const thread = read(threadId);
      if (!error && !predicate(thread) && !['blocked', 'unknown'].includes(thread.runs[0]?.status)) return;
      events.off('change', check);
      clearTimeout(timer);
      if (error) reject(error);
      else if (!predicate(thread)) reject(Error(thread.runs[0].error));
      else resolve(thread);
    };
    const timer = setTimeout(() => {
      events.off('change', check);
      reject(Error('No transition ' + JSON.stringify(read().runs.map(r => [r.status, r.error, r.dshWaitingFor, r.toolReceipt?.calls]))));
    }, 30000);
    events.on('change', check); check();
  });
  const send = text => api('/threads/' + chat.id + '/messages', { text });
  const pending = async () => {
    await send('check the trip');
    return (await wait(thread => thread.decisions.some(d => d.state === 'pending'))).decisions.find(d => d.state === 'pending');
  };
  return { api, model, agent, profile, read, wait, send, pending, list: type => app.store.list(type), restart: async afterClose => { await app.close(); await afterClose?.(); await start(); },
    calls: () => calls, requests: () => requests };
}

test('live model listing stays read-only and a saved credential cannot be redirected', async t => {
  const f = await fixture(t);
  const draft = { provider: 'custom', protocol: 'openai-completions', url: f.profile.url + '/', key };
  const path = '/model-profiles/discover';
  const expected = { models: ['second', 'vendor/one'] };
  assert.deepEqual(await f.api(path, draft), expected);
  assert.deepEqual(await f.api(path, { sourceId: f.profile.id }), expected);
  await assert.rejects(f.api(path, { ...draft, key: 'invalid-key' }), { code: 'model_auth' });
  await assert.rejects(f.api(path, { ...draft, url: draft.url.replace('/v1/', '/redirect') }), { code: 'model_list' });
  for (const target of [path, '/model-profiles']) {
    await assert.rejects(f.api(target, { sourceId: f.profile.id, url: 'https://example.test', model: 'second' }), { code: 'invalid_endpoint' });
  }
  const same = await f.api('/model-profiles', { sourceId: f.profile.id, model: 'first' });
  assert.equal(same.id, f.profile.id);
  assert.equal(f.list('dsh_profile').length, 1);
  assert.equal(f.requests(), 2);
  const next = await f.api('/model-profiles', { sourceId: f.profile.id, model: 'second' });
  assert.equal(next.url, f.profile.url);
  assert.equal(next.connectionId, f.profile.id);
  assert.equal((await f.api('/model-profiles')).profiles.find(p => p.id === next.id).connectionId, next.connectionId);
  assert.equal((await f.api('/model-profiles', { sourceId: next.id, model: 'first' })).id, f.profile.id);
  assert.equal((await f.api('/model-profiles', { sourceId: f.profile.id, model: 'second' })).id, next.id);
  assert.equal(f.requests(), 4);
  await f.api('/model-profiles/' + next.id, {}, 'DELETE');
  assert.deepEqual(await f.api(path, { sourceId: f.profile.id }), expected);
});

test('model discovery orders dated IDs by provider creation time and retains undated IDs', async t => {
  const { discoverModels } = await import(moduleRoot + 'dsh.mjs');
  const data = [
    { id: 'z', created: 1704067200 }, { id: 'a', created_at: '2023-01-01T00:00:00Z' },
    { id: 'z' }, { id: 'a', created: 1 }, { id: 'undated' }, { id: 'invalid', created_at: 'bad' },
    { id: 'future', created: 99999999999 }, { id: key, created: 1704067201 }, null,
  ];
  t.mock.method(globalThis, 'fetch', async () => Response.json({ data }));
  assert.deepEqual(await discoverModels(null, { provider: 'openai', key }, new AbortController().signal), {
    models: ['z', 'a', 'future', 'invalid', 'undated'], createdAt: { z: '2024-01-01', a: '2023-01-01' },
  });
});

test('native tool challenge rejects a wrong reply and exposes no key. Stop cancels the exact child and protects a busy binding', async t => {
  const f = await fixture(t);
  await assert.rejects(f.model('broken'), { status: 422 });
  assert.equal((await f.api('/model-profiles')).profiles.length, 1);
  await assert.rejects(f.api('/model-profiles/' + f.profile.id, {}, 'DELETE'), { status: 409 });
  const second = await f.model('second');
  assert.notEqual(second.connectionId, f.profile.connectionId, 'separately entered credentials at the same URL remain distinct');
  const switchModel = () => f.api('/contacts/' + f.agent.id, { version: f.agent.version, binding: binding(second.id) });
  const decision = await f.pending();
  assert.equal(f.read().runs[0].dshWaitingFor, decision.runId);
  await assert.rejects(switchModel(), { status: 409 });
  const before = f.requests();
  await f.send('/stop');
  const stopped = await f.wait(thread => thread.runs.every(run => run.status === 'cancelled' && !run.cancelPending));
  assert.equal(stopped.runs.length, 2);
  assert.equal(stopped.decisions[0].state, 'cancelled');
  assert.equal(f.calls(), 0);
  assert.equal(f.requests(), before);
  assert.equal((await switchModel()).binding.modelProfileId, second.id);
});

test('one execution slot, one approval across restart, one real MCP result returned to the model', async t => {
  const f = await fixture(t);
  const temporary = await mkdtemp(join(tmpdir(), 'turn-cleanup-'));
  const variable = process.platform === 'win32' ? 'TEMP' : 'TMPDIR';
  const previous = process.env[variable];
  process.env[variable] = temporary;
  const logs = async () => (await readdir(temporary)).filter(name => name.startsWith('pile-dsh-'));
  try {
    const d = await f.pending();
    assert.equal((await logs()).length, 1);
    await f.restart(async () => assert.deepEqual(await logs(), []));
    await f.wait(thread => thread.runs[0].status === 'running');
    assert.equal(f.calls(), 0);
    await f.api('/decisions/' + d.id, { choice: 'approve', version: d.version });
    const result = await f.wait(thread => thread.runs[0].status === 'completed');
    assert.equal(f.calls(), 1);
    assert.equal(result.runs.length, 2);
    assert.equal(result.messages.at(-1).text, 'confirmed trip');
    assert.deepEqual(await logs(), []);
  } finally {
    if (previous === undefined) delete process.env[variable];
    else process.env[variable] = previous;
    await rm(temporary, { force: true, recursive: true });
  }
});

test('a delegated result can wake the idle root before the worker is disposed', async t => {
  const f = await fixture(t);
  await f.send('DELEGATION_TEST');
  const result = await f.wait(thread => thread.runs[0].status === 'completed');
  assert.equal(result.messages.at(-1).text, 'delegation completed');
});

test('native helpers discover, check sources and deliver a reviewable Skill draft', async t => {
  const f = await fixture(t);
  await f.send('COMPOSE_TEST');
  const pending = await f.wait(thread => thread.decisions.some(d => d.state === 'pending'));
  const d = pending.decisions[0];
  await f.api('/decisions/' + d.id, { choice: 'approve', version: d.version });
  const result = await f.wait(thread => thread.runs[0].status === 'completed');
  assert.equal(result.messages.at(-1).attachments[0].name, 'SKILL.md');
  assert.equal(f.calls(), 1);
});

test('a native Agent completes its approved artifact step through the scoped work catalog', async t => {
  const f = await fixture(t);
  await f.send('ARTIFACT_TEST');
  await f.wait(thread => thread.runs[0].status === 'completed' && f.list('creation_proposal')[0]?.state === 'ready');
  const [proposal] = f.list('creation_proposal');
  assert.equal(proposal.participants[0].contactSnapshot.modelProfileId, f.profile.id);
  await f.api('/creation-proposals/' + proposal.id + '/decision', { choice: 'approve', version: proposal.version });
  const result = await f.wait(thread => thread.runs.some(r => r.collaboration && !['running', 'queued', 'verifying'].includes(r.status)));
  assert.equal(result.runs.find(r => r.collaboration).status, 'completed');
  assert.equal(f.list('collaboration')[0].steps[0].status, 'completed');
});

test('Sol uses the Responses protocol, including a complete tool round trip on a loopback provider', async t => {
  const profile = profileInput({ provider: 'openai', model: 'gpt-6.2-sol', key });
  const nonce = randomUUID();
  const requests = [];
  const pixels = [];
  const server = createServer(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk;
    const data = JSON.parse(raw);
    const parts = data.input.flatMap(row => Array.isArray(row.content) ? row.content : []);
    pixels.push(await Promise.all(parts.filter(p => p.type === 'input_image').map(p => color(p.image_url))));
    const answer = data.input.find(message => message.type === 'function_call_output');
    requests.push({ path: req.url, model: data.model, effort: data.reasoning?.effort, answer: answer?.output });
    const response = { id: 'resp_' + requests.length, object: 'response', model: data.model, created_at: 1 };
    const emit = (type, fields) => res.write('event: ' + type + '\ndata: ' + JSON.stringify({ type, ...fields }) + '\n\n');
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    emit('response.created', { response: { ...response, status: 'in_progress', output: [] } });
    const part = { type: 'output_text', text: 'received', annotations: [] };
    const item = answer
      ? { type: 'message', role: 'assistant', content: [part], id: 'msg_1', status: 'completed' }
      : { type: 'function_call', name: 'verify_connection', id: 'fc_1', call_id: 'call_1', arguments: '{}', status: 'completed' };
    const index = { item_id: item.id, output_index: 0, content_index: 0 };
    emit('response.output_item.added', { output_index: 0, item: { ...item, status: 'in_progress', ...(answer ? { content: [] } : { arguments: '' }) } });
    if (answer) {
      emit('response.content_part.added', { ...index, part: { ...part, text: '' } });
      emit('response.output_text.delta', { ...index, delta: part.text });
      emit('response.output_text.done', { ...index, text: part.text });
      emit('response.content_part.done', { ...index, part });
    } else {
      emit('response.function_call_arguments.delta', { ...index, delta: '{}' });
      emit('response.function_call_arguments.done', { ...index, arguments: '{}' });
    }
    emit('response.output_item.done', { output_index: 0, item });
    emit('response.completed', { response: { ...response, output: [item], status: 'completed',
      usage: { input_tokens: 10, output_tokens: 10, total_tokens: 20, input_tokens_details: {}, output_tokens_details: {} } } });
    res.end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  profile.url = 'http://127.0.0.1:' + server.address().port + '/v1';
  const { imageInput } = await import(moduleRoot + 'agent-media.mjs');
  const { default: sharp } = await import('sharp');
  const { randomBytes } = await import('node:crypto');
  // An ordinary high-detail JPEG between the SDK default allocation and
  // our actual per-image budget. Its first rows are a known colour.
  const raw = randomBytes(1024 * 1024 * 3);
  raw.fill(Buffer.from([0, 0, 255]), 0, 1024 * 32 * 3);
  const jpeg = await sharp(raw, { raw: { width: 1024, height: 1024, channels: 3 } }).jpeg({ quality: 91 }).toBuffer();
  assert(jpeg.length > 768 * 1024 && jpeg.length < 1024 * 1024);
  const images = [imageInput(jpeg, 1024, 1024, 'test.jpg')];
  const text = await invokeWorker({ profile, key, images, prompt: 'Verify a tool', call: () => nonce,
    tools: [{ name: 'verify_connection', description: 'Get a nonce', inputSchema: { type: 'object', properties: {}, additionalProperties: false } }] });
  assert.equal(text, 'received');
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[0], { path: '/v1/responses', model: profile.model, effort: 'medium', answer: undefined });
  assert.ok(JSON.stringify(requests[1].answer).includes(nonce));
  assert.deepEqual(pixels, [['blue'], ['blue']]);
});

test('Fork pins reviewed instructions, switches to my model and never inherits memory or grants', async t => {
  const f = await fixture(t);
  const second = await f.model('second');
  const path = '/contacts/' + f.agent.id;
  const save = (file, text, expectedRevision = 0) => f.api(path + '/workspace', { path: file, text, expectedRevision });
  await save('SOUL.md', 'First edition');
  await save('skills/trip/SKILL.md', 'Read maps');
  await save('USER.md', 'private');
  await save('MEMORY.md', 'private');
  const snapshot = () => f.api(path + '/fork');
  const preview = await snapshot();
  assert(!JSON.stringify(preview).includes('private'));
  assert(!JSON.stringify(preview).includes('credentialRef'));
  const create = (fields = {}) => f.api(path + '/fork', {
    name: 'Copy', version: preview.version, runtime: second.id, paths: ['SOUL.md'], includeInstructions: false, ...fields,
  });
  await assert.rejects(create({ paths: ['MEMORY.md'] }), { status: 400 });
  await assert.rejects(create({ runtime: 'model_invalid' }), { status: 409 });
  await assert.rejects(create({ binding: f.agent.binding }), { status: 400 });
  await save('SOUL.md', 'Next edition', 1);
  await assert.rejects(create(), { status: 409 });
  const fields = { clientId: randomUUID(), version: (await snapshot()).version, paths: ['SOUL.md', 'skills/trip/SKILL.md'] };
  const before = f.requests();
  const copy = await create(fields);
  assert.notEqual(copy.contactId, f.agent.id);
  assert.equal(f.requests(), before);
  await save('SOUL.md', 'Third edition', 2);
  assert.deepEqual(await create(fields), copy);
  await assert.rejects(create({ ...fields, name: 'Other' }), { status: 409 });
  const contact = await f.api('/contacts/' + copy.contactId);
  assert.deepEqual(contact.binding, binding(second.id));
  assert.equal(contact.forkOrigin.name, f.agent.name);
  assert.equal(contact.projectGrant, undefined);
  assert.deepEqual((await f.api('/contacts/' + copy.contactId + '/workspace')).files.map(file => file.text), ['Next edition', 'Read maps']);
  assert.equal(f.list('thread').some(thread => thread.memberIds?.includes(copy.contactId)), false);
  assert.equal(f.list('contact').filter(c => c.forkOrigin).length, 1);
  const chat = await f.api('/chats', { kind: 'direct', memberIds: [copy.contactId] });
  await f.api('/threads/' + chat.id + '/messages', { text: 'FORK_TEST' });
  const completed = await f.wait(thread => thread.runs[0]?.status === 'completed', chat.id);
  assert.equal(completed.messages.at(-1).text, 'FORK_READY');
});

test('web settings restore the old public Exa preset and cancel only superseded approvals', async t => {
  const f = await fixture(t);
  await f.api('/integrations/connect', { presetId: 'exa' });
  const exa = f.list('connection').find(c => c.presetId === 'exa');
  assert.ok(exa && !exa.builtinWeb);
  await f.send('WEB_TEST');
  const pending = await f.wait(thread => thread.decisions.some(d => d.state === 'pending'));
  const card = pending.decisions[0];
  assert.equal(card.payload.toolName, 'web_search_exa');
  assert.equal(f.list('mcp_access').length, 1);
  await f.api('/web-settings', { version: 0, search: 'auto', fetch: 'off' });
  assert.equal(f.read().decisions[0].state, 'pending');
  await f.api('/web-settings', { version: 1, search: 'off', fetch: 'off' });
  const result = await f.wait(thread => thread.runs[0].status === 'completed');
  assert.equal(result.decisions[0].state, 'cancelled');
  assert.equal(result.messages.at(-1).text, 'no evidence');
  await assert.rejects(f.api('/decisions/' + card.id, { choice: 'approve', version: card.version }));
  assert.equal(f.calls(), 0);
});

test('web settings let an unrelated model search with a dedicated DeepSeek key after restart and approval', async t => {
  const f = await fixture(t);
  const path = '/web-settings';
  const input = { version: 0, search: 'deepseek', fetch: 'off' };
  const secret = randomUUID();
  const original = globalThis.fetch;
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (!String(url).startsWith('https://api.deepseek.com/')) return original(url, options);
    requests.push(url);
    assert.equal(options.headers.Authorization, 'Bearer ' + secret);
    if (url === 'https://api.deepseek.com/v1/models') return Response.json({ data: [{ id: 'model' }] });
    assert.equal(url, 'https://api.deepseek.com/v1/tools/search');
    assert.deepEqual(JSON.parse(options.body), { query: 'fixture query', count: 5, need_content: false });
    return Response.json({ results: [{ title: 'Example', url: 'https://example.com/', snippet: 'fixture evidence', date: null }] });
  });
  assert.deepEqual((await f.api(path)).profiles, []);
  for (const extra of [{}, { sourceId: f.profile.id }, { key: secret, url: 'https://example.com' }]) {
    await assert.rejects(f.api(path, { ...input, ...extra }), { code: 'invalid_web_settings' });
  }
  const settings = await f.api(path, { ...input, key: secret });
  assert.equal(settings.hasKey, true);
  assert.equal(JSON.stringify(settings).includes('credentialRef'), false);
  assert.equal(JSON.stringify([settings, f.list('web_settings')]).includes(secret), false);
  await assert.rejects(f.api(path, input), { code: 'version_conflict' });
  await f.restart();
  assert.deepEqual(await f.api(path), settings);
  await f.send('PIN_SEARCH_TEST');
  const pending = await f.wait(thread => thread.decisions.some(d => d.state === 'pending'));
  const card = pending.decisions[0];
  assert.equal(card.payload.toolName, 'web_search');
  assert.deepEqual(requests, ['https://api.deepseek.com/v1/models']);
  await f.api('/decisions/' + card.id, { version: card.version, choice: 'approve' });
  const result = await f.wait(thread => thread.runs[0].status === 'completed');
  assert.equal(result.messages.at(-1).text, 'verified sources');
  assert.equal(JSON.stringify(result).includes(secret), false);
  assert.equal(requests.length, 2);
  assert.equal(f.calls(), 0);
  const removed = await f.api(path, { ...input, search: 'auto', version: settings.version, removeKey: true });
  assert.equal(removed.hasKey, false);
});

test('Exa fallback needs no setup, waits for exact approvals and feeds both results to the same model turn', async t => {
  const f = await fixture(t);
  await f.send('WEB_TEST');
  for (const [i, toolName] of ['web_search_exa', 'web_fetch_exa'].entries()) {
    const state = await f.wait(thread => thread.decisions.some(d => d.state === 'pending'));
    const decision = state.decisions.find(d => d.state === 'pending');
    assert.equal(decision.payload.toolName, toolName);
    assert.equal(decision.exactOnly, true);
    assert.equal(f.calls(), i);
    const path = '/decisions/' + decision.id;
    await assert.rejects(f.api(path, { choice: 'approve', version: decision.version, grantDuration: 'conversation_exact' }), { code: 'invalid_grant' });
    await f.api(path, { choice: 'approve', version: decision.version });
  }
  const result = await f.wait(thread => thread.runs[0].status === 'completed');
  assert.equal(f.calls(), 2);
  assert.equal(result.messages.at(-1).text, 'Example Domain https://example.com/');
  for (const name of ['web_search', 'web_fetch']) assert.deepEqual(result.runs[0].toolReceipt.calls[name], { count: 1, last: 'returned' });
  assert.equal(f.list('mcp_access').length, 1, 'only the existing Trip grant');
});

test('web rejection returns no evidence and never dispatches', async t => {
  const f = await fixture(t);
  await f.send('WEB_TEST');
  const pending = await f.wait(thread => thread.decisions.some(d => d.state === 'pending'));
  const d = pending.decisions[0];
  await f.api('/decisions/' + d.id, { choice: 'reject', version: d.version });
  const result = await f.wait(thread => thread.runs[0].status === 'completed');
  assert.equal(result.messages.at(-1).text, 'no evidence');
  assert.equal(f.calls(), 0);
});

test('an explicit Exa policy supersedes an in-flight default web request', async t => {
  const f = await fixture(t);
  await f.send('WEB_TEST');
  const pending = await f.wait(thread => thread.decisions.some(d => d.state === 'pending'));
  const d = pending.decisions[0];
  const exa = f.list('connection').find(c => c.presetId === 'exa');
  await f.api('/mcp/access/' + exa.id, { enabled: false, version: 0, contactIds: [], threadIds: [], toolNames: [] });
  await assert.rejects(f.api('/decisions/' + d.id, { choice: 'approve', version: d.version }), { code: 'mcp_access_changed' });
  assert.equal(f.calls(), 0);
  await f.send('/stop');
});

test('native fetch defaults to a direct anonymous read with no Exa initialization and survives restart', async t => {
  const f = await fixture(t);
  let reads = 0;
  t.mock.method(https, 'get', (url, options, done) => {
    assert.equal(url.href, 'https://example.com/');
    assert.equal(options.agent, false);
    assert.equal(typeof options.lookup, 'function');
    assert.deepEqual(Object.keys(options.headers).sort(), ['accept', 'user-agent']);
    reads++;
    done(Object.assign(Readable.from([Buffer.from('<h1>Example Domain</h1>')]), {
      statusCode: 200, headers: { 'content-type': 'text/html' },
    }));
    return new EventEmitter();
  });
  await f.send('LOCAL_PAGE_TEST');
  const pending = await f.wait(thread => thread.decisions.some(d => d.state === 'pending'));
  const d = pending.decisions[0];
  assert.equal(d.operationType, 'web');
  assert.equal(d.endpoint, 'https://example.com/');
  assert.equal(reads, 0);
  await f.restart();
  await f.wait(thread => thread.runs[0].status === 'running');
  await f.api('/decisions/' + d.id, { choice: 'approve', version: d.version });
  const result = await f.wait(thread => thread.runs[0].status === 'completed');
  assert.equal(result.messages.at(-1).text, 'local evidence');
  assert.equal(reads, 1);
  assert.equal(f.calls(), 0);
  assert.equal(f.list('connection').length, 1);
});

for (const stop of ['restart', 'cancel']) test('native fetch interrupted after dispatch allows new messages without replay on ' + stop, async t => {
  const f = await fixture(t);
  const started = Promise.withResolvers();
  let reads = 0;
  t.mock.method(https, 'get', (_url, { signal }) => {
    const pending = new EventEmitter();
    signal.addEventListener('abort', () => pending.emit('error', signal.reason), { once: true });
    reads++;
    started.resolve();
    return pending;
  });
  await f.send('INTERRUPTED_PAGE_TEST');
  const pending = await f.wait(thread => thread.decisions.some(d => d.state === 'pending'));
  const [decision] = pending.decisions;
  await f.api('/decisions/' + decision.id, { choice: 'approve', version: decision.version });
  await started.promise;
  if (stop === 'restart') await f.restart();
  else await f.api('/threads/' + pending.id + '/cancel', { runId: decision.runId });
  const result = await f.wait(thread => thread.runs[0].status === 'completed');
  const child = result.runs.find(run => run.id === decision.runId);
  assert.equal(child.deliveryState, 'unknown');
  assert.ok(!child.requiresReconciliation);
  assert.equal(result.decisions[0].deliveryState, 'unknown');
  assert.equal(f.list('decision_attempt')[0].state, 'unknown');
  await f.send('FOLLOWUP_AFTER_READ');
  await f.wait(thread => thread.messages.at(-1).text === 'chat available');
  assert.equal(reads, 1);
});

test('remember a web tool across URLs and restart, revoke it and recheck before the next read', async t => {
  const f = await fixture(t);
  const urls = [];
  t.mock.method(https, 'get', (url, options, done) => {
    urls.push(url.href);
    done(Object.assign(Readable.from([Buffer.from('Example Domain')]), {
      statusCode: 200, headers: { 'content-type': 'text/plain' },
    }));
    return new EventEmitter();
  });
  await f.send('LOCAL_PAGE_TEST');
  const first = await f.wait(thread => thread.decisions.some(d => d.state === 'pending'));
  const path = '/threads/' + first.id + '/web-permissions';
  assert.equal((await f.api('/bootstrap')).webPermissions, true);
  const initial = await f.api(path);
  assert.equal(initial.mode, 'standard');
  const d = first.decisions[0];
  await f.api('/decisions/' + d.id, { version: 1, choice: 'approve', grantDuration: 'web_always' });
  await f.wait(thread => thread.runs[0].status === 'completed');
  await f.restart();
  await f.send('LOCAL_PAGE_TEST NEXT_PAGE');
  const second = await f.wait(thread => thread.decisions.length === 2 && thread.runs.every(r => r.status === 'completed'));
  assert.equal(second.decisions[1].decision.basis, 'web_always');
  assert.deepEqual(urls, ['https://example.com/', 'https://example.org/new']);
  const policy = await f.api(path);
  assert.equal(policy.rules.length, 1);
  await assert.rejects(f.api(path, { revision: initial.revision, mode: 'auto' }), { code: 'version_conflict' });
  await f.api(path, { revision: policy.revision, revoke: policy.rules[0].id });
  await f.send('LOCAL_PAGE_TEST');
  await f.wait(thread => thread.decisions.some(d => d.state === 'pending'));
  assert.equal(urls.length, 2);
  await f.send('/stop');
});

test('automatic web permission never approves an arbitrary MCP operation', async t => {
  const f = await fixture(t);
  const path = '/threads/' + f.read().id + '/web-permissions';
  const { revision } = await f.api(path);
  await f.api(path, { revision, mode: 'auto' });
  const d = await f.pending();
  await assert.rejects(f.api('/decisions/' + d.id, { version: 1, choice: 'approve', grantDuration: 'web_always' }), { code: 'invalid_grant' });
  assert.equal(f.calls(), 0);
  await f.send('/stop');
});

test('one hour search rule excludes fetch, expires and leaves separate dispatch records', async t => {
  let time = Date.now();
  const f = await fixture(t, () => time);
  await f.send('WEB_TEST');
  const pending = () => f.wait(thread => thread.decisions.some(d => d.state === 'pending'))
    .then(thread => thread.decisions.find(d => d.state === 'pending'));
  const search = await pending();
  await f.api('/decisions/' + search.id, { version: 1, choice: 'approve', grantDuration: 'web_hour' });
  const fetch = await pending();
  assert.equal(fetch.payload.toolName, 'web_fetch_exa');
  await f.api('/decisions/' + fetch.id, { version: 1, choice: 'approve' });
  await f.wait(thread => thread.runs.every(r => r.status === 'completed'));
  time += 3600001;
  await f.send('WEB_TEST');
  assert.equal((await pending()).payload.toolName, 'web_search_exa');
  assert.equal(f.calls(), 2);
  await f.send('/stop');
});

test('DSH schedule draft waits for owner, approved MCP result resumes only that plan', async t => {
  const f = await fixture(t);
  const path = '/contacts/' + f.agent.id;
  await f.send('SCHEDULE_TEST');
  const chat = await f.wait(thread => thread.runs[0].status === 'completed');
  const [draft] = (await f.api(path + '/control')).plans;
  assert.equal(chat.runs[0].scheduleDraftId, draft.planId);
  assert.equal(draft.draft, true);
  assert.equal(draft.nextRunAt, null);
  assert.equal(draft.scheduler.allowTools, false);
  const { planId, version } = draft;
  const plan = await f.api(path + '/control', { planId, version, goal: { ...draft.goal, status: 'active' },
    scheduler: { ...draft.scheduler, enabled: true, allowTools: true } });
  const run = await f.api(path + '/run', { planId, version: plan.version });
  const pending = await f.wait(thread => thread.decisions.some(d => d.state === 'pending'));
  const d = pending.decisions.find(item => item.state === 'pending');
  assert.equal(f.calls(), 0);
  await f.restart();
  await f.wait(thread => thread.runs.find(item => item.id === run.runId).status === 'running');
  await f.api('/decisions/' + d.id, { choice: 'approve', version: d.version });
  const finished = await f.wait(thread => thread.runs.find(item => item.id === run.runId).status === 'completed');
  assert.equal(f.calls(), 1);
  assert.equal(finished.messages.at(-1).text, 'Scheduled check completed');
  assert.equal((await f.api(path + '/control')).plans[0].state, 'completed');
});

test('one-shot DSH plan runs without chat, subagent or external tools by default', async t => {
  const f = await fixture(t);
  const path = '/contacts/' + f.agent.id;
  const defaults = await f.api(path + '/control');
  const plan = await f.api(path + '/control', { version: 0, goal: { text: 'NO_TOOLS_CHECK', status: 'active' },
    scheduler: { ...defaults.scheduler, enabled: true, mode: 'once', at: new Date(Date.now() + 3600000).toISOString() } });
  await f.api(path + '/run', { version: plan.version });
  const finished = await f.wait(thread => thread.runs[0].status === 'completed');
  assert.equal(finished.messages.at(-1).text, 'Checked without tools');
  assert.equal((await f.api(path + '/control')).state, 'completed');
});

test('Pile In Bot runs DSH skills and copies only public template files to an independent Agent', async t => {
  const f = await fixture(t);
  const guide = (await f.api('/contacts')).contacts.find(c => c.systemRole === 'guide');
  const before = await f.api('/bootstrap');
  const guideThread = before.workspace.guide.threadId;
  await f.api('/contacts/' + guide.id, { binding: binding(f.profile.id), version: guide.version,
    instructions: 'PRIVATE_OWNER_INSTRUCTIONS', handle: guide.handle, name: guide.name });
  await f.api('/threads/' + guideThread + '/messages', { text: 'BOT_PUBLIC_SKILL_TEST' });
  await f.wait(thread => thread.messages.some(message => message.text === 'Public skill loaded'), guideThread);
  const other = await f.model('second');
  const input = { template: 'pile-in-bot', clientId: randomUUID(), name: 'My own assistant', handle: 'my-copy',
    binding: binding(other.id), systemRole: 'guide', files: [{ path: 'SOUL.md', text: 'private' }] };
  const copy = await f.api('/contacts', input);
  assert.equal((await f.api('/contacts', input)).id, copy.id);
  assert.equal(copy.systemRole, undefined);
  assert.deepEqual(copy.binding, binding(other.id));
  const files = (await f.api('/contacts/' + copy.id + '/workspace/index')).files;
  assert.equal(files.filter(file => file.path.endsWith('/SKILL.md')).length, 10);
  assert(!files.some(file => file.path === 'SOUL.md'));
  assert.doesNotMatch(JSON.stringify([copy, files]), /PRIVATE_OWNER|BOT_PUBLIC_SKILL_TEST/);
  const chat = await f.api('/chats', { kind: 'direct', memberIds: [copy.id] });
  assert.notEqual(chat.id, guideThread);
  assert.equal(f.read(chat.id).messages.length, 0);
  await f.api('/threads/' + chat.id + '/messages', { text: 'BOT_PUBLIC_SKILL_TEST' });
  await f.wait(thread => thread.messages.some(message => message.text === 'Public skill loaded'), chat.id);
});

test('Bot diagnostics expose only public failure categories for this owner and reviewed docs', async () => {
  const { dshTools } = await import(moduleRoot + 'dsh-tools.mjs');
  const run = { id: 'current', mode: 'codex', contactId: 'bot', contactSnapshot: { modelProfileId: 'profile' } };
  const failed = { id: 'previous', contactId: 'bot', status: 'blocked', failureCode: 'provider_rate', error: 'private response' };
  const thread = { kind: 'direct', memberIds: ['self', 'bot'], runs: [failed, { ...failed, contactId: 'other', failureCode: 'timeout' }, run] };
  const tools = dshTools({ store: { get: () => ({ model: 'fixture', verifiedAt: 'today', key }) },
    chat: { context: () => ({ thread, run }) }, catalog: [] });
  const inspect = () => tools.call({}, 'pile_diagnostics', {});
  assert.deepEqual(await inspect(), { harness: 'dsh', model: 'fixture', verifiedAt: 'today', lastFailure: 'provider_rate' });
  failed.failureCode = 'dsh_provider_error';
  assert.equal((await inspect()).lastFailure, 'dsh_provider_error');
  const docs = await tools.call({}, 'pile_docs', { topic: 'agents' });
  assert.equal(docs.path, 'docs/getting-started.zh-CN.md');
  await assert.rejects(tools.call({}, 'pile_docs', { topic: '../private' }));
  thread.kind = 'group';
  await assert.rejects(inspect(), { code: 'operation_unavailable' });
});

for (const [scenario, outcome, expectedCalls] of [
  ['ALLOW', 'returned', 1], ['DENY', 'denied', 0], ['INVALID', 'failed', 0], ['ERROR', 'failed', 0],
  ['CLICK', 'returned', 0], ['OFF', undefined, 1],
]) {
  test('DSH Auto Review with host checks — ' + scenario, async t => {
    let calls = 0;
    const f = await fixture(t, undefined, {
      dshAutoReviewDefault: scenario !== 'ALLOW',
      localUI: { browser_use: async () => { calls++; return { snapshot: 'example' }; } },
    });
    const path = '/threads/' + f.read().id + '/web-permissions';
    const { autoReview, revision } = await f.api(path);
    assert.equal(autoReview, scenario !== 'ALLOW');
    if (scenario === 'ALLOW' || scenario === 'OFF') {
      await assert.rejects(f.api(path, { revision, autoReview: 'false' }), { status: 400 });
      await assert.rejects(f.api(path, { revision, autoReview: true, mode: 'auto' }), { status: 400 });
      await f.api(path, { revision, autoReview: !autoReview });
      await assert.rejects(f.api(path, { revision, autoReview }), { status: 409 });
      await f.restart();
      assert.equal((await f.api(path)).autoReview, !autoReview);
    }
    await f.send('REVIEW_TEST REVIEW_' + scenario + ' https://example.com/');
    if (scenario === 'CLICK') {
      const card = (await f.wait(thread => thread.decisions.some(d => d.state === 'pending'))).decisions.at(-1);
      assert.equal(card.localUI, true);
      assert.equal(calls, 0);
      await f.api('/decisions/' + card.id, { version: card.version, choice: 'reject' });
    }
    const thread = await f.wait(thread => thread.runs[0].status === 'completed');
    assert.equal(calls, expectedCalls);
    assert(!JSON.stringify(thread).includes('synthetic-provider-detail'));
    assert.equal(thread.decisions.length, scenario === 'CLICK' ? 1 : expectedCalls);
    if (expectedCalls) assert.equal(thread.decisions[0].decision.basis, 'ui_smart');
    assert.deepEqual(thread.runs[0].toolReceipt?.calls.dsh_auto_review, outcome && { count: 1, last: outcome });
  });
}
async function sampleImage(background, format = 'png') {
  const { default: sharp } = await import('sharp');
  return sharp({ create: { width: 32, height: 24, channels: 3, background } }).toFormat(format).toBuffer();
}

async function color(url) {
  const { default: sharp } = await import('sharp');
  const [r, g, b] = await sharp(Buffer.from(url.split(',')[1], 'base64')).removeAlpha().raw().toBuffer();
  return r > b && r > g ? 'red' : 'blue';
}

async function inspectImages({ messages }) {
  const parts = messages.filter(row => row.role === 'user').flatMap(row =>
    Array.isArray(row.content) ? row.content.filter(part => part.type === 'image_url') : []);
  const pixels = await Promise.all(parts.map(part => color(part.image_url.url)));
  return pixels.join(' ') || 'no pixels';
}

async function upload(f, path, name, mime, bytes) {
  const ref = await f.api(path + '/attachments', { clientId: undefined, name, mime, data: bytes.toString('base64') });
  return { mediaId: ref.media.id };
}

test('API Agent receives the pixels on a file-only turn, once and only on that turn', async t => {
  const f = await fixture(t, undefined, { modelReply: inspectImages });
  const path = '/threads/' + f.read().id;
  const source = await sampleImage('red');
  const attachment = await upload(f, path, 'IMG_9865.PNG', 'image/png', source);
  await f.api(path + '/messages', { text: '', attachments: [attachment] });
  const result = await f.wait(thread => thread.runs[0]?.status === 'completed');
  assert.equal(result.messages.at(-1).text, 'red');
  assert(!JSON.stringify(result).includes(source.toString('base64')));
  await f.send('next turn');
  const next = await f.wait(thread => thread.runs.length === 2 && thread.runs.every(run => run.status === 'completed'));
  assert.equal(next.messages.at(-1).text, 'no pixels');
});

test('group image routing follows a mention, a reply and @all without replaying older images', async t => {
  const f = await fixture(t, undefined, { modelReply: async data => JSON.stringify({ action: 'reply', text: await inspectImages(data) }) });
  const second = await f.api('/contacts', { name: 'Two', kind: 'agent', handle: 'second', binding: binding(f.profile.id) });
  const group = await f.api('/chats', { kind: 'group', title: 'Images', memberIds: [f.agent.id, second.id] });
  const path = '/threads/' + group.id;
  const image = async (background, format = 'png') => upload(f, path, '同名.' + format, 'image/' + format, await sampleImage(background, format));
  async function send(message, count) {
    await f.api(path + '/messages', message);
    const result = await f.wait(thread => thread.runs.length >= count && thread.runs.every(run => run.status === 'completed'), group.id);
    assert.equal(result.runs.length, count);
    return result.messages.filter(row => row.role === 'assistant');
  }
  const [reply] = await send({ text: '@second 看这个', attachments: [await image('red')] }, 1);
  assert.equal(reply.contactId, second.id);
  assert.equal(reply.text, 'red');
  const [, follow] = await send({ text: '', replyTo: reply.id, attachments: [await image('blue', 'jpeg')] }, 2);
  assert.equal(follow.contactId, second.id);
  assert.equal(follow.text, 'blue');
  const all = await send({ text: '@all 看两张', attachments: [await image('blue', 'webp'), await image('red', 'gif'), { name: '注.txt', text: '说明' }] }, 4);
  assert.deepEqual(all.slice(2).map(row => row.contactId).sort(), [second.id, f.agent.id].sort());
  assert.deepEqual(all.slice(2).map(row => row.text), ['blue red', 'blue red']);
  const version = (await f.api('/chats/' + group.id, {
    version: f.read(group.id).version, responsePolicies: { [f.agent.id]: 'mention', [second.id]: 'manual' },
  })).version;
  assert(version);
  const manual = await send({ text: '@all 看这张', attachments: [await image('red')] }, 5);
  assert.equal(manual.at(-1).contactId, f.agent.id);
  assert.equal(manual.at(-1).text, 'red');
});

test('a corrupt image or unknown attachment never masquerades as visual input', async t => {
  const { prepareAgentMedia, acceptsOwnerMedia } = await import(moduleRoot + 'agent-media.mjs');
  const files = ['image/png', 'application/zip', 'video/mp4', 'application/pdf'].map(mime => ({
    media: { mime, kind: 'file' }, name: 'Not an image', bytes: Buffer.from('not image data'),
  }));
  const media = await prepareAgentMedia(files, { provider: 'openai' }, '', new AbortController().signal);
  assert.deepEqual(media.images, []);
  assert.equal(media.context.match(/"content":"unavailable"/g)?.length, files.length);
  assert(!media.context.includes('not image data'));
  const message = { id: 'm', contactId: 'self', recipientIds: ['a'] };
  const run = { messageId: 'm', contactId: 'a' };
  assert(acceptsOwnerMedia({}, run, message));
  for (const scope of [{ sharedGroup: true }, { groupTask: { shareAttachments: false } }, { contactId: 'b' },
    { messageId: 'older' }, { workspaceTrigger: true }, { agentSchedule: true }, { collaboration: true }]) {
    assert(!acceptsOwnerMedia({}, { ...run, ...scope }, message));
  }
  assert(!acceptsOwnerMedia({}, run, { ...message, contactId: 'peer' }));
  assert(!acceptsOwnerMedia({ sharedAgent: true }, run, message));
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(prepareAgentMedia(files, {}, '', controller.signal), { name: 'AbortError' });
});

test('large high-entropy screenshot fits the request budget and retains its aspect ratio', async () => {
  const { prepareAgentMedia } = await import(moduleRoot + 'agent-media.mjs');
  const { default: sharp } = await import('sharp');
  const { randomBytes } = await import('node:crypto');
  const bytes = await sharp(randomBytes(2200 * 1650 * 3), { raw: { width: 2200, height: 1650, channels: 3 } }).png().toBuffer();
  const { images: [input] } = await prepareAgentMedia([{ name: 'IMG.png', bytes, media: { mime: 'image/png' } }], {}, '', new AbortController().signal);
  assert(input.ref.bytes < 1024 * 1024);
  const meta = await sharp(Buffer.from(input.data, 'base64')).metadata();
  assert.equal(meta.width, input.ref.width);
  assert.equal(meta.height, input.ref.height);
  assert(Math.abs(meta.width / meta.height - 4 / 3) < 0.01);
});

// A generated four-page PDF with a different colour on page two. No external
// fonts or test document needed to check the bounded, ordered page projection.
function samplePDF() {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R 4 0 R 5 0 R 6 0 R] /Count 4 >>'];
  for (const stream of [7, 8, 7, 7]) {
    objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 64 32] /Resources << >> /Contents ' + stream + ' 0 R >>');
  }
  for (const rgb of ['1 0 0', '0 0 1']) {
    const data = rgb + ' rg 0 0 64 32 re f\n';
    objects.push('<< /Length ' + data.length + ' >>\nstream\n' + data + 'endstream');
  }
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((value, i) => {
    const offset = String(pdf.length).padStart(10, '0');
    pdf += (i + 1) + ' 0 obj\n' + value + '\nendobj\n';
    return offset + ' 00000 n \n';
  });
  return Buffer.from(pdf + 'xref\n0 9\n0000000000 65535 f \n' + offsets.join('') +
    'trailer\n<< /Size 9 /Root 1 0 R >>\nstartxref\n' + pdf.length + '\n%%EOF\n');
}

test('Mac reads only the first three PDF pages and marks partial coverage', {
  skip: process.platform !== 'darwin' || process.env.DSH_TEST_DESKTOP !== '1',
}, async t => {
  let marked = false;
  const f = await fixture(t, undefined, { modelReply: async data => {
    marked = JSON.stringify(data.messages).includes('pages\\":4');
    return inspectImages(data);
  } });
  const path = '/threads/' + f.read().id;
  const pdf = await upload(f, path, '扫描.pdf', 'application/pdf', samplePDF());
  await f.api(path + '/messages', { text: '看一下 PDF', attachments: [pdf] });
  const thread = await f.wait(thread => thread.runs[0]?.status === 'completed');
  assert.equal(thread.messages.at(-1).text, 'red blue red');
  assert(marked);
});

test('mentions and quotations do not change the group voice language', async () => {
  const { speechLanguage } = await import(moduleRoot + 'agent-media.mjs');
  assert.equal(speechLanguage('@all', 'zh-Hans'), 'zh_CN');
  assert.equal(speechLanguage('> English quote\n\n@second', 'zh-Hans'), 'zh_CN');
  assert.equal(speechLanguage('@second please transcribe', 'zh-Hans'), 'en_US');
  assert.equal(speechLanguage('> 中文引用\n\n@all', 'en'), 'en_US');
  assert.equal(speechLanguage('@second 请听一听', 'en'), 'zh_CN');
});
