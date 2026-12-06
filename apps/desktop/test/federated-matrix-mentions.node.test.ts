import assert from "node:assert/strict";
import { test } from "vitest";
import { matrixDraftRoomIntent, matrixWithoutMentionLabels } from "../../personal/src/matrix-draft";
import { matrixQuestionFromDisplayMentions, readMatrixDisplayMentions } from "../../personal/src/matrix-mentions";

const person = { kind: "person", start: 3, card: { mxid: "@bob:example.test", name: "Bob" } } as const;
const agent = { kind: "agent", start: 8, card: { name: "Scout" } } as const;

test("display mentions use public labels and exact, non-overlapping spans", () => {
  assert.deepEqual(readMatrixDisplayMentions([agent, person], "Hi @Bob @Scout"), [person, agent]);
  assert.equal(readMatrixDisplayMentions([person], "Hi @My alias"), undefined);
  assert.equal(readMatrixDisplayMentions([person, person], "Hi @Bob"), undefined);
  assert.equal(readMatrixDisplayMentions([{ ...person, start: -1 }], "Hi @Bob"), undefined);
});

test("six Agent and ten human mention spans can appear in the same message", () => {
  const people = Array.from({ length: 10 }, (_, i) => ({
    kind: "person", card: { name: `Person${i}`, mxid: `@person${i}:example.test` },
  }));
  const agents = Array.from({ length: 6 }, (_, i) => ({ kind: "agent", card: { name: `Agent${i}` } }));
  let body = "";
  const mentions = [...people, ...agents].map(mention => {
    const start = body.length;
    body += `@${mention.card.name} `;
    return { ...mention, start };
  });
  assert.equal(readMatrixDisplayMentions(mentions, body)?.length, 16);
});

test("Agent mention profiles strip executable publication references and accept data-only fields", () => {
  const card = { name: "Scout", description: "Weekend plans", publicationId: "not-a-mention-grant" };
  assert.deepEqual(readMatrixDisplayMentions([{ ...agent, card }], "Hi @Bob @Scout"),
    [{ ...agent, card: { name: "Scout", description: "Weekend plans" } }]);
  assert.equal(readMatrixDisplayMentions([{ ...agent, tool: "exec" }], "Hi @Bob @Scout"), undefined);
});

test("remote Agent prompts preserve mixed human mentions and exact authored text", () => {
  const body = "请 @Scout 和 @Bob 核对路线。";
  const mentions = [
    { ...agent, start: body.indexOf("@Scout") },
    { ...person, start: body.indexOf("@Bob") },
  ];
  assert.equal(matrixQuestionFromDisplayMentions(body, mentions), "请  和 @Bob 核对路线。");
  assert.equal(matrixQuestionFromDisplayMentions("@Scout 看看", [mentions[0]!]), undefined);
  assert.equal(matrixQuestionFromDisplayMentions("引用中提到 @Scout"), "引用中提到 @Scout");
});

test("an Agent card without a question launches no route", () => {
  const target = { ownerMxid: "@owner:example.test", agentId: "scout", enableEventId: "$enabled" };
  const scout = { start: 0, label: "@Scout", card: { name: "Scout" }, group: target };
  for (const text of ["@Scout", "@Scout 1️⃣", "@Scout "]) {
    const intent = matrixDraftRoomIntent({ text, agentMentions: [scout] });
    assert.deepEqual(intent.bareCard, scout.card);
    assert.equal(intent.group, undefined);
    assert.equal(intent.friend, undefined);
  }
});

test("multiple exact group mentions preserve their targets and strip display labels from the task text", () => {
  const scout = { start: 0, label: "@Scout", card: { name: "Scout" },
    group: { ownerMxid: "@owner:example.test", agentId: "scout", enableEventId: "$enabled" } };
  const helper = { start: 7, label: "@Helper", card: { name: "Helper" },
    group: { ownerMxid: "@peer:example.test", agentId: "helper", enableEventId: "$other" } };
  const text = "@Scout @Helper 帮我们找个雨天活动";
  const intent = matrixDraftRoomIntent({ text, agentMentions: [scout, helper] });
  assert.deepEqual(intent.group, [scout.group, helper.group]);
  assert.equal(intent.question, "帮我们找个雨天活动");
  assert.equal(matrixWithoutMentionLabels("@Scout 只提到他", []), "@Scout 只提到他");
});
