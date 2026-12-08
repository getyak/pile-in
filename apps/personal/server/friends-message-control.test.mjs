import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { hasControlCharacters, messageInput } from './friends-message-content.mjs';
import { openFriendsService } from './friends-service.mjs';

async function fixture(t) {
  const dataDir = await mkdtemp(join(tmpdir(), 'agentroom-friends-control-'));
  const outbox = new Map();
  const service = await openFriendsService({ dataDir, sendCode: async (email, code) => { outbox.set(email, code); } });
  t.after(async () => { await service.close(); await rm(dataDir, { recursive: true, force: true }); });
  const login = async name => {
    const email = name + '@example.test';
    const token = randomBytes(32).toString('base64url');
    const call = async (action, fields = {}, authentication = token) => {
      const response = await fetch(service.origin + '/api/friends', {
        method: 'POST', body: JSON.stringify({ action, ...fields }),
        headers: { Origin: service.origin, 'Content-Type': 'application/json', Authorization: 'Bearer ' + authentication },
        signal: AbortSignal.timeout(13000),
      });
      return { status: response.status, body: await response.json() };
    };
    const start = await call('auth-start', { email });
    assert.equal(start.status, 200);
    const verified = await call('auth-verify', { challengeId: start.body.challengeId, code: outbox.get(email), name });
    assert.equal(verified.status, 200);
    const session = verified.body.sessionToken;
    const attempt = (action, fields = {}) => call(action, fields, session);
    const act = async (action, fields = {}) => {
      const result = await attempt(action, fields);
      assert.equal(result.status, 200, action + ' -> ' + result.status + ' ' + JSON.stringify(result.body));
      return result.body;
    };
    return { code: verified.body.profile.code, act, attempt };
  };
  return { login };
}

async function befriend(first, second) {
  const { relationship } = await first.act('request', { code: second.code, version: 0 });
  return (await second.act('respond', { code: first.code, version: relationship.version, decision: 'accept' })).relationship;
}

test('the rule names the control characters a message may not carry', () => {
  for (const value of ['你好\u0007世界', '你好\u0000世界', '你好\u001b世界', '你好\u007f世界', '你好\u000b世界']) {
    assert.equal(hasControlCharacters(value), true, JSON.stringify(value));
  }
  for (const value of ['你好\t世界\n第二行\r', '你好世界', '']) {
    assert.equal(hasControlCharacters(value), false, JSON.stringify(value));
  }
});

test('a finished structured Agent reply keeps the original control-character handling', () => {
  const text = '你好\u0007世界';
  assert.deepEqual(messageInput({ content: { version: 1, parts: [{ type: 'text', text }] } }, 12000), { text });
});

test('a friend message with a control character inside visible text is refused', async t => {
  const { login } = await fixture(t);
  const sender = await login('sender'), peer = await login('peer');
  await befriend(sender, peer);
  const refused = await sender.attempt('send', { code: peer.code, text: '你好\u0007世界', clientId: randomUUID(), actorCode: sender.code });
  assert.equal(refused.status, 400);
  assert.equal(refused.body.error.code, 'invalid_message_control_characters');
  const parts = await sender.attempt('send', { code: peer.code, clientId: randomUUID(), actorCode: sender.code,
    content: { version: 1, parts: [{ type: 'text', text: '你好\u0007世界' }] } });
  assert.equal(parts.status, 400);
  assert.equal(parts.body.error.code, 'invalid_message_control_characters');
  const edged = await sender.attempt('send', { code: peer.code, clientId: randomUUID(), actorCode: sender.code,
    content: { version: 1, parts: [{ type: 'text', text: '\u000b你好世界\u000c' }] } });
  assert.equal(edged.status, 400);
  assert.equal(edged.body.error.code, 'invalid_message_control_characters');
  const accepted = await sender.act('send', { code: peer.code, text: '第一行\n\t第二行', clientId: randomUUID(), actorCode: sender.code });
  const history = await peer.act('messages', { code: sender.code, actorCode: peer.code });
  const stored = history.messages.at(-1);
  assert.equal(stored.id, accepted.message.id);
  assert.equal(stored.text, '第一行\n\t第二行');
});

test('a group message with a control character inside visible text is refused', async t => {
  const { login } = await fixture(t);
  const owner = await login('owner'), member = await login('member');
  await befriend(owner, member);
  const created = await owner.act('group-create', { title: '控制字符', people: [member.code], clientId: randomUUID() });
  const groupId = created.room.id;
  await member.act('group-answer', { groupId, decision: 'join', actorCode: member.code });
  const refused = await owner.attempt('group-send', { groupId, text: '你好\u0007世界', clientId: randomUUID(), actorCode: owner.code });
  assert.equal(refused.status, 400);
  assert.equal(refused.body.error.code, 'invalid_message_control_characters');
  const edged = await owner.attempt('group-send', { groupId, clientId: randomUUID(), actorCode: owner.code,
    content: { version: 1, parts: [{ type: 'text', text: '\u000c你好世界\u000b' }] } });
  assert.equal(edged.status, 400);
  assert.equal(edged.body.error.code, 'invalid_message_control_characters');
  await owner.act('group-send', { groupId, text: '第一行\n\t第二行', clientId: randomUUID(), actorCode: owner.code });
  const view = await owner.act('group-view', { groupId, actorCode: owner.code });
  assert.equal(view.messages.at(-1).text, '第一行\n\t第二行');
});

test('a shared workspace excerpt with a control character is refused and stores nothing', async t => {
  const { login } = await fixture(t);
  const owner = await login('excerpt-owner'), member = await login('excerpt-member');
  await befriend(owner, member);
  const created = await owner.act('group-create', { title: '片段群', people: [member.code], clientId: randomUUID() });
  const groupId = created.room.id;
  await member.act('group-answer', { groupId, decision: 'join', actorCode: member.code });
  const { shareAudience } = await owner.act('group-view', { groupId, actorCode: owner.code });
  // The excerpt is stored exactly as it was selected rather than trimmed, so a trailing vertical tab would otherwise
  // reach the group and a reader could neither see nor remove it.
  for (const text of ['  纸箱放在门廊 📦\n\u000b', '  纸箱放在门廊 📦\n\u000c', '  纸箱\u0007放在门廊']) {
    const refused = await owner.attempt('group-share-excerpt', { groupId, text, clientId: randomUUID(), actorCode: owner.code, audienceVersion: shareAudience });
    assert.equal(refused.status, 400, JSON.stringify(text));
    assert.equal(refused.body.error.code, 'invalid_message_control_characters');
  }
  assert.ok((await owner.act('group-view', { groupId, actorCode: owner.code })).messages.every(message => !hasControlCharacters(message.text)));
  const excerpt = '  纸箱放在门廊 📦\n  插销记得复位。\n';
  const accepted = await owner.act('group-share-excerpt', { groupId, text: excerpt, clientId: randomUUID(), actorCode: owner.code, audienceVersion: shareAudience });
  assert.equal(accepted.message.text, excerpt);
});
