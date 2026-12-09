import { expect, it } from "vitest";
import { taskCardState } from "../../personal/src/task-card";
import type { Contact, Decision, Thread } from "../../personal/src/types";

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
  expect(state.deliveries[0]).toMatchObject({ artifactId: "art1", title: "青海过年攻略", materialId: "report:team:art1", files: ["行程.md", "预算.csv"] });
  expect(state.deliveries[0].summary).toContain("初稿正文");
  expect(state.primaryDeliveryId).toBe("art1");
});

it("keeps a later version from replacing the pinned delivery", () => {
  const later = team({
    messages: [
      ...team().messages,
      { id: "m2", role: "assistant", text: "第二版正文", createdAt: "2026-12-09T01:20:00Z", runId: "run2", artifactId: "art2", contactId: "agent_trip" },
    ] as Thread["messages"],
    artifacts: [...team().artifacts, { id: "art2", title: "青海过年攻略 第二版", mimeType: "text/markdown", size: 12, sha256: "def", runId: "run2", createdAt: "2026-12-09T01:20:00Z" }] as Thread["artifacts"],
    taskTeam: { sourceThreadId: "origin", sourceMessageId: null, runIds: ["run1", "run2"], finishedAt: "2026-12-09T01:30:00Z", outcome: "completed",
      deliveries: [
        { runId: "run1", step: 1, artifactId: "art1", messageId: "m1", at: "2026-12-09T01:05:00Z" },
        { runId: "run2", step: 2, artifactId: "art2", messageId: "m2", at: "2026-12-09T01:20:00Z" },
      ] } as Thread["taskTeam"],
  });
  const state = taskCardState({ decision, team: later, contacts });
  expect(state.phase).toBe("finished");
  expect(state.status).toBe("已完成");
  expect(state.deliveries.map(delivery => delivery.artifactId)).toEqual(["art1", "art2"]);
  expect(state.deliveries[0].title).toBe("青海过年攻略");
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
