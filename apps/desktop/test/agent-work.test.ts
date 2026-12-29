import { beforeEach, expect, it } from "vitest";
import { agentWorkCounts, agentWorkRows, filterAgentWorkRows, lookupAgentWorkDelivery, lookupAgentWorkRow, withSeen } from "../../personal/src/agent-work";
import { setActiveLocale } from "../../personal/src/i18n";
import type { TaskCardProposal, TaskCardTeam } from "../../personal/src/task-card";
import type { Contact } from "../../personal/src/types";

// The copy follows the active language, so every case states which language it asserts.
beforeEach(() => setActiveLocale("zh-Hans"));

const contacts = [{ id: "agent_zhang", name: "张三", kind: "agent" }, { id: "agent_trip", name: "旅行助手", kind: "agent" }] as Contact[];

const team = (overrides: Record<string, unknown> = {}) => ({
  id: "team", title: "青海过年攻略", updatedAt: "2026-12-09T01:10:00Z",
  messages: [{ id: "m1", artifactId: "art1", text: "初稿正文", attachments: [] }],
  runs: [
    { id: "run1", status: "completed", contactId: "agent_zhang", contactSnapshot: { id: "agent_zhang", name: "张三" },
      groupTask: { instruction: "写初稿", prerequisiteRunIds: [], step: 1, total: 2 } },
    { id: "run2", status: "running", contactId: "agent_trip", contactSnapshot: { id: "agent_trip", name: "旅行助手" },
      progress: { phase: "thinking", text: "正在核对冬季路况", updatedAt: "2026-12-09T01:10:00Z" },
      groupTask: { instruction: "复核路况", prerequisiteRunIds: ["run1"], step: 2, total: 2 } },
  ],
  artifacts: [{ id: "art1", title: "青海过年攻略", createdAt: "2026-12-09T01:05:00Z" }],
  decisions: [],
  taskTeam: { sourceThreadId: "origin", sourceMessageId: null, runIds: ["run1", "run2"],
    deliveries: [{ runId: "run1", step: 1, artifactId: "art1", messageId: "m1", at: "2026-12-09T01:05:00Z" }] },
  ...overrides,
}) as unknown as TaskCardTeam;

it("keeps one row per task whichever chat follows it, and reads the same state as the card", () => {
  const rows = agentWorkRows([
    { team: team(), origin: { threadId: "origin", decisionId: "dec", receiptMessageId: "receipt" } },
    { team: team(), origin: { threadId: "team" } },
  ], contacts, []);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ teamId: "team", group: "running", handler: "旅行助手", detail: "正在核对冬季路况" });
  expect(rows[0].target).toEqual({ threadId: "origin", decisionId: "dec", messageId: "receipt" });
});

it("searches work by title, handler, progress and delivery without changing task counts or targets", () => {
  const rows = agentWorkRows([{ team: team({ title: "Trip Plan" }), origin: { threadId: "origin" } }], contacts, []);
  expect(rows).toHaveLength(1);
  for (const query of [" trip ", "旅行助手", "冬季路况", "青海过年"]) {
    expect(filterAgentWorkRows(rows, query)[0]).toBe(rows[0]);
  }
  expect(filterAgentWorkRows(rows, "missing")).toEqual([]);
  expect(filterAgentWorkRows(rows, "  ")).toBe(rows);
  expect(agentWorkCounts(rows).running).toBe(1);
});

it("opens a task the owner built by hand in its own chat when no card exists", () => {
  const rows = agentWorkRows([{ team: team(), origin: { threadId: "origin" } }], contacts, []);
  expect(rows[0]).toMatchObject({ action: { kind: "open", label: "打开任务群" }, target: { threadId: "team" } });
});

it("puts a task that needs the owner first and counts only those for the badge", () => {
  const pending = { id: "dec2", state: "pending", title: "选择路线范围" };
  const rows = agentWorkRows([
    { team: team(), origin: { threadId: "origin" } },
    { team: team({ id: "team2", title: "哈尔滨冰雪行程", decisions: [pending] }), origin: { threadId: "origin2" } },
  ], contacts, []);
  expect(rows.map(row => row.group)).toEqual(["needs-you", "running"]);
  expect(rows[0]).toMatchObject({ handler: "你", detail: "等你决定：选择路线范围", action: { kind: "answer", label: "去决定" } });
  expect(rows[0].target).toEqual({ threadId: "team2", decisionId: "dec2" });
  expect(agentWorkCounts(rows)).toEqual({ needsYou: 1, running: 1, newDelivery: 0 });
});

it("answers a run that waits for the owner in its own task chat", () => {
  const rows = agentWorkRows([{ team: team({ runs: team().runs.map((run, index) => index === 1 ? { ...run, status: "needs_input", progress: undefined } : run) }),
    origin: { threadId: "origin", decisionId: "dec" } }], contacts, []);
  expect(rows[0]).toMatchObject({ group: "needs-you", handler: "你", detail: "等你回答", action: { kind: "answer", label: "回答" } });
  expect(rows[0].target).toEqual({ threadId: "team" });
});

it("sends an unverified remote result back to the original card instead of offering an answer", () => {
  const rows = agentWorkRows([{ team: team({ runs: team().runs.map((run, index) => index === 1 ? { ...run, status: "unknown", requiresReconciliation: true, progress: undefined } : run) }),
    origin: { threadId: "origin", decisionId: "dec" } }], contacts, []);
  expect(rows[0]).toMatchObject({ group: "needs-you", detail: "执行结果待核查", action: { kind: "open", label: "查看原卡" } });
  expect(rows[0].target).toEqual({ threadId: "origin", decisionId: "dec" });
});

it("keeps a finished task only while a delivery is unseen, and drops it once the delivery is viewed", () => {
  const finished = team({ runs: team().runs.map(run => ({ ...run, status: "completed" })),
    taskTeam: { ...team().taskTeam, finishedAt: "2026-12-09T02:00:00Z", outcome: "completed" } });
  const unseen = agentWorkRows([{ team: finished, origin: { threadId: "origin" } }], contacts, []);
  expect(unseen).toHaveLength(1);
  expect(unseen[0]).toMatchObject({ group: "new-delivery", action: { kind: "read", artifactId: "art1" } });
  const tasks = [{ team: finished, origin: { threadId: "origin" } }];
  expect(agentWorkRows(tasks, contacts, ["art1"])).toEqual([]);
  const past = agentWorkRows(tasks, contacts, ["art1"], true);
  expect(past).toMatchObject([{ group: "reviewed", unseen: [] }]);
  expect(agentWorkCounts(past)).toEqual({ needsYou: 0, running: 0, newDelivery: 0 });
  expect(filterAgentWorkRows(past, finished.artifacts[0].title)).toEqual(past);
  expect(lookupAgentWorkDelivery(lookupAgentWorkRow({ tasks, seen: ["art1"] }, contacts, "team"), "art1")?.runId).toBe("run1");
});

it("shows a proposal that still waits for the owner as a task needing an answer", () => {
  const decision: TaskCardProposal = { id: "dec3", state: "pending", createdAt: "2026-12-09T01:00:00Z",
    taskTeamDraft: { title: "青海过年攻略", steps: [{ contactId: "agent_zhang", instruction: "写初稿" }] } };
  const rows = agentWorkRows([{ team: null, decision, origin: { threadId: "origin", decisionId: "dec3", decisionPending: true } }], contacts, []);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ teamId: "proposal:dec3", group: "needs-you", detail: "等你确认分工", action: { kind: "answer", label: "确认分工" } });
});

it("keeps a proposal the owner already built by hand on the one task it belongs to", () => {
  const rows = agentWorkRows([{ team: team(), origin: { threadId: "origin", supersededProposalId: "dec_prop" } }], contacts, []);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ teamId: "team", group: "needs-you", handler: "你", detail: "聊天里还有一份组队提案待确认",
    action: { kind: "open", label: "查看提案" } });
  expect(rows[0].target).toEqual({ threadId: "origin", decisionId: "dec_prop" });
  expect(agentWorkCounts(rows)).toEqual({ needsYou: 1, running: 0, newDelivery: 0 });
});

it("tells a failed re-read apart from a task that is gone", () => {
  const fresh = { tasks: [{ team: team(), origin: { threadId: "origin", decisionId: "dec" } }], seen: [] };
  expect(lookupAgentWorkRow(fresh, contacts, "team")).toMatchObject({ status: "found", row: { teamId: "team" } });
  expect(lookupAgentWorkRow(fresh, contacts, "team2")).toEqual({ status: "missing" });
  expect(lookupAgentWorkRow(null, contacts, "team")).toEqual({ status: "unavailable" });
});

it("clears a delivery hint once, and only for that delivery", () => {
  expect(withSeen(["a"], "b")).toEqual(["a", "b"]);
  expect(withSeen(["a", "b"], "b")).toEqual(["a", "b"]);
});

it.each(["failed", "blocked", "cancelled", "completed"])("routes a %s final step to owner review in the team", status => {
  const row = agentWorkRows([{
    team: team({ runs: team().runs.map(run => run.id === "run2" ? { ...run, status } : run) }),
    origin: { threadId: "origin", decisionId: "original" },
  }], contacts, [])[0];
  expect(row).toMatchObject({ group: "needs-you", target: { threadId: "team" }, card: { phase: status === "completed" ? "ready" : "blocked" } });
});

it("does not name an agent waiting for a prerequisite as the current handler", () => {
  const waiting = team({ runs: team().runs.map(run => ({ ...run, status: "queued" })) });
  const rows = agentWorkRows([{ team: waiting, origin: { threadId: "origin" } }], contacts, []);
  expect(rows[0]).toMatchObject({ handler: "张三", card: { currentRunId: "run1" } });
  expect(filterAgentWorkRows(rows, "旅行助手")).toEqual(rows);
});

it("attributes the first unread delivery to its own step and never replaces a withdrawn delivery", () => {
  const finished = team({ runs: team().runs.map(run => ({ ...run, status: "completed" })),
    artifacts: [...team().artifacts, { id: "art2", title: "修订" }],
    taskTeam: { ...team().taskTeam, finishedAt: "2026-12-09T02:00:00Z", outcome: "completed", deliveries: [
      ...team().taskTeam!.deliveries!, { artifactId: "art2", step: 2, runId: "run2" },
    ] } });
  const fresh = { tasks: [{ team: finished, origin: { threadId: "origin" } }], seen: [] as string[] };
  expect(lookupAgentWorkRow(fresh, contacts, "team")).toMatchObject({ row: { handler: "张三", action: { artifactId: "art1" } } });
  fresh.seen.push("art1");
  const changed = lookupAgentWorkRow(fresh, contacts, "team");
  expect(changed).toMatchObject({ row: { handler: "旅行助手", action: { artifactId: "art2" } } });
  expect(lookupAgentWorkDelivery(changed, "art1")?.runId).toBe("run1");
  finished.taskTeam!.deliveries!.shift();
  expect(lookupAgentWorkDelivery(lookupAgentWorkRow(fresh, contacts, "team"), "art1")).toBeUndefined();
});

it("keeps the follow-up author's identity when its step number repeats the original plan", () => {
  const done = team({
    runs: [...team().runs.map(run => ({ ...run, status: "completed" })),
      { id: "extra", status: "completed", contactSnapshot: { name: "编辑" },
        groupTask: { step: 1, total: 1, prerequisiteRunIds: [] } }],
    artifacts: [{ id: "revision", title: "校对稿" }],
    taskTeam: { ...team().taskTeam, outcome: "completed", finishedAt: "2026-12-09T02:00:00Z",
      deliveries: [{ runId: "extra", step: 1, artifactId: "revision" }] },
  });
  const [row] = agentWorkRows([{ team: done, origin: { threadId: "origin" } }], contacts, []);
  expect(row).toMatchObject({ handler: "编辑", card: { total: 2, completed: 2, deliveries: [{ author: "编辑" }] } });
});

it("keeps recovery copy specific to the failed step and out of the ready or running state", () => {
  const help = (status: string, extra = {}) => agentWorkRows([{
    team: team({ runs: team().runs.map((run, i) => i ? { ...run, status, ...extra } : run) }), origin: { threadId: "origin" },
  }], contacts, [])[0].recovery;
  expect(help("failed")).toContain("失败原因");
  expect(help("cancelled")).toContain("已取消");
  expect(help("blocked")).toContain("受阻原因");
  expect(help("unknown")).toContain("可能已经执行");
  expect(help("queued", { requiresReconciliation: true })).toContain("正在核查");
  expect(help("running", { requiresReconciliation: true })).toContain("正在核查");
  for (const status of ["completed", "running", "needs_input"]) expect(help(status)).toBeUndefined();
});

it("does not infer a remote source or offer a retry for an unverified plain follow-up", () => {
  const follow = team({ runs: [...team().runs.map(run => ({ ...run, status: "completed" })), { id: "follow", status: "unknown" }] });
  const [row] = agentWorkRows([{ team: follow, origin: { threadId: "origin" } }], contacts, []);
  expect(row.detail).toBe("执行结果待核查");
  expect(row.recovery).toContain("执行记录");
  expect(row.action.kind).toBe("open");
  expect(row.target.threadId).toBe("team");
});

it("resolves all origins of the selected task without projecting unrelated cards", () => {
  const other = team({ id: "unrelated" });
  Object.defineProperty(other, "runs", { get() { throw new Error("unrelated run lookup"); } });
  const tasks = [
    { team: other, origin: { threadId: "other" } },
    { team: team(), origin: { threadId: "team" } },
    { team: team(), origin: { threadId: "origin", decisionId: "dec" } },
    { team: null, origin: { threadId: "origin", decisionId: "pending" } },
  ];
  expect(lookupAgentWorkRow({ tasks, seen: [] }, contacts, "team")).toMatchObject({
    status: "found", row: { target: { threadId: "origin", decisionId: "dec" } },
  });
  expect(lookupAgentWorkRow({ tasks, seen: [] }, contacts, "proposal:pending")).toMatchObject({
    status: "found", row: { teamId: "proposal:pending" },
  });
});
