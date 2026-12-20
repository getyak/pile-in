import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ownedApprovalCategories, ownedApprovalCategory, reviewableOwnedApproval } from './owned-workspace-approval.mjs';

test('owned approval categories classify every card kind and operation type', () => {
  assert.deepEqual([...ownedApprovalCategories].sort(), ['action', 'agent', 'permission', 'provider', 'tool']);
  assert.equal(ownedApprovalCategory({ kind: 'provider_approval' }), 'provider');
  assert.equal(ownedApprovalCategory({ kind: 'acp_permission' }), 'permission');
  assert.equal(ownedApprovalCategory({ kind: 'chat_action' }), 'action');
  assert.equal(ownedApprovalCategory({ operationType: 'mcp' }), 'tool');
  assert.equal(ownedApprovalCategory({ operationType: 'web' }), 'tool');
  assert.equal(ownedApprovalCategory({ operationType: 'a2a' }), 'agent');
  assert.equal(ownedApprovalCategory({ kind: 'legacy_unknown' }), undefined);
  assert.equal(ownedApprovalCategory({ operationType: 'other' }), undefined);
  assert.equal(ownedApprovalCategory({}), undefined);
});

test('only an explicitly reviewable non-original action card can be reviewed', () => {
  const valid = { canReview: true, originalAppOnly: false, category: 'action' };
  assert.equal(reviewableOwnedApproval(valid), true);
  for (const value of [
    { ...valid, canReview: undefined },
    { ...valid, canReview: false },
    { ...valid, canReview: 'yes' },
    { ...valid, originalAppOnly: true },
    { ...valid, originalAppOnly: undefined },
    { ...valid, category: 'tool' },
    { ...valid, category: 'provider' },
    { ...valid, category: 'permission' },
    { ...valid, category: 'agent' },
  ]) assert.equal(reviewableOwnedApproval(value), false);
});

test('companion and relay consume the shared approval policy instead of local copies', () => {
  const companion = readFileSync(new URL('./mobile-companion.mjs', import.meta.url), 'utf8');
  const relay = readFileSync(new URL('./owned-workspace-relay.mjs', import.meta.url), 'utf8');
  assert.match(companion, /import \{[^}]*ownedApprovalCategory[^}]*\} from '\.\/owned-workspace-approval\.mjs'/);
  assert.match(companion, /import \{[^}]*reviewableOwnedApproval[^}]*\} from '\.\/owned-workspace-approval\.mjs'/);
  assert.match(relay, /import \{[^}]*ownedApprovalCategories[^}]*\} from '\.\/owned-workspace-approval\.mjs'/);
  assert.match(relay, /import \{[^}]*reviewableOwnedApproval[^}]*\} from '\.\/owned-workspace-approval\.mjs'/);
  for (const source of [companion, relay]) {
    assert.doesNotMatch(source, /new Set\(\['tool', 'agent', 'provider', 'permission', 'action'\]\)/);
    assert.doesNotMatch(source, /function approvalCategory\(/);
  }
});
