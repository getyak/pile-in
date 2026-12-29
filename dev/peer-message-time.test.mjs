import assert from "node:assert/strict";
import { test } from "node:test";
import { pendingMessageLayout, sequenceWindowMs, startsPeerMessageDay, webMessagesInSequence } from "../apps/personal/src/peer-message-time.ts";

const base = new Date(2026, 11, 8, 10, 0, 0);
const at = (ms, from = "a", agentId) => ({
  from, createdAt: new Date(base.getTime() + ms).toISOString(), ...(agentId && { agentId }),
});

test("a sender's own run stays one block for fifteen minutes", () => {
  assert.equal(sequenceWindowMs, 900_000);
  assert.equal(webMessagesInSequence(at(20_000), at(0)), true);
  assert.equal(webMessagesInSequence(at(300_000), at(0)), true, "a five minute pause stays in the run");
  assert.equal(webMessagesInSequence(at(900_000), at(0)), true, "the window includes its last second");
  assert.equal(webMessagesInSequence(at(900_001), at(0)), false, "a moment past the window starts a new run");
  assert.equal(webMessagesInSequence(at(-1_000), at(0)), false, "a message older than its predecessor starts a new run");
  assert.equal(webMessagesInSequence(at(0), undefined), false, "the first message has nothing before it");
});

test("a different sender, a different Agent or a new day starts a new run", () => {
  assert.equal(webMessagesInSequence(at(20_000, "b"), at(0, "a")), false);
  assert.equal(webMessagesInSequence(at(20_000, "a", "agent-2"), at(0, "a", "agent-1")), false);
  assert.equal(webMessagesInSequence(at(20_000, "a", "agent-1"), at(0, "a", "agent-1")), true);
  const nextDay = new Date(2026, 11, 9, 0, 5, 0);
  assert.equal(webMessagesInSequence({ from: "a", createdAt: nextDay.toISOString() }, at(0)), false);
  assert.equal(startsPeerMessageDay(nextDay, base), true);
});

test("a receipt later than the next local enqueue keeps one run without crossing a join or date", () => {
  const queue = [at(100), at(200), at(86400000)];
  assert.deepEqual(pendingMessageLayout(queue, "a", at(500)), [
    { item: queue[0], connected: true, continues: true, startsDay: false },
    { item: queue[1], connected: true, continues: false, startsDay: false },
    { item: queue[2], connected: false, continues: false, startsDay: true },
  ]);
  assert.equal(pendingMessageLayout(queue, "a", at(500), true)[0].connected, false);
  assert.equal(pendingMessageLayout(queue, "a", at(500, "b"))[0].connected, false);
  assert.equal(pendingMessageLayout(queue, "a", at(500, "a", "agent"))[0].connected, false);
});
