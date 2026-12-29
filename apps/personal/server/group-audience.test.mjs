import assert from 'node:assert/strict';
import test from 'node:test';
import { groupAudience } from '../src/group-audience.ts';

const contacts = ['alex', 'blair', 'casey'].map(handle => ({
  id: 'id-' + handle, kind: 'agent', name: handle, handle, binding: { type: 'local' }, availability: 'ready',
}));
const [a, b, c] = contacts;
const group = {
  kind: 'group', memberIds: ['self', a.id, b.id, c.id], responsePolicies: { [c.id]: 'manual' },
  messages: [{ id: 'reply', role: 'assistant', contactId: b.id, text: 'Ask @all' }], runs: [],
};
function preview(text, draft = {}, thread = group, roster = contacts) {
  return groupAudience(thread, roster, { text, hasFiles: false, hasMedia: false, ...draft });
}

test('a picker mention after text offers a focused draft, without mutating the body, quote or membership', () => {
  const normal = preview('Please review @alex ');
  assert.deepEqual(normal.targets, [a, b]);
  assert.equal(normal.focusedText, '@alex Please review');
  assert.equal(normal.directText, 'Please review');
  const focused = preview(normal.focusedText);
  assert.deepEqual(focused.targets, [a]);
  assert.equal(focused.focusedText, undefined);
  assert.equal(focused.directText, 'Please review');
  assert.deepEqual(group.memberIds, ['self', a.id, b.id, c.id]);
  assert.equal(preview('Please @alex review').focusedText, undefined);
  assert.equal(preview('整理，再让 blair 汇总 @alex').focusedText, undefined);
  assert.equal(preview('/stop @alex').focusedText, undefined);
  assert.equal(preview('@alex').directText, '');
  assert.equal(preview('@alex contact help@alex').directText, 'contact help@alex');
  assert.equal(preview('/stop @alex').directText, undefined);
  assert.equal(preview('@alex @blair Review').requested, undefined);
  assert.equal(preview('Please review @all').requested, undefined);
  assert.deepEqual(preview('@all').paused, [c]);
  assert.equal(preview('Hi @alexa').unknown, true);
  assert.deepEqual(preview('@casey Review').targets, []);
  assert.deepEqual(preview('@casey Review').paused, [c]);
  assert.equal(preview('@casey Review').requested, c);
  assert.equal(preview('@alex /stop'), undefined);
  assert.equal(preview(''), undefined);
});

test('local replies and wire quotations follow their actual transport without copying quoted content', () => {
  const local = preview('Review', { replyTo: 'reply' });
  assert.deepEqual(local.targets, [b]);
  assert.equal(local.directText, undefined);
  const quote = { accountText: '> Ask @all\n\n@alex Review' };
  const synced = preview('@alex Review', quote);
  assert.deepEqual(synced.targets, [a]);
  assert.equal(synced.directText, undefined);
  assert.deepEqual(preview('Review', { accountText: '> Ask @all\n\nReview' }).targets, [a, b]);
  assert.deepEqual(preview('Review', { accountText: '> Ask @all\n\nReview', replyTo: 'reply', hasFiles: true }).targets, [b]);
  assert.equal(preview('Review', { replyTo: 'removed' }).blocked, true);
});

test('file recipients, unsupported uploads and guest-visible groups are not treated as private transfers', () => {
  const files = { hasFiles: true, hasMedia: true };
  assert.deepEqual(preview('', files).targets, [a, b]);
  assert.equal(preview('Review @alex', files).directText, undefined);
  const unsupported = { ...b, binding: { type: 'connection' }, acceptsChatFiles: false };
  const blocked = preview('Review @alex', files, group, [a, unsupported]);
  assert.equal(blocked.unsupported, true);
  assert.equal(blocked.blocked, true);
  assert.deepEqual(preview(blocked.focusedText, files, group, [a, unsupported]).targets, [a]);
  const shared = { ...group, publishedGroupAgentIds: [b.id] };
  assert.deepEqual(preview('@alex Review', {}, shared).targets, [b]);
  assert.equal(preview('@alex Review', {}, shared).requested, undefined);
  assert.equal(preview('Review @blair', {}, shared).focusedText, undefined);
  assert.equal(preview('Review', files, shared).blocked, true);
});

test('planned steps, unavailable members, unverified runs and implied follow-ups use current routing', () => {
  assert.deepEqual(preview('@blair 整理，再让 @alex 汇总').targets, [b, a]);
  assert.equal(preview('@blair 整理，再让 @casey 汇总').blocked, true);
  assert.equal(preview('@blair 整理，再让 @missing 汇总').invalid, true);
  const offline = { ...b, availability: 'disconnected' };
  assert.deepEqual(preview('Review', {}, group, [a, offline]).targets, [a]);
  assert.equal(preview('@blair Review', {}, group, [a, offline]).blocked, true);
  const unknown = { ...group, runs: [{ status: 'unknown', contactId: a.id }] };
  assert.equal(preview('@alex Review', {}, unknown).blocked, true);
  const answered = { ...group, members: [{ contactId: b.id }],
    messages: [{ id: 'question', role: 'user' }, { ...group.messages[0], runId: 'run' }],
    runs: [{ status: 'completed', id: 'run', messageId: 'question', contactId: b.id }] };
  assert.deepEqual(preview('继续', {}, answered).targets, [b]);
});
