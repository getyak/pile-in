import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { openFriendsService } from './friends-service.mjs';

const official = 'https://app.pilein.im';
const draft = { title: 'Search stays open', body: 'Open search and tap Cancel. Expected: close. Actual: frozen.' };

async function fixture(t, origin = official) {
  const dataDir = await mkdtemp(join(tmpdir(), 'feedback-'));
  let otp, requests = 0, login = 'kubbot', lost = false;
  const posts = [], pushes = [];
  const config = { key: 'fixture', getToken: async () => 'fixture', async request(url, options) {
    if (url === 'https://api.openai.com/v1/responses') {
      requests++;
      const body = JSON.parse(options.body);
      assert.equal(body.model, 'gpt-6.2-sol');
      assert.equal(body.store, false);
      assert.deepEqual(body.tools.map(item => item.name), ['draft_issue']);
      return Response.json({ status: 'completed', output: [{ type: 'function_call', name: 'draft_issue', arguments: JSON.stringify(draft) }] });
    }
    if (url === 'https://api.github.com/user') return Response.json({ login });
    assert.equal(url, 'https://api.github.com/repos/getyak/pile-in/issues');
    posts.push(JSON.parse(options.body));
    if (lost) throw new Error('Interrupted after POST');
    return Response.json({ number: 123, user: { login } }, { status: 201 });
  } };
  const service = await openFriendsService({ dataDir, origin, feedbackOptions: config,
    sendPush: async (_token, payload) => { pushes.push(payload); return 200; }, sendCode: async (_, code) => { otp = code; } });
  t.after(async () => { await service.close(); await rm(dataDir, { recursive: true, force: true }); });
  async function register(name) {
    let token = randomBytes(32).toString('base64url');
    async function call(action, fields = {}, expected = 200) {
      const response = await fetch('http://127.0.0.1:' + service.port + '/api/friends', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, Origin: origin },
        body: JSON.stringify({ action, ...fields }),
      });
      const data = await response.json();
      assert.equal(response.status, expected, data.error?.code ?? action);
      return data;
    }
    const { challengeId } = await call('auth-start', { email: name + '@example.test' });
    const state = await call('auth-verify', { name, challengeId, code: otp });
    token = state.sessionToken;
    const actorCode = state.profile.code;
    return { state, actorCode, call: (action, fields, expected) => call(action, action === 'mobile-push-register' ? fields : { actorCode, ...fields }, expected) };
  }
  return { dataDir, register, config, posts, pushes, requests: () => requests, wrong: () => { login = 'other'; },
    lose: () => { lost = true; } };
}

test('only official verified accounts have the feedback Agent; only the configured administrator gets registration notices', async t => {
  const f = await fixture(t);
  const owner = await f.register('owner');
  f.config.admin = owner.actorCode;
  await owner.call('mobile-push-register', { token: 'ab'.repeat(32) });
  const a = await f.register('alpha');
  const b = await f.register('beta');
  assert.equal(a.state.officialFeedback, true);
  assert.equal(a.state.dialogList.find(row => row.key === 'service/pip').activityAt, 0);
  const pin = { key: 'service/pip', version: 0, field: 'pinned', value: true };
  assert.equal((await a.call('conversation-preferences-set', pin)).preference.pinned, true);
  assert.equal((await a.call('conversation-preferences-set', { ...pin, field: 'archived', version: 1 })).preference.archived, true);
  await a.call('conversation-preferences-set', { ...pin, key: 'service/unknown' }, 400);
  // Pre-service builds reject unfamiliar keys when reading the entire inbox.
  const db = new DatabaseSync(join(f.dataDir, 'friends.sqlite'), { readOnly: true });
  try {
    assert.deepEqual(db.prepare(`SELECT key FROM friend_conversation_preferences WHERE owner=?
      UNION ALL SELECT key FROM friend_list_preferences WHERE owner=?`).all(a.actorCode, a.actorCode), []);
    assert.equal(db.prepare('SELECT archived FROM friend_service_preferences WHERE owner=? AND key=?')
      .get(a.actorCode, pin.key).archived, 1);
  } finally { db.close(); }
  assert.deepEqual(f.pushes.map(item => [item.kind, item.recipientCode]), [['registration', owner.actorCode], ['registration', owner.actorCode]]);
  assert.deepEqual((await owner.call('feedback-view')).items.map(i => i.text), ['2 · other', '3 · other']);
  assert.deepEqual((await a.call('feedback-view')).items, []);
  const payload = { clientId: randomUUID(), text: 'Search freezes on cancel' };
  await a.call('feedback-send', payload);
  await a.call('feedback-send', payload);
  assert.equal(f.requests(), 1);
  const card = (await a.call('feedback-view')).items[0];
  assert.equal(card.state, 'draft');
  assert.equal(card.body, draft.body);
  const confirm = { id: card.id, decision: 'confirm', reviewedTitle: card.title, reviewedBody: card.body };
  await a.call('feedback-decide', { ...confirm, reviewedBody: '[REDACTED]' }, 409);
  await a.call('feedback-decide', { id: card.id, decision: 'confirm' }, 409);
  await b.call('feedback-decide', confirm, 409);
  await b.call('feedback-decide', { ...confirm, actorCode: a.actorCode }, 409);
  await a.call('feedback-decide', { ...confirm, body: 'substitute' }, 400);
  await a.call('feedback-decide', { ...confirm, decision: 'cancel' });
  await a.call('feedback-decide', confirm);
  assert.equal(f.posts.length, 0);
  const send = async () => {
    await a.call('feedback-send', { ...payload, clientId: randomUUID() });
    return (await a.call('feedback-view')).items.at(-1);
  };
  const stale = await send(), latest = await send();
  await a.call('feedback-decide', { ...confirm, id: stale.id }, 409);
  assert.equal(f.posts.length, 0);
  await Promise.all([1, 2].map(() => a.call('feedback-decide', { ...confirm, id: latest.id })));
  assert.deepEqual(f.posts, [draft]);
  assert.equal((await a.call('feedback-view')).items.at(-1).url, 'https://github.com/getyak/pile-in/issues/123');
  f.lose();
  const uncertain = await send();
  await a.call('feedback-decide', { ...confirm, id: uncertain.id });
  assert.equal((await a.call('feedback-decide', { ...confirm, id: uncertain.id })).items.at(-1).state, 'uncertain');
  assert.equal(f.posts.length, 2);
  f.wrong();
  const blocked = await send();
  await a.call('feedback-decide', { ...confirm, id: blocked.id });
  assert.equal((await a.call('feedback-view')).items.at(-1).state, 'draft');
  assert.equal(f.posts.length, 2);
});

test('self-hosted Friends never advertises or accepts official feedback actions', async t => {
  const f = await fixture(t, 'https://example.test');
  const account = await f.register('private');
  assert.equal(account.state.officialFeedback, undefined);
  await account.call('feedback-view', {}, 404);
  assert.equal(f.requests(), 0);
});
