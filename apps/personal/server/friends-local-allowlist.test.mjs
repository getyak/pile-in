import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentCardActions, browserBoundAgentCardActions, localAgentCardActions } from './agent-card-sharing.mjs';
import { actionFields, isProfileScopedRequest, profileScopedActions, profileScopedDecisions } from './friends-service.mjs';

const localCardActions = [
  'card-create', 'card-list', 'card-inbox', 'card-decide', 'card-revoke', 'card-renew',
  'card-received', 'card-received-answer', 'card-sent-requests', 'card-sent-request-open', 'card-sent-request-withdraw',
];
const profileActions = [
  'send', 'group-create', 'group-send', 'auth-logout', 'invite', 'revoke', 'lookup', 'request', 'join', 'lookup-email',
  'set-email-discovery', 'contact-preferences-set', 'card-list', 'card-revoke', 'card-renew',
];

test('local card allowlist only names known agent card actions and excludes browser-bound ones', () => {
  assert.deepEqual([...localAgentCardActions].sort(), [...localCardActions].sort());
  for (const action of localAgentCardActions) assert.ok(Object.hasOwn(agentCardActions, action), action);
  for (const action of browserBoundAgentCardActions) assert.equal(localAgentCardActions.has(action), false, action);
  for (const action of ['card-received-portrait', 'card-received-handoff', 'card-access-requests', 'card-owned-shares', 'card-preview', 'card-send'])
    assert.equal(localAgentCardActions.has(action), false, action);
});

test('profile-scoped allowlists name known friend actions and keep same decisions', () => {
  assert.deepEqual([...profileScopedActions].sort(), [...profileActions].sort());
  for (const action of profileScopedActions) assert.ok(Object.hasOwn(actionFields, action), action);
  for (const action of Object.keys(profileScopedDecisions)) assert.ok(Object.hasOwn(actionFields, action), action);
  assert.deepEqual([...profileScopedDecisions.respond].sort(), ['accept', 'decline', 'withdraw']);
  assert.deepEqual([...profileScopedDecisions['group-answer']].sort(), ['decline', 'join']);
});

test('profile-scoped lookup accepts the allowlisted actions and rejects prototype keys without throwing', () => {
  assert.equal(isProfileScopedRequest('send'), true);
  assert.equal(isProfileScopedRequest('respond', 'accept'), true);
  assert.equal(isProfileScopedRequest('respond', 'remove'), false);
  assert.equal(isProfileScopedRequest('group-answer', 'join'), true);
  assert.equal(isProfileScopedRequest('group-answer', 'leave'), false);
  assert.equal(isProfileScopedRequest('profile-update'), false);
  for (const action of ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf']) {
    assert.equal(isProfileScopedRequest(action, 'accept'), false, action);
  }
});
