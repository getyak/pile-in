import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { access, mkdtemp, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { openFriendsService } from './friends-service.mjs';
import { digest } from './store.mjs';

const sourceOrigin = 'https://workspace.example';
const sourceId = 'sample-source';
const appleServerRetryMinimum = 15 * 60_000;
const randomToken = () => randomBytes(32).toString('base64url');

async function fixture(t, push = null) {
  const dataDir = await mkdtemp(join(tmpdir(), 'agentroom-friends-mobile-'));
  const codes = new Map();
  const notices = [];
  let clock = Date.now();
  const start = () => openFriendsService({
    dataDir, iosAppId: 'TESTTEAM12.com.getyak.agentroom.ios', clock: () => clock, sendCode: (email, code) => { codes.set(email, code); },
    sendPush: async (token, payload, collapseId) => {
      notices.push({ token, payload, collapseId });
      return push ? push(notices.length, payload) : 200;
    },
  });
  let service = await start();
  t.after(async () => { await service.close(); await rm(dataDir, { recursive: true, force: true }); });

  async function call(action, token, values = {}, { cookie, origin = service.origin } = {}) {
    const response = await fetch(service.origin + '/api/friends', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(origin && { Origin: origin }),
        ...(cookie && { Cookie: cookie }),
        ...(token && { Authorization: 'Bearer ' + token }) },
      body: JSON.stringify({ action, ...values }),
    });
    const accountCookie = response.headers.getSetCookie()[0]?.split(';')[0];
    return { status: response.status, ...(await response.json()), ...(accountCookie && { cookie: accountCookie }) };
  }

  async function login(name, browser = false) {
    const proof = browser ? null : randomToken();
    const email = name + '@example.test';
    const { challengeId } = await call('auth-start', proof, { email });
    const result = await call('auth-verify', proof, { challengeId, code: codes.get(email), name });
    assert.equal(result.status, 200);
    return { token: result.sessionToken, code: result.profile.code, cookie: result.cookie };
  }

  async function restart() {
    await service.close();
    service = await start();
  }

  return { call, login, notices, restart, databasePath: join(dataDir, 'friends.sqlite'),
    origin: () => service.origin, now: () => clock, addTime: ms => { clock += ms; } };
}

async function joinedGroup(call, sender, recipient) {
  assert.equal((await call('request', sender.token, { code: recipient.code, version: 0 })).status, 200);
  assert.equal((await call('respond', recipient.token, { code: sender.code, version: 1, decision: 'accept' })).status, 200);
  const { room } = await call('group-create', sender.token, {
    title: 'Friends group', people: [recipient.code], clientId: randomUUID(),
  });
  assert.equal((await call('group-answer', recipient.token, { groupId: room.id, decision: 'join' })).status, 200);
  return room.id;
}

test('associated domains open contact cards alongside invitations and Agent cards', async t => {
  const { origin } = await fixture(t);
  const response = await fetch(origin() + '/.well-known/apple-app-site-association');
  assert.equal(response.status, 200);
  const { applinks } = await response.json();
  assert.deepEqual(applinks.details[0].components, ['invite', 'card', 'contact'].map(field => ({
    '/': '/friends', '#': field + '=*',
  })));
});

test('mobile proof is usable only to verify the named source and ends at logout or expiry', async t => {
  const { call, login, addTime } = await fixture(t);
  const user = await login('owner');
  assert.equal((await call('mobile-proof', null, { sourceOrigin })).status, 401);
  const { proof } = await call('mobile-proof', user.token, { sourceOrigin });
  assert.match(proof, /^[A-Za-z0-9_-]{43}$/);
  assert.equal((await call('mobile-proof-check', proof, { sourceOrigin })).profile.code, user.code);
  assert.equal((await call('mobile-proof-check', proof, { sourceOrigin: 'https://another.example' })).status, 401);
  assert.equal((await call('mobile-source-list', proof)).status, 401);
  addTime(60_001);
  assert.equal((await call('mobile-proof-check', proof, { sourceOrigin })).status, 401);
  const next = await call('mobile-proof', user.token, { sourceOrigin });
  await call('auth-logout', user.token);
  assert.equal((await call('mobile-proof-check', next.proof, { sourceOrigin })).status, 401);
});

test('the private mobile directory is scoped to the same account and pins source origin', async t => {
  const { call, login } = await fixture(t);
  const owner = await login('owner'), other = await login('other');
  const snapshot = { sourceId, sourceOrigin, sourceName: 'My Mac', agents: [
    { id: 'roo', name: 'Roo', description: 'Private directory entry', status: 'available' },
  ] };
  assert.equal((await call('mobile-source-publish', owner.token, snapshot)).status, 200);
  assert.deepEqual((await call('mobile-source-list', owner.token)).sources[0].agents, snapshot.agents);
  assert.deepEqual((await call('mobile-source-list', other.token)).sources, []);
  assert.equal((await call('mobile-source-publish', owner.token, { ...snapshot, sourceOrigin: 'https://different.example' })).status, 409);
  assert.equal((await call('mobile-source-publish', owner.token, {
    ...snapshot, agents: [{ ...snapshot.agents[0], credential: 'not-a-directory-field' }],
  })).status, 400);
  assert.equal((await call('mobile-source-remove', other.token, { sourceId })).status, 200);
  assert.equal((await call('mobile-source-list', owner.token)).sources.length, 1);
  assert.equal((await call('mobile-source-remove', owner.token, { sourceId })).status, 200);
  assert.deepEqual((await call('mobile-source-list', owner.token)).sources, []);
});

test('repeated publication of a source uses the original workspace device', async t => {
  const { call, login, addTime } = await fixture(t);
  const source = await login('owner');
  addTime(61_000);
  const otherDevice = await login('owner');
  assert.equal(otherDevice.code, source.code);
  const published = { sourceId, sourceOrigin, sourceName: 'My Mac', agents: [] };
  assert.equal((await call('mobile-source-publish', source.token, published)).status, 200);
  assert.equal((await call('mobile-source-publish', otherDevice.token, { ...published, sourceName: 'Other Mac' })).status, 409);
  assert.equal((await call('mobile-source-publish', source.token, { ...published, sourceName: 'Renamed Mac' })).status, 200);
  const { sources } = await call('owned-agent-sources', otherDevice.token, { actorCode: source.code });
  assert.equal(sources[0].name, 'Renamed Mac');
  assert.equal(Object.hasOwn(sources[0], 'publisherDevice'), false);
});

const portraitAppearance = { color: 'violet', icon: 'auto', avatar: {
  version: 1, style: 'bottts', seed: 'synthetic-portrait', palette: 'violet', eyes: 'happy',
  mouth: 'smile01', top: 'antenna', motion: false,
} };

test('workspace avatar metadata and native portraits are scoped to the owning account', async t => {
  const { call, login } = await fixture(t);
  const owner = await login('avatar-owner'), outsider = await login('avatar-outsider');
  const agentId = 'agent-with-avatar';
  const agent = { id: agentId, name: 'Illustrated Agent', description: '', status: 'ready', appearance: portraitAppearance };
  assert.equal((await call('mobile-source-publish', owner.token, { sourceId, sourceOrigin, sourceName: 'Private Mac', agents: [agent] })).status, 200);
  assert.deepEqual((await call('mobile-source-list', owner.token)).sources[0].agents[0].appearance, portraitAppearance);
  assert.match((await call('mobile-source-portrait', owner.token, { sourceId, agentId })).portraitPng, /^iVBORw0KGgo/);
  assert.equal((await call('mobile-source-portrait', outsider.token, { sourceId, agentId })).status, 404);
  assert.equal((await call('mobile-source-remove', owner.token, { sourceId })).status, 200);
  assert.equal((await call('mobile-source-portrait', owner.token, { sourceId, agentId })).status, 404);
});

test('native workspace photos follow the current revision and have a device-bound publisher', async t => {
  const { call, login, addTime } = await fixture(t);
  const owner = await login('photo-owner');
  const agentId = 'photo-agent';
  const agent = { id: agentId, name: 'Photo Agent', description: '', status: 'ready', appearance: portraitAppearance };
  const publish = (portrait, actor = owner) => call('mobile-source-publish', actor.token, {
    sourceId, sourceOrigin, sourceName: 'Private Mac', agents: [{ ...agent, appearance: portrait }],
  });
  await publish(portraitAppearance);
  assert.match((await call('mobile-source-portrait', owner.token, { sourceId, agentId })).portraitPng, /^iVBORw0KGgo/);
  // A detailed 88px desktop thumbnail fits the wire limit at its original size.
  const { default: sharp } = await import('sharp');
  const image = await sharp(randomBytes(88 * 88 * 4), { raw: { width: 88, height: 88, channels: 4 } }).png().toBuffer();
  const portraitPng = image.toString('base64');
  assert.ok(image.length <= 32_000);
  const portrait = { color: 'teal', icon: 'auto', avatar: null, photo: '1'.repeat(64) };
  assert.deepEqual((await publish(portrait)).missingPhotoAgentIds, [agentId]);
  assert.equal((await call('mobile-source-portrait', owner.token, { sourceId, agentId })).portraitPng, undefined);
  const photo = { actorCode: owner.code, sourceId, agentId, revision: portrait.photo, portraitPng };
  addTime(61_000);
  const second = await login('photo-owner');
  assert.equal((await call('mobile-source-photo-publish', second.token, photo)).status, 404);
  assert.equal((await call('mobile-source-photo-publish', owner.token, { ...photo, portraitPng: 'iVBORw0KGgo=' })).status, 400);
  assert.equal((await call('mobile-source-photo-publish', owner.token, photo)).status, 200);
  assert.match((await call('mobile-source-portrait', second.token, { sourceId, agentId })).portraitPng, /^iVBORw0KGgo/);
  assert.deepEqual((await publish(portrait)).missingPhotoAgentIds, []);
  assert.equal((await publish(portraitAppearance)).status, 200);
  assert.deepEqual((await publish(portrait)).missingPhotoAgentIds, [agentId]);
  assert.equal((await publish({ ...portrait, photo: '2'.repeat(64) })).status, 200);
  assert.equal((await call('mobile-source-portrait', second.token, { sourceId, agentId })).portraitPng, undefined);
  assert.equal((await call('mobile-source-photo-publish', owner.token, photo)).status, 409);
});

test('only current group members with the Agent grant can read its avatar and only the publishing device can update it', async t => {
  const { call, login, addTime } = await fixture(t);
  const owner = await login('group-owner'), peer = await login('group-peer'), outsider = await login('group-outsider');
  const groupId = await joinedGroup(call, owner, peer);
  const agentId = randomUUID();
  assert.equal((await call('group-agent-add', owner.token, { groupId, agentId, name: 'Agent', access: 'source', recipients: [peer.code] })).status, 200);
  assert.deepEqual((await call('group-view', peer.token, { groupId })).room.avatarMembers, [owner.code, peer.code].sort());
  const fields = { groupId, agentId };
  const update = { ...fields, appearance: portraitAppearance };
  assert.equal((await call('group-agent-appearance', owner.token, update)).status, 200);
  assert.deepEqual((await call('group-view', peer.token, { groupId })).agents[0].appearance, portraitAppearance);
  const { portraitPng } = await call('group-agent-portrait', peer.token, fields);
  assert.match(portraitPng, /^iVBORw0KGgo/);
  const photo = { color: 'teal', icon: 'auto', avatar: null, photo: '1'.repeat(64) };
  assert.equal((await call('group-agent-appearance', owner.token, { ...fields, appearance: photo, portraitPng })).status, 200);
  assert.deepEqual((await call('group-view', peer.token, { groupId })).agents[0].appearance, photo);
  assert.match((await call('group-agent-portrait', peer.token, fields)).portraitPng, /^iVBORw0KGgo/);
  assert.equal((await call('group-agent-portrait', outsider.token, fields)).status, 403);
  addTime(61_000);
  const otherDevice = await login('group-owner');
  assert.equal((await call('group-agent-appearance', otherDevice.token, update)).status, 403);
  assert.equal((await call('group-agent-remove', owner.token, fields)).status, 200);
  assert.equal((await call('group-agent-portrait', peer.token, fields)).status, 403);
});

test('only the pinned verified account can read the owned Agent catalog', async t => {
  const { call, login, now, addTime } = await fixture(t);
  const owner = await login('owner');
  addTime(60_001);
  const browser = await login('owner', true);
  const stranger = await login('stranger', true);
  const agents = [{ id: 'roo', name: 'Roo', description: 'Research Agent', status: 'ready' }];
  assert.equal(browser.code, owner.code);
  assert.equal((await call('mobile-source-publish', owner.token, { sourceId, sourceOrigin, sourceName: 'My Mac', agents })).status, 200);

  const actor = { actorCode: owner.code };
  const pin = { ...actor, key: `directory/${sourceId}/roo`, version: 0, field: 'pinned', value: true };
  assert.equal((await call('conversation-preferences-set', owner.token, pin)).status, 200);
  assert.equal((await call('conversation-preferences-set', null, { ...pin, actorCode: stranger.code }, stranger)).status, 403);
  assert.equal((await call('conversation-preferences-set', null, { ...pin, field: 'archived' }, browser)).status, 400);
  assert.equal((await call('conversation-preferences-set', null, { ...pin, version: 1, value: false }, browser)).status, 200);
  const native = await call('owned-agent-sources', owner.token, actor, { origin: null });
  const web = await call('owned-agent-sources', null, actor, browser);
  const expected = [{ id: sourceId, name: 'My Mac', agents, updatedAt: new Date(now()).toISOString() }];
  assert.deepEqual(native, { status: 200, sources: expected });
  assert.deepEqual(web, { status: 200, sources: expected });
  assert.deepEqual((await call('mobile-source-list', owner.token)).sources, [{ ...expected[0], origin: sourceOrigin }]);
  assert.equal((await call('mobile-source-list', null, {}, browser)).status, 401);

  assert.equal((await call('owned-agent-sources', null, actor)).status, 401);
  const { proof } = await call('mobile-proof', owner.token, { sourceOrigin });
  assert.equal((await call('owned-agent-sources', proof, actor)).status, 401);
  assert.equal((await call('owned-agent-sources', owner.token)).status, 409);
  assert.equal((await call('owned-agent-sources', null, { actorCode: owner.code.toLowerCase() }, browser)).status, 409);
  assert.equal((await call('owned-agent-sources', null, actor, stranger)).status, 409);
  assert.deepEqual((await call('owned-agent-sources', null, { actorCode: stranger.code }, stranger)).sources, []);
  assert.equal((await call('owned-agent-sources', null, actor, { ...browser, origin: null })).status, 403);
  assert.equal((await call('owned-agent-sources', null, actor, { ...browser, origin: 'https://unrelated.example' })).status, 403);
  assert.equal((await call('owned-agent-sources', null, { ...actor, sourceOrigin }, browser)).status, 400);
  assert.equal((await call('auth-logout', null, actor, browser)).status, 200);
  assert.equal((await call('owned-agent-sources', null, actor, browser)).status, 401);
});

test('the private thread index commits complete snapshots from the publishing Mac and authorizes the original thread only', async t => {
  const { call, login, now, addTime, restart } = await fixture(t);
  const mac = await login('index-owner');
  addTime(61_000);
  const phone = await login('index-owner');
  addTime(61_000);
  const browser = await login('index-owner', true);
  const outsider = await login('other-owner', true);
  const actorCode = mac.code;
  const agent = { id: 'agent_pi', name: 'Pi', description: '', status: 'ready' };
  const publish = agents => call('mobile-source-publish', mac.token, { sourceId, sourceOrigin, sourceName: 'Owner Mac', agents });
  const index = (device = browser, fields = {}) => call('owned-agent-thread-index', null, { actorCode: device.code, ...fields }, device);
  const write = (generation, batch, threads, complete, owner = mac, previous = null) =>
    call('mobile-source-thread-index', owner.token, { actorCode, sourceId, generation, previous, batch, threads, complete });
  const preference = (thread, version = 0) => call('conversation-preferences-set', phone.token, {
    actorCode, key: `workspace/${sourceId}/${thread}`, version, field: 'archived', value: true,
  });
  const first = await publish([agent]);
  assert.equal(first.status, 200);
  assert.equal(first.threadIndexGeneration, null);
  const initial = randomUUID();
  const live = { id: 'thread_live', agentId: agent.id, title: 'Original thread', updatedAt: now(), readSequence: 5, readBaseline: 3 };
  const older = { id: 'thread_older', agentId: agent.id, title: 'Another original thread', updatedAt: now() - 1000 };
  assert.equal((await write(initial, 0, [live], false, phone)).status, 404);
  assert.equal((await write(initial, 0, [{ ...live, agentId: 'unpublished' }], false)).status, 400);
  assert.equal((await write(initial, 0, [{ ...live, readSequence: -1 }], false)).status, 400);
  assert.equal((await write(initial, 0, [{ ...live, readBaseline: 6 }], false)).status, 400);
  assert.equal((await write(initial, 0, [live], false)).status, 200);
  assert.equal((await write(initial, 0, [older], false)).status, 409);
  assert.equal((await preference(live.id)).status, 403);
  assert.equal((await write(initial, 2, [older], true)).status, 409);
  assert.equal((await write(initial, 1, [older], true)).status, 200);
  assert.equal((await write(initial, 1, [older], true)).status, 409);
  assert.equal((await preference(live.id)).status, 200);
  assert.equal((await preference('forged')).status, 403);
  assert.deepEqual((await index()).threads, []);

  const hello = { actorCode, sourceId, epoch: 1, claim: randomToken() };
  assert.equal((await call('owned-workspace-claim', mac.token, hello)).status, 200);
  const ready = await index();
  assert.deepEqual(ready.threads.map(thread => [thread.sourceId, thread.id, thread.online]), [[sourceId, live.id, true], [sourceId, older.id, true]]);
  assert.deepEqual((await index(browser, { before: { updatedAt: live.updatedAt, sourceId, threadId: live.id } })).threads.map(thread => thread.id), [older.id]);
  assert.deepEqual(ready.threads.map(thread => [thread.readSequence, thread.readBaseline]), [[5, 3], [undefined, undefined]]);
  assert.deepEqual((await index(outsider)).threads, []);
  assert.equal((await index(outsider, { actorCode })).status, 409);
  addTime(61_000);
  const offline = await index();
  assert.deepEqual(offline.threads.map(thread => thread.online), [false, false]);
  assert.equal(offline.snapshot, ready.snapshot);
  assert.equal(offline.threads[0].appearance, undefined); // Older publishers have no appearance.

  const update = await publish([{ ...agent, appearance: portraitAppearance }]);
  assert.equal(update.threadIndexGeneration, initial);
  const updated = await index();
  assert.equal(updated.threads[0].online, false);
  assert.deepEqual(updated.threads[0].appearance, portraitAppearance);
  assert.notEqual(updated.snapshot, offline.snapshot);
  const next = await index(browser, { before: { updatedAt: live.updatedAt, sourceId, threadId: live.id } });
  assert.equal(next.snapshot, updated.snapshot);
  assert.deepEqual(next.threads[0].appearance, portraitAppearance);

  const pending = randomUUID();
  assert.equal((await write(pending, 0, [{ ...live, readSequence: 6, readBaseline: 6 }], false, mac, initial)).status, 200);
  assert.equal((await index()).threads.length, 2);
  assert.equal((await index()).threads[0].readSequence, 5);
  assert.equal((await write(randomUUID(), 0, [], true)).status, 409);
  await restart();
  assert.equal((await index()).threads.length, 2);
  assert.equal((await write(pending, 1, [], true, mac, initial)).status, 200);
  assert.deepEqual((await index()).threads.map(thread => [thread.readSequence, thread.readBaseline]), [[6, 3]]);
  assert.equal((await preference(older.id)).status, 403);
  assert.equal((await publish([])).status, 200);
  assert.deepEqual((await index()).threads, []);
  assert.equal((await publish([agent])).status, 200);
  assert.equal((await preference(live.id, 1)).status, 403);
  assert.equal((await call('owned-agent-source-remove', null, { actorCode, sourceId }, browser)).status, 200);
  assert.equal((await write(randomUUID(), 0, [], true, mac, pending)).status, 403);
});

test('owned thread cursors keep every older chat even when timestamps are equal', async t => {
  const { call, login, now, addTime } = await fixture(t);
  const mac = await login('many-threads');
  addTime(61_000);
  const browser = await login('many-threads', true);
  const agentId = 'agent_pi', actorCode = mac.code, generation = randomUUID();
  const threads = Array.from({ length: 53 }, (_, i) => ({
    id: 'thread-' + String(i + 1).padStart(3, '0'), agentId, title: 'Original history', updatedAt: now(),
  }));
  const message = { id: 'older', role: 'assistant', text: 'Previous result', createdAt: new Date(now()).toISOString() };
  const historyVersion = digest(digest('') + JSON.stringify(message));
  Object.assign(threads[0], { historyVersion, readSequence: 1 });
  assert.equal((await call('mobile-source-publish', mac.token, { sourceId, sourceOrigin, sourceName: 'Mac',
    agents: [{ id: agentId, name: 'Pi', description: '', status: 'ready' }] })).status, 200);
  assert.equal((await call('mobile-source-thread-index', mac.token, { actorCode, sourceId, generation, previous: null,
    batch: 0, threads: threads.slice(0, 50), complete: false })).status, 200);
  assert.equal((await call('mobile-source-thread-index', mac.token, { actorCode, sourceId, generation, previous: null,
    batch: 1, threads: threads.slice(50), complete: true })).status, 200);
  assert.equal((await call('owned-workspace-claim', mac.token, { actorCode, sourceId, epoch: 1, claim: randomToken() })).status, 200);
  const target = { actorCode, sourceId, agentId, threadId: threads[0].id };
  assert.equal((await call('owned-history-append', mac.token, { ...target, generation,
    previousHash: digest(''), messages: [message], complete: true })).status, 200);
  addTime(61_000);
  const first = await call('owned-agent-thread-index', null, { actorCode }, browser);
  assert.equal(first.threads.length, 50);
  const second = await call('owned-agent-thread-index', null, { actorCode, before: first.nextCursor }, browser);
  assert.equal(second.threads.length, 3);
  assert.equal(second.threads.at(-1).historyVersion, historyVersion);
  assert.deepEqual(second.threads.at(-1).preview, { kind: 'text', text: message.text, mine: false, at: Date.parse(message.createdAt) });
  assert.ok(first.threads.every(row => !('preview' in row)));
  const offline = await call('owned-history-read', null, target, browser);
  assert.equal(offline.online, false);
  assert.deepEqual(offline.thread.messages, [message]);
  assert.equal(second.nextCursor, undefined);
  assert.equal(second.snapshot, first.snapshot);
  assert.deepEqual([...first.threads, ...second.threads].map(thread => thread.id), threads.map(thread => thread.id).reverse());
  const key = `workspace/${sourceId}/${threads[0].id}`;
  assert.equal((await call('conversation-preferences-set', mac.token, { actorCode, key, version: 0, field: 'pinned', value: true })).status, 200);
  const pinned = await call('owned-agent-thread-index', null, { actorCode }, browser);
  assert.notEqual(pinned.snapshot, first.snapshot);
  assert.equal(pinned.threads[0].id, threads[0].id);
  const tail = await call('owned-agent-thread-index', null, { actorCode, before: pinned.nextCursor }, browser);
  assert.equal(tail.snapshot, pinned.snapshot);
  assert.deepEqual([...pinned.threads, ...tail.threads].map(row => row.id).sort(), threads.map(row => row.id));
  await call('owned-workspace-withdraw', mac.token, { actorCode, sourceId, epoch: 1 });
  assert.deepEqual((await call('owned-agent-thread-index', null, { actorCode }, browser)).threads, []);
});

test('the owned catalog reflects renames and removal by source ID and keeps duplicate names', async t => {
  const { call, login, now, addTime } = await fixture(t);
  const owner = await login('owner');
  const agent = { id: 'roo', name: 'Roo', description: '', status: 'unknown' };
  const first = { sourceId, sourceOrigin, sourceName: 'My Mac', agents: [agent, { ...agent, id: 'roo-copy' }] };
  const second = { ...first, sourceId: 'second-source', sourceOrigin: 'https://another.example' };
  const publish = snapshot => call('mobile-source-publish', owner.token, snapshot);
  const list = () => call('owned-agent-sources', owner.token, { actorCode: owner.code });
  assert.equal((await publish(first)).status, 200);
  assert.equal((await publish(second)).status, 200);
  let result = await list();
  assert.deepEqual(result.sources?.map(source => [source.id, source.name]), [[sourceId, 'My Mac'], ['second-source', 'My Mac']]);
  assert.deepEqual(result.sources[0].agents, first.agents);
  const originalObservation = result.sources[1].updatedAt;

  addTime(1000);
  const renamed = { ...first, sourceName: 'Renamed Mac', agents: [{ ...agent, name: 'Renamed Roo' }] };
  assert.equal((await publish(renamed)).status, 200);
  result = await list();
  assert.deepEqual(result.sources, [
    { id: 'second-source', name: 'My Mac', agents: second.agents, updatedAt: originalObservation },
    { id: sourceId, name: 'Renamed Mac', agents: renamed.agents, updatedAt: new Date(now()).toISOString() },
  ]);
  assert.equal((await call('mobile-source-remove', owner.token, { sourceId })).status, 200);
  assert.deepEqual((await list()).sources, [result.sources[0]]);
});

test('retirement persists past publisher retries and revokes the Web relay and iPhone proof', async t => {
  const { call, login, restart, addTime } = await fixture(t);
  const mac = await login('owner');
  addTime(61_000);
  const web = await login('owner', true);
  const outsider = await login('outsider', true);
  const actor = { actorCode: mac.code, sourceId };
  const agent = { id: 'roo', name: 'Roo', description: '', status: 'ready' };
  const snapshot = { sourceId, sourceOrigin, sourceName: 'Mac source', agents: [agent] };
  const hello = { ...actor, epoch: 1, claim: randomToken() };
  const submit = { ...actor, agentId: agent.id, operation: 'open', clientId: randomUUID() };
  const remove = session => call('owned-agent-source-remove', null, actor, session);
  const publish = (fields = snapshot) => call('mobile-source-publish', mac.token, fields);
  const verify = (proof, id) => call('mobile-proof-check', proof, { sourceOrigin, ...(id && { sourceId: id }) });

  assert.equal((await publish()).status, 200);
  const { proof } = await call('mobile-proof', mac.token, { sourceOrigin });
  assert.equal((await verify(proof)).status, 200);
  assert.equal((await call('owned-workspace-claim', mac.token, hello)).status, 200);
  const { requestId } = await call('owned-workspace-submit', null, submit, web);
  assert.equal((await call('owned-workspace-claim', mac.token, hello)).request.id, requestId);
  assert.equal((await remove({ ...web, origin: 'https://other.example' })).status, 403);
  assert.equal((await remove(outsider)).status, 409);
  assert.equal((await remove(web)).status, 200);
  assert.equal((await remove(web)).status, 200);

  assert.deepEqual((await call('mobile-source-list', mac.token)).sources, []);
  assert.equal((await call('owned-workspace-result', null, { ...actor, requestId }, web)).status, 404);
  assert.equal((await call('owned-workspace-claim', mac.token, { ...hello, epoch: 2 })).status, 404);
  assert.equal((await call('owned-workspace-finish', mac.token, { ...hello, requestId, result: { unavailable: true } })).status, 404);
  assert.equal((await verify(proof)).status, 403);
  assert.equal((await verify(proof, sourceId)).error?.code, 'mobile_source_retired');
  assert.deepEqual((await call('mobile-source-list', mac.token, { knownSourceIds: ['other', sourceId, sourceId] })).retiredSourceIds, [sourceId]);
  assert.equal((await call('mobile-source-list', mac.token, { knownSourceIds: [false] })).status, 400);
  assert.deepEqual((await call('mobile-source-list', (await login('another-native')).token, { knownSourceIds: [sourceId] })).retiredSourceIds, []);
  assert.equal((await publish()).error?.code, 'mobile_source_retired');

  await restart();
  assert.equal((await publish({ ...snapshot, sourceOrigin: 'https://new-address.example' })).error?.code, 'mobile_source_retired');
  const fresh = { ...snapshot, sourceId: 'fresh-source' };
  assert.equal((await verify(proof, fresh.sourceId)).status, 403);
  assert.equal((await publish(fresh)).status, 200);
  assert.equal((await verify(proof, fresh.sourceId)).status, 200);
  assert.equal((await verify(proof)).status, 403, 'a legacy proof must not restore access to a retired source at the same address');
  assert.equal((await verify(proof, sourceId)).status, 403);
  assert.deepEqual((await call('mobile-source-list', mac.token)).sources.map(source => source.id), [fresh.sourceId]);
});

test('a verified Web session receives the result only from its opted-in workspace device', async t => {
  const { call, login, addTime } = await fixture(t);
  const mac = await login('workspace-owner');
  addTime(61_000);
  const otherMac = await login('workspace-owner');
  addTime(61_000);
  const web = await login('workspace-owner', true);
  addTime(61_000);
  const secondTab = await login('workspace-owner', true);
  const outsider = await login('outsider', true);
  const actor = { actorCode: mac.code, sourceId };
  const worker = (action, values, device = mac) => call('owned-workspace-' + action, device.token, { ...actor, ...values });
  const browser = (action, values, device = web, profile = actor) =>
    call('owned-workspace-' + action, null, { ...profile, ...values }, device);
  const hello = { ...actor, epoch: 1, claim: randomToken() };
  const selected = { id: 'agent_pi', name: 'Pi', description: '', status: 'ready' };
  await call('mobile-source-publish', mac.token, { sourceId, sourceOrigin, sourceName: 'Mac source', agents: [selected] });
  const unopenedSource = sourceId + '_unopened';
  await call('mobile-source-publish', mac.token, { sourceId: unopenedSource, sourceOrigin, sourceName: 'Another source', agents: [selected] });
  assert.equal((await worker('withdraw', { sourceId: unopenedSource, epoch: 1 })).status, 200);
  assert.equal((await worker('claim', { ...hello, sourceId: unopenedSource })).status, 409);
  const open = { agentId: selected.id, operation: 'open', clientId: randomUUID() };
  assert.equal((await browser('submit', open)).status, 503);
  assert.equal((await worker('claim', hello, otherMac)).status, 404);
  assert.equal((await browser('claim', hello)).status, 401);
  assert.deepEqual(await worker('claim', hello), { status: 200, request: null });
  assert.equal((await worker('submit', { ...open, agentId: 'unpublished' })).status, 404);
  assert.equal((await browser('submit', open, outsider, { ...actor, actorCode: outsider.code })).status, 404);
  assert.equal((await browser('submit', { ...open, agentId: 'unpublished' })).status, 404);
  const admitted = await browser('submit', open);
  assert.equal(admitted.status, 200);
  assert.equal((await browser('submit', open)).requestId, admitted.requestId);
  assert.equal((await browser('submit', { ...open, operation: 'read', threadId: 'other' })).status, 409);
  const scope = { requestId: admitted.requestId };
  assert.equal((await browser('result', scope, secondTab)).status, 404);
  assert.deepEqual(await browser('result', scope), { status: 200, state: 'waiting' });
  const claimed = await worker('claim', hello);
  assert.deepEqual(claimed.request, { id: admitted.requestId, ...open });
  assert.deepEqual(await worker('claim', { ...hello, claim: randomToken() }), { status: 200, request: null });

  const thread = { id: 'thread_owner', agentId: selected.id, title: 'Mac thread', messages: [] };
  const answer = { ...hello, ...scope, result: { thread: { ...thread, privateMetadata: 'ignored' } } };
  assert.equal((await worker('finish', { ...answer, claim: randomToken() })).status, 404);
  assert.equal((await worker('finish', answer)).status, 200);
  assert.equal((await worker('finish', answer)).status, 200);
  assert.deepEqual(await browser('result', scope), { status: 200, state: 'complete', thread });

  const send = { ...open, operation: 'send', threadId: thread.id, clientId: randomUUID(), text: 'Continue on the same Mac' };
  const withdrawn = await browser('submit', send);
  assert.equal(withdrawn.status, 200);
  assert.equal((await worker('withdraw', { epoch: 1 })).status, 200);
  assert.equal((await browser('result', scope)).status, 404);
  assert.equal((await browser('result', { requestId: withdrawn.requestId })).status, 404);
  assert.equal((await browser('submit', send)).status, 404);
  assert.equal((await worker('claim', hello)).status, 409);
  const reenrolled = { ...hello, epoch: 2 };
  assert.deepEqual(await worker('claim', reenrolled), { status: 200, request: null });
  const queued = await browser('submit', send);
  const nextClaim = await worker('claim', reenrolled);
  assert.equal(nextClaim.request.id, queued.requestId);
  assert.equal((await call('auth-logout', null, { actorCode: mac.code }, web)).status, 200);
  assert.equal((await worker('finish', { ...answer, epoch: 2, requestId: queued.requestId })).status, 404);
  assert.deepEqual(await worker('claim', reenrolled), { status: 200, request: null });
  assert.equal((await browser('result', scope)).status, 401);
  const sourceLogoutRequest = await browser('submit', open, secondTab);
  assert.equal(sourceLogoutRequest.status, 200);
  assert.equal((await call('auth-logout', mac.token, { actorCode: mac.code })).status, 200);
  assert.equal((await browser('result', { requestId: sourceLogoutRequest.requestId }, secondTab)).status, 404);
  assert.equal((await browser('submit', { ...open, clientId: randomUUID() }, secondTab)).status, 503);
  const catalog = await call('owned-agent-sources', null, { actorCode: mac.code }, secondTab);
  assert.deepEqual(catalog.sources.find(source => source.id === sourceId).webChat, { online: false });
});

test('owned agent limits stay scoped to one login and project only service display facts', async t => {
  const { call, login, addTime } = await fixture(t);
  const mac = await login('workspace-limits');
  addTime(61_000);
  const phone = await login('workspace-limits');
  const actor = { actorCode: mac.code, sourceId };
  const agent = { id: 'agent_codex', name: 'Codex', description: '', status: 'ready' };
  const presence = { ...actor, epoch: 1, claim: randomToken() };
  const request = { ...actor, agentId: agent.id, operation: 'agent-info', clientId: randomUUID() };
  assert.equal((await call('mobile-source-publish', mac.token, { sourceId, sourceName: 'Mac', agents: [agent] })).status, 200);
  await call('owned-workspace-claim', mac.token, presence);
  assert.equal((await call('owned-workspace-submit', phone.token, { ...request, text: 'invalid' })).status, 400);
  const { requestId } = await call('owned-workspace-submit', phone.token, request);
  assert.equal((await call('owned-workspace-claim', mac.token, presence)).request.id, requestId);
  const windows = [{ remainingPercent: 0, windowMinutes: 300, resetsAt: '2026-12-12T10:00:00.000Z' },
    { remainingPercent: 81, windowMinutes: 10080, resetsAt: null }];
  const agentInfo = { model: 'test-model', privateID: 'omit', quota: { status: 'available', binding: 'omit',
    windows: [...windows, { remainingPercent: 101 }], credits: { balance: '12.50', privateID: 'omit' } } };
  const finish = agentId => call('owned-workspace-finish', mac.token, { ...presence, requestId, result: { agentId, agentInfo } });
  assert.equal((await finish('different')).status, 400);
  assert.equal((await finish(agent.id)).status, 200);
  assert.equal((await call('owned-workspace-result', mac.token, { ...actor, requestId })).status, 404);
  const result = await call('owned-workspace-result', phone.token, { ...actor, requestId });
  assert.deepEqual(result.agentInfo.quota.windows, windows);
  assert.equal(result.agentInfo.quota.credits.balance, '12.50');
  assert.equal(JSON.stringify(result).includes('omit'), false);
  assert.equal(result.thread, undefined);
});

test('revoking a native login removes its claimed workspace work without disabling another login', async t => {
  const { call, login, addTime } = await fixture(t);
  const mac = await login('workspace-sessions');
  addTime(61_000);
  const phone = await login('workspace-sessions');
  addTime(61_000);
  const other = await login('workspace-sessions');
  const actor = { actorCode: mac.code, sourceId };
  const agent = { id: 'agent_pi', name: 'Pi', description: '', status: 'ready' };
  const presence = { ...actor, epoch: 1, claim: randomToken() };
  const opening = { ...actor, agentId: agent.id, operation: 'open', clientId: randomUUID() };
  assert.equal((await call('mobile-source-publish', mac.token, { sourceId, sourceName: 'Mac source', agents: [agent] })).status, 200);
  assert.deepEqual(await call('owned-workspace-claim', mac.token, presence), { status: 200, request: null });
  const { requestId } = await call('owned-workspace-submit', phone.token, opening);
  assert.ok(requestId);
  assert.equal((await call('owned-workspace-claim', mac.token, presence)).request.id, requestId);
  assert.equal((await call('owned-workspace-result', other.token, { ...actor, requestId })).status, 404);

  const { sessions } = await call('auth-sessions', phone.token, { actorCode: mac.code });
  const { id: sessionId } = sessions.find(session => session.current);
  assert.equal((await call('auth-revoke-session', other.token, { actorCode: mac.code, sessionId })).status, 200);
  assert.equal((await call('owned-workspace-finish', mac.token, { ...presence, requestId, result: { unavailable: true } })).status, 404);
  assert.deepEqual(await call('owned-workspace-claim', mac.token, presence), { status: 200, request: null });
  assert.equal((await call('owned-workspace-result', phone.token, { ...actor, requestId })).status, 401);

  const admitted = await call('owned-workspace-submit', other.token, opening);
  assert.equal(admitted.status, 200);
  assert.notEqual(admitted.requestId, requestId);
  assert.equal((await call('owned-workspace-claim', mac.token, presence)).request.id, admitted.requestId);

  addTime(30_001);
  const catalog = await call('mobile-source-list', other.token);
  assert.deepEqual(catalog.sources.find(source => source.id === sourceId).webChat, { online: false });
  assert.equal((await call('owned-workspace-submit', other.token, { ...opening, clientId: randomUUID() })).status, 503);
});

test('owned Web approval previews require exact publisher, session, epoch and fresh opt-in', async t => {
  const { call, login, now, addTime, restart, databasePath } = await fixture(t);
  const mac = await login('approval-owner');
  addTime(61_000);
  const otherMac = await login('approval-owner');
  addTime(61_000);
  const web = await login('approval-owner', true);
  addTime(61_000);
  const secondTab = await login('approval-owner', true);
  const outsider = await login('approval-outsider', true);
  const scope = { actorCode: mac.code, sourceId };
  const worker = (action, values, device = mac) => call('owned-workspace-' + action, device.token, { ...scope, ...values });
  const browser = (action, values, session = web, actorCode = mac.code) =>
    call('owned-workspace-' + action, null, { ...scope, ...values, actorCode }, session);
  const publish = agents => call('mobile-source-publish', mac.token, { sourceId, sourceOrigin, sourceName: 'Approval Mac', agents });
  const catalog = () => call('owned-agent-sources', null, { actorCode: mac.code }, web);
  const agent = { id: 'agent_pi', name: 'Pi', description: '', status: 'ready' };
  assert.equal((await publish([agent])).status, 200);
  const hello = { epoch: 1, claim: randomToken() };
  assert.deepEqual(await worker('claim', hello), { status: 200, request: null });
  const previousSchema = new DatabaseSync(databasePath);
  try { previousSchema.exec('ALTER TABLE owned_workspace_presence DROP COLUMN approval_preview_seen_at'); }
  finally { previousSchema.close(); }
  await restart();
  assert.deepEqual((await catalog()).sources[0].webChat, { online: true });
  assert.equal((await catalog()).sources[0].webApprovalPreview, undefined);
  const command = () => ({ operation: 'approval-preview', clientId: randomUUID() });
  assert.equal((await browser('submit', command())).status, 404);
  const optedIn = { ...hello, epoch: 2, approvalPreview: true };
  assert.equal((await worker('claim', optedIn, otherMac)).status, 404);
  assert.equal((await browser('claim', optedIn)).status, 401);
  assert.equal((await worker('claim', { ...optedIn, approvalPreview: 'true' })).status, 400);
  assert.deepEqual(await worker('claim', optedIn), { status: 200, request: null });
  assert.deepEqual((await catalog()).sources[0].webApprovalPreview, { online: true });
  assert.equal((await browser('submit', command(), outsider, outsider.code)).status, 404);
  assert.equal((await browser('submit', command(), outsider)).status, 409);
  assert.equal((await worker('submit', command())).status, 404);
  assert.equal((await browser('submit', { ...command(), agentId: agent.id })).status, 400);
  const request = command();
  const submitted = await browser('submit', request);
  assert.equal(submitted.status, 200);
  const { requestId } = submitted;
  assert.deepEqual((await worker('claim', optedIn)).request, { id: requestId, ...request });
  assert.equal((await browser('result', { requestId }, secondTab)).status, 404);
  const summary = { id: 'dec_test', threadId: 'thread_test', agentId: agent.id, category: 'provider',
    originalAppOnly: true, createdAt: '2026-01-04T00:00:00.000Z' };
  const finish = { ...optedIn, approvalPreview: undefined, requestId };
  assert.equal((await worker('finish', { ...finish, result: { approvals: [{ ...summary, agentId: 'unpublished' }] } })).status, 400);
  assert.equal((await worker('finish', { ...finish, result: { approvals: [{ ...summary, category: 'freeform' }] } })).status, 400);
  assert.equal((await worker('finish', { ...finish, result: { approvals: [{ ...summary, preview: 'private-body', choices: ['repair'], title: '/private/path' }] } })).status, 200);
  assert.deepEqual(await browser('result', { requestId }), { status: 200, state: 'complete', approvals: [summary] });
  const pending = await browser('submit', command());
  assert.equal((await worker('claim', optedIn)).request.id, pending.requestId);
  assert.equal((await publish([{ ...agent, name: 'Renamed Pi' }])).status, 200);
  assert.deepEqual(await browser('result', { requestId }), { status: 200, state: 'complete', approvals: [summary] });
  assert.equal((await publish([])).status, 200);
  assert.equal((await browser('result', { requestId })).status, 404);
  assert.equal((await publish([agent])).status, 200);
  assert.equal((await browser('result', { requestId })).status, 404);
  assert.equal((await worker('finish', { ...finish, requestId: pending.requestId, result: { approvals: [summary] } })).status, 404);
  const restored = await browser('submit', command());
  assert.equal((await worker('claim', optedIn)).request.id, restored.requestId);
  assert.equal((await worker('finish', { ...finish, requestId: restored.requestId, result: { approvals: [summary] } })).status, 200);
  assert.deepEqual(await browser('result', { requestId: restored.requestId }), { status: 200, state: 'complete', approvals: [summary] });
  addTime(30_001);
  assert.deepEqual((await catalog()).sources[0].webApprovalPreview, { online: false });
  // A rolled-back Friends broker can refresh the ordinary heartbeat only.
  const olderBroker = new DatabaseSync(databasePath);
  try { olderBroker.prepare('UPDATE owned_workspace_presence SET seen_at=? WHERE source_id=?').run(now(), sourceId); }
  finally { olderBroker.close(); }
  assert.deepEqual((await catalog()).sources[0].webChat, { online: true });
  assert.deepEqual((await catalog()).sources[0].webApprovalPreview, { online: false });
  assert.equal((await browser('result', { requestId: restored.requestId })).status, 503);
  assert.equal((await browser('submit', command())).status, 503);
  assert.deepEqual(await worker('claim', optedIn), { status: 200, request: null });
  assert.equal((await browser('result', { requestId: restored.requestId })).status, 404);
  const disabled = { ...hello, epoch: 3 };
  assert.deepEqual(await worker('claim', disabled), { status: 200, request: null });
  assert.equal((await worker('claim', optedIn)).status, 409);
  assert.equal((await worker('finish', { ...finish, result: { approvals: [summary] } })).status, 404);
  assert.equal((await browser('result', { requestId })).status, 404);
  assert.equal((await browser('submit', command())).status, 404);
  assert.equal((await catalog()).sources[0].webApprovalPreview, undefined);
  const reopened = { ...optedIn, epoch: 4 };
  assert.deepEqual(await worker('claim', reopened), { status: 200, request: null });
  const revoked = await browser('submit', command());
  assert.equal(revoked.status, 200);
  const claimed = await worker('claim', reopened);
  assert.equal(claimed.request.id, revoked.requestId);
  assert.equal((await call('owned-agent-source-remove', null, scope, web)).status, 200);
  assert.equal((await worker('finish', { ...finish, epoch: 4, requestId: revoked.requestId, result: { approvals: [summary] } })).status, 404);
  assert.equal((await browser('result', { requestId: revoked.requestId })).status, 404);
  assert.deepEqual((await catalog()).sources, []);
  assert.equal((await publish([agent])).status, 403);
});

test('owned Web room approvals require a private reviewed action and a bounded publisher authorization', async t => {
  const { call, login, addTime } = await fixture(t);
  const mac = await login('web-room-owner');
  addTime(61_000);
  const otherMac = await login('web-room-owner');
  addTime(61_000);
  const web = await login('web-room-owner', true);
  addTime(61_000);
  const otherBrowser = await login('web-room-owner', true);
  const outsider = await login('web-room-outsider', true);
  const scope = { actorCode: mac.code, sourceId };
  const native = (operation, fields, device = mac) => call('owned-workspace-' + operation, device.token, { ...scope, ...fields });
  const browser = (operation, fields, device = web) => call('owned-workspace-' + operation, null, { ...scope, ...fields }, device);
  const agent = id => ({ id, name: id, description: '', status: 'ready' });
  assert.equal((await call('mobile-source-publish', mac.token, { sourceId, sourceOrigin, sourceName: 'Mac',
    agents: [agent('agent_pi'), agent('agent_codex')] })).status, 200);
  const source = { epoch: 1, claim: randomToken() };
  const heartbeat = { ...source, approvalPreview: true, approvalDecisions: true };
  const detail = { operation: 'approval-detail', agentId: 'agent_pi', threadId: 'thread_owned', decisionId: 'dec_owned', clientId: randomUUID() };
  const review = { id: detail.decisionId, agentId: detail.agentId, threadId: detail.threadId, version: 1, kind: 'create-local-group',
    title: '本机协作', members: [{ id: 'agent_codex', name: 'Codex' }, { id: 'agent_pi', name: 'Pi' }, { id: 'self', name: '本人' }] };
  assert.equal((await native('claim', { ...source, approvalPreview: true })).status, 200);
  assert.equal((await browser('submit', detail)).status, 404);
  assert.equal((await native('claim', heartbeat, otherMac)).status, 404);
  assert.equal((await native('claim', heartbeat)).status, 200);
  assert.equal((await browser('submit', detail, outsider)).status, 409);
  assert.equal((await browser('submit', { ...detail, actorCode: outsider.code }, outsider)).status, 404);
  const { requestId: reviewRequestId } = await browser('submit', detail);
  assert.ok(reviewRequestId);
  assert.deepEqual((await native('claim', heartbeat)).request, { id: reviewRequestId, ...detail });
  const detailResult = { approvalDetail: { ...review, preview: '/private/path' }, reviewTag: 'a'.repeat(64) };
  assert.equal((await native('finish', { ...source, requestId: reviewRequestId, result: { ...detailResult,
    approvalDetail: { ...review, members: [...review.members, { id: 'friend', name: 'Friend' }] } } })).status, 400);
  assert.equal((await native('finish', { ...source, requestId: reviewRequestId, result: detailResult })).status, 200);
  assert.deepEqual(await browser('result', { requestId: reviewRequestId }), { status: 200, state: 'complete', approvalDetail: review });
  assert.equal((await browser('result', { requestId: reviewRequestId }, otherBrowser)).status, 404);
  const answer = { operation: 'approval-answer', reviewRequestId, version: 1, choice: 'approve', clientId: randomUUID() };
  assert.equal((await browser('submit', answer, otherBrowser)).status, 404);
  assert.equal((await browser('submit', { ...answer, grantDuration: 'conversation_exact' })).status, 400);
  assert.equal((await browser('submit', { ...answer, version: 2 })).status, 409);
  const { requestId } = await browser('submit', answer);
  assert.ok(requestId);
  assert.equal((await browser('submit', answer)).requestId, requestId);
  assert.equal((await browser('submit', { ...answer, choice: 'reject' })).status, 409);
  assert.equal((await native('claim', heartbeat)).request.id, requestId);
  const gate = () => native('authorize-answer', { ...source, requestId });
  const receipt = { approvalReceipt: { state: 'recorded', choice: 'approve', version: 2, decidedAt: '2026-01-04T00:00:00.000Z' } };
  assert.equal((await native('finish', { ...source, requestId, result: receipt })).status, 400);
  const initial = await gate();
  assert.equal(initial.status, 200);
  assert.ok(initial.validForMs > 0 && initial.validForMs <= 5000);
  addTime(500);
  assert.equal((await gate()).validForMs, initial.validForMs - 500);
  assert.equal((await native('authorize-answer', { ...source, claim: randomToken(), requestId })).status, 404);
  addTime(initial.validForMs);
  assert.equal((await gate()).status, 404);
  assert.equal((await native('finish', { ...source, requestId, result: receipt })).status, 200);
  assert.deepEqual(await browser('result', { requestId }), { status: 200, state: 'complete', ...receipt });
  const timedOut = await browser('submit', { ...answer, clientId: randomUUID() });
  addTime(15_001);
  assert.equal((await native('claim', heartbeat)).request.id, timedOut.requestId);
  assert.equal((await native('authorize-answer', { ...source, requestId: timedOut.requestId })).status, 404);
  const unavailable = { approvalReceipt: { state: 'unavailable' } };
  assert.equal((await native('finish', { ...source, requestId: timedOut.requestId, result: unavailable })).status, 200);
  const pending = await browser('submit', { ...answer, clientId: randomUUID() });
  assert.equal((await native('claim', heartbeat)).request.id, pending.requestId);
  assert.equal((await call('auth-logout', null, { actorCode: mac.code }, web)).status, 200);
  assert.equal((await native('authorize-answer', { ...source, requestId: pending.requestId })).status, 404);
});

test('stalled approval previews across 20 sources preserve interactive workspace capacity', async t => {
  const { call, login, addTime } = await fixture(t);
  const mac = await login('workspace-budget');
  addTime(61_000);
  const web = await login('workspace-budget', true);
  const agent = { id: 'agent_pi', name: 'Pi', description: '', status: 'ready' };
  const sources = Array.from({ length: 20 }, (_, index) => `budget-${index}`);
  const claim = { epoch: 1, claim: randomToken(), approvalPreview: true };
  const browser = (action, sourceId, fields) =>
    call('owned-workspace-' + action, null, { actorCode: mac.code, sourceId, ...fields }, web);
  const worker = (action, sourceId, fields) =>
    call('owned-workspace-' + action, mac.token, { actorCode: mac.code, sourceId, ...fields });
  for (const sourceId of sources) {
    assert.equal((await call('mobile-source-publish', mac.token, { sourceId, sourceOrigin, sourceName: sourceId, agents: [agent] })).status, 200);
    assert.deepEqual(await worker('claim', sourceId, claim), { status: 200, request: null });
  }
  const requests = await Promise.all(sources.map(sourceId => browser('submit', sourceId,
    { operation: 'approval-preview', clientId: randomUUID() })));
  assert.ok(requests.every(result => result.status === 200));
  assert.equal((await browser('submit', sources[0], { operation: 'approval-preview', clientId: randomUUID() })).status, 429);
  let limited = false;
  for (let index = 0; index < 200 && !limited; index++) {
    const source = index % sources.length;
    const result = await browser('result', sources[source], { requestId: requests[source].requestId });
    if (result.status === 429) limited = true;
    else assert.deepEqual(result, { status: 200, state: 'waiting' });
  }
  assert.equal(limited, true);

  const interactive = { operation: 'open', agentId: agent.id, clientId: randomUUID() };
  const submitted = await browser('submit', sources[0], interactive);
  assert.equal(submitted.status, 200);
  assert.deepEqual(await worker('claim', sources[0], claim), { status: 200, request: { id: submitted.requestId, ...interactive } });
  assert.deepEqual(await browser('result', sources[0], { requestId: submitted.requestId }), { status: 200, state: 'waiting' });
  const { approvalPreview, ...lease } = claim;
  const thread = { id: 'thread_budget', agentId: agent.id, title: 'Conversation', messages: [] };
  assert.equal((await worker('finish', sources[0], { ...lease, requestId: submitted.requestId, result: { thread } })).status, 200);
  assert.deepEqual(await browser('result', sources[0], { requestId: submitted.requestId }), { status: 200, state: 'complete', thread });
});

test('mobile pushes contain no message content and deduplicate source and friend receipts', async t => {
  const { call, login, notices, origin, addTime } = await fixture(t);
  const owner = await login('owner'), friend = await login('friend');
  const phone = 'af'.repeat(32);
  assert.equal((await call('mobile-push-register', friend.token, { token: phone })).status, 200);
  await call('request', owner.token, { code: friend.code, version: 0 });
  assert.equal((await call('respond', friend.token, { code: owner.code, version: 1, decision: 'accept' })).status, 200);
  const message = { code: friend.code, text: 'personal content outside push', clientId: randomUUID() };
  assert.equal((await call('send', owner.token, message)).status, 200);
  assert.equal((await call('send', owner.token, message)).status, 200);
  assert.equal((await call('mobile-inbox', friend.token)).entries[0].text, message.text);
  assert.equal((await call('mobile-inbox', owner.token)).entries[0].code, friend.code);
  assert.equal((await call('mobile-inbox', null)).status, 401);
  assert.equal(notices.length, 1);
  assert.equal(notices[0].token, phone);
  assert.equal(notices[0].payload.kind, 'friend');
  assert.equal(notices[0].payload.noticeId, owner.code);
  assert.equal(notices[0].payload.recipientCode, friend.code);
  assert.equal(notices[0].payload.recipientService, digest(origin()));
  assert.ok(!JSON.stringify(notices).includes(message.text));

  const event = { sourceId, noticeId: 'approval-1', kind: 'approval' };
  assert.equal((await call('mobile-push-event', friend.token, event)).status, 400);
  await call('mobile-source-publish', friend.token, { sourceId, sourceOrigin, sourceName: 'Workspace', agents: [] });
  addTime(60_001);
  const separateSession = await login('friend');
  assert.equal(separateSession.code, friend.code);
  assert.equal((await call('mobile-push-event', separateSession.token, event)).status, 400);
  await call('mobile-push-event', friend.token, event);
  await call('mobile-push-event', friend.token, event);
  assert.equal(notices.length, 2);
  assert.equal(notices[1].payload.sourceId, sourceId);
  assert.equal(notices[1].payload.kind, 'approval');
  assert.equal(notices[1].payload.recipientCode, friend.code);
  assert.equal(notices[1].payload.recipientService, digest(origin()));
  await call('auth-logout', friend.token);
  await call('send', owner.token, { ...message, clientId: randomUUID() });
  assert.equal(notices.length, 2);
});

test('legacy approval publication is scoped once the original source device republishes', async t => {
  const { call, login, addTime, databasePath, notices } = await fixture(t);
  const publisher = await login('owner');
  addTime(60_001);
  const second = await login('owner');
  const source = { sourceId, sourceOrigin, sourceName: 'Old workspace', agents: [] };
  await call('mobile-push-register', publisher.token, { token: 'b1'.repeat(32) });
  await call('mobile-source-publish', publisher.token, source);
  const db = new DatabaseSync(databasePath);
  try { db.prepare('UPDATE mobile_sources SET publisher_device=NULL WHERE source_id=?').run(sourceId); }
  finally { db.close(); }
  const event = { sourceId, noticeId: 'legacy-source-approval', kind: 'approval' };
  assert.equal((await call('mobile-push-event', second.token, event)).status, 200);
  assert.equal(notices.length, 1);
  assert.equal((await call('mobile-source-publish', publisher.token, source)).status, 200);
  assert.equal((await call('mobile-push-event', second.token, { ...event, noticeId: 'after-republish' })).status, 400);
  assert.equal(notices.length, 1);
});

test('a new Friends group message notifies each joined recipient device once with a scoped route', async t => {
  const { call, login, notices, addTime, databasePath, origin } = await fixture(t);
  const sender = await login('sender');
  const recipient = await login('recipient');
  addTime(60_001);
  const otherPhone = await login('recipient');
  const invited = await login('invited');
  addTime(60_001);
  const olderPhone = await login('recipient');
  assert.equal(otherPhone.code, recipient.code);
  const phones = ['aa', 'ab', 'ac', 'ad'].map(value => value.repeat(32));
  for (const [index, account] of [sender, recipient, otherPhone, invited].entries()) {
    assert.equal((await call('mobile-push-register', account.token, { token: phones[index], groupMessages: 1 })).status, 200);
  }
  // A rolled-back server can still write the original two-column registration.
  const db = new DatabaseSync(databasePath);
  try {
    db.prepare('INSERT INTO mobile_push_devices VALUES (?,?)').run(digest(olderPhone.token), 'ae'.repeat(32));
  } finally { db.close(); }
  for (const account of [recipient, invited]) {
    assert.equal((await call('request', sender.token, { code: account.code, version: 0 })).status, 200);
    assert.equal((await call('respond', account.token, { code: sender.code, version: 1, decision: 'accept' })).status, 200);
  }
  const title = 'Private room name';
  const { room } = await call('group-create', sender.token, { title, people: [recipient.code, invited.code], clientId: randomUUID() });
  const groupId = room.id;
  assert.equal((await call('group-answer', recipient.token, { groupId, decision: 'join' })).status, 200);

  const message = { groupId, text: 'Private body outside push', clientId: randomUUID() };
  const first = await call('group-send', sender.token, message);
  assert.equal(first.status, 200);
  assert.equal((await call('group-send', sender.token, message)).message.id, first.message.id);
  assert.equal((await call('group-view', recipient.token, { groupId })).messages[0].text, message.text);
  assert.equal((await call('group-view', invited.token, { groupId })).status, 403);
  assert.deepEqual(notices.map(notice => notice.token).sort(), [phones[1], phones[2]]);
  assert.ok(notices.every(({ collapseId }) => /^[a-f0-9]{64}$/.test(collapseId)));
  assert.notEqual(notices[0].collapseId, notices[1].collapseId);
  for (const { payload } of notices) {
    assert.deepEqual(payload, {
      aps: { alert: { title: 'Pile In', body: '新消息' }, sound: 'default', 'thread-id': `group-${groupId}` },
      kind: 'group', noticeId: groupId, recipientCode: recipient.code, recipientService: digest(origin()),
    });
  }
  assert.equal((await call('group-answer', recipient.token, { groupId, decision: 'leave' })).status, 200);
  assert.equal((await call('group-send', sender.token, { ...message, clientId: randomUUID() })).status, 200);
  assert.equal(notices.length, 2);
});

test('a failed group push outbox write rolls back the message and its revision', async t => {
  const { call, login, notices, databasePath } = await fixture(t);
  const sender = await login('sender'), recipient = await login('recipient');
  const groupId = await joinedGroup(call, sender, recipient);
  assert.equal((await call('mobile-push-register', recipient.token, { token: 'af'.repeat(32), groupMessages: 1 })).status, 200);
  const db = new DatabaseSync(databasePath);
  // The fixture removes its directory in an earlier after hook, and Windows cannot unlink a WAL file this connection holds.
  t.after(() => { try { db.close(); } catch { /* already closed at the end of the test */ } });
  const revision = code => db.prepare('SELECT version FROM friend_revisions WHERE code=?').get(code).version;
  const prior = revision(recipient.code);
  db.exec(`CREATE TRIGGER fixture_outbox_failure BEFORE INSERT ON mobile_push_group_delivery
    BEGIN SELECT RAISE(ABORT, 'fixture outbox write failed'); END`);
  const input = { groupId, text: 'Commit together', clientId: randomUUID() };
  assert.equal((await call('group-send', sender.token, input)).status, 500);
  assert.deepEqual((await call('group-view', recipient.token, { groupId })).messages, []);
  assert.equal(revision(recipient.code), prior);
  assert.equal(notices.length, 0);

  db.exec('DROP TRIGGER fixture_outbox_failure');
  assert.equal((await call('group-send', sender.token, input)).status, 200);
  assert.equal((await call('group-view', recipient.token, { groupId })).messages.length, 1);
  assert.equal(revision(recipient.code), prior + 1);
  assert.equal(notices.length, 1);
  db.close();
});

test('account conversation mute syncs privately and keeps direct and group messages unread', async t => {
  const { call, login, notices, origin, addTime } = await fixture(t);
  const sender = await login('sender'), recipient = await login('recipient');
  addTime(60_001);
  const web = await login('recipient', true);
  const stranger = await login('stranger');
  const groupId = await joinedGroup(call, sender, recipient);
  assert.equal((await call('mobile-push-register', recipient.token, { token: 'b3'.repeat(32), groupMessages: 1 })).status, 200);
  const snapshot = async auth => (await fetch(origin() + '/api/friends', { headers: auth })).json();
  const webState = () => snapshot({ Cookie: web.cookie });
  const nativeState = account => snapshot({ Authorization: 'Bearer ' + account.token });
  const update = (key, version, value) => call('conversation-preferences-set', null,
    { actorCode: recipient.code, key, version, field: 'muted', value }, { cookie: web.cookie });
  const directKey = 'direct/' + sender.code;
  const groupKey = 'group/' + groupId;
  assert.equal((await update(directKey, 0, true)).status, 200);
  assert.equal((await update(groupKey, 0, true)).status, 200);
  assert.equal((await webState()).conversationMute, true);
  assert.deepEqual((await nativeState(recipient)).conversationPreferences.map(row => [row.key, row.muted]),
    [[directKey, true], [groupKey, true]]);
  assert.deepEqual((await nativeState(sender)).conversationPreferences, []);
  assert.equal((await call('conversation-preferences-set', stranger.token, {
    actorCode: stranger.code, key: groupKey, version: 0, field: 'muted', value: true,
  })).status, 403);

  const send = (action, fields) => call(action, sender.token, { ...fields, text: 'Incoming', clientId: randomUUID() });
  const direct = await send('send', { code: recipient.code });
  const group = await send('group-send', { groupId });
  assert.equal(direct.status, 200);
  assert.equal(group.status, 200);
  const inbox = (await webState()).friendInbox;
  assert.equal(inbox.direct.find(row => row.code === sender.code)?.unread, true);
  assert.deepEqual(inbox.groupUnread, [groupId]);
  assert.deepEqual(notices, []);

  assert.equal((await update(directKey, 0, false)).status, 409);
  const pinned = await call('conversation-preferences-set', recipient.token, {
    actorCode: recipient.code, key: directKey, version: 1, field: 'pinned', value: true,
  });
  assert.deepEqual(pinned.preference, { key: directKey, version: 2, pinned: true, archived: false, muted: true });
  assert.equal((await update(directKey, 2, false)).status, 200);
  assert.equal((await send('send', { code: recipient.code })).status, 200);
  assert.deepEqual(notices.map(({ payload }) => payload.kind), ['friend']);
});

test('muting and unmuting a group drops its queued alerts while another push is in flight', { timeout: 10_000 }, async t => {
  const inFlight = Promise.withResolvers(), delivered = Promise.withResolvers();
  let directDeliveries = 0;
  t.after(() => inFlight.resolve(200));
  const { call, login, notices, addTime } = await fixture(t, (attempt, payload) => {
    if (attempt === 1) return inFlight.promise;
    if (payload.kind === 'friend' && ++directDeliveries === 2) delivered.resolve();
    return 200;
  });
  const sender = await login('sender'), recipient = await login('recipient');
  addTime(60_001);
  const second = await login('recipient');
  const groupId = await joinedGroup(call, sender, recipient);
  assert.equal((await call('mobile-push-register', recipient.token, { token: 'b4'.repeat(32), groupMessages: 1 })).status, 200);
  assert.equal((await call('mobile-push-register', second.token, { token: 'b5'.repeat(32), groupMessages: 1 })).status, 200);
  const sendGroup = () => call('group-send', sender.token, { groupId, text: 'Durable message', clientId: randomUUID() });
  assert.equal((await sendGroup()).status, 200);
  assert.equal(notices.length, 1);
  addTime(1);
  assert.equal((await sendGroup()).status, 200);
  const mute = (version, value) => call('conversation-preferences-set', recipient.token, {
    actorCode: recipient.code, key: 'group/' + groupId, version, field: 'muted', value,
  });
  assert.equal((await mute(0, true)).status, 200);
  assert.equal((await mute(1, false)).status, 200);
  addTime(1);
  assert.equal((await call('send', sender.token, { code: recipient.code, text: 'Direct alert', clientId: randomUUID() })).status, 200);
  inFlight.resolve(200);
  await delivered.promise;
  assert.deepEqual(notices.map(({ payload }) => payload.kind), ['group', 'friend', 'friend']);
  assert.equal((await call('group-view', recipient.token, { groupId })).messages.length, 2);
});

test('Friends alerts waiting for transport skip exact messages already read on another session', { timeout: 5000 }, async t => {
  const inFlight = Promise.withResolvers(), drained = Promise.withResolvers();
  t.after(() => inFlight.resolve(200));
  const { call, login, notices, addTime } = await fixture(t, (_, payload) => {
    if (payload.noticeId === 'held-push') return inFlight.promise;
    if (payload.noticeId === 'after-the-messages') drained.resolve();
    return 200;
  });
  const sender = await login('sender'), recipient = await login('recipient');
  addTime(60_001);
  const web = await login('recipient', true);
  assert.equal(web.code, recipient.code);
  const groupId = await joinedGroup(call, sender, recipient);
  assert.equal((await call('mobile-push-register', recipient.token, { token: 'bd'.repeat(32), groupMessages: 1 })).status, 200);
  assert.equal((await call('mobile-source-publish', recipient.token, { sourceId, sourceOrigin, sourceName: 'Workspace', agents: [] })).status, 200);
  const approval = noticeId => call('mobile-push-event', recipient.token, { sourceId, noticeId, kind: 'approval' });
  assert.equal((await approval('held-push')).status, 200);
  assert.deepEqual(notices.map(({ payload }) => payload.kind), ['approval']);

  const send = async (action, fields) => {
    addTime(1);
    const result = await call(action, sender.token, { ...fields, text: 'Synthetic message', clientId: randomUUID() });
    assert.equal(result.status, 200);
    return result.message.id;
  };
  for (const [action, target, readTarget] of [
    ['send', { code: recipient.code }, { code: sender.code }],
    ['group-send', { groupId }, { groupId }],
  ]) {
    const older = await send(action, target);
    const seen = await send(action, target);
    await send(action, target);
    const cursor = { actorCode: recipient.code, ...readTarget };
    const [advanced, stale] = await Promise.all([
      call('read-position', null, { ...cursor, messageId: seen }, { cookie: web.cookie }),
      call('read-position', recipient.token, { ...cursor, messageId: older }),
    ]);
    assert.equal(advanced.messageId, seen);
    assert.equal(stale.status, 200);
    assert.equal((await call('read-position', recipient.token, cursor)).messageId, seen);
  }
  addTime(1);
  assert.equal((await approval('after-the-messages')).status, 200);
  inFlight.resolve(200);
  await drained.promise;
  assert.deepEqual(notices.map(({ payload }) => [payload.kind, payload.noticeId]), [
    ['approval', 'held-push'], ['friend', sender.code], ['group', groupId], ['approval', 'after-the-messages'],
  ]);
  assert.ok(notices.every(({ payload }) => !Object.hasOwn(payload, 'messageId')));
});

test('a same-account read cancels exact DM and group alert retries after service restart', { timeout: 5000 }, async t => {
  const { call, login, notices, restart, databasePath, addTime } = await fixture(t, attempt => attempt <= 2 ? 503 : 200);
  const sender = await login('sender'), recipient = await login('recipient');
  addTime(60_001);
  const web = await login('recipient', true);
  const groupId = await joinedGroup(call, sender, recipient);
  assert.equal((await call('mobile-push-register', recipient.token, { token: 'be'.repeat(32), groupMessages: 1 })).status, 200);
  const send = (action, fields) => call(action, sender.token, { ...fields, text: 'Synthetic message', clientId: randomUUID() });
  const direct = await send('send', { code: recipient.code });
  const group = await send('group-send', { groupId });
  assert.equal(direct.status, 200);
  assert.equal(group.status, 200);
  assert.deepEqual(notices.map(({ payload }) => payload.kind), ['friend', 'group']);
  const cursor = { actorCode: recipient.code };
  assert.equal((await call('read-position', null, { ...cursor, code: sender.code, messageId: direct.message.id },
    { cookie: web.cookie })).messageId, direct.message.id);
  assert.equal((await call('read-position', recipient.token, { ...cursor, groupId, messageId: group.message.id })).messageId, group.message.id);

  addTime(appleServerRetryMinimum);
  await restart();
  assert.deepEqual(notices.map(({ payload }) => payload.kind), ['friend', 'group']);
  const db = new DatabaseSync(databasePath, { readOnly: true });
  try {
    assert.equal(db.prepare(`SELECT
      (SELECT count(*) FROM mobile_push_delivery) + (SELECT count(*) FROM mobile_push_group_delivery) AS count`).get().count, 0);
  } finally { db.close(); }
  assert.equal((await send('send', { code: recipient.code })).status, 200);
  assert.equal((await send('group-send', { groupId })).status, 200);
  assert.deepEqual(notices.map(({ payload }) => payload.kind), ['friend', 'group', 'friend', 'group']);
  assert.equal(new Set(notices.map(({ collapseId }) => collapseId)).size, 4);
});

test('queued legacy DM and group alerts keep retrying when their exact message identity is unknown', { timeout: 5000 }, async t => {
  const { call, login, notices, restart, databasePath, addTime } = await fixture(t, attempt => attempt <= 2 ? 503 : 200);
  const sender = await login('sender'), recipient = await login('recipient');
  const groupId = await joinedGroup(call, sender, recipient);
  assert.equal((await call('mobile-push-register', recipient.token, { token: 'bf'.repeat(32), groupMessages: 1 })).status, 200);
  for (const [action, target, readTarget] of [
    ['send', { code: recipient.code }, { code: sender.code }],
    ['group-send', { groupId }, { groupId }],
  ]) {
    const result = await call(action, sender.token, { ...target, text: 'Legacy alert', clientId: randomUUID() });
    assert.equal(result.status, 200);
    const { messageId } = await call('read-position', recipient.token, {
      ...readTarget, actorCode: recipient.code, messageId: result.message.id,
    });
    assert.equal(messageId, result.message.id);
  }
  assert.deepEqual(notices.map(({ payload }) => payload.kind), ['friend', 'group']);
  const db = new DatabaseSync(databasePath);
  try { db.exec('DROP TABLE mobile_push_message_events'); }
  finally { db.close(); }

  addTime(appleServerRetryMinimum);
  await restart();
  assert.deepEqual(notices.slice(2).sort((a, b) => a.payload.kind.localeCompare(b.payload.kind)),
    notices.slice(0, 2).sort((a, b) => a.payload.kind.localeCompare(b.payload.kind)));
});

test('leaving a Friends group discards queued group pushes before transport delivery', { timeout: 5000 }, async t => {
  const firstDelivery = Promise.withResolvers();
  const directDelivery = Promise.withResolvers();
  t.after(() => firstDelivery.resolve(200));
  const { call, login, notices, addTime } = await fixture(t, (attempt, payload) => {
    if (attempt === 1) return firstDelivery.promise;
    if (payload.kind === 'friend') directDelivery.resolve();
    return 200;
  });
  const sender = await login('sender'), recipient = await login('recipient');
  const groupId = await joinedGroup(call, sender, recipient);
  assert.equal((await call('mobile-push-register', recipient.token, { token: 'af'.repeat(32), groupMessages: 1 })).status, 200);
  const input = { groupId, text: 'Group message', clientId: randomUUID() };
  assert.equal((await call('group-send', sender.token, input)).status, 200);
  assert.equal(notices.length, 1);
  addTime(1);
  assert.equal((await call('group-send', sender.token, { ...input, clientId: randomUUID() })).status, 200);
  assert.equal((await call('group-answer', recipient.token, { groupId, decision: 'leave' })).status, 200);
  addTime(1);
  assert.equal((await call('send', sender.token, { code: recipient.code, text: 'DM is still allowed', clientId: randomUUID() })).status, 200);
  firstDelivery.resolve(200);
  await directDelivery.promise;
  assert.deepEqual(notices.map(({ payload }) => payload.kind), ['group', 'friend']);
});

test('an APNs 5xx group alert waits a full 15 minutes after the response across Friends restarts', { timeout: 5000 }, async t => {
  const firstResponse = Promise.withResolvers();
  const retried = Promise.withResolvers();
  t.after(() => firstResponse.resolve(503));
  const { call, login, notices, restart, databasePath, now, addTime } = await fixture(t, attempt => {
    if (attempt === 1) return firstResponse.promise;
    retried.resolve();
    return 200;
  });
  const sender = await login('sender'), recipient = await login('recipient');
  const groupId = await joinedGroup(call, sender, recipient);
  assert.equal((await call('mobile-push-register', recipient.token, { token: 'af'.repeat(32), groupMessages: 1 })).status, 200);
  const input = { groupId, text: 'Retry after restart', clientId: randomUUID() };
  assert.equal((await call('group-send', sender.token, input)).status, 200);
  assert.equal(notices.length, 1);
  addTime(4_000);
  firstResponse.resolve(503);
  assert.equal((await call('group-view', recipient.token, { groupId })).status, 200);
  const db = new DatabaseSync(databasePath, { readOnly: true });
  try {
    const delivery = db.prepare('SELECT next_at,attempt FROM mobile_push_group_delivery').get();
    assert.equal(delivery.attempt, 1);
    assert.equal(delivery.next_at, now() + appleServerRetryMinimum);
  } finally { db.close(); }

  addTime(appleServerRetryMinimum - 1);
  await restart();
  assert.equal(notices.length, 1, 'no transport attempt one millisecond before the persisted floor');
  addTime(1);
  await restart();
  await retried.promise;
  assert.equal((await call('group-send', sender.token, input)).status, 200);
  assert.equal(notices.length, 2);
  assert.deepEqual(notices[0], notices[1]);
  assert.match(notices[0].collapseId, /^[a-f0-9]{64}$/);
});

test('APNs throttling and an unknown network outcome keep the short alert retry', async t => {
  for (const outcome of ['throttled', 'network']) {
    await t.test(outcome, async t => {
      const { call, login, notices, restart, addTime } = await fixture(t, attempt => {
        if (attempt > 1) return 200;
        if (outcome === 'throttled') return 429;
        throw new Error('Synthetic APNs connection loss');
      });
      const owner = await login('owner');
      await call('mobile-push-register', owner.token, { token: 'aa'.repeat(32) });
      await call('mobile-source-publish', owner.token, { sourceId, sourceOrigin, sourceName: 'Workspace', agents: [] });
      const event = { sourceId, noticeId: 'durable-retry', kind: 'approval' };
      assert.equal((await call('mobile-push-event', owner.token, event)).status, 200);
      assert.equal(notices.length, 1);
      addTime(1_000);
      await restart();
      assert.equal((await call('mobile-push-event', owner.token, event)).status, 200);
      assert.equal(notices.length, 2);
      assert.deepEqual(notices[0], notices[1]);
    });
  }
});

test('an eligible queued legacy notification receives the account and service scope before replay', async t => {
  const { call, login, notices, addTime, restart, databasePath, origin } = await fixture(t, () => 503);
  const owner = await login('owner');
  await call('mobile-push-register', owner.token, { token: 'ac'.repeat(32) });
  await call('mobile-source-publish', owner.token, { sourceId, sourceOrigin, sourceName: 'Workspace', agents: [] });
  const event = { sourceId, noticeId: 'pre-upgrade-receipt', kind: 'approval' };
  assert.equal((await call('mobile-push-event', owner.token, event)).status, 200);
  assert.equal(notices.length, 1);
  const db = new DatabaseSync(databasePath);
  try { db.exec("UPDATE mobile_push_delivery SET payload=json_remove(payload, '$.recipientCode', '$.recipientService')"); }
  finally { db.close(); }
  addTime(appleServerRetryMinimum);
  await restart();
  assert.equal(notices.length, 2);
  assert.equal(notices[1].payload.recipientCode, owner.code);
  assert.equal(notices[1].payload.recipientService, digest(origin()));
  const after = new DatabaseSync(databasePath, { readOnly: true });
  try { assert.deepEqual(JSON.parse(after.prepare('SELECT payload FROM mobile_push_delivery').get().payload), notices[1].payload); }
  finally { after.close(); }
});

test('a queued direct notification is dropped when the pair loses messaging access', async t => {
  const { call, login, notices, addTime, restart, databasePath } = await fixture(t, () => 503);
  const owner = await login('owner'), friend = await login('friend');
  await call('mobile-push-register', friend.token, { token: 'aa'.repeat(32) });
  const { relationship: pending } = await call('request', owner.token, { code: friend.code, version: 0 });
  const { relationship } = await call('respond', friend.token, { code: owner.code, version: pending.version, decision: 'accept' });
  assert.equal((await call('send', owner.token, { code: friend.code, text: 'A synthetic direct message', clientId: randomUUID() })).status, 200);
  assert.equal(notices.length, 1);
  assert.equal((await call('respond', friend.token, { code: owner.code, version: relationship.version, decision: 'remove' })).status, 200);
  assert.equal((await call('messages', friend.token, { code: owner.code })).status, 403);
  addTime(appleServerRetryMinimum);
  await restart();
  const db = new DatabaseSync(databasePath, { readOnly: true });
  try { assert.equal(db.prepare('SELECT count(*) AS count FROM mobile_push_delivery').get().count, 0); }
  finally { db.close(); }
  assert.equal(notices.length, 1);
});

test('a queued approval notification is dropped when its source is retired', async t => {
  const { call, login, notices, addTime, restart, databasePath } = await fixture(t, () => 503);
  const owner = await login('owner');
  await call('mobile-push-register', owner.token, { token: 'aa'.repeat(32) });
  await call('mobile-source-publish', owner.token, { sourceId, sourceOrigin, sourceName: 'Workspace', agents: [] });
  const event = { sourceId, noticeId: 'queued-before-removal', kind: 'approval' };
  assert.equal((await call('mobile-push-event', owner.token, event)).status, 200);
  assert.equal(notices.length, 1);
  const deliveryCount = () => {
    const db = new DatabaseSync(databasePath, { readOnly: true });
    try { return db.prepare('SELECT count(*) AS count FROM mobile_push_delivery').get().count; }
    finally { db.close(); }
  };
  assert.equal(deliveryCount(), 1);
  assert.equal((await call('mobile-source-remove', owner.token, { sourceId })).status, 200);
  addTime(appleServerRetryMinimum);
  await restart();
  assert.equal(deliveryCount(), 0);
  assert.equal((await call('mobile-push-event', owner.token, event)).status, 400);
  assert.equal(notices.length, 1);
});

test('same-account native devices discover Mac catalogs without getting a pairing origin', async t => {
  const { call, login, addTime } = await fixture(t);
  const mac = await login('catalog-owner');
  addTime(60_000);
  const phone = await login('catalog-owner');
  const stranger = await login('catalog-stranger');
  const matrix = { origin: 'https://matrix.example.test:8448', userId: '@owner:matrix.example.test' };
  const snapshot = { actorCode: mac.code, sourceId: 'mac-default', sourceName: 'My Mac', matrix,
    agents: [{ id: 'codex', name: 'Codex', description: '', status: 'available' }] };
  const discover = token => call('mobile-source-list', token, { includeDiscovered: true });

  assert.equal((await call('mobile-source-discover', mac.token, snapshot)).status, 200);
  assert.deepEqual((await discover(phone.token)).sources.map(({ id, origin, online, agents }) =>
    ({ id, origin, online, agents })), [{ id: snapshot.sourceId, origin: undefined, online: true, agents: snapshot.agents }]);
  assert.deepEqual((await discover(phone.token)).matrixConnections, [matrix]);
  assert.deepEqual((await discover(stranger.token)).sources, []);
  assert.deepEqual((await discover(stranger.token)).matrixConnections, []);
  const legacy = await call('mobile-source-list', phone.token);
  assert.deepEqual(legacy.sources, []);
  assert.equal(legacy.matrixConnections, undefined);
  assert.equal((await call('mobile-source-discover', mac.token, {
    ...snapshot, matrix: { ...matrix, origin: 'http://matrix.example.test' },
  })).status, 400);
  assert.equal((await call('mobile-source-discover', mac.token, {
    ...snapshot, matrix: { ...matrix, accessToken: 'unexpected' },
  })).status, 400);
  assert.equal((await call('mobile-source-discover', stranger.token, snapshot)).status, 409);
  assert.equal((await call('mobile-source-discover', phone.token, snapshot)).status, 409);
  assert.equal((await call('mobile-source-publish', mac.token, {
    sourceId: snapshot.sourceId, sourceName: snapshot.sourceName, agents: snapshot.agents, sourceOrigin,
  })).status, 409);
  assert.equal((await call('mobile-source-thread-index', mac.token, { actorCode: mac.code, sourceId: snapshot.sourceId,
    generation: 'test', previous: null, batch: 0, threads: [], complete: true })).status, 404);

  addTime(120_000);
  assert.equal((await discover(phone.token)).sources[0].online, false);
  assert.equal((await call('mobile-source-remove', phone.token, { sourceId: snapshot.sourceId })).status, 200);
  assert.deepEqual((await discover(phone.token)).sources, []);
  assert.deepEqual((await discover(phone.token)).matrixConnections, []);
  assert.equal((await call('mobile-source-discover', mac.token, snapshot)).status, 403);
});

test('retiring a paired Mac removes its suppressed discovery catalog and Matrix hint', async t => {
  const { call, login } = await fixture(t);
  const mac = await login('retired-discovery');
  const agents = [{ id: 'codex', name: 'Codex', description: '', status: 'ready' }];
  const discovery = { actorCode: mac.code, sourceId: 'auto-discovery', sourceName: 'My Mac', agents,
    matrix: { origin: 'https://matrix.example.test', userId: '@owner:matrix.example.test' } };
  const active = { sourceId, sourceOrigin, sourceName: 'My Mac', agents };

  assert.equal((await call('mobile-source-discover', mac.token, discovery)).status, 200);
  assert.equal((await call('mobile-source-publish', mac.token, active)).status, 200);
  const list = () => call('mobile-source-list', mac.token, { includeDiscovered: true });
  assert.deepEqual((await list()).sources.map(row => row.id), [sourceId]);
  assert.deepEqual((await list()).matrixConnections, [discovery.matrix]);
  assert.equal((await call('mobile-source-remove', mac.token, { sourceId })).status, 200);
  assert.deepEqual((await list()).sources, []);
  assert.deepEqual((await list()).matrixConnections, []);
  assert.equal((await call('mobile-source-discover', mac.token, discovery)).status, 403);
});

test('relay returns scoped workspace history cursors and projected send acknowledgements', async t => {
  const { call, login, addTime } = await fixture(t);
  const mac = await login('workspace-history');
  addTime(61_000);
  const phone = await login('workspace-history');
  const other = await login('outsider-history');
  const actor = { actorCode: mac.code, sourceId };
  const agent = { id: 'agent_pi', name: 'Pi', description: '', status: 'ready' };
  const presence = { ...actor, epoch: 1, claim: randomToken() };
  const threadScope = { ...actor, agentId: agent.id, threadId: 'thread' };
  const older = { ...threadScope, operation: 'history', beforeMessageId: 'anchor', clientId: randomUUID() };
  assert.equal((await call('mobile-source-publish', mac.token, { sourceId, sourceName: 'Mac history', agents: [agent] })).status, 200);
  assert.equal((await call('owned-workspace-claim', mac.token, presence)).status, 200);
  assert.equal((await call('owned-workspace-submit', phone.token, { ...older, operation: 'read' })).status, 400);
  assert.equal((await call('owned-workspace-submit', other.token, older)).status, 409);
  const first = await call('owned-workspace-submit', phone.token, older);
  assert.equal(first.status, 200);
  const { request } = await call('owned-workspace-claim', mac.token, presence);
  assert.equal(request.operation, 'history');
  assert.equal(request.beforeMessageId, 'anchor');
  const user = { id: 'first', text: 'Cached on the Mac', role: 'user', createdAt: new Date().toISOString() };
  const page = { id: 'thread', agentId: agent.id, title: 'History', messages: [user], truncated: true, historyCursor: user.id };
  const finish = { ...presence, requestId: first.requestId, result: { thread: page } };
  assert.equal((await call('owned-workspace-finish', mac.token, { ...finish,
    result: { thread: { ...page, historyCursor: 'not-visible' } } })).status, 400);
  assert.equal((await call('owned-workspace-finish', mac.token, finish)).status, 200);
  assert.equal((await call('owned-workspace-result', phone.token, { ...actor, requestId: first.requestId })).thread.historyCursor, user.id);

  const send = await call('owned-workspace-submit', phone.token, {
    ...threadScope, operation: 'send', text: 'Cached on the Mac', clientId: randomUUID(),
  });
  assert.equal(send.status, 200);
  await call('owned-workspace-claim', mac.token, presence);
  assert.equal((await call('owned-workspace-finish', mac.token, {
    ...presence, requestId: send.requestId, result: { thread: { ...page, sentMessageId: user.id } },
  })).status, 200);
  assert.equal((await call('owned-workspace-result', phone.token, { ...actor, requestId: send.requestId })).thread.sentMessageId, user.id);
});

test('a workspace send survives the Mac being offline and an ambiguous delivery acknowledgement', async t => {
  const { call, login, restart, addTime, databasePath } = await fixture(t);
  const mac = await login('owner'), outsider = await login('outsider');
  addTime(61_000);
  const sender = await login('owner');
  const ownerScope = { actorCode: mac.code, sourceId };
  const target = { agentId: 'claude', threadId: 'private-thread', clientId: randomUUID() };
  const queuedText = 'unique private queued message';
  const send = (operation, fields = {}, device = sender) => call('owned-workspace-send-' + operation, device.token, {
    ...ownerScope, ...target, ...fields, actorCode: device.code,
  });
  const scope = { ...ownerScope, epoch: 1, claim: randomToken() };
  const source = (action, fields = {}, publisher = mac) => call(action, publisher.token, { ...scope, ...fields, actorCode: publisher.code });
  assert.equal((await call('mobile-source-publish', mac.token, { sourceId, sourceName: 'Owner Mac',
    agents: [{ id: 'claude', name: 'Claude Code', description: '', status: 'ready' }] })).status, 200);
  assert.equal((await source('owned-workspace-claim')).status, 200);
  assert.equal((await source('owned-workspace-withdraw', { claim: undefined, offline: true })).status, 200);
  addTime(60_000);

  const queue = { status: 200, state: 'queued', sourceOnline: false };
  assert.deepEqual(await send('enqueue', { text: queuedText }), queue);
  assert.deepEqual(await send('enqueue', { text: queuedText }), queue);
  assert.equal((await send('enqueue', { text: 'different message' })).status, 409);
  assert.equal((await send('status', {}, outsider)).status, 404);
  assert.equal((await source('owned-workspace-send-claim', {}, sender)).status, 404);
  const db = new DatabaseSync(databasePath, { readOnly: true });
  try {
    assert.equal(db.prepare('SELECT count(*) n FROM owned_workspace_sends').get().n, 1);
    assert.equal(db.prepare('SELECT instr(payload, ?) n FROM owned_workspace_sends').get(queuedText).n, 0);
  } finally { db.close(); }

  await restart();
  addTime(8 * 60 * 60_000);
  const newScope = { epoch: 2, claim: randomToken() };
  assert.equal((await source('owned-workspace-claim', newScope)).status, 200);
  assert.deepEqual(await source('owned-workspace-send-claim', newScope), {
    status: 200, request: { ...target, text: queuedText }, validForMs: 4000,
  });
  assert.deepEqual(await send('cancel'), { status: 200, state: 'delivering', sourceOnline: true });
  assert.deepEqual(await source('owned-workspace-send-claim', newScope), {
    status: 200, request: { ...target, text: queuedText }, validForMs: 4000,
  });
  const resumed = { epoch: 3, claim: randomToken() };
  assert.equal((await source('owned-workspace-claim', resumed)).durableSendPending, true);
  assert.equal((await source('owned-workspace-send-finish', {
    ...newScope, ...target, result: { messageId: 'saved-message' },
  })).status, 404);
  assert.deepEqual(await source('owned-workspace-send-claim', resumed), {
    status: 200, request: { ...target, text: queuedText }, validForMs: 4000,
  });
  const finish = { ...resumed, ...target, result: { messageId: 'saved-message' } };
  assert.deepEqual(await source('owned-workspace-send-finish', finish), { status: 200, ok: true });
  assert.deepEqual(await source('owned-workspace-send-finish', finish), { status: 200, ok: true });
  assert.equal((await source('owned-workspace-send-finish', { ...finish, result: { messageId: 'wrong-message' } })).status, 409);
  assert.deepEqual(await source('owned-workspace-send-claim', resumed), { status: 200, request: null });
  assert.deepEqual(await send('status'), { status: 200, state: 'delivered', messageId: 'saved-message' });
  assert.deepEqual(await send('enqueue', { text: queuedText }), { status: 200, state: 'delivered', messageId: 'saved-message' });
  const receipts = new DatabaseSync(databasePath, { readOnly: true });
  try { assert.equal(receipts.prepare('SELECT payload FROM owned_workspace_sends').get().payload, null); }
  finally { receipts.close(); }

  const targeted = { clientId: randomUUID(), text: 'Use the chosen folder', directoryKey: 'a'.repeat(64) };
  assert.equal((await send('enqueue', { ...targeted, directoryKey: 'wrong' })).status, 400);
  assert.equal((await send('enqueue', targeted)).state, 'queued');
  assert.equal((await send('enqueue', { ...targeted, directoryKey: 'b'.repeat(64) })).status, 409);
  assert.equal((await source('owned-workspace-claim', resumed)).directoryDelivery, true);
  // A host that cannot honor the directory must never receive the bare message.
  assert.deepEqual(await source('owned-workspace-send-claim', resumed), { status: 200, request: null });
  assert.equal((await send('status', { clientId: targeted.clientId })).state, 'unavailable');
});

test('a durable workspace cancellation survives a later enqueue and publication revocation drops queued text', async t => {
  const { call, login, addTime } = await fixture(t);
  const mac = await login('owner');
  addTime(61_000);
  const sender = await login('owner');
  const ownerScope = { actorCode: mac.code, sourceId };
  const target = { agentId: 'claude', threadId: 'private-thread', clientId: randomUUID() };
  const agent = { id: 'claude', name: 'Claude Code', description: '', status: 'ready' };
  const publish = () => call('mobile-source-publish', mac.token, { sourceId, sourceName: 'Owner Mac', agents: [agent] });
  const send = (operation, fields = {}) => call('owned-workspace-send-' + operation, sender.token, { ...ownerScope, ...target, ...fields });
  const scope = { ...ownerScope, epoch: 1, claim: randomToken() };
  assert.equal((await publish()).status, 200);
  assert.equal((await call('owned-workspace-claim', mac.token, scope)).status, 200);

  assert.equal((await send('status')).status, 404);
  assert.deepEqual(await send('cancel'), { status: 200, state: 'canceled' });
  assert.deepEqual(await send('enqueue', { text: 'Late enqueue' }), { status: 200, state: 'canceled' });
  assert.equal((await send('enqueue', { text: 'Wrong thread', threadId: 'other-thread' })).status, 409);
  assert.deepEqual(await call('owned-workspace-send-claim', mac.token, scope), { status: 200, request: null });

  const second = { clientId: randomUUID() };
  assert.equal((await send('enqueue', { ...second, text: 'Before withdrawal' })).state, 'queued');
  assert.equal((await call('owned-workspace-withdraw', mac.token, { ...scope, claim: undefined })).status, 200);
  assert.equal((await send('status', second)).state, 'unavailable');
  assert.equal((await send('enqueue', { clientId: randomUUID(), text: 'After withdrawal' })).status, 404);
  assert.equal((await call('owned-workspace-claim', mac.token, { ...scope, epoch: 2 })).status, 200);
  assert.deepEqual(await call('owned-workspace-send-claim', mac.token, { ...scope, epoch: 2 }), { status: 200, request: null });

  const third = { clientId: randomUUID() };
  assert.equal((await send('enqueue', { ...third, text: 'Before agent removal' })).state, 'queued');
  assert.equal((await call('mobile-source-publish', mac.token, { sourceId, sourceName: 'Owner Mac', agents: [] })).status, 200);
  assert.equal((await send('status', third)).state, 'unavailable');
  assert.equal((await publish()).status, 200);
  assert.deepEqual(await call('owned-workspace-send-claim', mac.token, { ...scope, epoch: 2 }), { status: 200, request: null });

  const fourth = { clientId: randomUUID() };
  assert.equal((await send('enqueue', { ...fourth, text: 'Bounded pending lifetime' })).state, 'queued');
  addTime(8 * 24 * 60 * 60_000);
  assert.equal((await send('status', fourth)).state, 'unavailable');
});

test('a workspace rerun command is scoped to a delivered message, without accepting new text', async t => {
  const { call, login } = await fixture(t);
  const mac = await login('owner');
  const actor = { actorCode: mac.code, sourceId };
  const ready = { ...actor, epoch: 1, claim: randomToken() };
  const command = { operation: 'retry-delivered', agentId: 'claude', threadId: 'private-thread',
    clientId: randomUUID(), messageId: 'original-message', runId: 'previous-failed-run' };
  assert.equal((await call('mobile-source-publish', mac.token, { sourceId, sourceName: 'Owner Mac',
    agents: [{ id: 'claude', name: 'Claude Code', description: '', status: 'ready' }] })).status, 200);
  assert.equal((await call('owned-workspace-claim', mac.token, ready)).status, 200);
  const submit = fields => call('owned-workspace-submit', mac.token, { ...actor, ...command, ...fields });
  assert.equal((await submit({ text: 'unexpected new text' })).status, 400);
  assert.equal((await submit({ beforeMessageId: 'cursor' })).status, 400);
  assert.equal((await submit({ messageId: undefined })).status, 400);
  assert.equal((await submit({ runId: undefined })).status, 400);
  assert.equal((await submit({ operation: 'read' })).status, 400);
  const { status, requestId } = await submit({});
  assert.equal(status, 200);
  assert.deepEqual((await call('owned-workspace-claim', mac.token, ready)).request, { id: requestId, ...command });
  const message = { id: command.messageId, role: 'user', text: 'original message',
    createdAt: '2026-12-06T01:00:00.000Z', executionState: 'failed', replyRetryRunId: 'new-failed-run',
    outgoingClientId: randomUUID() };
  const thread = { id: command.threadId, title: 'Original chat', agentId: command.agentId, messages: [message] };
  assert.equal((await call('owned-workspace-finish', mac.token, { ...ready, requestId, result: { thread } })).status, 200);
  const result = await call('owned-workspace-result', mac.token, { ...actor, requestId });
  assert.equal(result.state, 'complete');
  assert.deepEqual(result.thread, thread);
});

test('a short launch grant ends with the underlying authority and a claimed expiry remains unknown', async t => {
  const { call, login, addTime, now, databasePath } = await fixture(t);
  const mac = await login('owner');
  addTime(61_000);
  const sender = await login('owner');
  const ownerScope = { sourceId, actorCode: mac.code };
  const agent = { id: 'claude', name: 'Claude Code', description: '', status: 'ready' };
  const ready = { ...ownerScope, epoch: 1, claim: randomToken() };
  const message = { ...ownerScope, agentId: agent.id, threadId: 'private-thread', clientId: randomUUID() };
  const op = (name, fields = {}) => call('owned-workspace-send-' + name, sender.token, { ...message, ...fields });
  assert.equal((await call('mobile-source-publish', mac.token, { sourceId, sourceName: 'Owner Mac', agents: [agent] })).status, 200);
  assert.equal((await call('owned-workspace-claim', mac.token, ready)).status, 200);
  assert.equal((await op('enqueue', { text: 'Expiry with an uncertain acknowledgement' })).state, 'queued');
  const db = new DatabaseSync(databasePath);
  try {
    db.prepare('UPDATE friend_login_sessions SET expires_at=? WHERE token_hash=?').run(now() + 900, digest(sender.token));
    db.prepare('UPDATE owned_workspace_sends SET expires_at=? WHERE client_id=?').run(now() + 600, message.clientId);
  } finally { db.close(); }
  const { validForMs, request } = await call('owned-workspace-send-claim', mac.token, ready);
  assert.equal(validForMs, 600);
  assert.equal(request.clientId, message.clientId);
  addTime(601);
  assert.deepEqual(await op('status'), { status: 200, state: 'unknown' });
  assert.deepEqual(await op('cancel'), { status: 200, state: 'unknown' });
  assert.deepEqual(await call('owned-workspace-send-claim', mac.token, ready), { status: 200, request: null });
  const receipt = new DatabaseSync(databasePath, { readOnly: true });
  try { assert.equal(receipt.prepare('SELECT payload FROM owned_workspace_sends').get().payload, null); }
  finally { receipt.close(); }
  const finish = { ...message, ...ready, result: { messageId: 'committed-before-expiry' } };
  assert.deepEqual(await call('owned-workspace-send-finish', mac.token, finish), { status: 200, ok: true });
  assert.deepEqual(await op('status'), { status: 200, state: 'delivered', messageId: 'committed-before-expiry' });
});

test('a claimed send remains unknown when access is lost, and a missing queue key fails closed', async t => {
  const { call, login, addTime, databasePath, restart } = await fixture(t);
  const mac = await login('owner');
  addTime(61_000);
  const sender = await login('owner');
  const scope = { sourceId, actorCode: mac.code };
  const agent = { id: 'claude', name: 'Claude Code', description: '', status: 'ready' };
  const message = { ...scope, agentId: agent.id, threadId: 'private-thread', clientId: randomUUID() };
  const op = (name, fields = {}) => call('owned-workspace-send-' + name, sender.token, { ...message, ...fields });
  const publish = agents => call('mobile-source-publish', mac.token, { sourceId, sourceName: 'Owner Mac', agents });
  const ready = { ...scope, epoch: 1, claim: randomToken() };
  assert.equal((await publish([agent])).status, 200);
  assert.equal((await call('owned-workspace-claim', mac.token, ready)).status, 200);
  assert.equal((await op('enqueue', { text: 'Already claimed' })).state, 'queued');
  assert.equal((await call('owned-workspace-send-claim', mac.token, ready)).request.clientId, message.clientId);
  assert.equal((await publish([])).status, 200);
  assert.deepEqual(await op('status'), { status: 200, state: 'unknown' });
  assert.equal((await publish([agent])).status, 200);

  const key = join(dirname(databasePath), 'owned-workspace-send.key');
  await rename(key, key + '.temporarily-missing');
  await restart();
  assert.equal((await op('enqueue', { clientId: randomUUID(), text: 'Must not create a replacement key' })).status, 500);
  await assert.rejects(access(key), { code: 'ENOENT' });
  await rename(key + '.temporarily-missing', key);
  const next = { ...message, clientId: randomUUID() };
  assert.equal((await op('enqueue', { ...next, text: 'Existing key recovered' })).state, 'queued');
  assert.equal((await call('owned-workspace-send-claim', mac.token, ready)).request.clientId, next.clientId);
  assert.equal((await call('auth-logout', sender.token, { actorCode: sender.code })).status, 200);
  assert.deepEqual(await call('owned-workspace-send-status', mac.token, next), { status: 200, state: 'unknown' });
  assert.deepEqual(await call('owned-workspace-send-claim', mac.token, ready), { status: 200, request: null });
});

test('owned history resumes verified prefixes, survives offline restarts and never crosses accounts or epochs', async t => {
  const { call, login, addTime, restart } = await fixture(t);
  const mac = await login('mirror');
  addTime(61_000);
  const phone = await login('mirror');
  const other = await login('other');
  const actor = { actorCode: mac.code, sourceId };
  const scope = { ...actor, threadId: 'chat', agentId: 'codex' };
  const agent = { id: scope.agentId, name: 'Codex', description: '', status: 'ready' };
  const published = await call('mobile-source-publish', mac.token, { sourceId, sourceName: 'Mac', agents: [agent] });
  assert.equal(published.historyProtocol, 1);
  assert.equal((await call('owned-workspace-claim', mac.token, { ...actor, epoch: 1, claim: randomToken() })).status, 200);
  const rows = ['user', 'assistant', 'user', 'assistant'].map((role, i) =>
    ({ id: 'm' + i, role, text: 'test ' + i, createdAt: new Date(i).toISOString() }));
  const hash = n => rows.slice(0, n).reduce((h, m) => digest(h + JSON.stringify(m)), digest(''));
  const index = (generation, previous, n) => call('mobile-source-thread-index', mac.token, {
    ...actor, generation, previous, complete: true, batch: 0,
    threads: [{ id: scope.threadId, agentId: agent.id, title: 'Chat', updatedAt: n,
      readSequence: n / 2, readBaseline: 0, historyVersion: hash(n) }],
  });
  const append = (generation, start, end, complete, token = mac.token) => call('owned-history-append', token,
    { ...scope, generation, previousHash: hash(start), messages: rows.slice(start, end), complete });
  const read = (extra = {}, device = phone) => call('owned-history-read', device.token, { ...scope, actorCode: device.code, ...extra });
  assert.equal((await index('first', null, 2)).status, 200);
  assert.equal((await append('first', 0, 1, false, phone.token)).status, 404);
  assert.equal((await append('first', 0, 1, true)).status, 409);
  assert.equal((await append('first', 0, 1, false)).hash, hash(1));
  assert.equal((await read()).pending, true);
  const list = () => call('owned-agent-thread-index', phone.token, { actorCode: mac.code });
  assert.equal((await list()).threads[0].readSequence, 0);
  assert.equal((await list()).threads[0].preview, undefined);
  assert.equal((await append('first', 1, 2, true)).hash, hash(2));
  assert.equal((await append('first', 1, 2, true)).hash, hash(2));
  assert.deepEqual((await read()).thread.messages, rows.slice(0, 2));
  assert.equal((await read({}, other)).status, 404);
  assert.equal((await read({ agentId: 'other' })).status, 404);
  assert.deepEqual((await index('second', 'first', 4)).checkpoints, [{ id: 'chat', position: 2, hash: hash(2) }]);
  assert.equal((await append('first', 2, 4, true)).status, 409);
  assert.equal((await append('second', 2, 3, false)).hash, hash(3));
  await restart();
  const prior = await read();
  assert.equal(prior.version, hash(2));
  assert.equal(prior.thread.readSequence, 1);
  assert.deepEqual(prior.thread.messages, rows.slice(0, 2));
  const visible = await list();
  assert.equal(visible.threads[0].historyVersion, hash(2));
  assert.deepEqual(visible.threads[0].preview, { kind: 'text', text: rows[1].text, mine: false, at: 1 });
  assert.equal(visible.threads[0].readSequence, prior.thread.readSequence);
  const key = 'workspace/' + sourceId + '/chat';
  const observe = sequence => call('conversation-read', phone.token, { actorCode: mac.code, key, operation: 'observe', sequence });
  assert.equal((await observe(2)).status, 409);
  assert.equal((await observe(1)).read.sequence, 1);
  assert.equal((await append('second', 3, 4, true)).hash, hash(4));
  const committed = await list();
  assert.notEqual(committed.snapshot, visible.snapshot);
  assert.equal(committed.threads[0].readSequence, 2);
  assert.deepEqual(committed.threads[0].preview, { kind: 'text', text: rows[3].text, mine: false, at: 3 });
  assert.equal((await observe(3)).status, 409);
  assert.equal((await observe(2)).read.sequence, 2);
  assert.equal((await observe(1)).read.sequence, 2);
  const manual = await call('conversation-read', mac.token, { actorCode: mac.code, key, operation: 'mark-unread', version: 0 });
  assert.equal(manual.read.manualUnread, true);
  assert.equal((await observe(2)).read.manualUnread, true);
  assert.equal((await call('owned-workspace-withdraw', mac.token, { ...actor, epoch: 2, offline: true })).status, 200);
  await restart();
  const delta = await read({ afterHash: hash(2) });
  assert.equal(delta.online, false);
  assert.deepEqual(delta.thread.messages, rows.slice(2));
  assert.equal(delta.delta, true);
  assert.deepEqual((await read({ afterHash: hash(4) })).thread.messages, []);
  assert.deepEqual((await read({ afterHash: digest('missing') })).thread.messages, rows);
  assert.deepEqual((await read({ beforeMessageId: 'm2' })).thread.messages, rows.slice(0, 2));
  rows[0].text = 'Edited first row';
  assert.equal((await index('third', 'second', 4)).status, 200);
  assert.equal((await append('third', 0, 2, false)).hash, hash(2));
  assert.equal((await read()).thread.messages[0].text, 'test 0');
  assert.equal((await append('third', 2, 4, true)).hash, hash(4));
  assert.deepEqual((await read()).thread.messages, rows);
  rows[0].text = 'Another edit';
  assert.equal((await index('fourth', 'third', 4)).status, 200);
  assert.equal((await append('fourth', 0, 2, false)).hash, hash(2));
  // A changed transcript may now end exactly at the interrupted checkpoint.
  assert.deepEqual((await index('short', 'fourth', 2)).checkpoints,
    [{ id: 'chat', position: 2, hash: hash(2), staged: true }]);
  assert.equal((await append('short', 2, 2, true)).hash, hash(2));
  assert.deepEqual((await read()).thread.messages, rows.slice(0, 2));
  assert.equal((await call('owned-workspace-withdraw', mac.token, { ...actor, epoch: 3 })).status, 200);
  assert.equal((await read()).status, 404);
});

test('iPhone previews bind each unread message and its sender to the receiving login and conversation', async t => {
  const { call, login, notices, origin, databasePath } = await fixture(t, () => 503);
  const sender = await login('sender'), recipient = await login('recipient');
  const groupId = await joinedGroup(call, sender, recipient);
  const alias = '林同学';
  assert.equal((await call('contact-preferences-set', recipient.token, {
    actorCode: recipient.code, version: 0, code: sender.code, alias, note: '', labels: [], favorite: false, hidden: false,
  })).status, 200);
  assert.equal((await call('mobile-push-register', recipient.token, { token: 'ab'.repeat(32), deviceMessages: 1,
    groupMessages: 1, pushEnvironment: 'production' })).status, 200);
  const direct = '今晚七点见 👋', group = '周四的设计稿';
  assert.equal((await call('send', sender.token, { code: recipient.code, text: direct, clientId: randomUUID() })).status, 200);
  assert.equal((await call('group-send', sender.token, { groupId, text: group, clientId: randomUUID() })).status, 200);
  const { createDecipheriv, createHmac } = await import('node:crypto');
  function open(payload, token, kind) {
    const key = createHmac('sha256', digest(token)).update('pile-in/device-preview/v1').digest();
    const bytes = Buffer.from(payload.preview, 'base64');
    const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
    decipher.setAAD(Buffer.from([digest(origin()), recipient.code, payload.noticeId, kind].join('\n')));
    decipher.setAuthTag(bytes.subarray(-16));
    return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(12, -16)), decipher.final()]));
  }
  assert.equal(notices.length, 2);
  for (const { payload } of notices) {
    assert.equal(payload.aps['mutable-content'], 1);
    assert.ok(Buffer.byteLength(JSON.stringify(payload)) <= 4096);
    for (const value of [alias, direct, group, 'Friends group']) assert.ok(!JSON.stringify(payload).includes(value));
    const preview = open(payload, recipient.token, payload.kind);
    assert.equal(preview.sender, sender.code);
    assert.equal(preview.name, alias);
    assert.equal(preview.text, payload.kind === 'group' ? group : direct);
    assert.equal(preview.group, payload.kind === 'group' ? 'Friends group' : undefined);
    assert.throws(() => open(payload, sender.token, payload.kind));
    assert.throws(() => open(payload, recipient.token, 'device'));
    assert.throws(() => open({ ...payload, noticeId: 'other' }, recipient.token, payload.kind));
  }
  const db = new DatabaseSync(databasePath);
  try {
    for (const table of ['mobile_push_delivery', 'mobile_push_group_delivery']) {
      const { payload } = db.prepare(`SELECT payload FROM ${table}`).get();
      assert.equal(JSON.parse(payload).preview, undefined);
      for (const value of [alias, direct, group, 'Friends group']) assert.ok(!payload.includes(value));
    }
  } finally { db.close(); }
});

test('offline device first message creates a private inbox row and one encrypted, directional push', async t => {
  const { call, login, notices, addTime, origin, restart } = await fixture(t);
  const state = async user => (await fetch(origin() + '/api/friends', { headers: { Authorization: 'Bearer ' + user.token } })).json();
  const sender = await login('my-devices');
  addTime(65_000);
  const phone = await login('my-devices');
  addTime(65_000);
  const third = await login('my-devices');
  const actorCode = sender.code;
  for (const [index, user] of [sender, phone, third].entries()) {
    assert.equal((await call('mobile-push-register', user.token, { token: String(index + 1).repeat(64),
      deviceMessages: 1, groupMessages: 1, pushEnvironment: 'development' })).status, 200);
  }
  const { currentDevice } = await state(sender);
  await call('device-rename', sender.token, { actorCode, code: currentDevice.code, name: 'Test Studio' });
  addTime(91_000);
  const [, destination] = (await state(sender)).devicePeers;
  assert.equal(destination.online, false);
  const send = { code: destination.code, text: 'Private preview', clientId: randomUUID(), actorCode };
  const result = await call('send', sender.token, send);
  assert.equal(result.status, 200);
  assert.equal((await call('send', sender.token, send)).message.id, result.message.id);
  assert.equal(notices.length, 1);
  const [{ token, payload }] = notices;
  assert.equal(token, '2'.repeat(64));
  assert.equal(payload.kind, 'device');
  assert.equal(payload.aps['mutable-content'], 1);
  assert.ok(!JSON.stringify(payload).includes(send.text) && !JSON.stringify(payload).includes('Test Studio'));
  const { createDecipheriv, createHmac } = await import('node:crypto');
  const key = createHmac('sha256', digest(phone.token)).update('pile-in/device-preview/v1').digest();
  const bytes = Buffer.from(payload.preview, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
  decipher.setAAD(Buffer.from([digest(origin()), actorCode, payload.noticeId].join('\n')));
  decipher.setAuthTag(bytes.subarray(-16));
  const notice = JSON.parse(Buffer.concat([decipher.update(bytes.subarray(12, -16)), decipher.final()]));
  assert.equal(notice.name, 'Test Studio');
  assert.equal(notice.text, send.text);
  await restart();
  const peer = (await state(phone)).devicePeers.find(p => p.unread);
  assert.equal(peer.code, payload.noticeId);
  assert.equal(peer.lastMessageAt, notice.sentAt);
  assert.equal(peer.unreadCount, 1);
  assert.deepEqual(peer.preview, { kind: 'text', text: send.text, mine: false });
  assert.ok((await state(third)).devicePeers.every(p => !p.preview && !p.unread));
  assert.equal((await call('read-position', phone.token, { actorCode, code: peer.code, messageId: result.message.id })).status, 200);
  assert.ok((await state(phone)).devicePeers.every(p => !p.unread));
});

test('one account Scout survives two imports, offline enqueue, retry, restart and source removal', async t => {
  const { call, login, now, addTime, restart, origin } = await fixture(t);
  const first = await login('account-im');
  addTime(61_000);
  const second = await login('account-im');
  addTime(61_000);
  const web = await login('account-im', true);
  const other = await login('other-im');
  const actorCode = first.code;
  const agentId = 'pile-in-scout';
  const scope = { actorCode, sourceId: 'pile-in-account', agentId, threadId: 'scout' };
  const read = (fields = {}) => call('owned-history-read', null, { ...scope, ...fields }, web);
  const agent = { id: agentId, name: 'Scout', description: '', status: 'ready' };
  const register = async (device, sourceId) => {
    const threadId = 'local-' + sourceId;
    const generation = randomUUID();
    const target = { actorCode, sourceId, threadId, agentId };
    const message = { id: 'same-id', role: 'assistant', text: sourceId,
      createdAt: new Date(now() - (sourceId === 'mac-b' ? 86400000 : 0)).toISOString().replace('Z', '+0000') };
    const historyVersion = digest(digest('') + JSON.stringify(message));
    const post = (action, fields) => call(action, device.token, { actorCode, sourceId, ...fields });
    const ordinary = Array.from({ length: 100 }, (_, i) => ({ ...agent, id: 'agent-' + i }));
    const agents = [agent, { ...agent, id: 'pile-in-dialog' }, ...ordinary];
    assert.equal((await call('mobile-source-publish', device.token, { sourceId, sourceName: sourceId, agents })).status, 200);
    assert.equal((await post('mobile-source-thread-index', { generation, previous: null, batch: 0, complete: true,
      threads: [{ id: threadId, agentId, accountKind: 'scout', title: 'Scout', updatedAt: now(), readSequence: 1, historyVersion }] })).status, 200);
    assert.equal((await post('owned-history-append', { ...target, generation, previousHash: digest(''), messages: [message], complete: true })).status, 200);
    const claim = { epoch: 1, claim: randomToken() };
    assert.equal((await post('owned-workspace-claim', claim)).status, 200);
    return { target, post, claim, generation, message, historyVersion };
  };
  const a = await register(first, 'mac-a');
  const b = await register(second, 'mac-b');
  const snapshot = async () => {
    const response = await fetch(origin() + '/api/friends', { headers: { Origin: origin(), Cookie: web.cookie } });
    assert.equal(response.status, 200);
    return response.json();
  };
  const scoutKey = 'workspace/pile-in-account/scout';
  assert.ok((await snapshot()).conversationPreferenceSources.includes('pile-in-account'));
  assert.equal((await call('conversation-preferences-set', null, { actorCode, key: scoutKey, version: 0, field: 'pinned', value: true }, web)).status, 200);
  assert.ok((await snapshot()).conversationPreferences.some(item => item.key === scoutKey && item.pinned));
  const index = await call('owned-agent-thread-index', null, { actorCode }, web);
  assert.deepEqual(index.threads.map(row => [row.sourceId, row.id, row.readSequence]), [['pile-in-account', 'scout', 2]]);
  assert.equal(index.threads[0].preview.text, 'mac-a');
  assert.equal((await call('owned-history-read', other.token, { ...scope, actorCode: other.code })).status, 404);
  assert.equal((await call('owned-history-read', second.token, a.target)).status, 404);
  assert.equal((await call('conversation-read', second.token, { actorCode, key: 'workspace/pile-in-account/scout',
    operation: 'observe', sequence: 2 })).status, 200);
  addTime(61_000);
  const before = await read();
  assert.equal(before.online, false);
  assert.deepEqual(before.thread.messages.map(m => m.text), ['mac-b', 'mac-a']);
  const earlier = await read({ beforeMessageId: before.thread.messages[1].id });
  assert.deepEqual(earlier.thread.messages.map(m => m.text), ['mac-b']);
  assert.notEqual(before.thread.messages[0].id, before.thread.messages[1].id);
  const clientId = randomUUID();
  const send = { ...scope, text: 'Queued once', clientId };
  assert.equal((await call('owned-workspace-send-enqueue', null, send, web)).state, 'queued');
  await restart();
  assert.equal((await call('owned-workspace-send-enqueue', second.token, send)).state, 'queued');
  assert.equal((await call('owned-workspace-send-enqueue', second.token, { ...send, text: 'Changed' })).status, 409);
  const queued = await read();
  assert.equal(queued.thread.messages.length, 3);
  assert.equal(queued.thread.messages.at(-1).outgoingClientId, clientId);
  const latest = await call('owned-agent-thread-index', null, { actorCode }, web);
  assert.deepEqual(latest.threads[0].preview, { kind: 'text', text: send.text, mine: true, at: Date.parse(queued.thread.messages.at(-1).createdAt) });
  assert.equal((await read({ afterHash: queued.version })).delta, true);
  const renewed = { epoch: 2, claim: randomToken() };
  assert.equal((await a.post('owned-workspace-claim', renewed)).durableSendPending, true);
  const { request } = await a.post('owned-workspace-send-claim', renewed);
  assert.equal(request.clientId, clientId);
  assert.equal(request.threadId, a.target.threadId);
  assert.deepEqual(request.scoutHistory.map(row => row.text), ['mac-b']);
  const local = { id: 'local-message', role: 'user', text: send.text, createdAt: new Date(now()).toISOString(),
    executionState: 'failed', failureCode: 'provider_limit', replyRetryRunId: 'blocked-run', outgoingClientId: clientId };
  const generation = randomUUID();
  const version = digest(a.historyVersion + JSON.stringify(local));
  assert.equal((await a.post('mobile-source-thread-index', { generation, previous: a.generation, batch: 0, complete: true,
    threads: [{ id: a.target.threadId, agentId, accountKind: 'scout', title: 'Scout', updatedAt: now(), readSequence: 1, historyVersion: version }] })).status, 200);
  assert.equal((await a.post('owned-history-append', { ...a.target, generation, previousHash: a.historyVersion, messages: [local], complete: true })).status, 200);
  const delivered = await read();
  assert.equal(delivered.thread.messages.length, 3);
  assert.equal(delivered.thread.messages.at(-1).id, queued.thread.messages.at(-1).id);
  const failed = delivered.thread.messages.at(-1);
  assert.equal(failed.failureCode, 'provider_limit');
  const retry = { ...scope, operation: 'retry-delivered', clientId: randomUUID(), messageId: failed.id, runId: 'blocked-run' };
  assert.equal((await call('owned-workspace-submit', null, { ...retry, runId: 'stale' }, web)).status, 409);
  const submitted = await call('owned-workspace-submit', null, retry, web);
  assert.equal(submitted.status, 200);
  const poll = { actorCode, sourceId: scope.sourceId, requestId: submitted.requestId };
  assert.equal((await call('owned-workspace-result', null, poll, web)).state, 'waiting');
  assert.equal((await call('owned-workspace-result', null, { ...poll, sourceId: 'mac-a' }, web)).status, 404);
  const retryClaim = { epoch: 2, claim: randomToken() };
  const claimed = await a.post('owned-workspace-claim', retryClaim);
  assert.equal(claimed.request.messageId, local.id);
  assert.equal(claimed.request.threadId, a.target.threadId);
  const result = { thread: { agentId, id: a.target.threadId, title: 'private', messages: [local] } };
  assert.equal((await a.post('owned-workspace-finish', { ...retryClaim, requestId: submitted.requestId, result })).status, 200);
  const rerun = await call('owned-workspace-result', null, poll, web);
  assert.equal(rerun.thread.id, 'scout');
  assert.equal(rerun.thread.messages.at(-1).id, failed.id);
  assert.equal((await a.post('owned-agent-source-remove', {})).status, 200);
  assert.deepEqual((await read()).thread.messages.map(m => m.text), ['mac-b']);
  assert.equal((await call('owned-workspace-send-enqueue', second.token, send)).state, 'unknown');
  assert.equal((await call('owned-workspace-send-enqueue', second.token, { ...send, text: 'Edited' })).status, 409);
  assert.deepEqual((await read()).thread.messages.map(m => m.text), ['mac-b']);
  assert.ok((await snapshot()).conversationPreferenceSources.includes('pile-in-account'));
  assert.equal((await b.post('owned-agent-source-remove', {})).status, 200);
  const remaining = await snapshot();
  assert.deepEqual(remaining.conversationPreferenceSources, []);
  assert.ok(!remaining.conversationPreferences.some(item => item.key === scoutKey), 'removing the last Scout executor hides its preference');
});

test('owned thread index orders a just-sent conversation before older rows across pages', async t => {
  const { call, login, now, addTime } = await fixture(t);
  const mac = await login('order-owner');
  addTime(61_000);
  const web = await login('order-owner', true);
  const agentId = 'agent_pi', actorCode = mac.code, generation = randomUUID();
  const base = now() - 200_000;
  const threads = Array.from({ length: 53 }, (_, i) => ({
    id: 'thread-' + String(i + 1).padStart(3, '0'), agentId, title: 'Original chat ' + i,
    updatedAt: base - i * 1_000, readSequence: 0, readBaseline: 0,
    accountKind: 'agent', historyVersion: digest('initial-' + i),
  }));
  const oldest = threads.at(-1);
  assert.equal((await call('mobile-source-publish', mac.token, { sourceId, sourceOrigin, sourceName: 'Mac',
    agents: [{ id: agentId, name: 'Pi', description: '', status: 'ready' }] })).status, 200);
  assert.equal((await call('mobile-source-thread-index', mac.token, { actorCode, sourceId, generation, previous: null,
    batch: 0, threads: threads.slice(0, 50), complete: false })).status, 200);
  assert.equal((await call('mobile-source-thread-index', mac.token, { actorCode, sourceId, generation, previous: null,
    batch: 1, threads: threads.slice(50), complete: true })).status, 200);
  assert.equal((await call('owned-workspace-claim', mac.token, { actorCode, sourceId, epoch: 1, claim: randomToken() })).status, 200);
  const list = () => call('owned-agent-thread-index', null, { actorCode }, web);
  const beforeSend = await list();
  const nextGeneration = randomUUID();
  assert.equal((await call('mobile-source-thread-index', mac.token, { actorCode, sourceId, generation: nextGeneration,
    previous: generation, batch: 0, threads: threads.slice(0, 50), complete: false })).status, 200);
  const clientId = randomUUID();
  const sent = await call('owned-workspace-send-enqueue', null, { actorCode, sourceId, clientId,
    agentId, threadId: oldest.id, text: 'New question' }, web);
  assert.equal(sent.state, 'queued');
  const afterSend = await list();
  assert.notEqual(afterSend.snapshot, beforeSend.snapshot, 'inserting activity invalidates an older page cursor');
  const firstAcceptedAt = now();
  addTime(1_000);
  const retry = await call('owned-workspace-send-enqueue', null, { actorCode, sourceId, clientId,
    agentId, threadId: oldest.id, text: 'New question' }, web);
  assert.equal(retry.state, 'queued');
  const nextOldest = threads.at(-2), thirdOldest = threads.at(-3);
  const concurrent = await Promise.all([nextOldest, thirdOldest].map(thread =>
    call('owned-workspace-send-enqueue', null, { actorCode, sourceId, clientId: randomUUID(),
      agentId, threadId: thread.id, text: 'Another question' }, web)));
  assert.deepEqual(concurrent.map(result => result.state), ['queued', 'queued']);
  const concurrentAt = now();
  const first = await call('owned-agent-thread-index', null, { actorCode }, web);
  const second = await call('owned-agent-thread-index', null, { actorCode, before: first.nextCursor }, web);
  assert.deepEqual(first.threads.slice(0, 3).map(thread => thread.id), [nextOldest.id, thirdOldest.id, oldest.id]);
  assert.deepEqual(first.threads.slice(0, 3).map(thread => thread.updatedAt), [concurrentAt, concurrentAt, firstAcceptedAt]);
  assert.equal(first.nextCursor.updatedAt, first.threads.at(-1).updatedAt);
  assert.equal(second.threads.length, 3);
  assert.equal(second.nextCursor, undefined);
  const combined = [...first.threads, ...second.threads];
  assert.equal(combined.length, 53);
  assert.equal(new Set(combined.map(thread => thread.id)).size, 53);
  for (const promoted of [oldest.id, nextOldest.id, thirdOldest.id]) {
    assert.ok(!second.threads.some(thread => thread.id === promoted));
  }
  // The Mac started uploading before acceptance. Activation must retain the newer account activity.
  assert.equal((await call('mobile-source-thread-index', mac.token, { actorCode, sourceId, generation: nextGeneration,
    previous: generation, batch: 1, threads: threads.slice(50), complete: true })).status, 200);
  const refreshed = await list();
  assert.deepEqual(refreshed.threads.map(row => row.id), first.threads.map(row => row.id));
  assert.equal(refreshed.threads[0].updatedAt, concurrentAt);
});

test('owned thread index refreshes activity when committed history grows', async t => {
  const { call, login, now, addTime, restart } = await fixture(t);
  const mac = await login('history-order-owner');
  addTime(61_000);
  const web = await login('history-order-owner', true);
  const agentId = 'agent_pi', actorCode = mac.code, generation = randomUUID();
  const base = now() - 200_000;
  const message = { id: 'm1', role: 'assistant', text: 'Fresh reply', createdAt: new Date(now()).toISOString() };
  const empty = digest('');
  const version = digest(empty + JSON.stringify(message));
  const threads = Array.from({ length: 53 }, (_, i) => ({
    id: 'thread-' + String(i + 1).padStart(3, '0'), agentId, title: 'Original chat ' + i,
    updatedAt: base - i * 1_000, readSequence: i === 52 ? 1 : 0, readBaseline: 0,
    ...(i === 52 && { historyVersion: version }),
  }));
  const oldest = threads.at(-1);
  assert.equal((await call('mobile-source-publish', mac.token, { sourceId, sourceOrigin, sourceName: 'Mac',
    agents: [{ id: agentId, name: 'Pi', description: '', status: 'ready' }] })).status, 200);
  assert.equal((await call('mobile-source-thread-index', mac.token, { actorCode, sourceId, generation, previous: null,
    batch: 0, threads: threads.slice(0, 50), complete: false })).status, 200);
  assert.equal((await call('mobile-source-thread-index', mac.token, { actorCode, sourceId, generation, previous: null,
    batch: 1, threads: threads.slice(50), complete: true })).status, 200);
  assert.equal((await call('owned-workspace-claim', mac.token, { actorCode, sourceId, epoch: 1, claim: randomToken() })).status, 200);
  assert.equal((await call('owned-history-append', mac.token, { actorCode, sourceId, agentId, threadId: oldest.id,
    generation, previousHash: empty, messages: [message], complete: true })).status, 200);
  const first = await call('owned-agent-thread-index', null, { actorCode }, web);
  assert.equal(first.threads[0].id, oldest.id);
  assert.equal(first.threads[0].updatedAt, now());
  const second = await call('owned-agent-thread-index', null, { actorCode, before: first.nextCursor }, web);
  assert.equal(second.threads.length, 3);
  assert.equal(second.nextCursor, undefined);
  assert.equal([...first.threads, ...second.threads].length, 53);
  assert.equal((await call('owned-history-append', mac.token, { actorCode, sourceId, agentId, threadId: oldest.id,
    generation, previousHash: empty, messages: [message], complete: true })).status, 200);
  await restart();
  const persisted = await call('owned-agent-thread-index', null, { actorCode }, web);
  assert.equal(persisted.threads[0].id, oldest.id);
  assert.equal(persisted.threads[0].updatedAt, now());
  assert.equal(persisted.nextCursor.updatedAt, persisted.threads.at(-1).updatedAt);
});

test('owned thread index reconciles legacy activity keys once on startup', async t => {
  const { call, login, now, addTime, restart, databasePath } = await fixture(t);
  const mac = await login('legacy-order-owner');
  addTime(61_000);
  const web = await login('legacy-order-owner', true);
  const agentId = 'agent_pi', actorCode = mac.code, generation = randomUUID();
  const base = now() - 200_000;
  const message = { id: 'm1', role: 'assistant', text: 'Fresh reply', createdAt: new Date(now()).toISOString() };
  const empty = digest('');
  const version = digest(empty + JSON.stringify(message));
  const threads = Array.from({ length: 53 }, (_, i) => ({
    id: 'thread-' + String(i + 1).padStart(3, '0'), agentId, title: 'Original chat ' + i,
    updatedAt: base - i * 1_000, readSequence: i === 52 ? 1 : 0, readBaseline: 0,
    ...(i === 52 && { historyVersion: version }),
  }));
  const oldest = threads.at(-1);
  assert.equal((await call('mobile-source-publish', mac.token, { sourceId, sourceOrigin, sourceName: 'Mac',
    agents: [{ id: agentId, name: 'Pi', description: '', status: 'ready' }] })).status, 200);
  assert.equal((await call('mobile-source-thread-index', mac.token, { actorCode, sourceId, generation, previous: null,
    batch: 0, threads: threads.slice(0, 50), complete: false })).status, 200);
  assert.equal((await call('mobile-source-thread-index', mac.token, { actorCode, sourceId, generation, previous: null,
    batch: 1, threads: threads.slice(50), complete: true })).status, 200);
  assert.equal((await call('owned-workspace-claim', mac.token, { actorCode, sourceId, epoch: 1, claim: randomToken() })).status, 200);
  assert.equal((await call('owned-history-append', mac.token, { actorCode, sourceId, agentId, threadId: oldest.id,
    generation, previousHash: empty, messages: [message], complete: true })).status, 200);
  // Reproduce a database written before activity updates existed.
  const db = new DatabaseSync(databasePath);
  try {
    db.prepare('UPDATE mobile_source_threads SET updated_at=? WHERE thread_id=?').run(oldest.updatedAt, oldest.id);
    db.prepare('DELETE FROM mobile_source_migrations').run();
  } finally { db.close(); }
  const stale = await call('owned-agent-thread-index', null, { actorCode }, web);
  assert.equal(stale.threads[0].id, 'thread-001');
  await restart();
  const repaired = await call('owned-agent-thread-index', null, { actorCode }, web);
  assert.equal(repaired.threads[0].id, oldest.id);
  assert.equal(repaired.threads[0].updatedAt, Date.parse(message.createdAt));
  assert.equal(repaired.nextCursor.updatedAt, repaired.threads.at(-1).updatedAt);
  assert.equal((await call('owned-history-read', null, { actorCode, sourceId, agentId, threadId: oldest.id }, web)).thread.updatedAt,
    message.createdAt);
  await restart();
  const stable = await call('owned-agent-thread-index', null, { actorCode }, web);
  assert.equal(stable.threads[0].id, oldest.id);
  assert.equal(stable.threads[0].updatedAt, Date.parse(message.createdAt));
});

test('canceling an accepted account send restores conversation activity and ordering', async t => {
  const { call, login, now, addTime } = await fixture(t);
  const mac = await login('cancel-order-owner');
  addTime(61_000);
  const web = await login('cancel-order-owner', true);
  const agentId = 'agent_pi', actorCode = mac.code, generation = randomUUID();
  const base = now() - 200_000;
  const empty = digest('');
  const message = { id: 'm1', role: 'assistant', text: 'Earlier reply', createdAt: new Date(base).toISOString() };
  const version = digest(empty + JSON.stringify(message));
  const threads = [
    { id: 'thread-filled', agentId, title: 'Filled', updatedAt: base, readSequence: 1, readBaseline: 0,
      accountKind: 'agent', historyVersion: version },
    { id: 'thread-empty', agentId, title: 'Empty', updatedAt: base - 5_000, readSequence: 0, readBaseline: 0,
      accountKind: 'agent', historyVersion: empty },
  ];
  assert.equal((await call('mobile-source-publish', mac.token, { sourceId, sourceOrigin, sourceName: 'Mac',
    agents: [{ id: agentId, name: 'Pi', description: '', status: 'ready' }] })).status, 200);
  assert.equal((await call('mobile-source-thread-index', mac.token, { actorCode, sourceId, generation, previous: null,
    batch: 0, threads, complete: true })).status, 200);
  assert.equal((await call('owned-workspace-claim', mac.token, { actorCode, sourceId, epoch: 1, claim: randomToken() })).status, 200);
  assert.equal((await call('owned-history-append', mac.token, { actorCode, sourceId, agentId, threadId: 'thread-filled',
    generation, previousHash: empty, messages: [message], complete: true })).status, 200);
  const list = () => call('owned-agent-thread-index', null, { actorCode }, web);
  const read = threadId => call('owned-history-read', null, { actorCode, sourceId, agentId, threadId }, web);
  const send = (threadId, clientId) => call('owned-workspace-send-enqueue', null,
    { actorCode, sourceId, clientId, agentId, threadId, text: 'Queued then canceled' }, web);
  const cancel = (threadId, clientId) => call('owned-workspace-send-cancel', null,
    { actorCode, sourceId, clientId, agentId, threadId }, web);
  let listed = await list();
  assert.deepEqual(listed.threads.map(thread => [thread.id, thread.updatedAt]),
    [['thread-filled', base], ['thread-empty', base - 5_000]]);
  assert.equal((await read('thread-empty')).thread.updatedAt, new Date(base - 5_000).toISOString());

  addTime(10_000);
  const emptyClient = randomUUID();
  assert.equal((await send('thread-empty', emptyClient)).state, 'queued');
  const emptyAcceptedAt = now();
  listed = await list();
  assert.equal(listed.threads[0].id, 'thread-empty');
  assert.equal(listed.threads[0].updatedAt, emptyAcceptedAt);
  assert.equal((await read('thread-empty')).thread.updatedAt, new Date(emptyAcceptedAt).toISOString());
  const pending = randomUUID();
  assert.equal((await call('mobile-source-thread-index', mac.token, { actorCode, sourceId, generation: pending,
    previous: generation, batch: 0, threads: [{ id: 'thread-empty', agentId, retainHistory: true }], complete: false })).status, 200);
  assert.equal((await cancel('thread-empty', emptyClient)).state, 'canceled');
  const acceptedSnapshot = listed.snapshot;
  listed = await list();
  assert.notEqual(listed.snapshot, acceptedSnapshot, 'cancellation invalidates a page ordered by the queued send');
  assert.deepEqual(listed.threads.map(thread => [thread.id, thread.updatedAt]),
    [['thread-filled', base], ['thread-empty', base - 5_000]]);
  assert.equal((await read('thread-empty')).thread.updatedAt, new Date(base - 5_000).toISOString());

  assert.equal((await call('mobile-source-thread-index', mac.token, { actorCode, sourceId, generation: pending,
    previous: generation, batch: 1, threads: [threads[0]], complete: true })).status, 200);
  assert.deepEqual((await list()).threads.map(thread => [thread.id, thread.updatedAt]),
    [['thread-filled', base], ['thread-empty', base - 5_000]], 'retaining history must preserve cancellation during upload');

  addTime(10_000);
  const filledClient = randomUUID();
  assert.equal((await send('thread-filled', filledClient)).state, 'queued');
  const filledAcceptedAt = now();
  listed = await list();
  assert.equal(listed.threads[0].id, 'thread-filled');
  assert.equal(listed.threads[0].updatedAt, filledAcceptedAt);
  assert.equal((await read('thread-filled')).thread.updatedAt, new Date(filledAcceptedAt).toISOString());
  assert.equal((await cancel('thread-filled', filledClient)).state, 'canceled');
  listed = await list();
  assert.deepEqual(listed.threads.map(thread => [thread.id, thread.updatedAt]),
    [['thread-filled', base], ['thread-empty', base - 5_000]]);
  assert.equal((await read('thread-filled')).thread.updatedAt, message.createdAt);
});

test('canceling queued sends in either order restores the pre-send activity', async t => {
  const { call, login, now, addTime } = await fixture(t);
  const mac = await login('chain-order-owner');
  addTime(61_000);
  const web = await login('chain-order-owner', true);
  const agentId = 'agent_pi', actorCode = mac.code, generation = randomUUID();
  const base = now() - 200_000;
  const empty = digest('');
  const threads = [{ id: 'thread-chain', agentId, title: 'Chain', updatedAt: base, readSequence: 0, readBaseline: 0,
    accountKind: 'agent', historyVersion: empty }];
  assert.equal((await call('mobile-source-publish', mac.token, { sourceId, sourceOrigin, sourceName: 'Mac',
    agents: [{ id: agentId, name: 'Pi', description: '', status: 'ready' }] })).status, 200);
  assert.equal((await call('mobile-source-thread-index', mac.token, { actorCode, sourceId, generation, previous: null,
    batch: 0, threads, complete: true })).status, 200);
  assert.equal((await call('owned-workspace-claim', mac.token, { actorCode, sourceId, epoch: 1, claim: randomToken() })).status, 200);
  const list = () => call('owned-agent-thread-index', null, { actorCode }, web);
  const read = () => call('owned-history-read', null, { actorCode, sourceId, agentId, threadId: 'thread-chain' }, web);
  const send = (clientId, text) => call('owned-workspace-send-enqueue', null,
    { actorCode, sourceId, clientId, agentId, threadId: 'thread-chain', text }, web);
  const cancel = clientId => call('owned-workspace-send-cancel', null,
    { actorCode, sourceId, clientId, agentId, threadId: 'thread-chain' }, web);
  assert.equal((await list()).threads[0].updatedAt, base);

  addTime(10_000);
  const first = randomUUID();
  assert.equal((await send(first, 'First queued')).state, 'queued');
  const firstAt = now();
  addTime(10_000);
  const second = randomUUID();
  assert.equal((await send(second, 'Second queued')).state, 'queued');
  const secondAt = now();
  assert.equal((await list()).threads[0].updatedAt, secondAt);
  assert.equal((await cancel(first)).state, 'canceled');
  assert.equal((await list()).threads[0].updatedAt, secondAt);
  assert.equal((await read()).thread.updatedAt, new Date(secondAt).toISOString());
  assert.equal((await cancel(second)).state, 'canceled');
  assert.equal((await list()).threads[0].updatedAt, base);
  assert.equal((await read()).thread.updatedAt, new Date(base).toISOString());

  addTime(10_000);
  const third = randomUUID();
  assert.equal((await send(third, 'Third queued')).state, 'queued');
  const thirdAt = now();
  addTime(10_000);
  const fourth = randomUUID();
  assert.equal((await send(fourth, 'Fourth queued')).state, 'queued');
  assert.equal((await cancel(fourth)).state, 'canceled');
  assert.equal((await list()).threads[0].updatedAt, thirdAt);
  assert.equal((await read()).thread.updatedAt, new Date(thirdAt).toISOString());
  assert.equal((await cancel(third)).state, 'canceled');
  assert.equal((await list()).threads[0].updatedAt, base);
  assert.equal((await read()).thread.updatedAt, new Date(base).toISOString());
  assert.ok(firstAt > base && thirdAt > secondAt);
});

test('legacy queued sends without a recorded baseline keep a consistent activity clock', async t => {
  const { call, login, now, addTime, restart, databasePath } = await fixture(t);
  const mac = await login('legacy-cancel-owner');
  addTime(61_000);
  const web = await login('legacy-cancel-owner', true);
  const agentId = 'agent_pi', actorCode = mac.code, generation = randomUUID();
  const base = now() - 200_000;
  const empty = digest('');
  assert.equal((await call('mobile-source-publish', mac.token, { sourceId, sourceOrigin, sourceName: 'Mac',
    agents: [{ id: agentId, name: 'Pi', description: '', status: 'ready' }] })).status, 200);
  assert.equal((await call('mobile-source-thread-index', mac.token, { actorCode, sourceId, generation, previous: null,
    batch: 0, threads: [{ id: 'thread-legacy', agentId, title: 'Legacy', updatedAt: base, readSequence: 0, readBaseline: 0,
      accountKind: 'agent', historyVersion: empty }], complete: true })).status, 200);
  assert.equal((await call('owned-workspace-claim', mac.token, { actorCode, sourceId, epoch: 1, claim: randomToken() })).status, 200);
  addTime(10_000);
  const clientId = randomUUID();
  assert.equal((await call('owned-workspace-send-enqueue', null,
    { actorCode, sourceId, clientId, agentId, threadId: 'thread-legacy', text: 'Legacy queued' }, web)).state, 'queued');
  const acceptedAt = now();
  // Reproduce a row written before prior_activity existed.
  const db = new DatabaseSync(databasePath);
  try {
    db.prepare('UPDATE owned_workspace_sends SET prior_activity=NULL WHERE client_id=?').run(clientId);
  } finally { db.close(); }
  await restart();
  assert.equal((await call('owned-workspace-send-cancel', null,
    { actorCode, sourceId, clientId, agentId, threadId: 'thread-legacy' }, web)).state, 'canceled');
  const listed = await call('owned-agent-thread-index', null, { actorCode }, web);
  assert.equal(listed.threads[0].updatedAt, acceptedAt);
  const detail = await call('owned-history-read', null, { actorCode, sourceId, agentId, threadId: 'thread-legacy' }, web);
  assert.equal(detail.thread.updatedAt, new Date(acceptedAt).toISOString());
  assert.ok(listed.threads[0].updatedAt > 0);
});

function accountScoutHarness(user, { call, now, origin }) {
  const actorCode = user.code;
  const agentId = 'pile-in-scout';
  const key = 'workspace/pile-in-account/scout';
  const agent = { id: agentId, name: 'Scout', description: '', status: 'ready' };
  const state = async user => (await fetch(origin() + '/api/friends', {
    headers: { Authorization: 'Bearer ' + user.token } })).json();
  const record = async user => (await state(user)).conversationReads.find(row => row.key === key);
  const register = async (device, sourceId) => {
    const threadId = 'local-' + sourceId;
    const target = { actorCode, sourceId, threadId, agentId };
    const post = (action, fields) => call(action, device.token, { actorCode, sourceId, ...fields });
    let generation = randomUUID();
    let messages = [{ id: 'same-id', role: 'assistant', text: sourceId, createdAt: new Date(now()).toISOString() }];
    let historyVersion = digest(digest('') + JSON.stringify(messages[0]));
    const publishIndex = async (previous, replies) => {
      const next = randomUUID();
      assert.equal((await post('mobile-source-thread-index', { generation: next, previous, batch: 0, complete: true,
        threads: [{ id: threadId, agentId, accountKind: 'scout', title: 'Scout', updatedAt: now(),
          readSequence: replies, historyVersion }] })).status, 200);
      generation = next;
    };
    assert.equal((await call('mobile-source-publish', device.token, { sourceId, sourceName: sourceId, agents: [agent] })).status, 200);
    await publishIndex(null, 1);
    assert.equal((await post('owned-history-append', { ...target, generation, previousHash: digest(''),
      messages, complete: true })).status, 200);
    const claim = { epoch: 1, claim: randomToken() };
    assert.equal((await post('owned-workspace-claim', claim)).status, 200);
    return { post, target, claim,
      appendReply: async text => {
        const message = { id: 'reply-' + text, role: 'assistant', text, createdAt: new Date(now()).toISOString() };
        const previousHash = historyVersion;
        historyVersion = digest(historyVersion + JSON.stringify(message));
        messages = [...messages, message];
        await publishIndex(generation, messages.length);
        assert.equal((await post('owned-history-append', { ...target, generation, previousHash,
          messages: [message], complete: true })).status, 200);
      } };
  };
  return { actorCode, key, register, state, record };
}

async function twoScoutMacs(options) {
  const first = await options.login('account-im');
  options.addTime(61_000);
  const second = await options.login('account-im');
  options.addTime(61_000);
  const web = await options.login('account-im', true);
  const harness = accountScoutHarness(first, options);
  const a = await harness.register(first, 'mac-a');
  const b = await harness.register(second, 'mac-b');
  const index = await options.call('owned-agent-thread-index', null, { actorCode: harness.actorCode }, web);
  assert.equal(index.threads[0].readSequence, 2);
  return { first, second, web, harness, a, b, readSequence: () => options.call('owned-agent-thread-index', null,
    { actorCode: harness.actorCode }, web).then(result => result.threads[0].readSequence) };
}

for (const action of ['remove-read', 'remove-unread', 'withdraw-read']) test('partial Scout reads survive ' + action, async t => {
  const state = await fixture(t);
  const { second, harness, a, b, readSequence } = await twoScoutMacs(state);
  const { actorCode, key } = harness;
  assert.equal((await state.call('conversation-read', second.token, { actorCode, key, operation: 'observe', sequence: 1 })).status, 200);
  const result = action === 'withdraw-read' ? await a.post('owned-workspace-withdraw', { epoch: 1 })
    : await (action === 'remove-read' ? a : b).post('owned-agent-source-remove', {});
  assert.equal(result.status, 200);
  assert.equal(await readSequence(), 1);
  assert.equal((await harness.record(second)).sequence, action === 'remove-unread' ? 1 : 0);
});

test('removing a Mac clamps the shared read sequence so the next Scout reply is unread', async t => {
  const fixtureState = await fixture(t);
  const { call } = fixtureState;
  const { second, harness, a, b, readSequence } = await twoScoutMacs(fixtureState);
  const { actorCode, key } = harness;
  assert.equal((await call('conversation-read', second.token, { actorCode, key, operation: 'observe', sequence: 2 })).status, 200);
  assert.equal((await harness.record(second)).sequence, 2);
  assert.equal((await a.post('owned-agent-source-remove', {})).status, 200);
  assert.equal(await readSequence(), 1);
  assert.equal((await harness.record(second)).sequence, 1);
  await b.appendReply('after-removal');
  assert.equal(await readSequence(), 2);
  const record = await harness.record(second);
  assert.equal(record.sequence, 1);
  const thread = (await harness.state(second)).ownedAgentThreads.threads.find(row => row.sourceId === 'pile-in-account');
  assert.equal(thread.readSequence - Math.max(thread.readBaseline ?? 0, record.sequence ?? 0), 1);
});

test('withdrawing one Scout Mac lowers the stored read sequence for other devices', async t => {
  const fixtureState = await fixture(t);
  const { call } = fixtureState;
  const { second, harness, a, readSequence } = await twoScoutMacs(fixtureState);
  const { actorCode, key } = harness;
  assert.equal((await call('conversation-read', second.token, { actorCode, key, operation: 'observe', sequence: 2 })).status, 200);
  assert.equal((await a.post('owned-workspace-withdraw', { epoch: 1 })).status, 200);
  assert.equal(await readSequence(), 1);
  assert.equal((await harness.record(second)).sequence, 1);
});

test('stale workspace read sequences are clamped on restart and repaired by observe or mark-read', async t => {
  const fixtureState = await fixture(t);
  const { call, databasePath, restart } = fixtureState;
  const { second, harness, a, b, readSequence } = await twoScoutMacs(fixtureState);
  const { actorCode, key } = harness;
  assert.equal((await call('conversation-read', second.token, { actorCode, key, operation: 'observe', sequence: 2 })).status, 200);
  assert.equal((await a.post('owned-agent-source-remove', {})).status, 200);
  assert.equal(await readSequence(), 1);
  const write = (sequence) => {
    const db = new DatabaseSync(databasePath);
    try { db.prepare('UPDATE friend_conversation_reads SET sequence=? WHERE key=?').run(sequence, key); }
    finally { db.close(); }
  };
  write(2);
  await restart();
  assert.equal((await harness.record(second)).sequence, 1);
  write(2);
  const repaired = await call('conversation-read', second.token, { actorCode, key, operation: 'observe', sequence: 1 });
  assert.equal(repaired.status, 200);
  assert.equal(repaired.read.sequence, 1);
  assert.equal((await harness.record(second)).sequence, 1);
  write(2);
  const marked = await call('conversation-read', second.token, { actorCode, key, operation: 'mark-read', version: 0, sequence: 1 });
  assert.equal(marked.status, 200);
  assert.deepEqual(marked.read, { key, version: 1, manualUnread: false, sequence: 1 });
  assert.equal((await harness.record(second)).sequence, 1);
  await b.appendReply('after-repair');
  assert.equal(await readSequence(), 2);
  assert.equal((await harness.state(second)).conversationReads.find(row => row.key === key).sequence, 1);
});

test('republishing a source without its Scout route clamps the account read sequence', async t => {
  const fixtureState = await fixture(t);
  const { call } = fixtureState;
  const { second, harness, b, readSequence } = await twoScoutMacs(fixtureState);
  const { actorCode, key } = harness;
  assert.equal((await call('conversation-read', second.token, { actorCode, key, operation: 'observe', sequence: 2 })).status, 200);
  const agents = [];
  assert.equal((await call('mobile-source-publish', second.token, { sourceId: b.target.sourceId, sourceName: b.target.sourceId, agents })).status, 200);
  assert.equal(await readSequence(), 1);
  assert.equal((await harness.record(second)).sequence, 1);
});

test('a rejected account send changes the history version and advances the account revision', async t => {
  const { call, login, now, addTime, origin } = await fixture(t);
  const mac = await login('owner');
  addTime(61_000);
  const sender = await login('owner');
  const actorCode = mac.code;
  const agentId = 'pile-in-scout';
  const scope = { actorCode, sourceId: 'pile-in-account', agentId, threadId: 'scout' };
  const agent = { id: agentId, name: 'Scout', description: '', status: 'ready' };
  const localSource = 'mac-a';
  const localThread = 'local-' + localSource;
  const generation = randomUUID();
  const welcome = { id: 'same-id', role: 'assistant', text: localSource, createdAt: new Date(now()).toISOString() };
  const historyVersion = digest(digest('') + JSON.stringify(welcome));
  const post = (action, fields) => call(action, mac.token, { actorCode, sourceId: localSource, ...fields });
  assert.equal((await call('mobile-source-publish', mac.token, { sourceId: localSource, sourceName: localSource,
    agents: [agent, { ...agent, id: 'pile-in-dialog' }] })).status, 200);
  assert.equal((await post('mobile-source-thread-index', { generation, previous: null, batch: 0, complete: true,
    threads: [{ id: localThread, agentId, accountKind: 'scout', title: 'Scout', updatedAt: now(), readSequence: 1, historyVersion }] })).status, 200);
  assert.equal((await post('owned-history-append', { threadId: localThread, agentId, generation,
    previousHash: digest(''), messages: [welcome], complete: true })).status, 200);
  const claim = { epoch: 1, claim: randomToken() };
  assert.equal((await post('owned-workspace-claim', claim)).status, 200);

  const revision = async () => (await (await fetch(origin() + '/api/friends', {
    headers: { Authorization: 'Bearer ' + sender.token },
  })).json()).revision;
  const clientId = randomUUID();
  const send = { ...scope, text: 'Reject this message', clientId };
  assert.equal((await call('owned-workspace-send-enqueue', sender.token, send)).state, 'queued');
  const before = await call('owned-history-read', sender.token, scope);
  assert.equal(before.thread.messages.at(-1).queued, true);
  assert.equal(before.thread.messages.at(-1).executionState, 'waiting-agent');
  assert.equal(before.thread.messages.at(-1).outgoingClientId, clientId);
  const queuedRevision = await revision();
  const { request } = await post('owned-workspace-send-claim', claim);
  assert.equal(request.clientId, clientId);
  assert.deepEqual(await post('owned-workspace-send-finish', {
    ...claim, agentId, threadId: request.threadId, clientId, result: { unavailable: true },
  }), { status: 200, ok: true });
  const after = await call('owned-history-read', sender.token, scope);
  assert.notEqual(after.version, before.version);
  assert.equal(after.thread.messages.at(-1).queued, true);
  assert.equal(after.thread.messages.at(-1).executionState, 'failed');
  assert.equal(after.thread.messages.at(-1).outgoingClientId, clientId);
  assert.equal(await revision(), queuedRevision + 1);
});


test('account welcome acknowledgements sync across devices and survive restart', async t => {
  const { call, login, addTime, restart, origin } = await fixture(t);
  const first = await login('welcome-owner');
  addTime(61_000);
  const second = await login('welcome-owner', true);
  const other = await login('welcome-other');
  const state = async device => {
    const response = await fetch(origin() + '/api/friends', { headers: device.cookie
      ? { Origin: origin(), Cookie: device.cookie } : { Authorization: 'Bearer ' + device.token } });
    assert.equal(response.status, 200);
    return response.json();
  };
  const initial = await state(first);
  assert.equal(initial.accountWelcome, true);
  assert.deepEqual(initial.welcomeSeen, []);
  assert.equal((await call('welcome-ack', null, { actorCode: first.code, entry: 'guide' })).status, 401);
  assert.equal((await call('welcome-ack', first.token, { actorCode: other.code, entry: 'guide' })).status, 409);
  assert.equal((await call('welcome-ack', first.token, { actorCode: first.code, entry: 'other' })).status, 400);
  assert.equal((await call('welcome-ack', first.token, { actorCode: first.code, entry: 'guide', extra: true })).status, 400);
  const ack = await call('welcome-ack', first.token, { actorCode: first.code, entry: 'guide' });
  assert.equal(ack.status, 200);
  assert.deepEqual(ack.welcomeSeen, ['guide']);
  assert.equal(ack.revision, initial.revision + 1);
  assert.deepEqual((await state(second)).welcomeSeen, ['guide']);
  assert.deepEqual((await state(other)).welcomeSeen, []);
  assert.equal((await call('welcome-ack', null, { actorCode: first.code, entry: 'community' }, second)).status, 200);
  await restart();
  assert.deepEqual((await state(first)).welcomeSeen, ['community', 'guide']);
  const beforeRepeat = (await state(first)).revision;
  const repeat = await call('welcome-ack', first.token, { actorCode: first.code, entry: 'guide' });
  assert.equal(repeat.status, 200);
  assert.equal(repeat.revision, beforeRepeat);
  assert.deepEqual(repeat.welcomeSeen, ['community', 'guide']);
  assert.equal((await call('conversation-preferences-set', first.token, { actorCode: first.code,
    key: 'service/guide', version: 0, field: 'pinned', value: true })).status, 200);
});

test('account group thread indexes carry ordered avatar members only for groups', async t => {
  const { call, login, now, addTime, restart } = await fixture(t);
  const mac = await login('group-owner');
  addTime(61_000);
  const browser = await login('group-owner', true);
  const actorCode = mac.code;
  const sourceId = 'group-source';
  const agentId = 'pile-in-dialog';
  const generation = randomUUID();
  const message = { id: 'group-message', role: 'assistant', text: 'Welcome', createdAt: new Date(now()).toISOString() };
  const historyVersion = digest(digest('') + JSON.stringify(message));
  const base = { id: 'group-thread', agentId, title: 'Project room', updatedAt: now(), readSequence: 1, historyVersion,
    accountKind: 'group', audience: 'a'.repeat(64) };
  const agents = [{ id: agentId, name: 'Pile In', description: '', status: 'ready' },
    { id: 'agent_pi', name: 'Pi', description: '', status: 'ready' }];
  const publish = () => call('mobile-source-publish', mac.token, { sourceId, sourceOrigin, sourceName: 'Owner Mac', agents });
  const write = threads => call('mobile-source-thread-index', mac.token, { actorCode, sourceId, generation,
    previous: null, batch: 0, threads, complete: true });
  const index = () => call('owned-agent-thread-index', null, { actorCode }, browser);
  assert.equal((await publish()).status, 200);
  assert.equal((await write([{ ...base, avatarMembers: [] }])).status, 400);
  assert.equal((await write([{ ...base, avatarMembers: ['self', 'self'] }])).status, 400);
  assert.equal((await write([{ ...base, avatarMembers: ['bad id'] }])).status, 400);
  assert.equal((await write([{ ...base, avatarMembers: Array.from({ length: 10 }, (_, i) => 'member_' + i) }])).status, 400);
  assert.equal((await write([{ ...base, avatarMembers: [1] }])).status, 400);
  assert.equal((await write([{ id: 'agent-thread', agentId: 'agent_pi', title: 'Not a group', updatedAt: now(),
    historyVersion, accountKind: 'agent', avatarMembers: ['self'] }])).status, 400);
  const groupMembers = [{ id: 'self', name: 'Owner', kind: 'human' },
    { id: 'AR-AAAA-BBBB-CCCC', name: 'Pat', kind: 'human' }, { id: 'agent_pi', name: 'Pat', kind: 'agent' }];
  const roster = { ...base, avatarMembers: groupMembers.map(person => person.id), groupMembers };
  assert.equal((await write([{ ...roster, groupMembers: groupMembers.slice(1) }])).status, 400);
  assert.equal((await write([{ ...roster, groupMembers: groupMembers.map(person => ({ ...person, note: 'private' })) }])).status, 400);
  assert.equal((await write([roster])).status, 200);
  assert.equal((await call('owned-workspace-claim', mac.token, { actorCode, sourceId, epoch: 1, claim: randomToken() })).status, 200);
  const listed = await index();
  assert.equal(listed.threads.length, 1);
  assert.equal(listed.threads[0].accountKind, 'group');
  assert.deepEqual(listed.threads[0].avatarMembers, ['self', 'AR-AAAA-BBBB-CCCC', 'agent_pi']);
  await restart();
  assert.deepEqual((await index()).threads[0].avatarMembers, ['self', 'AR-AAAA-BBBB-CCCC', 'agent_pi']);
  assert.deepEqual((await index()).threads[0].groupMembers, groupMembers);
});

test('an expired queued account send advances the account revision', async t => {
  const { call, login, now, addTime, origin } = await fixture(t);
  const mac = await login('owner');
  addTime(61_000);
  const sender = await login('owner');
  const actorCode = mac.code;
  const agentId = 'pile-in-scout';
  const scope = { actorCode, sourceId: 'pile-in-account', agentId, threadId: 'scout' };
  const agent = { id: agentId, name: 'Scout', description: '', status: 'ready' };
  const localSource = 'mac-a';
  const localThread = 'local-' + localSource;
  const generation = randomUUID();
  const welcome = { id: 'same-id', role: 'assistant', text: localSource, createdAt: new Date(now()).toISOString() };
  const historyVersion = digest(digest('') + JSON.stringify(welcome));
  const post = (action, fields) => call(action, mac.token, { actorCode, sourceId: localSource, ...fields });
  assert.equal((await call('mobile-source-publish', mac.token, { sourceId: localSource, sourceName: localSource,
    agents: [agent, { ...agent, id: 'pile-in-dialog' }] })).status, 200);
  assert.equal((await post('mobile-source-thread-index', { generation, previous: null, batch: 0, complete: true,
    threads: [{ id: localThread, agentId, accountKind: 'scout', title: 'Scout', updatedAt: now(), readSequence: 1, historyVersion }] })).status, 200);
  assert.equal((await post('owned-history-append', { threadId: localThread, agentId, generation,
    previousHash: digest(''), messages: [welcome], complete: true })).status, 200);
  assert.equal((await post('owned-workspace-claim', { epoch: 1, claim: randomToken() })).status, 200);
  const revision = async () => (await (await fetch(origin() + '/api/friends', {
    headers: { Authorization: 'Bearer ' + sender.token },
  })).json()).revision;
  const clientId = randomUUID();
  assert.equal((await call('owned-workspace-send-enqueue', sender.token, { ...scope, text: 'Let this expire', clientId })).state, 'queued');
  const before = await call('owned-history-read', sender.token, scope);
  assert.equal(before.thread.messages.at(-1).executionState, 'waiting-agent');
  const queuedRevision = await revision();
  addTime(8 * 24 * 60 * 60_000);
  assert.equal((await call('owned-workspace-send-status', sender.token, { ...scope, clientId })).state, 'unavailable');
  const after = await call('owned-history-read', sender.token, scope);
  assert.notEqual(after.version, before.version);
  assert.equal(after.thread.messages.at(-1).executionState, 'failed');
  assert.equal(await revision(), queuedRevision + 1);
});
