import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { topics, supportChapter } from './support-skills.mjs';
import { draftFeedback } from './official-feedback.mjs';
import { issueAPI } from './support-issues.mjs';
import { openFriendsService } from './friends-service.mjs';

const official = 'https://app.pilein.im';
const draft = { title: 'Search stays open', body: 'Open search and tap Cancel. Expected: close. Actual: frozen.' };

async function fixture(t, origin = official) {
  const dataDir = await mkdtemp(join(tmpdir(), 'feedback-'));
  let otp, requests = 0, login = 'kubbot', lost = false;
  const posts = [], pushes = [];
  const issue = { number: 236, title: 'Windows Codex', url: issueAPI + '/236', state: 'open', locked: false,
    body: 'Discovery', comments: 1, updated_at: 'version-one' };
  const call = (name, args = {}) => Response.json({ status: 'completed', output: [{ type: 'function_call',
    name, call_id: randomUUID(), arguments: JSON.stringify(args) }] });
  const config = { key: 'fixture', getToken: async () => 'fixture', async request(url, options) {
    if (url === 'https://api.openai.com/v1/responses') {
      const body = JSON.parse(options.body);
      assert.equal(body.model, 'gpt-6.2-sol');
      assert.equal(body.store, false);
      const has = name => body.tools.some(item => item.name === name);
      assert.match(body.instructions, /开源聊天应用/);
      if (has('list_issues')) {
        requests++;
        assert.ok(!has('draft_issue') && !has('draft_comment'));
        return call('list_issues');
      }
      if (config.comment) {
        if (has('read_issue')) return call('read_issue', { number: 236 });
        assert.ok(has('draft_comment'));
        assert.match(body.input.at(-1).output, /earlier finding/);
        return call('draft_comment', { number: 236, body: draft.body, reply: 'New reproduction' });
      }
      return Response.json({ status: 'completed', output: [{ type: 'function_call', name: 'draft_issue', arguments: JSON.stringify(draft) }] });
    }
    if (url === 'https://api.github.com/user') return Response.json({ login });
    if (url.startsWith('https://api.github.com/search/issues?')) {
      assert.equal(options.method, 'GET');
      assert.equal(new URL(url).searchParams.get('q'), 'repo:getyak/pile-in is:issue is:public');
      return Response.json({ total_count: 1, items: [issue] });
    }
    if (url === issue.url) return Response.json(issue);
    if (url === issue.url + '/comments?per_page=100') {
      return Response.json([{ id: 23, issue_url: issue.url, body: 'earlier finding' }]);
    }
    assert.equal(options.method, 'POST');
    if (url === issue.url + '/comments') {
      if (config.reject) return new Response(null, { status: 403 });
      posts.push(JSON.parse(options.body));
      return Response.json({ id: 789, issue_url: issue.url, user: { login } }, { status: 201 });
    }
    assert.equal(url, issueAPI);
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
  return { dataDir, register, config, issue, posts, pushes, requests: () => requests, wrong: () => { login = 'other'; },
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
  await a.call('feedback-send', { ...payload, clientId: randomUUID(), guide: true }, 409);
  assert.deepEqual((await a.call('feedback-view')).items, [card]);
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

test('only read reviewed chapters, preserve tool evidence and distinguish a failed lookup', async () => {
  for (const topic of topics) assert.ok(supportChapter(topic)?.text);
  assert.equal(supportChapter('../.env'), undefined);
  const reply = await draftFeedback('test', [{ role: 'user', content: 'windows' }], async (url, options) => {
    if (url.startsWith('https://api.github.com/')) return new Response(null, { status: 503 });
    const { input } = JSON.parse(options.body);
    if (input.length === 5) {
      assert.match(input.at(-1).output, /unavailable/);
      return Response.json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: 'WSL 2' }] }] });
    }
    if (input.length === 3) assert.match(input.at(-1).output, /WSL 2/);
    return Response.json({ status: 'completed', output: [{ type: 'function_call', name: input.length === 1 ? 'read_docs' : 'list_issues',
      arguments: JSON.stringify(input.length === 1 ? { topic: 'windows' } : {}), call_id: randomUUID() }] });
  });
  assert.deepEqual(reply, { state: 'answered', reply: 'WSL 2' });
});

test('a comment needs a read, an unchanged discussion and exact consent for that target', async t => {
  const f = await fixture(t);
  f.config.comment = true;
  const user = await f.register('reporter');
  async function send() {
    await user.call('feedback-send', { text: 'new reproduction', clientId: randomUUID() });
    const item = (await user.call('feedback-view')).items.at(-1);
    assert.equal(item.state, 'comment_draft');
    assert.equal(item.issue, 236);
    assert.equal(item.reply, 'New reproduction');
    return { id: item.id, decision: 'confirm', reviewedBody: item.body, reviewedTitle: item.title,
      reviewedTarget: 'comment:getyak/pile-in#236' };
  }
  const stale = await send();
  await user.call('feedback-decide', { ...stale, reviewedTarget: undefined }, 409);
  await user.call('feedback-decide', { ...stale, reviewedTarget: 'comment:getyak/pile-in#237' }, 409);
  await user.call('feedback-decide', { ...stale, reviewedBody: 'changed' }, 409);
  f.issue.updated_at = 'version-two';
  await user.call('feedback-decide', stale);
  assert.equal((await user.call('feedback-view')).items.at(-1).state, 'changed');
  assert.deepEqual(f.posts, []);
  const confirm = await send();
  f.config.reject = true;
  await user.call('feedback-decide', confirm);
  const failed = (await user.call('feedback-view')).items.at(-1);
  assert.equal(failed.reply, 'New reproduction');
  assert.equal(failed.publishError, 'rejected');
  f.config.reject = false;
  await user.call('feedback-decide', confirm);
  const result = (await user.call('feedback-decide', confirm)).items.at(-1);
  assert.equal(result.state, 'published');
  assert.equal(result.publishError, null);
  assert.equal(result.reply, 'New reproduction');
  assert.equal(result.url, 'https://github.com/getyak/pile-in/issues/236#issuecomment-789');
  assert.deepEqual(f.posts, [{ body: draft.body }]);
});
