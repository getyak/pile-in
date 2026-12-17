import test from 'node:test';
import assert from 'node:assert/strict';
import { byServer, matchesMember, memberServer, serverLabel, shortAccount, welcomeExamples } from '../../desktop/src/shared/group-directory.ts';

test('server names preserve ports and bracketed IPv6, independent of display names', () => {
  assert.equal(memberServer('@lin:team.test:8448'), 'team.test:8448');
  assert.equal(memberServer('@lin:[2001:db8::1]:9448'), '[2001:db8::1]:9448');
  assert.equal(memberServer('Lin:team.test'), '');
  assert.equal(memberServer('@lin:team.test/path'), '');
  assert.equal(shortAccount('@lin:team.test:8448'), '@lin');
  assert.equal(shortAccount('@ar_' + 'a'.repeat(64) + ':team.test'), '@ar_aaaaaa…aaaaaa');
});

test('own server first and same-name members remain distinct across homeservers', () => {
  const people = ['@lin:a.test', '@lin:b.test', '@sam:a.test'].map(id => ({ id, server: memberServer(id) }));
  assert.deepEqual(byServer(people, 'b.test'), [['b.test', [people[1]]], ['a.test', [people[0], people[2]]]]);
  assert.equal(matchesMember('小林 @lin:b.test', ' B.TEST  小林 '), true);
  assert.equal(matchesMember('小林 @lin:a.test', ' B.TEST  小林 '), false);
});

test('official homeserver uses the product domain only for display', () => {
  assert.equal(serverLabel('agentroom-matrix.roamorrow.com'), 'pilein.im');
  assert.equal(serverLabel('AGENTROOM-MATRIX.ROAMORROW.COM'), 'pilein.im');
  assert.equal(serverLabel('agentroom-matrix.roamorrow.com:8448'), 'agentroom-matrix.roamorrow.com:8448');
  assert.equal(serverLabel('team.test:8448'), 'team.test:8448');
  assert.equal(serverLabel('constructor'), 'constructor');
  assert.equal(memberServer('@tony:agentroom-matrix.roamorrow.com'), 'agentroom-matrix.roamorrow.com');
  assert.equal(shortAccount('@tony:agentroom-matrix.roamorrow.com'), '@tony');
});

test('examples contain display fields only and use reserved domains', () => {
  for (const example of welcomeExamples) {
    assert.match(example.server, /\.example$/);
    assert.deepEqual(Object.keys(example).sort(), ['agent', 'name', 'server', 'task']);
  }
});
