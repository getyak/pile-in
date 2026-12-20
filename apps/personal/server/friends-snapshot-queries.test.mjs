import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { openFriendsService } from './friends-service.mjs';

const digest = text => createHash('sha256').update(text).digest('hex');

test('a 50-conversation snapshot authorizes direct reads and preferences with bulk queries', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'agentroom-friends-snapshot-'));
  let clock = Date.now();
  const outbox = new Map();
  const service = await openFriendsService({ dataDir, clock: () => clock, sendCode: async (email, code) => { outbox.set(email, code); } });
  t.after(async () => { await service.close(); await rm(dataDir, { recursive: true, force: true }); });
  const raw = async (token, action, fields = {}) => {
    const response = await fetch(service.origin + '/api/friends', {
      ...(action && { method: 'POST', body: JSON.stringify({ action, ...fields }) }),
      headers: { Origin: service.origin, 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
    });
    return { status: response.status, body: await response.json() };
  };
  const email = 'snapshot-owner@example.test';
  const identity = randomBytes(32).toString('base64url');
  const { challengeId } = (await raw(identity, 'auth-start', { email })).body;
  const login = (await raw(identity, 'auth-verify', { challengeId, code: outbox.get(email), name: 'Owner' })).body;
  const owner = login.profile.code;

  const peerCode = index => 'AR-0000-0000-' + index.toString(16).padStart(4, '0').toUpperCase();
  const db = new DatabaseSync(join(dataDir, 'friends.sqlite'));
  db.exec('BEGIN');
  const person = db.prepare('INSERT INTO people VALUES (?,?,?)');
  const relationship = db.prepare("INSERT INTO relationships(low,high,sender,recipient,state,source,version,updated_at) VALUES (?,?,?,?,?, 'social',1,?)");
  const message = db.prepare('INSERT INTO messages(seq,id,low,high,sender,client_id,text,created_at) VALUES (?,?,?,?,?,?,?,?)');
  const read = db.prepare('INSERT INTO friend_conversation_reads(owner,key,version,manual_unread,sequence) VALUES (?,?,?,?,?)');
  const preference = db.prepare('INSERT INTO friend_conversation_preferences(owner,key,version,pinned,archived,muted) VALUES (?,?,?,?,?,?)');
  const follow = db.prepare('INSERT INTO friend_follows VALUES (?,?)');
  const seedPeer = (index, state) => {
    const peer = peerCode(index);
    person.run(peer, 'Peer ' + index, digest(randomBytes(32).toString('hex')));
    const [low, high] = [owner, peer].sort();
    relationship.run(low, high, owner, peer, state, clock - index);
    message.run(index + 1, 'msg-' + index, low, high, peer, 'client-' + index, 'Hello ' + index, clock - index);
    read.run(owner, 'direct/' + peer, 1, 0, index + 1);
    preference.run(owner, 'direct/' + peer, 1, index % 10 === 0 ? 1 : 0, 0, 0);
    return peer;
  };
  const accepted = Array.from({ length: 50 }, (_, index) => seedPeer(index, 'accepted'));
  const removed = seedPeer(50, 'removed');
  const followed = seedPeer(51, 'social');
  db.prepare("UPDATE relationships SET state='social' WHERE low=? OR high=?").run(followed, followed);
  follow.run(owner, followed);
  follow.run(followed, owner);
  db.exec('COMMIT');
  db.close();

  const prepared = [];
  const originalPrepare = DatabaseSync.prototype.prepare;
  DatabaseSync.prototype.prepare = function (sql, ...rest) {
    prepared.push(String(sql).replace(/\s+/g, ' ').trim());
    return originalPrepare.call(this, sql, ...rest);
  };
  try {
    clock += 61_000;
    const response = await raw(login.sessionToken);
    assert.equal(response.status, 200);
    const snapshot = response.body;
    assert.equal(snapshot.friendInbox.direct.length, 51, 'accepted friends and the mutual follow are visible');
    const readKeys = snapshot.conversationReads.map(item => item.key);
    const preferenceKeys = snapshot.conversationPreferences.map(item => item.key);
    assert.equal(readKeys.length, 51);
    assert.equal(preferenceKeys.length, 51);
    assert.ok(accepted.every(peer => readKeys.includes('direct/' + peer) && preferenceKeys.includes('direct/' + peer)));
    assert.ok(readKeys.includes('direct/' + followed), 'a mutual follow keeps its reading position');
    assert.ok(!readKeys.includes('direct/' + removed) && !preferenceKeys.includes('direct/' + removed), 'removed friends lose read and preference rows');
    assert.ok(prepared.length < 100, 'snapshot prepares stay bounded instead of two statements per conversation: ' + prepared.length);
    const perConversation = prepared.filter(sql => sql === "SELECT * FROM relationships WHERE low=? AND high=? AND state<>'social'" ||
      sql === 'SELECT 1 FROM friend_follows WHERE follower=? AND followed=?');
    assert.deepEqual(perConversation, [], 'no per-conversation access query is prepared for the snapshot');
  } finally { DatabaseSync.prototype.prepare = originalPrepare; }
});
