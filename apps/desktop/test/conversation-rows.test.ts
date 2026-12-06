import { expect, it } from "vitest";
import { conversationRows, latestConversationPublication } from "../../personal/src/conversation-rows";
import type { Thread } from "../../personal/src/types";

const day = (time: string) => `2026-12-06T${time}Z`;

it("keeps streaming progress in its original position and publishes the finished reply after a follow-up", () => {
  const thread = {
    messages: [
      { id: "m1", role: "user", createdAt: day("01:00:00") },
      { id: "m2", role: "user", createdAt: day("02:00:00") },
    ],
    runs: [{ id: "r1", messageId: "m1", status: "running", createdAt: day("01:00:00"), progress: { text: "正在写" } }],
    decisions: [],
  } as Thread;
  expect(conversationRows(thread).map(row => row.key)).toEqual(["message:m1", "run:r1", "message:m2"]);
  const completed = { ...thread,
    messages: [...thread.messages, { id: "a1", role: "assistant" as const, runId: "r1", createdAt: day("03:00:00"), text: "完成了" }],
    runs: [{ ...thread.runs[0], status: "completed" as const }],
  };
  const rows = conversationRows(completed);
  expect(rows.map(row => row.key)).toEqual(["message:m1", "message:m2", "message:a1"]);
  expect(rows[2]).toMatchObject({ sourceMessageId: "m1", at: day("03:00:00") });
});

it("merges legacy records by publication time and uses the durable sequence even when the clock goes backwards", () => {
  const thread = {
    createdAt: day("00:00:00"),
    messages: [
      { id: "request", role: "user", createdAt: day("01:00:00") },
      { id: "hello", role: "user", createdAt: day("03:00:00") },
      { id: "racy", role: "assistant", createdAt: day("00:59:00") },
    ],
    runs: [],
    decisions: [{ id: "approval", createdAt: day("02:45:00"), state: "pending" }],
    creation: { proposals: [], permissionRequests: [], links: [], toolActivity: [], collaborations: [
      { id: "work", status: "completed", artifactId: "doc", finalRevisionId: "v1", createdAt: day("01:01:00"), finishedAt: day("02:00:00"), messageId: "request" },
    ] },
    timelineOrder: { "message:racy": { sequence: 5, at: day("00:59:00") } },
  } as Thread;
  expect(conversationRows(thread).map(row => row.key)).toEqual([
    "message:request", "delivery:work", "decision:approval", "message:hello", "message:racy",
  ]);
});

it("keeps a later explicit fixed version distinct from the automatically linked delivery", () => {
  const thread = {
    createdAt: day("00:00:00"),
    messages: [], runs: [], decisions: [],
    creation: {
      proposals: [], permissionRequests: [], toolActivity: [],
      collaborations: [{ id: "work", status: "completed", artifactId: "doc", finalRevisionId: "v1", finishedAt: day("01:00:00") }],
      links: [{ id: "link", artifactId: "doc", revisionId: "v2", createdAt: day("02:00:00"), version: 5, publicationVersion: 3 }],
    },
    timelineOrder: { "link:link:3": { sequence: 2, at: day("02:00:00") } },
  } as Thread;
  expect(conversationRows(thread).map(row => row.key)).toEqual(["delivery:work", "link:link:3"]);
});


it("keeps an optimistic send between observed and later durable events without treating progress as new", () => {
  const thread = {
    messages: [{ id: "m1", role: "user", createdAt: day("01:00:00") },
      { id: "a1", role: "assistant", createdAt: day("02:00:00"), runId: "older" }],
    runs: [{ id: "r2", messageId: "m1", status: "running", progress: { text: "进度" } }],
    decisions: [],
    timelineOrder: {
      "message:m1": { sequence: 1, at: day("01:00:00") },
      "message:a1": { sequence: 3, at: day("02:00:00") },
      "run:r2": { sequence: 4, at: day("02:30:00") },
    },
  } as Thread;
  const rows = conversationRows(thread, { clientId: "send", afterSequence: 1, at: day("01:30:00") });
  expect(rows.map(row => row.key)).toEqual(["message:m1", "pending:send", "message:a1", "run:r2"]);
  expect(latestConversationPublication(rows)?.key).toBe("message:a1");
});
