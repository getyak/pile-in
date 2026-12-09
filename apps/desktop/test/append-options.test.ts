import { expect, it } from "vitest";
import { appendActions, appendText, supplementState, type AppendOptions } from "../../personal/src/append-options";
import type { Message, Thread } from "../../personal/src/types";

const options: AppendOptions = {
  target: { threadId: "team", title: "青海过年攻略", runId: "run2", status: "running", handler: { contactId: "agent_trip", name: "旅行助手", handle: "trip_helper" } },
  queue: { available: true },
  amend: { available: false, reason: "当前执行器不支持在运行中追加输入" },
  stopRedo: { available: true, runId: "run2" },
  original: { available: false },
  withdraw: [{ messageId: "m2", text: "改成三天", at: "2026-12-09T01:00:00Z" }],
};

it("offers queueing next by default and never offers amending a round no executor supports", () => {
  const actions = appendActions(options);
  expect(actions.map(action => [action.kind, action.available])).toEqual([["queue", true], ["stop-redo", true], ["original", false], ["reply", true]]);
  expect(actions[0].note).toBe("追加给 旅行助手");
  expect(appendActions({ ...options, target: null })).toEqual([]);
});

it("keeps dispatch on the chosen handle and never repeats a mention already in the text", () => {
  expect(appendText("改成三天", "trip_helper")).toBe("@trip_helper 改成三天");
  expect(appendText("@trip_helper 改成三天", "trip_helper")).toBe("@trip_helper 改成三天");
  expect(appendText("改成三天")).toBe("改成三天");
});

it("shows which supplement already took effect in the current round", () => {
  const thread = { runs: [
    { id: "run2", messageId: "m1", status: "running", groupTask: { instruction: "复核", prerequisiteRunIds: [], step: 2, total: 2 },
      inputReceipt: { state: "supplied", messageIds: ["m1", "m2"], suppliedAt: "2026-12-09T01:05:00Z" } },
    { id: "run3", messageId: "m3", status: "queued" },
    { id: "run4", messageId: "m4", status: "completed", groupTask: { instruction: "写初稿", prerequisiteRunIds: [], step: 1, total: 2 },
      inputReceipt: { state: "acknowledged", messageIds: ["m4"], suppliedAt: "2026-12-09T01:00:00Z" } },
  ] } as unknown as Thread;
  const message = (id: string, extra: Partial<Message> = {}) => ({ id, role: "user", text: "补充", createdAt: "2026-12-09T01:00:00Z", ...extra }) as Message;
  expect(supplementState(thread, message("m2"))).toEqual({ state: "applied-current", label: "已在当前轮生效" });
  expect(supplementState(thread, message("m4"))).toEqual({ state: "applied", label: "已在第 1 步生效" });
  expect(supplementState(thread, message("m3"))).toEqual({ state: "queued", label: "已排到下一轮" });
  expect(supplementState(thread, message("m5"))).toBeNull();
  expect(supplementState(thread, message("m6", { withdrawnAt: "2026-12-09T01:10:00Z" }))).toEqual({ state: "withdrawn", label: "已取回，未派发" });
});

it("names the round that is still reading a supplement rather than an earlier one", () => {
  const userMessage = (id: string) => ({ id, role: "user", text: "补充", createdAt: "2026-12-09T01:00:00Z" }) as Message;
  const thread = { runs: [
    { id: "run1", messageId: "m1", status: "completed", groupTask: { instruction: "写初稿", prerequisiteRunIds: [], step: 1, total: 2 },
      inputReceipt: { state: "acknowledged", messageIds: ["m1", "m2"], suppliedAt: "2026-12-09T01:00:00Z" } },
    { id: "run2", messageId: "m1", status: "running", groupTask: { instruction: "复核", prerequisiteRunIds: ["run1"], step: 2, total: 2 },
      inputReceipt: { state: "supplied", messageIds: ["m1", "m2"], suppliedAt: "2026-12-09T01:05:00Z" } },
  ] } as unknown as Thread;
  expect(supplementState(thread, userMessage("m2"))).toEqual({ state: "applied-current", label: "已在当前轮生效" });
  const settled = { runs: thread.runs.map(run => ({ ...run, status: "completed" })) } as unknown as Thread;
  expect(supplementState(settled, userMessage("m2"))).toEqual({ state: "applied", label: "已在第 2 步生效" });
});
