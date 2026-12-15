import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtemp, rm } from 'node:fs/promises';
import { createPersonalServer } from './index.mjs';
import { profileInput } from './dsh.mjs';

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

// Real DSH and pi-ai, with a deterministic local streaming provider and MCP peer.
async function fixture(t) {
  const dataDir = await mkdtemp(join(tmpdir(), 'pile-native-test-'));
  let app, calls = 0, requests = 0, error;
  const events = new EventEmitter();
  const childGate = Promise.withResolvers();
  const remote = createServer(async (req, res) => {
    try {
      let raw = ''; for await (const chunk of req) raw += chunk;
      const data = JSON.parse(raw);
      if (req.url === '/mcp') {
        if (data.method === 'notifications/initialized') return res.writeHead(202).end();
        let result;
        if (data.method === 'initialize') result = { protocolVersion: '2025-11-25', capabilities: { tools: {} } };
        else if (data.method === 'tools/list') result = { tools: [trip] };
        else if (data.method === 'tools/call') {
          calls++;
          result = { content: [{ type: 'text', text: 'TRIP_OK' }] };
        } else throw Error('unexpected rpc');
        res.setHeader('content-type', 'application/json');
        return res.end(JSON.stringify({ jsonrpc: '2.0', id: data.id, result }));
      }
      assert.equal(req.url, '/v1/chat/completions');
      assert.equal(req.headers.authorization, 'Bearer ' + key);
      assert(!raw.includes(key));
      requests++;
      const { messages, tools } = data;
      const names = tools.map(tool => tool.function.name);
      const last = messages.at(-1);
      const id = 'call_' + requests;
      const call = (name, args) => {
        assert(names.includes(name), 'missing tool ' + name);
        return { tool_calls: [{ index: 0, id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] };
      };
      let delta;
      if (names.includes('verify_connection')) {
        delta = last.role !== 'tool' ? call('verify_connection', {}) : { content: data.model === 'broken' ? 'wrong' : last.content };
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
    app = await createPersonalServer({ dataDir, port: 0, maxConcurrentRuns: 1,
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
      method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify({ ...body, clientId: randomUUID() }),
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
  const read = () => app.store.require('thread', chat.id);
  const wait = predicate => new Promise((resolve, reject) => {
    const check = () => {
      const thread = read();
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
  return { api, model, agent, profile, read, wait, send, pending, restart: async () => { await app.close(); await start(); },
    calls: () => calls, requests: () => requests };
}

test('native tool challenge rejects a wrong reply and exposes no key. Stop cancels the exact child and protects a busy binding', async t => {
  const f = await fixture(t);
  await assert.rejects(f.model('broken'), { status: 422 });
  assert.equal((await f.api('/model-profiles')).profiles.length, 1);
  await assert.rejects(f.api('/model-profiles/' + f.profile.id, {}, 'DELETE'), { status: 409 });
  const second = await f.model('second');
  const switchModel = () => f.api('/contacts/' + f.agent.id, { version: f.agent.version, binding: binding(second.id) });
  const decision = await f.pending();
  assert.equal(f.read().runs[0].dshWaitingFor, decision.runId);
  await assert.rejects(switchModel(), { status: 409 });
  const before = f.requests();
  await f.send('/stop');
  const stopped = await f.wait(thread => thread.runs.every(run => run.status === 'cancelled'));
  assert.equal(stopped.runs.length, 2);
  assert.equal(stopped.decisions[0].state, 'cancelled');
  assert.equal(f.calls(), 0);
  assert.equal(f.requests(), before);
  assert.equal((await switchModel()).binding.modelProfileId, second.id);
});

test('one execution slot, one approval across restart, one real MCP result returned to the model', async t => {
  const f = await fixture(t);
  const d = await f.pending();
  await f.restart();
  await f.wait(thread => thread.runs[0].status === 'running');
  assert.equal(f.calls(), 0);
  await f.api('/decisions/' + d.id, { choice: 'approve', version: d.version });
  const result = await f.wait(thread => thread.runs[0].status === 'completed');
  assert.equal(f.calls(), 1);
  assert.equal(result.runs.length, 2);
  assert.equal(result.messages.at(-1).text, 'confirmed trip');
});

test('a delegated result can wake the idle root before the worker is disposed', async t => {
  const f = await fixture(t);
  await f.send('DELEGATION_TEST');
  const result = await f.wait(thread => thread.runs[0].status === 'completed');
  assert.equal(result.messages.at(-1).text, 'delegation completed');
});
