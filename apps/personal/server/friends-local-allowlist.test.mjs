import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentCardActions, browserBoundAgentCardActions, localAgentCardActions } from './agent-card-sharing.mjs';
import { actionFields, profileScopedActions, profileScopedDecisions } from './friends-service.mjs';

test('local card allowlist only names known agent card actions and no browser-bound one', () => {
  for (const action of localAgentCardActions) assert.ok(Object.hasOwn(agentCardActions, action), action);
  for (const action of browserBoundAgentCardActions) assert.equal(localAgentCardActions.has(action), false, action);
});

test('profile-scoped allowlists name known friend actions', () => {
  for (const action of profileScopedActions) assert.ok(Object.hasOwn(actionFields, action), action);
  for (const action of Object.keys(profileScopedDecisions)) assert.ok(Object.hasOwn(actionFields, action), action);
  assert.ok(profileScopedDecisions.respond.has('withdraw'));
});
