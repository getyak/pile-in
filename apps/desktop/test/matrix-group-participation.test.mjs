import assert from "node:assert/strict";
import test from "node:test";
import { chooseMatrixGroupProactiveAgent, readMatrixGroupRunScope, readMatrixGroupTargets, readMatrixGroupTurn, sameMatrixGroupAudience } from "../../personal/src/matrix-group-contract.ts";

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

test("a new private room can route a turn with thirty invitees and its creator", () => {
  const maximum = { ...audience, ...Object.fromEntries(Array.from({ length: 29 }, (_, i) => [`@member${i}:example.org`, `$join${i}`])) };
  assert.ok(readMatrixGroupTurn({ targets: [target], audience: maximum }));
  assert.equal(readMatrixGroupTurn({ targets: [target], audience: { ...maximum, "@overflow:example.org": "$overflow" } }), undefined);
});

test("private group consent checks carry only the exact addressed room and granted source", () => {
  const scope = {
    roomId: "!group:example.org", eventId: "$message", senderMxid: alice, sourceDeviceId: "BOB_DEVICE",
    grantId: "ac2e57b5-3d25-4001-ab30-3a0afd6e4de6", target, turn: { targets: [target], audience },
  };
  assert.deepEqual(readMatrixGroupRunScope(scope), scope);
  assert.equal(readMatrixGroupRunScope({ ...scope, text: "No prompt data in consent checks" }), undefined);
  assert.equal(readMatrixGroupRunScope({ ...scope, senderMxid: "@outside:example.org" }), undefined);
  assert.equal(readMatrixGroupRunScope({ ...scope, target: { ...target, enableEventId: "$stale" } }), undefined);
});
