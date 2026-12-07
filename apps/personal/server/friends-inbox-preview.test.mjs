import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { openFriendsService } from './friends-service.mjs';
import { messagePreview } from './friends-message-content.mjs';
import { WebAgentService } from './web-agents.mjs';

test('a conversation list previews the newest message each side may read', async t => {
  const root = await mkdtemp(join(tmpdir(), 'agentroom-inbox-preview-'));
  const codes = new Map();
  const service = await openFriendsService({
    dataDir: join(root, 'data'), staticDir: root, proxyIpHeader: 'x-real-ip',
    sendCode: async (email, code) => { codes.set(email, code); },
  });
  t.after(async () => { await service.close(); await rm(root, { recursive: true, force: true }); });

  const post = async (action, fields = {}, ip = '10.70.0.1', cookie = '') => {
    const response = await fetch(service.origin + '/api/friends', {
      method: 'POST',
      headers: { 'content-type': 'application/json', Origin: service.origin, 'x-real-ip': ip, ...(cookie ? { cookie } : {}) },
      body: JSON.stringify({ action, ...fields }),
    });
    const issued = (response.headers.getSetCookie?.() ?? []).map(entry => entry.split(';')[0]).join('; ');
    return { status: response.status, body: await response.json().catch(() => null), cookie: issued || cookie };
  };
  const state = async (ip, cookie) => {
    const response = await fetch(service.origin + '/api/friends', { headers: { Origin: service.origin, 'x-real-ip': ip, cookie } });
    assert.equal(response.status, 200);
    return response.json();
  };
  const signIn = async (name, email, ip) => {
    const start = await post('auth-start', { email }, ip);
    assert.equal(start.status, 200);
    const verify = await post('auth-verify', { challengeId: start.body.challengeId, code: codes.get(email), name }, ip, start.cookie);
    assert.equal(verify.status, 200);
    return { name, ip, code: verify.body.profile.code, cookie: verify.cookie };
  };
  const owner = await signIn('林深', 'owner@example.test', '10.70.1.1');
  const peer = await signIn('Mira', 'peer@example.test', '10.70.1.2');
  const late = await signIn('后来者', 'late@example.test', '10.70.1.3');

  const requested = await post('request', { code: peer.code, version: 0 }, owner.ip, owner.cookie);
  assert.equal(requested.status, 200);
  assert.equal((await post('respond', { code: owner.code, decision: 'accept', version: requested.body.relationship.version }, peer.ip, peer.cookie)).status, 200);
  const lateRequest = await post('request', { code: late.code, version: 0 }, owner.ip, owner.cookie);
  assert.equal((await post('respond', { code: owner.code, decision: 'accept', version: lateRequest.body.relationship.version }, late.ip, late.cookie)).status, 200);

  // A direct conversation previews the newest message and says which side sent it.
  assert.equal((await post('send', { code: peer.code, text: '我先发一条', clientId: randomUUID(), actorCode: owner.code }, owner.ip, owner.cookie)).status, 200);
  assert.equal((await post('send', { code: owner.code, text: '对方回的一条', clientId: randomUUID(), actorCode: peer.code }, peer.ip, peer.cookie)).status, 200);
  const ownerDirect = (await state(owner.ip, owner.cookie)).friendInbox.direct.find(item => item.code === peer.code);
  assert.equal(ownerDirect.preview.text, '对方回的一条');
  assert.equal(ownerDirect.preview.mine, false);
  assert.equal(ownerDirect.preview.kind, 'text');
  assert.equal(ownerDirect.unread, true);
  assert.ok(Number.isFinite(ownerDirect.lastMessageAt));
  const peerDirect = (await state(peer.ip, peer.cookie)).friendInbox.direct.find(item => item.code === owner.code);
  assert.equal(peerDirect.preview.text, '对方回的一条');
  assert.equal(peerDirect.preview.mine, true);

  // A group previews the newest message with its author, and only for a member who may read it.
  const created = await post('group-create', { title: '预览群', people: [peer.code, late.code], clientId: randomUUID() }, owner.ip, owner.cookie);
  assert.equal(created.status, 200);
  const groupId = created.body.room.id;
  assert.equal((await post('group-answer', { groupId, decision: 'join' }, peer.ip, peer.cookie)).status, 200);
  const beforeAnyMessage = (await state(owner.ip, owner.cookie)).rooms.find(room => room.id === groupId);
  assert.equal(beforeAnyMessage.preview, undefined, 'a room without a visible message has no preview');
  assert.equal((await post('group-send', { groupId, text: '群里的一句话', clientId: randomUUID(), actorCode: peer.code }, peer.ip, peer.cookie)).status, 200);
  const ownerRoom = (await state(owner.ip, owner.cookie)).rooms.find(room => room.id === groupId);
  assert.equal(ownerRoom.preview.text, '群里的一句话');
  assert.equal(ownerRoom.preview.name, 'Mira');
  assert.equal(ownerRoom.preview.mine, false);
  assert.ok(Number.isFinite(ownerRoom.lastMessageAt));
  const peerRoom = (await state(peer.ip, peer.cookie)).rooms.find(room => room.id === groupId);
  assert.equal(peerRoom.preview.mine, true);
  // The late member joins after that message, so the join boundary hides it.
  const invited = (await state(late.ip, late.cookie)).rooms.find(room => room.id === groupId);
  assert.equal(invited.membership, 'invited');
  assert.equal(invited.preview, undefined, 'an invited member reads no preview');
  assert.equal((await post('group-answer', { groupId, decision: 'join' }, late.ip, late.cookie)).status, 200);
  const joinedLate = (await state(late.ip, late.cookie)).rooms.find(room => room.id === groupId);
  assert.equal(joinedLate.preview, undefined, 'a member who joined after the message reads no preview');
  assert.equal((await post('group-send', { groupId, text: '后来的消息', clientId: randomUUID(), actorCode: owner.code }, owner.ip, owner.cookie)).status, 200);
  const lateAfter = (await state(late.ip, late.cookie)).rooms.find(room => room.id === groupId);
  assert.equal(lateAfter.preview.text, '后来的消息');
  assert.equal(lateAfter.preview.name, '林深');
});

test('a stored picture or attachment reads as its own kind of preview', () => {
  assert.deepEqual(messagePreview('[图片]\n一张照片', true), { kind: 'image', text: '一张照片' });
  assert.deepEqual(messagePreview('[图片]', true), { kind: 'image', text: '' });
  assert.deepEqual(messagePreview('[附件]', false), { kind: 'file', text: '' });
  assert.deepEqual(messagePreview('普通文字', false), { kind: 'text', text: '普通文字' });
  assert.deepEqual(messagePreview(undefined, false), { kind: 'text', text: '' });
});

test('an Agent row states what its newest turn says and whether it still needs attention', t => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE people (code TEXT PRIMARY KEY); CREATE TABLE friend_accounts (code TEXT PRIMARY KEY, email_key TEXT);');
  db.prepare('INSERT INTO people VALUES (?)').run('owner');
  db.prepare('INSERT INTO friend_accounts VALUES (?, ?)').run('owner', 'owner@example.test');
  const service = new WebAgentService({ db }, { mac: () => 'binding' },
    [{ id: 'agent', name: 'Agent', url: 'http://127.0.0.1:9/agents/x', audience: 'registered' }], Date.now);
  t.after(async () => { await service.close(); db.close(); });
  const insert = db.prepare(`INSERT INTO web_agent_turns
    (id,owner,agent,binding,client_id,question,status,created,deadline,retry_at)
    VALUES (?,?,'agent','binding',?,?,?,?,0,0)`);

  assert.equal(service.act('owner', { action: 'list' }).agents[0].lastTurn, undefined, 'an Agent without a turn has no preview');
  insert.run(randomUUID(), 'owner', randomUUID(), '第一个问题', 'completed', 1000);
  db.prepare("UPDATE web_agent_turns SET reply='第一个回答' WHERE question='第一个问题'").run();
  const answered = service.act('owner', { action: 'list' }).agents[0].lastTurn;
  assert.deepEqual(answered, { at: 1000, status: 'completed', mine: false, text: '第一个回答' });

  insert.run(randomUUID(), 'owner', randomUUID(), '还在处理的问题', 'running', 2000);
  const running = service.act('owner', { action: 'list' }).agents[0].lastTurn;
  assert.deepEqual(running, { at: 2000, status: 'running', mine: true, text: '还在处理的问题' });

  db.prepare("UPDATE web_agent_turns SET partial='已经写了一半' WHERE question='还在处理的问题'").run();
  const partial = service.act('owner', { action: 'list' }).agents[0].lastTurn;
  assert.equal(partial.text, '已经写了一半');
  assert.equal(partial.mine, false);

  // A cleared conversation keeps no preview, the way a cleared thread keeps no history.
  db.prepare('UPDATE web_agent_turns SET cleared_at=1').run();
  assert.equal(service.act('owner', { action: 'list' }).agents[0].lastTurn, undefined);
});
