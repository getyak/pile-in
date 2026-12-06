import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { PersonalStore } from './store.mjs';

const at = second => `2026-12-05T23:59:${String(second).padStart(2, '0')}.000Z`;
const thread = id => ({ id, messages: [], runs: [], decisions: [], events: [] });
const item = (id, second) => ({ id, createdAt: at(second) });

test('new publications share a durable sequence across kinds without moving updates or consuming rolled-back positions', t => {
  const dir = mkdtempSync(join(tmpdir(), 'chat-order-'));
  let store = new PersonalStore(dir);
  t.after(() => { store.close(); rmSync(dir, { recursive: true, force: true }); });
  const room = thread('thread_a');
  room.messages.push(item('input', 53));
  room.runs.push(item('run', 54));
  store.put('thread', room);
  const proposal = { ...item('proposal', 54), threadId: room.id, state: 'draft' };
  store.put('creation_proposal', proposal);
  const work = { ...item('work', 55), threadId: room.id, status: 'running' };
  const permission = { ...item('permission', 57), threadId: room.id };
  const cards = { proposals: [proposal], permissionRequests: [permission], collaborations: [work], links: [] };
  assert.equal(store.conversationOrder.project(room, cards)['proposal:proposal'], undefined);
  store.transaction(() => {
    store.put('creation_proposal', { ...proposal, state: 'ready', publishedAt: at(55) });
    store.put('collaboration', work);
  });
  assert.throws(() => store.transaction(() => {
    store.put('capability_request', { ...permission, id: 'rejected' });
    throw new Error('rollback');
  }), /rollback/);
  room.decisions.push(item('decision', 56));
  store.put('thread', room);
  store.put('capability_request', permission);
  Object.assign(work, { status: 'completed', finalRevisionId: 'revision', finishedAt: at(58) });
  store.put('collaboration', work);
  const link = { ...item('link', 58), threadId: room.id, state: 'active', version: 1, publicationVersion: 1 };
  store.put('artifact_link', link);
  cards.links = [link];
  room.messages.push(item('hello', 59));
  store.put('thread', room);
  // Progress and authorization updates retain their original positions.
  room.runs[0].progress = { text: 'changed' };
  store.put('thread', room);
  store.put('artifact_link', { ...link, version: 2, audienceIds: ['self'] });
  const newOrder = store.conversationOrder.project(room, cards);
  assert.deepEqual(Object.keys(newOrder), ['message:input', 'run:run', 'proposal:proposal', 'work:work', 'decision:decision',
    'permission:permission', 'delivery:work', 'link:link:1', 'message:hello']);
  assert.deepEqual(Object.values(newOrder).map(event => event.sequence), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepEqual(newOrder['delivery:work'], { sequence: 7, at: work.finishedAt });
  store.put('thread', { ...thread('thread_b'), messages: [item('other', 50)] });
  assert.equal(store.conversationOrder.project(store.require('thread', 'thread_b'))['message:other'].sequence, 1);
  assert.deepEqual(store.conversationOrder.project({ id: room.id, messages: [room.messages.at(-1)] }, null, { scoped: true }),
    { 'message:hello': { sequence: 1, at: at(59) } });
  store.close();
  store = new PersonalStore(dir);
  assert.deepEqual(store.conversationOrder.project(store.require('thread', room.id), cards), newOrder);
});

test('pre-upgrade transcript and completed works keep their dates instead of moving on unrelated writes', t => {
  const dir = mkdtempSync(join(tmpdir(), 'legacy-chat-order-'));
  const room = { ...thread('thread'), messages: [item('legacy', 10)] };
  const work = { ...item('legacy_work', 12), threadId: room.id, status: 'completed', finalRevisionId: 'revision', finishedAt: at(15) };
  const db = new DatabaseSync(join(dir, 'personal.sqlite'));
  db.exec('CREATE TABLE documents(kind TEXT NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(kind,id))');
  const insert = db.prepare('INSERT INTO documents VALUES (?,?,?)');
  insert.run('thread', room.id, JSON.stringify(room));
  insert.run('collaboration', work.id, JSON.stringify(work));
  db.close();
  const store = new PersonalStore(dir);
  t.after(() => { store.close(); rmSync(dir, { recursive: true, force: true }); });
  store.put('thread', { ...room, title: 'renamed' });
  store.put('collaboration', { ...work, publishRevoked: true });
  assert.deepEqual(store.conversationOrder.project(room, { collaborations: [work], proposals: [], permissionRequests: [], links: [] }), {});
  room.messages.push(item('new', 9));
  store.put('thread', room);
  assert.deepEqual(store.conversationOrder.project(room), { 'message:new': { sequence: 1, at: at(9) } });
});
