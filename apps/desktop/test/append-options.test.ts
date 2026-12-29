import { beforeEach, expect, it } from "vitest";
import { setActiveLocale } from "../../personal/src/i18n";
import { appendActions, appendBlocked, appendScopeLimits, appendScopeNote, appendText, claimAppend, supplementState, type AppendOptions } from "../../personal/src/append-options";
import type { Message, Thread } from "../../personal/src/types";

const options: AppendOptions = {
  target: { threadId: "team", title: "青海过年攻略", runId: "run2", status: "running", handler: { contactId: "agent_trip", name: "旅行助手", handle: "trip_helper" } },
  queue: { available: true },
  amend: { available: false, reason: "当前执行器不支持在运行中追加输入" },
  original: { available: false },
  withdraw: [{ messageId: "m2", text: "改成三天", at: "2026-12-09T01:00:00Z" }],
};

// The copy follows the active language, so every case states which language it asserts.
beforeEach(() => setActiveLocale("zh-Hans"));

const message = (id: string, extra: Partial<Message> = {}) => ({ id, role: "user", text: "补充", createdAt: "2026-12-09T01:00:00Z", ...extra }) as Message;
// A task conversation is the only place a supplement exists; an ordinary chat has no plan to tell apart from it.
const taskThread = (runs: unknown[], runIds: string[] = []) =>
  ({ taskTeam: { sourceThreadId: "thr_origin", sourceMessageId: null, runIds }, runs }) as unknown as Thread;

it("offers queueing next by default and never offers amending a round no executor supports", () => {
  const actions = appendActions(options);
  expect(actions.map(action => [action.kind, action.available])).toEqual([["queue", true], ["original", false], ["reply", true]]);
  expect(actions[0].note).toBe("追加给 旅行助手");
  expect(appendActions({ ...options, target: null })).toEqual([]);
});

it("says why a supplement cannot be queued instead of offering it", () => {
  const actions = appendActions({ ...options, queue: { available: false, reason: "当前轮的负责人已不在通讯录里" },
    target: { ...options.target, handler: null } });
  expect(actions[0].available).toBe(false);
  expect(actions[0].note).toBe("当前轮的负责人已不在通讯录里");
});

it("keeps dispatch on the chosen handle and never repeats a mention already in the text", () => {
  expect(appendText("改成三天", "trip_helper")).toBe("@trip_helper 改成三天");
  expect(appendText("@trip_helper 改成三天", "trip_helper")).toBe("@trip_helper 改成三天");
  // The owner typed the mention without a space; the same handle is never written a second time.
  expect(appendText("@trip_helper改成三天", "trip_helper")).toBe("@trip_helper改成三天");
  // A longer handle that starts with the same letters is a different agent.
  expect(appendText("@trip_helperx 改成三天", "trip_helper")).toBe("@trip_helper @trip_helperx 改成三天");
  // Words typed straight before the mention are not a mention to the server, which reads it with \p{L} and \p{N}.
  // Without the prefix the server would find no mention at all, so the supplement would reach nobody.
  expect(appendText("改成三天@trip_helper", "trip_helper")).toBe("@trip_helper 改成三天@trip_helper");
  expect(appendText("请@trip_helper改成三天", "trip_helper")).toBe("@trip_helper 请@trip_helper改成三天");
  expect(appendText("go@trip_helper", "trip_helper")).toBe("@trip_helper go@trip_helper");
  expect(appendText("第2版@trip_helper", "trip_helper")).toBe("@trip_helper 第2版@trip_helper");
  expect(appendText("改成三天")).toBe("改成三天");
});

it("shows which supplement already took effect in the current round", () => {
  const thread = taskThread([
    { id: "run2", messageId: "m1", status: "running", groupTask: { instruction: "复核", prerequisiteRunIds: [], step: 2, total: 2 },
      inputReceipt: { state: "supplied", messageIds: ["m1", "m2"], suppliedAt: "2026-12-09T01:05:00Z" } },
    { id: "run3", messageId: "m3", status: "queued" },
    { id: "run4", messageId: "m4", status: "completed", groupTask: { instruction: "写初稿", prerequisiteRunIds: [], step: 1, total: 2 },
      inputReceipt: { state: "acknowledged", messageIds: ["m4"], suppliedAt: "2026-12-09T01:00:00Z" } },
  ]);
  expect(supplementState(thread, message("m2"))).toEqual({ state: "applied-current", label: "已在当前轮生效" });
  expect(supplementState(thread, message("m4"))).toEqual({ state: "applied", label: "已在第 1 步生效" });
  expect(supplementState(thread, message("m3"))).toEqual({ state: "queued", label: "已排到下一轮" });
  expect(supplementState(thread, message("m5"))).toBeNull();
  expect(supplementState(thread, message("m6", { withdrawnAt: "2026-12-09T01:10:00Z" }))).toEqual({ state: "withdrawn", label: "已取回，未派发" });
});

it("names the round that is still reading a supplement rather than an earlier one", () => {
  const runs = [
    { id: "run1", messageId: "m1", status: "completed", groupTask: { instruction: "写初稿", prerequisiteRunIds: [], step: 1, total: 2 },
      inputReceipt: { state: "acknowledged", messageIds: ["m1", "m2"], suppliedAt: "2026-12-09T01:00:00Z" } },
    { id: "run2", messageId: "m1", status: "running", groupTask: { instruction: "复核", prerequisiteRunIds: ["run1"], step: 2, total: 2 },
      inputReceipt: { state: "supplied", messageIds: ["m1", "m2"], suppliedAt: "2026-12-09T01:05:00Z" } },
  ];
  const thread = taskThread(runs);
  expect(supplementState(thread, message("m2"))).toEqual({ state: "applied-current", label: "已在当前轮生效" });
  const settled = taskThread(runs.map(run => ({ ...run, status: "completed" })));
  expect(supplementState(settled, message("m2"))).toEqual({ state: "applied", label: "已在第 2 步生效" });
});

it("leaves an ordinary chat free of the supplement badge", () => {
  // A plain private chat leaves a receipt on the owner's own message; that is not a supplement.
  const plain = { runs: [
    { id: "run1", messageId: "m1", status: "completed",
      inputReceipt: { state: "acknowledged", messageIds: ["m1"], suppliedAt: "2026-12-09T01:00:00Z" } },
  ] } as unknown as Thread;
  expect(supplementState(plain, message("m1"))).toBeNull();
  const group = { runs: [{ id: "run1", messageId: "m1", status: "queued" }] } as unknown as Thread;
  expect(supplementState(group, message("m1"))).toBeNull();
});

it("marks only what the owner added after the plan of a task", () => {
  const team = taskThread([{ id: "run1", messageId: "m2", status: "queued" }]);
  expect(supplementState(team, message("m2"))).toEqual({ state: "queued", label: "已排到下一轮" });
  const plan = taskThread([{ id: "run1", messageId: "m1", status: "queued" }], ["run1"]);
  expect(supplementState(plan, message("m1"))).toBeNull();
});

it("takes one append at a time so a second click cannot dispatch twice", () => {
  const first = { threadId: "team", clientId: "c1" };
  expect(claimAppend(undefined, first)).toEqual(first);
  expect(claimAppend(first, { threadId: "team", clientId: "c2" })).toBeUndefined();
  const guard = { appendInFlight: false, sending: false, connected: true, uploading: false, workingDirectoryPending: false, controlDraft: false };
  expect(appendBlocked(guard)).toBe(false);
  expect(appendBlocked({ ...guard, appendInFlight: true })).toBe(true);
  expect(appendBlocked({ ...guard, sending: true })).toBe(true);
  expect(appendBlocked({ ...guard, uploading: true })).toBe(true);
  expect(appendBlocked({ ...guard, connected: false })).toBe(true);
});

it("names what an append cannot carry to the task", () => {
  expect(appendScopeLimits({ mediaAttachments: true, artifactHandoff: false, workspaceFiles: false, replyTo: false }, false)).toEqual(["附件"]);
  expect(appendScopeLimits({ mediaAttachments: true, artifactHandoff: false, workspaceFiles: false, replyTo: false }, true)).toEqual([]);
  expect(appendScopeLimits({ mediaAttachments: false, artifactHandoff: true, workspaceFiles: true, replyTo: true }, false)).toEqual(["回复引用", "作品版本", "工作区文件"]);
  expect(appendScopeNote([])).toBeNull();
  expect(appendScopeNote(["附件"])).toContain("附件");
});

it("distinguishes legacy staged plans from supplements and preserves an explicit empty plan", () => {
  const chat = taskThread([
    { id: "a", messageId: "m1", status: "queued", groupTask: { step: 1 } },
    { id: "b", messageId: "m2", status: "queued" },
  ]);
  expect(supplementState(chat, message("m1"))?.state).toBe("queued");
  delete chat.taskTeam!.runIds;
  expect(supplementState(chat, message("m1"))).toBeNull();
  expect(supplementState(chat, message("m2"))?.state).toBe("queued");
});
