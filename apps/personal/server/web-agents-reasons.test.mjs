import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { openFriendsService } from './friends-service.mjs';

test('an Agent turn says why it cannot be sent, why it failed, and can be retried', async t => {
  const root = await mkdtemp(join(tmpdir(), 'agentroom-agent-reasons-'));
  await writeFile(join(root, 'web.html'), 'AgentRoom Web');
  await writeFile(join(root, 'friends.html'), 'Friends');
  let hangSends = 0;
  const dispatches = {};
  const upstream = createServer(async (req, res) => {
    const mode = new URL(req.url, 'http://127.0.0.1').pathname.replace(/^\//, '');
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const envelope = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    if (envelope.method === 'message/send') dispatches[mode] = (dispatches[mode] ?? 0) + 1;
    if (mode === 'http500') { res.writeHead(500, { 'content-type': 'application/json' }); res.end('{"error":"boom"}'); return; }
    if (mode === 'slow') await delay(3000);
    const reply = payload => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ jsonrpc: '2.0', id: envelope.id, result: payload })); };
    const message = text => ({ kind: 'message', messageId: 'm-' + randomUUID(), role: 'agent', parts: [{ kind: 'text', text }] });
    const task = (state, text, id = 't-' + randomUUID()) => ({ kind: 'task', id, status: { state, message: message(text) } });
    if (mode === 'huge') return reply(message('长'.repeat(20_000)));
    // A partial that exactly fills the limit is not a cut reply, and every later poll fails.
    if (mode === 'fullfail') {
      if (envelope.method === 'message/send') return reply(task('working', '长'.repeat(12_000), 't-fullfail'));
      res.writeHead(500, { 'content-type': 'application/json' }); res.end('{"error":"boom"}'); return;
    }
    if (mode === 'hang') {
      if (envelope.method === 'message/send' && ++hangSends === 1) return reply(task('failed', '第一次失败', 't-hang'));
      return reply(task('working', '处理中', 't-hang'));
    }
    // The first dispatch fails and every later one stays working, so a retry can be repeated while it is in flight.
    if (mode === 'retryhang') {
      if (envelope.method === 'message/send' && dispatches[mode] === 1) return reply(task('failed', '第一次失败', 't-retryhang'));
      return reply(task('working', '处理中', 't-retryhang'));
    }
    if (['failed', 'rejected', 'auth-required', 'input-required'].includes(mode)) return reply(task(mode, 'remote says ' + mode));
    return reply(message('好的。'));
  });
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  t.after(() => new Promise(resolve => upstream.close(resolve)));

  let pin;
  const service = await openFriendsService({
    dataDir: join(root, 'data'), staticDir: root,
    sendCode: async (_email, code) => { pin = code; },
    webAgents: ['ok', 'slow', 'huge', 'fullfail', 'http500', 'hang', 'retryhang', 'failed', 'rejected', 'auth-required', 'input-required'].map(mode => ({
      id: mode, name: mode, url: 'http://127.0.0.1:' + upstream.address().port + '/' + mode, emails: ['owner@example.test'],
    })),
  });
  t.after(() => service.close());
  t.after(() => rm(root, { recursive: true, force: true }));

  const post = async (path, payload, cookie) => {
    const res = await fetch(service.origin + path, { method: 'POST',
      headers: { Origin: service.origin, 'Content-Type': 'application/json', ...(cookie && { Cookie: cookie }) },
      body: JSON.stringify(payload) });
    return { status: res.status, body: await res.json(), cookies: res.headers.getSetCookie().map(value => value.split(';')[0]).join('; ') };
  };
  const start = await post('/api/friends', { action: 'auth-start', email: 'owner@example.test' });
  const auth = await post('/api/friends', { action: 'auth-verify', challengeId: start.body.challengeId, code: pin }, start.cookies);
  assert.equal(auth.status, 200);
  const owner = { cookie: auth.cookies, actorCode: auth.body.profile.code };
  const agent = fields => post('/api/web-agents', { ...fields, actorCode: owner.actorCode }, owner.cookie);
  const settle = async (agentId, jobId) => {
    for (let tries = 0; tries < 60; tries++) {
      const chat = await agent({ action: 'chat', agentId });
      const turn = chat.body.turns.find(item => item.id === jobId);
      if (turn && turn.status !== 'queued' && turn.status !== 'running') return turn;
      await delay(100);
    }
    throw new Error('the turn never settled: ' + agentId);
  };

  // A second message while the first still runs says the real reason instead of a state conflict.
  const first = await agent({ action: 'send', agentId: 'slow', clientId: randomUUID(), text: '第一条' });
  assert.equal(first.status, 200);
  const second = await agent({ action: 'send', agentId: 'slow', clientId: randomUUID(), text: '第二条' });
  assert.equal(second.status, 409);
  assert.equal(second.body.error.code, 'web_agent_busy');
  assert.match(second.body.error.message, /上一条消息还在处理中/);
  const cleared = await agent({ action: 'clear-history', agentId: 'slow' });
  assert.equal(cleared.status, 409);
  assert.equal(cleared.body.error.code, 'web_agent_busy');
  assert.equal((await settle('slow', first.body.jobId)).status, 'completed');

  // Each remote outcome keeps its own reason.
  const reasons = {};
  for (const mode of ['failed', 'rejected', 'auth-required', 'input-required']) {
    const sent = await agent({ action: 'send', agentId: mode, clientId: randomUUID(), text: '为什么失败' });
    assert.equal(sent.status, 200, mode);
    const turn = await settle(mode, sent.body.jobId);
    assert.equal(turn.status, 'failed', mode);
    reasons[mode] = turn.error;
  }
  assert.deepEqual(reasons, {
    failed: '远程任务没有完成，可以重试。',
    rejected: 'Agent 拒绝了这条消息。',
    'auth-required': 'Agent 需要先在远程服务完成授权。',
    'input-required': 'Agent 需要补充信息才能继续。',
  }, 'each remote state keeps its own reason');

  // A remote that answers with an error keeps the transport's own reason.
  const broken = await agent({ action: 'send', agentId: 'http500', clientId: randomUUID(), text: '会 500' });
  const brokenTurn = await settle('http500', broken.body.jobId);
  assert.equal(brokenTurn.status, 'unknown');
  assert.match(brokenTurn.error, /HTTP 500/);

  // A cut reply says so.
  const huge = await agent({ action: 'send', agentId: 'huge', clientId: randomUUID(), text: '很长' });
  const hugeTurn = await settle('huge', huge.body.jobId);
  assert.equal(hugeTurn.reply.length, 12_000);
  assert.equal(hugeTurn.truncated, true);

  // A partial that exactly fills the limit is not a cut reply, so a poll that fails keeps that answer.
  const full = await agent({ action: 'send', agentId: 'fullfail', clientId: randomUUID(), text: '刚好满' });
  assert.equal(full.status, 200);
  let fullTurn;
  for (let tries = 0; tries < 60 && !fullTurn?.error; tries++) {
    fullTurn = (await agent({ action: 'chat', agentId: 'fullfail' })).body.turns.find(item => item.id === full.body.jobId);
    if (!fullTurn?.error) await delay(100);
  }
  assert.ok(fullTurn?.error, 'the failed poll states its reason');
  assert.equal(fullTurn.partial.length, 12_000);
  assert.equal(fullTurn.truncated, undefined);

  // A failed turn can run again as a new turn; anything else cannot.
  const retryable = await agent({ action: 'send', agentId: 'failed', clientId: randomUUID(), text: '重试我' });
  const failedTurn = await settle('failed', retryable.body.jobId);
  assert.equal(failedTurn.status, 'failed');
  const retried = await agent({ action: 'retry', agentId: 'failed', jobId: failedTurn.id });
  assert.equal(retried.status, 200);
  assert.ok(retried.body.jobId && retried.body.jobId !== failedTurn.id);
  assert.equal(retried.body.reused, undefined);
  await settle('failed', retried.body.jobId);
  // A second click on the same failed turn returns the turn the first retry already created.
  const retriedAgain = await agent({ action: 'retry', agentId: 'failed', jobId: failedTurn.id });
  assert.equal(retriedAgain.status, 200);
  assert.equal(retriedAgain.body.jobId, retried.body.jobId);
  assert.equal(retriedAgain.body.reused, true);
  const afterRetry = await agent({ action: 'chat', agentId: 'failed' });
  assert.equal(afterRetry.body.turns.filter(turn => turn.text === '重试我').length, 2, 'a repeated retry dispatched the remote task again');

  // A retry that is still in flight is not dispatched again; the repeated click says it reused that turn.
  const hangingSource = await agent({ action: 'send', agentId: 'retryhang', clientId: randomUUID(), text: '先失败再挂着' });
  const hangingSourceTurn = await settle('retryhang', hangingSource.body.jobId);
  assert.equal(hangingSourceTurn.status, 'failed');
  const inFlight = await agent({ action: 'retry', agentId: 'retryhang', jobId: hangingSourceTurn.id });
  assert.equal(inFlight.status, 200);
  assert.equal(inFlight.body.reused, undefined);
  const repeated = await agent({ action: 'retry', agentId: 'retryhang', jobId: hangingSourceTurn.id });
  assert.equal(repeated.status, 200);
  assert.equal(repeated.body.jobId, inFlight.body.jobId);
  assert.equal(repeated.body.reused, true);
  assert.equal(dispatches.retryhang, 2, 'a repeated retry dispatched the remote task again');

  // A retry while another turn of the same Agent is still running says why it cannot start.
  const firstHang = await agent({ action: 'send', agentId: 'hang', clientId: randomUUID(), text: '先失败' });
  const firstHangTurn = await settle('hang', firstHang.body.jobId);
  assert.equal(firstHangTurn.status, 'failed');
  const hanging = await agent({ action: 'send', agentId: 'hang', clientId: randomUUID(), text: '挂着' });
  assert.equal(hanging.status, 200);
  const retryWhileBusy = await agent({ action: 'retry', agentId: 'hang', jobId: firstHangTurn.id });
  assert.equal(retryWhileBusy.status, 409);
  assert.equal(retryWhileBusy.body.error.code, 'web_agent_busy');
  const unknownRetry = await agent({ action: 'retry', agentId: 'http500', jobId: brokenTurn.id });
  assert.equal(unknownRetry.status, 409);
  assert.equal(unknownRetry.body.error.code, 'web_agent_conflict');
  const completed = await agent({ action: 'send', agentId: 'ok', clientId: randomUUID(), text: '完成了' });
  const completedTurn = await settle('ok', completed.body.jobId);
  const completedRetry = await agent({ action: 'retry', agentId: 'ok', jobId: completedTurn.id });
  assert.equal(completedRetry.status, 409);
  assert.equal(completedRetry.body.error.code, 'web_agent_conflict');

  // A refused attachment names the file and the limit it broke.
  const refused = async files => agent({ action: 'send', agentId: 'ok', clientId: randomUUID(), text: '带附件', files });
  const extension = await refused([{ name: 'notes.exe', text: 'x' }]);
  assert.equal(extension.status, 400);
  assert.equal(extension.body.error.code, 'web_agent_file');
  assert.match(extension.body.error.message, /notes\.exe 不是受支持的文本文件/);
  assert.match((await refused([{ name: 'empty.txt', text: '' }])).body.error.message, /empty\.txt 是空文件/);
  assert.match((await refused([{ name: 'hidden.txt', text: 'a\u0000b' }])).body.error.message, /hidden\.txt.*控制字符/);
  assert.match((await refused([{ name: 'name/part.txt', text: 'text' }])).body.error.message, /文件名/);
  assert.match((await refused([{ name: 'big.txt', text: 'x'.repeat(9000) }])).body.error.message, /big\.txt 超过单个文件 8 KB/);
  assert.match((await refused(Array.from({ length: 4 }, (_, index) => ({ name: `a${index}.txt`, text: 'x' })))).body.error.message, /最多添加 3 个文件/);
  const aggregate = await refused([0, 1, 2].map(index => ({ name: `part${index}.txt`, text: 'x'.repeat(7000) })));
  assert.equal(aggregate.status, 400);
  assert.equal(aggregate.body.error.code, 'web_agent_file');
  assert.match(aggregate.body.error.message, /附件合计超过 16 KB/);
  assert.equal((await refused([{ name: 'fine.txt', text: 'x' }])).status, 200);
});
