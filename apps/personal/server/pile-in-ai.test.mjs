import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { requestPileInAi } from './pile-in-ai.mjs';
import { WebAgentService } from './web-agents.mjs';

test('official AI is scoped, answers two turns, reserves budget, and retains history through rotation', async t => {
  const requests = [];
  const upstream = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    requests.push({ path: request.url, payload: JSON.parse(Buffer.concat(chunks)) });
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify({ choices: [{ message: { content: 'Actual provider answer' } }],
      usage: { prompt_tokens: 100, completion_tokens: 8 } }));
  });
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  t.after(() => new Promise(resolve => upstream.close(resolve)));
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE people(code TEXT PRIMARY KEY);
    INSERT INTO people VALUES ('owner'),('other'),('excluded');
    CREATE TABLE friend_accounts(code TEXT PRIMARY KEY,email_key TEXT);
    INSERT INTO friend_accounts VALUES ('owner','owner@example.test'),('other','other@example.test'),
      ('excluded','excluded@example.test');`);
  const accounts = {
    mac: (...parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex'),
    emailKey: email => email.toLowerCase(),
  };
  const hosted = { id: 'pile-in-ai', name: 'Pile In AI',
    url: 'http://127.0.0.1:' + upstream.address().port + '/chat/completions',
    token: 'fixture-token', emails: ['owner@example.test', 'other@example.test'],
    deepseek: { model: 'deepseek-flash', providerLabel: 'DeepSeek', dailyTurns: 2, dailyBudgetMicros: 50_000,
      monthlyBudgetMicros: 100_000, inputMicrosPerMillion: 300_000, outputMicrosPerMillion: 1_200_000 } };
  let service = new WebAgentService({ db }, accounts, [hosted], Date.now);
  t.after(async () => { await service.close(); db.close(); });
  const list = owner => service.act(owner, { action: 'list' }).agents;
  const act = (owner, action, params = {}) => service.act(owner, { action, agentId: 'pile-in-ai', ...params });
  assert.deepEqual(list('excluded'), []);
  assert.equal(list('owner')[0].builtIn, true);
  const version = list('owner')[0].hosted.version;
  assert.equal(list('owner')[0].hosted.firstVisit, true);
  const claim = randomUUID();
  assert.equal(act('owner', 'welcome-claim', { clientId: claim }).claimed, true);
  assert.equal(act('owner', 'welcome-claim', { clientId: randomUUID() }).claimed, false);
  act('owner', 'welcome-seen', { clientId: claim });
  assert.equal(list('owner')[0].hosted.firstVisit, undefined);

  const send = (owner, text, clientId = randomUUID(), processorVersion = version, fields = {}) =>
    act(owner, 'send', { clientId, text, processorVersion, ...fields });
  assert.throws(() => send('owner', 'wrong processor', randomUUID(), 'stale'), { code: 'pile_in_ai_processor_changed' });
  assert.throws(() => send('owner', 'attachment', randomUUID(), version, { files: [{ name: 'a.txt', text: 'a' }] }));
  assert.throws(() => send('excluded', 'no access'), { code: 'web_agent_unavailable' });
  const first = randomUUID();
  const firstReceipt = send('owner', 'Remember blue-forest-927', first);
  assert.deepEqual(send('owner', 'Remember blue-forest-927', first), firstReceipt);
  async function completed(owner, id) {
    for (let n = 0; n < 100; n++) {
      const turn = act(owner, 'chat').turns.find(item => item.id === id);
      if (turn?.status === 'completed') return turn;
      if (turn && !['queued', 'running'].includes(turn.status)) assert.fail(turn.error);
      await delay(20);
    }
    assert.fail('Provider did not finish');
  }
  assert.equal((await completed('owner', firstReceipt.jobId)).reply, 'Actual provider answer');
  const second = send('owner', 'What was the phrase?');
  await completed('owner', second.jobId);
  assert.deepEqual(requests[1].payload.messages.slice(-3), [
    { role: 'user', content: 'Remember blue-forest-927' },
    { role: 'assistant', content: 'Actual provider answer' },
    { role: 'user', content: 'What was the phrase?' },
  ]);
  assert.equal(requests[0].path, '/chat/completions');
  assert.equal(requests[0].payload.thinking.type, 'disabled');
  assert.equal(list('owner')[0].hosted.remaining, 0);
  assert.throws(() => send('owner', 'over quota'), { code: 'pile_in_ai_quota' });
  const other = send('other', 'A separate session');
  await completed('other', other.jobId);
  assert.equal(requests[2].payload.messages.length, 2);
  assert.notEqual(requests[0].payload.user_id, requests[2].payload.user_id);
  assert.deepEqual(act('owner', 'chat').turns.map(turn => turn.id), [firstReceipt.jobId, second.jobId]);

  await service.close();
  const changed = { ...hosted, token: 'rotated-fixture-token', deepseek: { ...hosted.deepseek, providerLabel: 'New processor', dailyTurns: 4 } };
  service = new WebAgentService({ db }, accounts, [changed], Date.now);
  const updated = list('owner')[0].hosted;
  assert.notEqual(updated.version, version);
  assert.equal(updated.remaining, 2);
  assert.equal(act('owner', 'chat').turns.length, 2);
  assert.deepEqual(send('owner', 'Remember blue-forest-927', first), firstReceipt);
  db.prepare("UPDATE web_agent_turns SET status='failed' WHERE id=?").run(other.jobId);
  for (const processorVersion of [undefined, version]) {
    assert.throws(() => act('other', 'retry', { jobId: other.jobId, processorVersion }), { code: 'pile_in_ai_processor_changed' });
  }
  assert.equal(act('other', 'chat').turns.length, 1);
  const afterChange = send('owner', 'Try the new processor', randomUUID(), updated.version);
  await completed('owner', afterChange.jobId);
  assert.equal(requests[3].payload.messages.length, 2);
  const retry = { jobId: other.jobId, processorVersion: updated.version };
  const receipt = act('other', 'retry', retry);
  assert.deepEqual(act('other', 'retry', retry), { ...receipt, reused: true });
  await completed('other', receipt.jobId);

  await service.close();
  service = new WebAgentService({ db }, accounts, [{ ...changed, deepseek: { ...changed.deepseek, paused: true } }], Date.now);
  assert.equal(list('owner')[0].hosted.state, 'paused');
  assert.equal(act('owner', 'chat').turns.length, 3);
  assert.throws(() => send('owner', 'paused', randomUUID(), updated.version), { code: 'pile_in_ai_unavailable' });
  assert.equal(act('owner', 'chat').turns.length, 3, 'paused requests create no paid turn');
  assert.deepEqual(send('owner', 'Remember blue-forest-927', first), firstReceipt);
});

test('an existing custom A2A Agent keeps its name, routing and conversation', async t => {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE people(code TEXT PRIMARY KEY);
    INSERT INTO people VALUES ('owner');
    CREATE TABLE friend_accounts(code TEXT PRIMARY KEY,email_key TEXT);
    INSERT INTO friend_accounts VALUES ('owner','owner@example.test');`);
  const accounts = { mac: (...parts) => JSON.stringify(parts), emailKey: email => email };
  const legacy = { id: 'pile-in-ai', name: 'My Agent', url: 'https://example.test/a2a', emails: ['owner@example.test'] };
  const service = new WebAgentService({ db }, accounts, [legacy], Date.now);
  t.after(async () => { await service.close(); db.close(); });
  assert.deepEqual(service.act('owner', { action: 'list' }).agents, [{ id: 'pile-in-ai', name: 'My Agent' }]);
  db.prepare(`INSERT INTO web_agent_turns(id,owner,agent,binding,client_id,question,status,created,deadline,retry_at)
    VALUES (?,'owner','pile-in-ai','legacy',?,'Existing question','completed',0,0,0)`).run(randomUUID(), randomUUID());
  assert.throws(() => new WebAgentService({ db }, accounts, [{ ...legacy, token: 'fixture-token',
    url: 'https://example.test/chat/completions', deepseek: { model: 'test', providerLabel: 'DeepSeek',
      dailyTurns: 5, dailyBudgetMicros: 5000, monthlyBudgetMicros: 10000,
      inputMicrosPerMillion: 300_000, outputMicrosPerMillion: 1_200_000 } }], Date.now), /identity conflicts/);
  assert.equal(service.act('owner', { action: 'chat', agentId: 'pile-in-ai' }).turns[0].text, 'Existing question');
});

test('a long official answer is cut and says so', async t => {
  const upstream = createServer(async (request, response) => {
    for await (const chunk of request) { /* drain the request */ }
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify({ choices: [{ message: { content: '长'.repeat(20_000) } }],
      usage: { prompt_tokens: 10, completion_tokens: 10 } }));
  });
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  t.after(() => new Promise(resolve => upstream.close(resolve)));
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE people(code TEXT PRIMARY KEY);
    INSERT INTO people VALUES ('owner');
    CREATE TABLE friend_accounts(code TEXT PRIMARY KEY,email_key TEXT);
    INSERT INTO friend_accounts VALUES ('owner','owner@example.test');`);
  const accounts = {
    mac: (...parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex'),
    emailKey: email => email.toLowerCase(),
  };
  const hosted = { id: 'pile-in-ai', name: 'Pile In AI',
    url: 'http://127.0.0.1:' + upstream.address().port + '/chat/completions',
    token: 'fixture-token', emails: ['owner@example.test'],
    deepseek: { model: 'deepseek-flash', providerLabel: 'DeepSeek', dailyTurns: 5, dailyBudgetMicros: 500_000,
      monthlyBudgetMicros: 1_000_000, inputMicrosPerMillion: 300_000, outputMicrosPerMillion: 1_200_000 } };
  const service = new WebAgentService({ db }, accounts, [hosted], Date.now);
  t.after(async () => { await service.close(); db.close(); });
  const version = service.act('owner', { action: 'list' }).agents[0].hosted.version;
  const receipt = service.act('owner', { action: 'send', agentId: 'pile-in-ai', clientId: randomUUID(),
    text: '给我一段很长的回答', processorVersion: version });
  let turn;
  for (let n = 0; n < 100; n++) {
    turn = service.act('owner', { action: 'chat', agentId: 'pile-in-ai' }).turns.find(item => item.id === receipt.jobId);
    if (turn?.status === 'completed') break;
    if (turn && !['queued', 'running'].includes(turn.status)) assert.fail(turn.error);
    await delay(20);
  }
  assert.equal(turn.status, 'completed');
  assert.equal(turn.reply.length, 12_000);
  assert.equal(turn.truncated, true);
  const exported = service.act('owner', { action: 'export', agentId: 'pile-in-ai' }).turns.find(item => item.id === receipt.jobId);
  assert.equal(exported.truncated, true);
});

test('hosted failures distinguish billing, authentication and access without exposing provider details', async t => {
  const upstream = createServer((req, res) => {
    res.writeHead(Number(req.url.slice(1)));
    res.end('private provider details');
  });
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  t.after(() => new Promise(resolve => upstream.close(resolve)));
  for (const [code, category] of [[402, '余额不足'], [401, '认证失败'], [403, '权限']]) {
    const config = { url: 'http://127.0.0.1:' + upstream.address().port + '/' + code, model: 'fixture', token: 'test-token' };
    const result = await requestPileInAi(config, [{ role: 'user', content: 'hello' }], 'owner', new AbortController().signal);
    assert.equal(result.status, 'failed');
    assert.equal(result.pause, 'paused');
    assert.equal(result.uncharged, true);
    assert.ok(result.error.includes(category) && result.error.includes(String(code)));
    assert.doesNotMatch(result.error, /private|test-token/);
  }
});
