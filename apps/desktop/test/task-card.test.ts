import { beforeEach, expect, it } from "vitest";
import { setActiveLocale } from "../../personal/src/i18n";
import { taskCardState, type TaskCardRun } from "../../personal/src/task-card";
import { taskLifecycle } from "../../personal/src/task-lifecycle";
import type { Contact, Decision, Thread } from "../../personal/src/types";

// The copy follows the active language, so every case states which language it asserts.
beforeEach(() => setActiveLocale("zh-Hans"));

const contacts = [{ id: "agent_zhang", name: "张三", kind: "agent" }, { id: "agent_trip", name: "旅行助手", kind: "agent" }] as Contact[];
const decision = { id: "dec", version: 1, title: "申请临时组队并开始", state: "decided", decision: { choice: "approve", decidedAt: "2026-12-09T01:00:00Z" },
  taskTeamDraft: { title: "青海过年攻略", text: "做一份攻略", steps: [{ contactId: "agent_zhang", instruction: "写初稿" }, { contactId: "agent_trip", instruction: "复核路况" }] },
  result: { threadId: "team", title: "青海过年攻略", messageId: null, status: "completed" } } as unknown as Decision;

const team = (overrides: Partial<Thread> = {}) => ({
  id: "team", title: "青海过年攻略", kind: "group", createdAt: "2026-12-09T01:00:00Z", updatedAt: "2026-12-09T01:10:00Z",
  messages: [
    { id: "m1", role: "assistant", text: "初稿正文：四天行程", createdAt: "2026-12-09T01:05:00Z", runId: "run1", artifactId: "art1", contactId: "agent_zhang",
      attachments: [{ id: "a1", name: "行程.md" }, { id: "a2", name: "预算.csv" }, { id: "a3", name: "忽略.txt" }] },
  ],
  runs: [
    { id: "run1", messageId: "m0", status: "completed", mode: "local", createdAt: "2026-12-09T01:00:00Z", contactId: "agent_zhang", contactSnapshot: { id: "agent_zhang", name: "张三" },
      groupTask: { instruction: "写初稿", prerequisiteRunIds: [], step: 1, total: 2 } },
    { id: "run2", messageId: "m0", status: "running", mode: "connection", createdAt: "2026-12-09T01:00:00Z", contactId: "agent_trip", contactSnapshot: { id: "agent_trip", name: "旅行助手" },
      progress: { phase: "thinking", text: "正在核对冬季路况", updatedAt: "2026-12-09T01:10:00Z" },
      groupTask: { instruction: "复核路况", prerequisiteRunIds: ["run1"], step: 2, total: 2 } },
  ],
  artifacts: [{ id: "art1", title: "青海过年攻略", mimeType: "text/markdown", size: 12, sha256: "abc", runId: "run1", createdAt: "2026-12-09T01:05:00Z" }],
  decisions: [], events: [],
  taskTeam: { sourceThreadId: "origin", sourceMessageId: null, runIds: ["run1", "run2"],
    deliveries: [{ runId: "run1", step: 1, artifactId: "art1", messageId: "m1", at: "2026-12-09T01:05:00Z" }] },
  ...overrides,
}) as unknown as Thread;

const pin = (runId: string, step: number, artifactId: string, messageId: string, at: string) => ({ runId, step, artifactId, messageId, at });
const reply = (id: string, runId: string, artifactId: string, text: string, at: string) => ({ id, role: "assistant", text, createdAt: at, runId, artifactId, contactId: "agent_trip", attachments: [] });
const result = (id: string, title: string, runId: string, at: string) => ({ id, title, mimeType: "text/markdown", size: 12, sha256: id, runId, createdAt: at });
const settledRuns = () => team().runs.map(run => ({ ...run, status: "completed", progress: undefined })) as Thread["runs"];

it("starts as a proposal that names each assignee before approval", () => {
  const state = taskCardState({ decision: { ...decision, state: "pending", decision: null, result: undefined } as unknown as Decision, contacts });
  expect(state.phase).toBe("proposal");
  expect(state.status).toBe("分工待确认");
  expect(state.steps.map(step => step.name)).toEqual(["张三", "旅行助手"]);
  expect(state.deliveries).toEqual([]);
});

it("follows the team run receipts and pins the delivery handed to the running step", () => {
  const state = taskCardState({ decision, team: team(), contacts });
  expect(state.phase).toBe("running");
  expect(state.status).toBe("旅行助手处理中");
  expect(state.steps.map(step => [step.name, step.state, step.text])).toEqual([
    ["张三", "done", "已交付"],
    ["旅行助手", "active", "正在核对冬季路况"],
  ]);
  expect(state.deliveries).toHaveLength(1);
  expect(state.deliveries[0]).toMatchObject({ artifactId: "art1", title: "青海过年攻略", step: 1, materialId: "report:team:art1", files: ["行程.md", "预算.csv"] });
  expect(state.deliveries[0].summary).toContain("初稿正文");
  expect(state.primaryDeliveryId).toBe("art1");
});

it("keeps leading with the first pinned delivery after a later step delivers and the task ends", () => {
  const ended = team({
    runs: settledRuns(),
    messages: [...team().messages, reply("m2", "run2", "art2", "复核结论：冬季路况可用。", "2026-12-09T01:20:00Z")] as Thread["messages"],
    artifacts: [...team().artifacts, result("art2", "青海过年攻略 复核版", "run2", "2026-12-09T01:20:00Z")] as Thread["artifacts"],
    taskTeam: { sourceThreadId: "origin", sourceMessageId: null, runIds: ["run1", "run2"], finishedAt: "2026-12-09T01:30:00Z", outcome: "completed",
      deliveries: [pin("run1", 1, "art1", "m1", "2026-12-09T01:05:00Z"), pin("run2", 2, "art2", "m2", "2026-12-09T01:20:00Z")] } as Thread["taskTeam"],
  });
  const state = taskCardState({ decision, team: ended, contacts });
  expect(state.phase).toBe("finished");
  expect(state.status).toBe("已完成");
  expect(state.deliveries.map(delivery => delivery.artifactId)).toEqual(["art1", "art2"]);
  expect(state.deliveries[0].title).toBe("青海过年攻略");
  expect(state.primaryDeliveryId).toBe("art1");
});

it("keeps leading with the first version when the same run pins a second delivery", () => {
  // One run can publish more than one result; the card still leads with the version it pinned first.
  const again = team({
    runs: settledRuns(),
    messages: [...team().messages, { id: "m1b", role: "assistant", text: "初稿第二版正文", createdAt: "2026-12-09T01:15:00Z", runId: "run1",
      artifactId: "art1b", contactId: "agent_zhang", attachments: [] }] as Thread["messages"],
    artifacts: [...team().artifacts, result("art1b", "青海过年攻略 第二版", "run1", "2026-12-09T01:15:00Z")] as Thread["artifacts"],
    taskTeam: { sourceThreadId: "origin", sourceMessageId: null, runIds: ["run1", "run2"], finishedAt: "2026-12-09T01:30:00Z", outcome: "completed",
      deliveries: [pin("run1", 1, "art1", "m1", "2026-12-09T01:05:00Z"), pin("run1", 1, "art1b", "m1b", "2026-12-09T01:15:00Z")] } as Thread["taskTeam"],
  });
  const state = taskCardState({ decision, team: again, contacts });
  expect(state.deliveries.map(delivery => delivery.artifactId)).toEqual(["art1", "art1b"]);
  expect(state.primaryDeliveryId).toBe("art1");
  expect(state.steps.map(step => step.name)).toEqual(["张三", "旅行助手"]);
});

it("reports a remote result that still needs checking instead of a finished task", () => {
  const state = taskCardState({ decision, team: team({ runs: [
    ...team().runs.slice(0, 1),
    { ...team().runs[1], status: "unknown", requiresReconciliation: true } as Thread["runs"][number],
  ] as Thread["runs"] }), contacts });
  expect(state.phase).toBe("needs-check");
  expect(state.status).toBe("需核查");
  expect(state.steps[1]).toMatchObject({ state: "check", text: "需核查" });
});

it("distinguishes ready for review from an owner ending a partial task", () => {
  const ready = team({ runs: settledRuns() });
  expect(taskCardState({ team: ready, contacts })).toMatchObject({ phase: "ready", status: "待验收" });
  expect(taskLifecycle(ready)).toMatchObject({ completed: 2, total: 2, canFinish: true });
  const partial = team({
    runs: [ready.runs[0], { ...ready.runs[1], status: "cancelled" }],
    taskTeam: { ...ready.taskTeam!, finishedAt: "2026-12-09T01:30:00Z", outcome: "partial" },
  });
  expect(taskCardState({ team: partial, contacts })).toMatchObject({ phase: "finished", status: "已结束" });
  expect(taskLifecycle(partial)).toMatchObject({ completed: 1, total: 2, canFinish: false });
});

it("follows the first eligible queued step, never its dependent", () => {
  const runs = team().runs.map(run => ({ ...run, status: "queued" as const }));
  const state = taskCardState({ team: team({ runs: [runs[1], runs[0]] }), contacts });
  expect(state).toMatchObject({ phase: "running", currentRunId: "run1" });
  expect(state.steps[1].text).toBe("等待前序完成");
  const blocked = team({ runs: [{ ...runs[0], status: "failed" }, runs[1]] });
  expect(taskCardState({ team: blocked, contacts })).toMatchObject({ phase: "blocked", currentRunId: "run1" });
  expect(taskLifecycle(blocked).canFinish).toBe(false);
});

it.each(["blocked", "failed", "cancelled"] as const)("surfaces a %s step for the owner to handle or end", status => {
  const original = team();
  const stopped = team({ runs: [original.runs[0], { ...original.runs[1], status }] });
  const state = taskCardState({ team: stopped, contacts });
  expect(state).toMatchObject({ phase: "blocked", status: "受阻", currentRunId: "run2" });
  expect(state.steps[1].state).toBe("stopped");
  expect(taskLifecycle(stopped).canFinish).toBe(true);
});

it("keeps a stopping run out of the working and waiting copy, even before it settles", () => {
  const current = team();
  current.runs[1].cancelPending = true;
  const state = taskCardState({ team: current, contacts });
  expect(state).toMatchObject({ phase: "running", currentRunId: "run2", status: "正在确认停止" });
  expect(state.steps[1].text).toBe(state.status);
  expect(taskLifecycle(current).canFinish).toBe(false);
});

it("separates pending decisions from a request for input", () => {
  const waiting = team({ runs: settledRuns() });
  waiting.runs[1].status = "needs_input";
  expect(taskCardState({ team: waiting, contacts })).toMatchObject({ phase: "needs-input", currentRunId: "run2" });
  const pending = team({ runs: settledRuns(), decisions: [{ ...decision, state: "pending" }] });
  expect(taskCardState({ team: pending, contacts }).phase).toBe("pending");
  for (const task of [waiting, pending]) expect(taskLifecycle(task).canFinish).toBe(false);
});

it("counts only the original steps while a plain or staged follow-up prevents finishing", () => {
  const followUps: TaskCardRun[] = [
    { id: "plain", status: "running" },
    { ...team().runs[1], id: "staged", status: "queued" },
  ];
  for (const followUp of followUps) {
    const task = { ...team(), runs: [...settledRuns(), followUp] };
    const state = taskCardState({ team: task, contacts });
    expect(state).toMatchObject({ phase: "running", currentRunId: followUp.id });
    expect(state.steps.map(step => step.runId)).toEqual(["run1", "run2"]);
    expect(taskLifecycle(task)).toMatchObject({ completed: 2, total: 2, canFinish: false, label: "task.status.followUp" });
  }
});

it("separates reconciliation warnings from the server's finish gate on follow-ups", () => {
  const task = { ...team(), runs: [...settledRuns(), { id: "extra", status: "cancelled" as const, stopUnconfirmed: true }] };
  expect(taskCardState({ team: task, contacts })).toMatchObject({ phase: "needs-check", currentRunId: "extra" });
  expect(taskLifecycle(task).canFinish).toBe(true);
  const uncertain = { ...task, runs: [...settledRuns(), { id: "extra", status: "cancelled" as const, requiresReconciliation: true }] };
  expect(taskLifecycle(uncertain)).toMatchObject({ phase: "needs-check", canFinish: false });
});

it("uses group steps on legacy teams and never declares an incomplete projection ready", () => {
  const legacy = { ...team(), taskTeam: { sourceThreadId: "origin" }, runs: settledRuns() };
  expect(taskLifecycle(legacy)).toMatchObject({ phase: "ready", completed: 2, total: 2 });
  expect(taskLifecycle({ ...legacy, runs: [] }).phase).toBe("blocked");
  const missing = team({ runs: settledRuns().slice(0, 1) });
  expect(taskLifecycle(missing)).toMatchObject({ phase: "blocked", completed: 1, total: 2 });
});

it("follows the active language", () => {
  setActiveLocale("en");
  const proposal = taskCardState({ decision: { ...decision, state: "pending", decision: null, result: undefined } as unknown as Decision, contacts });
  expect(proposal.status).toBe("The split of work needs confirming");
  // An instruction is the author's own words and stays as written.
  expect(proposal.steps[0].text).toBe("写初稿");
  setActiveLocale("ja");
  expect(taskCardState({ decision, team: team(), contacts }).status).toBe("旅行助手 が処理中");
});
