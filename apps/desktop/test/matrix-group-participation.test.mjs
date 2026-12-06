import assert from "node:assert/strict";
import test from "node:test";
import { chooseMatrixGroupProactiveAgent, readMatrixGroupTargets, readMatrixGroupTurn, sameMatrixGroupAudience } from "../../personal/src/matrix-group-contract.ts";

const alice = "@alice:example.org";
const bob = "@bob:example.org";
const target = { agentId: "agent_bob", ownerMxid: bob, enableEventId: "$enable" };
const audience = { [alice]: "$alice", [bob]: "$bob" };

test("group Agent targets bind owner, Agent, and the current enable event", () => {
  assert.deepEqual(readMatrixGroupTargets([target]), [target]);
  assert.equal(readMatrixGroupTargets([target, { ...target, enableEventId: "$replaced" }]), undefined);
  assert.equal(readMatrixGroupTargets([{ ...target, ownerMxid: "bob" }]), undefined);
});

test("proactive metadata can pin at most one target to an exact joined audience and room policy", () => {
  assert.deepEqual(readMatrixGroupTurn({ targets: [target], audience }), { targets: [target], audience });
  assert.deepEqual(readMatrixGroupTurn({ targets: [target], proactive: true, policyEventId: "$policy", audience }),
    { targets: [target], proactive: true, policyEventId: "$policy", audience });
  assert.equal(readMatrixGroupTurn({ targets: [target], proactive: true, audience }), undefined);
  assert.equal(readMatrixGroupTurn({ targets: [target], audience: { [alice]: "$alice" } }), undefined);
  assert.equal(readMatrixGroupTurn({
    targets: [target, { ...target, agentId: "another" }], proactive: true, policyEventId: "$policy", audience,
  }), undefined);
  assert.ok(sameMatrixGroupAudience({ [bob]: "$bob", [alice]: "$alice" }, audience));
  assert.equal(sameMatrixGroupAudience({ ...audience, [bob]: "$bob-rejoined" }, audience), false);
});

test("a transaction deterministically elects one eligible Agent without always choosing the first", () => {
  const active = [
    { ...target, proactive: true },
    { ...target, agentId: "agent_second", proactive: true },
    { ...target, agentId: "agent_disabled", proactive: false },
  ];
  const transactions = ["00000000-0000-4000-a000-000000000001", "00000000-0000-4000-a000-000000000002"];
  const winners = transactions.map(id => chooseMatrixGroupProactiveAgent(id, active)?.agentId);
  assert.deepEqual(new Set(winners), new Set(["agent_bob", "agent_second"]));
  assert.deepEqual(transactions.map(id => chooseMatrixGroupProactiveAgent(id, [...active].reverse())?.agentId), winners);
  assert.equal(chooseMatrixGroupProactiveAgent(transactions[0], [active[2]]), undefined);
});
