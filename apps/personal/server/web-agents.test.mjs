import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { openFriendsService } from './friends-service.mjs';
import { WebAgentService } from './web-agents.mjs';

test('a hosted Agent batch read preserves a result that completed after the list snapshot', async t => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE people (code TEXT PRIMARY KEY);');
  db.prepare('INSERT INTO people VALUES (?), (?)').run('owner', 'other');
  const service = new WebAgentService({ db }, { mac() {} }, [], Date.now);
  t.after(async () => { await service.close(); db.close(); });
  const enqueue = db.prepare(`INSERT INTO web_agent_turns
    (id,owner,agent,binding,client_id,question,status,created,deadline,retry_at)
    VALUES (?,?, 'agent','binding',?,'Question',?,0,0,0)`);
  const finish = db.prepare("UPDATE web_agent_turns SET status='completed',reply='Result' WHERE id=?");
  const earlierJob = randomUUID(), earlierResult = randomUUID(), otherJob = randomUUID();
  enqueue.run(earlierJob, 'owner', randomUUID(), 'queued');
  enqueue.run(earlierResult, 'owner', randomUUID(), 'completed');
  enqueue.run(otherJob, 'other', randomUUID(), 'completed');
  const snapshot = service.latestReadSequence('owner', 'agent');
  assert.ok(snapshot > 0);
  finish.run(earlierJob);
  assert.ok(service.latestReadSequence('owner', 'agent') > snapshot);
  service.acknowledgeReadThrough('owner', 'agent', snapshot);
  assert.equal(service.unread('owner', 'agent'), 1);
  assert.equal(service.unread('other', 'agent'), 1);
  assert.equal(db.prepare("SELECT id FROM web_agent_turns WHERE owner='owner' AND read_at IS NULL").get().id, earlierJob);
});

test('the public workspace entry uses the Friends session and dispatches only granted agents', async t => {
  const root = await mkdtemp(join(tmpdir(), 'agentroom-web-'));
  await writeFile(join(root, 'web.html'), 'AgentRoom Web');
  await writeFile(join(root, 'friends.html'), 'Friends');
  const requests = [];
  let clock = Date.now();
  const upstream = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const envelope = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    requests.push({ ...envelope, auth: req.headers.authorization });
    if (envelope.params?.message?.parts?.[0]?.text.includes('Lost dispatch receipt')) {
      req.socket.destroy();
      return;
    }
    // A synchronous Agent that answers later than the poll lease and the default transport timeout.
    if (envelope.params?.message?.parts?.[0]?.text.includes('Slow reply')) await delay(30_000);
    const result = { kind: 'message', messageId: 'reply-1', role: 'agent',
      parts: [{ kind: 'text', text: 'Verified reply' }] };
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ jsonrpc: '2.0', id: envelope.id, result }));
  });
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  t.after(() => new Promise(resolve => upstream.close(resolve)));

  let pin;
  const service = await openFriendsService({
    dataDir: join(root, 'data'),
    staticDir: root,
    clock: () => clock,
    sendCode: async (_email, code) => { pin = code; },
    webAgents: [{ id: 'test-remote', name: 'Remote', url: 'http://127.0.0.1:' + upstream.address().port,
      token: 'test-upstream-token', emails: ['allowed@example.test', 'also-allowed@example.test'] }],
  });
  t.after(() => service.close());
  // After hooks run in registration order, and Windows cannot remove a directory whose database is still open.
  t.after(() => rm(root, { recursive: true, force: true }));
  assert.equal(await (await fetch(service.origin)).text(), 'AgentRoom Web');
  assert.equal(await (await fetch(service.origin + '/app')).text(), 'AgentRoom Web');
  assert.equal(await (await fetch(service.origin + '/friends')).text(), 'Friends');
  const post = async (path, payload, cookie, origin = service.origin) => {
    const res = await fetch(service.origin + path, { method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json', ...(cookie && { Cookie: cookie }) },
      body: JSON.stringify(payload) });
    return { status: res.status, body: await res.json(), cookies: res.headers.getSetCookie().map(value => value.split(';')[0]).join('; ') };
  };
  const signIn = async email => {
    const start = await post('/api/friends', { action: 'auth-start', email });
    const auth = await post('/api/friends', { action: 'auth-verify', challengeId: start.body.challengeId, code: pin }, start.cookies);
    assert.equal(auth.status, 200);
    return { cookie: auth.cookies, actorCode: auth.body.profile.code };
  };
  const agentPost = ({ cookie, actorCode } = {}, fields, origin) =>
    post('/api/web-agents', { ...fields, ...(actorCode && { actorCode }) }, cookie, origin);
  assert.equal((await agentPost(undefined, { action: 'list' })).status, 401);
  const stranger = await signIn('stranger@example.test');
  const owner = await signIn('allowed@example.test');
  assert.deepEqual((await agentPost(stranger, { action: 'list' })).body, { agents: [] });
  assert.equal((await agentPost(stranger, { action: 'chat', agentId: 'test-remote' })).status, 404);
  assert.equal((await agentPost({ ...owner, actorCode: stranger.actorCode }, { action: 'list' })).status, 409);
  assert.equal((await agentPost(owner, { action: 'list' }, 'https://another.example')).status, 403);
  async function signInAgain(previous) {
    clock += 60_001;
    const next = await signIn('allowed@example.test');
    assert.equal(next.actorCode, previous.actorCode);
    return next;
  }
  const secondOwner = await signInAgain(owner);
  const sessions = await post('/api/friends', { action: 'auth-sessions', actorCode: owner.actorCode }, owner.cookie);
  assert.equal(sessions.status, 200);
  assert.equal(sessions.body.sessions.length, 2);
  const otherSession = sessions.body.sessions.find(session => !session.current);
  assert.equal((await post('/api/friends', { action: 'auth-revoke-session', actorCode: stranger.actorCode, sessionId: otherSession.id }, stranger.cookie)).status, 404);
  assert.equal((await post('/api/friends', { action: 'auth-revoke-session', actorCode: owner.actorCode, sessionId: otherSession.id }, owner.cookie)).status, 200);
  assert.equal((await agentPost(secondOwner, { action: 'list' })).status, 401);
  assert.deepEqual((await agentPost(owner, { action: 'list' })).body, { agents: [{ id: 'test-remote', name: 'Remote' }] });
  const data = { action: 'send', agentId: 'test-remote', clientId: randomUUID(), text: 'First question' };
  const sent = await agentPost(owner, data);
  assert.equal(sent.status, 200);
  assert.equal((await agentPost(owner, data)).body.jobId, sent.body.jobId);
  assert.equal((await agentPost(owner, { ...data, text: 'Changed' })).status, 409);
  let reply;
  for (let tries = 0; tries < 30; tries++) {
    const chat = await agentPost(owner, { action: 'chat', agentId: 'test-remote' });
    reply = chat.body.turns.at(-1);
    if (reply.status !== 'queued' && reply.status !== 'running') break;
    await delay(100);
  }
  assert.equal(reply.status, 'completed');
  assert.equal(reply.reply, 'Verified reply');
  assert.equal(requests.length, 1);
  assert.equal(requests[0].auth, 'Bearer test-upstream-token');
  assert.equal(requests[0].params.message.messageId, sent.body.jobId);
  assert.equal((await agentPost(owner, { action: 'chat', agentId: 'test-remote', before: reply.id })).body.turns.length, 0);

  const agentId = 'test-remote';
  const react = { action: 'react', agentId, jobId: reply.id, part: 'reply', emoji: '👍' };
  assert.equal((await agentPost(stranger, react)).status, 404);
  assert.equal((await agentPost(owner, react)).status, 200);
  assert.equal((await agentPost(owner, { ...react, part: 'question', emoji: '✅' })).status, 200);
  const latest = async () => (await agentPost(owner, { action: 'chat', agentId })).body.turns[0];
  assert.equal((await latest()).questionReaction, '✅');
  assert.equal((await latest()).replyReaction, '👍');
  assert.equal((await agentPost(owner, { ...react, emoji: null })).status, 200);
  assert.equal((await latest()).replyReaction, undefined);
  assert.equal(requests.length, 1);
  const attachment = { name: 'brief.md', text: 'source from the picker' };
  const withFile = { action: 'send', agentId, clientId: randomUUID(), text: 'Read this', files: [attachment] };
  assert.equal((await agentPost(owner, { ...withFile, files: [{ ...attachment, name: '../brief.md' }] })).status, 400);
  const fileTurn = (await agentPost(owner, withFile)).body.jobId;
  assert.ok(fileTurn);
  assert.equal((await agentPost(owner, { ...withFile, files: [{ ...attachment, text: 'different' }] })).status, 409);
  const completedFile = await waitForTurn(fileTurn, 'completed');
  assert.deepEqual(completedFile.files, [{ name: attachment.name, bytes: Buffer.byteLength(attachment.text) }]);
  assert.match(requests.at(-1).params.message.parts[0].text, /source from the picker/);
  assert.deepEqual((await agentPost(owner, { action: 'export', agentId })).body.turns.at(-1).files, [attachment]);

  const readHistory = async () => (await agentPost(owner, { action: 'chat', agentId })).body;
  const beforeNewTurn = await readHistory();
  const lost = { action: 'send', agentId, clientId: randomUUID(), text: 'Lost dispatch receipt' };
  const id = (await agentPost(owner, lost)).body.jobId;
  const uncertain = await waitForTurn(id, 'unknown');
  assert.equal(uncertain.needsReview, true);
  assert.equal(uncertain.canRecheck, false);
  assert.equal((await agentPost(owner, lost)).body.jobId, id);
  assert.equal((await agentPost(owner, { ...lost, clientId: randomUUID() })).body.error.code, 'web_agent_result_unresolved');
  assert.equal((await agentPost(owner, { action: 'clear-history', agentId })).status, 409);
  assert.equal((await agentPost(owner, { action: 'acknowledge', agentId, jobId: id })).status, 200);
  const clear = (revision) => agentPost(owner, { action: 'clear-history', agentId, revision });
  // An older client without a snapshot must never erase a second tab's new messages.
  assert.equal((await clear()).status, 409);
  assert.equal((await clear(beforeNewTurn.revision)).body.error.code, 'web_agent_history_changed');
  const latestSnapshot = await readHistory();
  assert.equal(latestSnapshot.turns.at(-1).id, id);
  assert.deepEqual((await agentPost(owner, { action: 'export', agentId })).body.turns.at(-2).files, [attachment]);
  assert.equal((await clear(latestSnapshot.revision)).status, 200);
  assert.equal((await clear(latestSnapshot.revision)).status, 409);
  assert.equal((await agentPost(owner, { action: 'chat', agentId })).body.turns.length, 0);
  assert.equal((await agentPost(owner, { action: 'export', agentId })).body.turns.length, 0);
  assert.deepEqual((await agentPost(owner, withFile)).body, {jobId: fileTurn, cleared: true});
  assert.equal(requests.length, 3);

  const other = await signIn('also-allowed@example.test');
  assert.deepEqual((await agentPost(owner, { action: 'list' })).body, { agents: [{ id: agentId, name: 'Remote' }] });
  const db = new DatabaseSync(join(root, 'data', 'friends.sqlite'));
  // The directory removal runs in an earlier after hook, and Windows cannot unlink a database another connection holds.
  t.after(() => { try { db.close(); } catch { /* already closed at the end of the test */ } });
  const insert = db.prepare(`INSERT INTO web_agent_turns
    (id,owner,agent,binding,client_id,question,status,reply,created,deadline,retry_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`);
  const fixtureTurn = (actor, question, status = 'completed', reply = 'Café reply') => {
    const id = randomUUID();
    insert.run(id, actor.actorCode, agentId, 'fixture', randomUUID(), question, status, reply, clock, clock + 500_000, clock + 500_000);
    return id;
  };
  const firstResult = fixtureTurn(owner, 'Cafe\u0301 earliest', 'completed', 'Different reply');
  for (let index = 0; index < 36; index++) fixtureTurn(owner, `Question ${index}`);
  const queued = fixtureTurn(owner, 'Queued % literal', 'queued', null);
  const privateTurn = fixtureTurn(other, 'Other owner Café');
  const search = { action: 'search', agentId, query: '  CAFÉ  ' };
  const { body: firstPage } = await agentPost(owner, search);
  assert.equal(firstPage.turns.length, 35);
  assert.ok(firstPage.nextBefore);
  assert.ok(firstPage.turns.every(turn => turn.id !== privateTurn && turn.readVersion === undefined));
  const nextSearch = { ...search, before: firstPage.nextBefore, epoch: firstPage.epoch };
  const next = await agentPost(owner, nextSearch);
  assert.deepEqual(next.body.turns.map(turn => turn.text), ['Cafe\u0301 earliest', 'Question 0']);
  assert.equal(next.body.nextBefore, null);
  assert.equal((await agentPost(owner, { ...search, query: '%' })).body.turns[0].id, queued);
  assert.equal((await agentPost(owner, { ...search, query: 'x'.repeat(101) })).status, 400);
  assert.equal((await agentPost(other, { ...nextSearch, epoch: 0 })).status, 404);
  assert.equal((await agentPost(stranger, search)).status, 404);
  assert.equal((await agentPost(owner, { action: 'list' })).body.agents[0].unreadCount, 37);
  assert.equal((await agentPost(other, { action: 'list' })).body.agents[0].unreadCount, 1);
  const read = { action: 'read', agentId, epoch: firstPage.epoch };
  assert.equal((await agentPost(owner, { ...read, receipts: [{ id: privateTurn, version: 0 }, { id: queued, version: 0 }] })).body.unreadCount, 37);
  assert.equal((await agentPost(other, { ...read, epoch: 0, receipts: [{ id: firstResult, version: 0 }] })).body.unreadCount, 1);
  const observed = (await agentPost(owner, { action: 'chat', agentId })).body.turns.find(turn => turn.status === 'completed');
  assert.equal(typeof observed.readVersion, 'number');
  const receipt = { id: observed.id, version: observed.readVersion };
  assert.equal((await agentPost(owner, { ...read, receipts: [receipt] })).body.unreadCount, 36);
  assert.equal((await agentPost(owner, { ...read, receipts: [receipt] })).body.unreadCount, 36);
  db.prepare("UPDATE web_agent_turns SET status='unknown',error='Changed',reviewed_at=1 WHERE id=?").run(observed.id);
  assert.equal((await agentPost(owner, { ...read, receipts: [receipt] })).body.unreadCount, 37);
  const replaced = (await agentPost(owner, { action: 'chat', agentId })).body.turns.find(turn => turn.id === observed.id);
  assert.notEqual(replaced.readVersion, receipt.version);
  assert.equal((await agentPost(owner, { ...read, receipts: [{ id: observed.id, version: replaced.readVersion }] })).body.unreadCount, 36);
  db.prepare("UPDATE web_agent_turns SET status='cancelled' WHERE id=?").run(queued);
  const snapshot = await readHistory();
  db.prepare("UPDATE web_agent_turns SET reply='Updated reply' WHERE id=?").run(firstResult);
  assert.equal((await clear(snapshot.revision)).status, 409, 'also protect revised replies outside the latest page');
  const current = await readHistory();
  fixtureTurn(other, 'Independent conversation');
  assert.equal((await clear((await agentPost(other, { action: 'chat', agentId })).body.revision)).status, 409);
  const cleared = await clear(current.revision);
  assert.equal(cleared.status, 200);
  assert.equal((await agentPost(owner, nextSearch)).status, 409);
  assert.deepEqual((await agentPost(owner, search)).body.turns, []);
  assert.equal((await agentPost(owner, { ...read, receipts: [receipt] })).body.unreadCount, 0);
  assert.equal((await agentPost(other, search)).body.turns[0].id, privateTurn);

  async function waitForTurn(id, status) {
    for (let tries = 0; tries < 50; tries++) {
      const result = await agentPost(owner, { action: 'chat', agentId });
      const turn = result.body.turns.find(value => value.id === id);
      if (turn?.status === status) return turn;
      await delay(40);
    }
    assert.fail(`Expected turn status ${status}`);
  }
  const slow = { action: 'send', agentId, clientId: randomUUID(), text: 'Slow reply' };
  const slowId = (await agentPost(owner, slow)).body.jobId;
  let slowTurn;
  // The per-minute request budget is shared with the rest of this test, so this read stays slow.
  for (let tries = 0; tries < 25; tries++) {
    await delay(2000);
    // The service clock is frozen, so the lease only ages when this test moves it past the poll lease.
    if (tries === 0) clock += 30_000;
    const result = await agentPost(owner, { action: 'chat', agentId });
    slowTurn = result.body.turns.find(value => value.id === slowId);
    if (slowTurn && slowTurn.status !== 'queued' && slowTurn.status !== 'running') break;
  }
  assert.equal(slowTurn.status, 'completed');
  assert.equal(slowTurn.reply, 'Verified reply');
  console.log('PASS a synchronous reply that arrives after the poll lease is still recorded');

  // A turn that waited in the queue keeps its whole reply window from the moment it is dispatched.
  const waitingBinding = db.prepare('SELECT binding FROM web_agent_turns WHERE id=?').get(slowId).binding;
  const queuedAt = clock - 20_000;
  const waitingId = randomUUID();
  insert.run(waitingId, owner.actorCode, agentId, waitingBinding, randomUUID(), 'Slow reply after a queue wait', 'queued', null,
    queuedAt, queuedAt + 180_000, clock);
  // The service has to dispatch the row before the clock moves, otherwise the queue expiry would fail it first.
  // The same fifteen reads now span fifteen seconds instead of three, so a starved dispatch tick on a busy machine
  // does not fall back to the original race, and the per-minute request budget is unchanged.
  for (let tries = 0; tries < 15; tries++) {
    const result = await agentPost(owner, { action: 'chat', agentId });
    const turn = result.body.turns.find(value => value.id === waitingId);
    if (turn && turn.status !== 'queued') break;
    await delay(1000);
  }
  let waitingTurn;
  for (let tries = 0; tries < 25; tries++) {
    await delay(2000);
    // The frozen clock only ages the row when this test moves it, and by then the row has been dispatched.
    if (tries === 0) clock += 170_000;
    const result = await agentPost(owner, { action: 'chat', agentId });
    waitingTurn = result.body.turns.find(value => value.id === waitingId);
    if (waitingTurn && waitingTurn.status !== 'queued' && waitingTurn.status !== 'running') break;
  }
  assert.equal(waitingTurn.status, 'completed');
  assert.equal(waitingTurn.reply, 'Verified reply');
  console.log('PASS a reply that waited in the queue keeps its full window from dispatch');
  db.close();
});

test('only explicitly published built-ins are available to every verified account', async t => {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE people (code TEXT PRIMARY KEY);
    CREATE TABLE friend_accounts (code TEXT PRIMARY KEY, email_key TEXT);
    INSERT INTO people VALUES ('owner'), ('second'), ('unverified');
    INSERT INTO friend_accounts VALUES ('owner', 'owner@example.test'), ('second', 'second@example.test');`);
  const service = new WebAgentService({ db }, { mac: () => 'binding', emailKey: email => email }, [
    { id: 'built-in', name: 'Built in', url: 'https://agents.example.test/builtin', audience: 'registered' },
    { id: 'private', name: 'Private', url: 'https://agents.example.test/private', emails: ['owner@example.test'] },
  ], Date.now);
  t.after(async () => { await service.close(); db.close(); });
  assert.deepEqual(service.act('second', { action: 'list' }), { agents: [{ id: 'built-in', name: 'Built in', builtIn: true }] });
  assert.equal(service.act('owner', { action: 'list' }).agents.length, 2);
  assert.deepEqual(service.act('unverified', { action: 'list' }), { agents: [] });
  assert.equal(service.agentFor('second', 'private'), null);
});

test('a clipped prior turn never ends inside a character', async t => {
  const db = new DatabaseSync(':memory:');
  db.exec("CREATE TABLE people (code TEXT PRIMARY KEY); INSERT INTO people VALUES ('owner');");
  const service = new WebAgentService({ db }, { mac: () => 'binding', emailKey: email => email }, [], Date.now);
  t.after(async () => { await service.close(); db.close(); });
  // Both prior fields are one character longer than their limit, so a plain slice would cut an emoji in half.
  db.prepare(`INSERT INTO web_agent_turns (id,owner,agent,binding,client_id,question,reply,status,created,deadline,retry_at)
    VALUES ('prior','owner','agent','binding','client',?,?,'completed',1,0,0)`).run('字'.repeat(1999) + '👍', '答'.repeat(2499) + '🎉');
  const context = service.context({ owner: 'owner', agent: 'agent', binding: 'binding', question: '现在这条', files_json: null, created: 2 });
  const transcript = JSON.parse(context.slice(context.indexOf('['), context.indexOf(']') + 1));
  assert.equal(transcript[0].user, '字'.repeat(1999));
  assert.equal(transcript[0].agent, '答'.repeat(2499));
  assert.ok(context.isWellFormed());
});

test('an unusable search query names the search term', async t => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE people (code TEXT PRIMARY KEY);');
  const service = new WebAgentService({ db }, { mac: () => 'binding', emailKey: email => email }, [], Date.now);
  t.after(async () => { await service.close(); db.close(); });
  for (const query of ['', '   ', 'x'.repeat(101), 'x\u0007']) {
    assert.throws(() => service.chat('owner', { action: 'search', agentId: 'agent', query }, 'binding'),
      error => error.status === 400 && error.code === 'web_agent_search_query' && error.message.includes('搜索词'));
  }
  // A usable query still reads, so the new error did not swallow ordinary searches.
  assert.deepEqual(service.chat('owner', { action: 'search', agentId: 'agent', query: '问题' }, 'binding').turns, []);
  // The limit counts characters of the trimmed term: a padded hundred and sixty emoji both pass.
  assert.deepEqual(service.chat('owner', { action: 'search', agentId: 'agent', query: 'x'.repeat(100) + ' ' }, 'binding').turns, []);
  assert.deepEqual(service.chat('owner', { action: 'search', agentId: 'agent', query: '👍'.repeat(60) }, 'binding').turns, []);
  // An unusable epoch is not blamed on the search term.
  for (const epoch of [-1, 1.5, '3']) {
    assert.throws(() => service.chat('owner', { action: 'search', agentId: 'agent', query: '问题', epoch }, 'binding'),
      error => error.status === 400 && error.code === 'web_agent_input');
  }
});

test('a prior turn at or under its limit reaches the Agent whole', async t => {
  const build = () => {
    const db = new DatabaseSync(':memory:');
    db.exec("CREATE TABLE people (code TEXT PRIMARY KEY); INSERT INTO people VALUES ('owner');");
    return { db, service: new WebAgentService({ db }, { mac: () => 'binding', emailKey: email => email }, [], Date.now) };
  };
  const first = build(), second = build();
  t.after(async () => { await first.service.close(); first.db.close(); await second.service.close(); second.db.close(); });
  const insert = (db, question, reply) => db.prepare(`INSERT INTO web_agent_turns (id,owner,agent,binding,client_id,question,reply,status,created,deadline,retry_at)
    VALUES ('prior','owner','agent','binding','client',?,?,'completed',1,0,0)`).run(question, reply);
  const transcript = service => {
    const context = service.context({ owner: 'owner', agent: 'agent', binding: 'binding', question: '现在这条', files_json: null, created: 2 });
    return JSON.parse(context.slice(context.indexOf('['), context.indexOf(']') + 1));
  };
  // The pair ends exactly on the limit, so nothing may be dropped to make room for it.
  const exactQuestion = '字'.repeat(1998) + '👍', exactReply = '答'.repeat(2498) + '🎉';
  insert(first.db, exactQuestion, exactReply);
  const exact = transcript(first.service);
  assert.equal(exact[0].user, exactQuestion);
  assert.equal(exact[0].agent, exactReply);
  // A turn well under the limit is never touched.
  insert(second.db, '短问题', '短答复');
  const short = transcript(second.service);
  assert.equal(short[0].user, '短问题');
  assert.equal(short[0].agent, '短答复');
});

test('web follow-ups are scoped to the displayed turn and normal text stays queued locally', async t => {
  const db = new DatabaseSync(':memory:');
  db.exec("CREATE TABLE people(code TEXT PRIMARY KEY); INSERT INTO people VALUES ('owner');");
  const service = new WebAgentService({ db }, { mac: () => 'receipt' }, [], Date.now);
  t.after(async () => { await service.close(); db.close(); });
  service.agentFor = () => ({ binding: 'binding' });
  const jobId = randomUUID();
  db.prepare(`INSERT INTO web_agent_turns (id,owner,agent,binding,client_id,question,status,created,deadline,retry_at)
    VALUES (?, 'owner','agent','binding',?,'Question','queued',0,0,0)`).run(jobId, randomUUID());
  const action = { action: 'follow-up', agentId: 'agent', jobId, clientId: randomUUID(), text: '/stop' };
  assert.throws(() => service.act('other', action));
  assert.throws(() => service.act('owner', { ...action, jobId: randomUUID() }));
  assert.equal(service.act('owner', { ...action, text: '继续写' }).accepted, false);
  assert.equal(service.act('owner', action).accepted, true);
  assert.equal(service.unread('owner', 'agent'), 1, 'only the cancelled turn has a new status');
  assert.deepEqual(service.history({ owner: 'owner', agent: 'agent', binding: 'binding', created: Date.now() }), []);
  assert.equal(db.prepare('SELECT status FROM web_agent_turns WHERE id=?').get(jobId).status, 'cancelled');
});

test('a new account shares one hosted Bot across Web and two native sessions without a workspace', async t => {
  const root = await mkdtemp(join(tmpdir(), 'cloud-bot-'));
  let calls = 0, pin, now = Date.now();
  const upstream = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const { messages } = JSON.parse(Buffer.concat(chunks));
    calls++;
    const content = messages.some(message => message.content === 'remember the maple') ? 'maple' : 'missing';
    response.end(JSON.stringify({ choices: [{ message: { content } }], usage: { prompt_tokens: 80, completion_tokens: 3 } }));
  });
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  t.after(() => new Promise(resolve => upstream.close(resolve)));
  const agentId = 'pile-in-ai';
  const service = await openFriendsService({
    dataDir: root, clock: () => now, sendCode: async (_, code) => { pin = code; },
    webAgents: [{ id: agentId, name: 'Pile In Bot', audience: 'registered',
      url: 'http://127.0.0.1:' + upstream.address().port + '/chat/completions', token: 'fixture',
      deepseek: { model: 'deepseek-flash', providerLabel: 'DeepSeek', dailyTurns: 2, dailyBudgetMicros: 50_000,
        monthlyBudgetMicros: 100_000, inputMicrosPerMillion: 300_000, outputMicrosPerMillion: 1_200_000 } }],
  });
  t.after(async () => { await service.close(); await rm(root, { recursive: true, force: true }); });
  async function post(body, headers, path = '/api/friends') {
    const res = await fetch(service.origin + path, { method: 'POST',
      headers: { Origin: service.origin, 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
    return { status: res.status, data: await res.json(), Cookie: res.headers.getSetCookie()[0]?.split(';')[0] };
  }
  async function login(email, browser = false) {
    now += 61_000;
    const headers = browser ? {} : { Authorization: 'Bearer ' + randomBytes(32).toString('base64url') };
    const start = await post({ action: 'auth-start', email }, headers);
    const result = await post({ action: 'auth-verify', challengeId: start.data.challengeId, code: pin, name: 'Tester' },
      browser ? { Cookie: start.Cookie } : headers);
    assert.equal(result.status, 200);
    return { actorCode: result.data.profile.code,
      headers: browser ? { Cookie: result.Cookie } : { Authorization: 'Bearer ' + result.data.sessionToken } };
  }
  const owner = 'new@example.test';
  const web = await login(owner, true), phone = await login(owner), mac = await login(owner), other = await login('second@example.test');
  const native = (device, action, fields = {}) => post({ actorCode: device.actorCode, action: 'cloud-bot',
    request: { action, agentId, ...fields } }, device.headers);
  const browser = (action, fields = {}) => post({ actorCode: web.actorCode, agentId, action, ...fields }, web.headers, '/api/web-agents');
  const snapshot = async device => (await fetch(service.origin + '/api/friends', { headers: device.headers })).json();
  assert.equal(web.actorCode, phone.actorCode);
  assert.equal(mac.actorCode, phone.actorCode);
  const { cloudBot } = await snapshot(mac);
  assert.equal(cloudBot.hosted.firstVisit, true);
  const processorVersion = cloudBot.hosted.version;
  assert.equal((await native(other, 'chat')).data.hosted.firstVisit, true);
  assert.equal((await native(web, 'chat')).status, 403);
  assert.equal((await native({ ...phone, headers: other.headers }, 'chat')).status, 409);
  assert.equal((await native(phone, 'chat', { actorCode: other.actorCode })).status, 400);
  assert.equal((await native(phone, 'chat', { agentId: 'other' })).status, 400);
  assert.equal((await native(phone, 'list')).status, 400);
  assert.equal(calls, 0);
  const completed = async (device, count) => {
    for (let attempt = 0; attempt < 150; attempt++) {
      const { data } = await native(device, 'chat');
      if (data.turns?.length === count && data.turns.at(-1).status === 'completed') return data;
      await delay(40);
    }
    assert.fail('cloud reply not committed');
  };
  assert.equal((await browser('send', { processorVersion, text: 'remember the maple', clientId: randomUUID() })).status, 200);
  const first = await completed(phone, 1);
  assert.equal(first.turns[0].reply, 'maple');
  const request = { processorVersion, clientId: randomUUID(), text: 'which tree?' };
  const sent = await native(phone, 'send', request);
  assert.equal(sent.status, 200);
  assert.equal((await native(mac, 'send', request)).data.jobId, sent.data.jobId);
  const second = await completed(mac, 2);
  assert.equal(second.turns[1].reply, 'maple');
  assert.equal((await browser('chat')).data.turns.at(-1).id, second.turns[1].id);
  assert.equal(second.hosted.remaining, 0);
  assert.equal((await native(mac, 'send', { ...request, clientId: randomUUID() })).status, 429);
  assert.equal(calls, 2);
  assert.equal((await snapshot(phone)).cloudBot.unreadCount, 2);
  const read = { epoch: second.epoch, receipts: second.turns.map(({ id, readVersion: version }) => ({ id, version })) };
  assert.equal((await native(phone, 'read', read)).data.unreadCount, 0);
  assert.equal((await snapshot(mac)).cloudBot.unreadCount, undefined);
  assert.equal((await native(other, 'chat')).data.turns.length, 0);
  assert.equal((await snapshot(other)).cloudBot.hosted.remaining, 2);
  assert.equal((await browser('clear-history', { revision: first.revision })).status, 409);
  assert.equal((await browser('chat')).data.turns.length, 2);
  assert.equal((await browser('clear-history', { revision: second.revision })).status, 200);
  assert.equal((await native(phone, 'chat')).data.turns.length, 0);
});
