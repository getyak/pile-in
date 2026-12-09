import type { Contact, Message, Run } from "./types";

// A card reads a task's shape, not its whole chat history, so the work list can project only these fields.
export type TaskCardRun = Pick<Run, "id" | "status" | "groupTask" | "contactId" | "contactSnapshot" | "progress" | "requiresReconciliation" | "stopUnconfirmed" | "error">;
export type TaskCardMessage = { id: string; artifactId?: string; text: string; attachments?: { name: string }[] };
export type TaskCardArtifact = { id: string; title: string; createdAt?: string };
export type TaskCardDecision = { id: string; state: string; title: string; createdAt?: string };
// A proposal row in the work list carries only what a card draws; the full decision stays in its chat.
export type TaskCardProposal = {
  id?: string;
  state?: string;
  title?: string;
  createdAt?: string;
  decision?: { choice?: string } | null;
  taskTeamDraft?: { title?: string; steps?: { contactId?: string; instruction?: string }[] };
};
export type TaskCardTeam = {
  id: string;
  title?: string;
  updatedAt?: string;
  taskTeam?: {
    sourceThreadId: string;
    sourceMessageId?: string | null;
    runIds?: string[];
    finishedAt?: string;
    outcome?: "completed" | "partial";
    deliveries?: { runId: string; step: number; artifactId: string; messageId?: string | null; at: string }[];
  };
  runs: readonly TaskCardRun[];
  messages: readonly TaskCardMessage[];
  artifacts: readonly TaskCardArtifact[];
  decisions: readonly TaskCardDecision[];
};

export type TaskCardDelivery = {
  artifactId: string;
  runId: string;
  step: number;
  title: string;
  summary: string;
  files: string[];
  materialId: string;
};

export type TaskCardStep = {
  runId: string;
  step: number;
  name: string;
  state: "waiting" | "active" | "done" | "check" | "stopped";
  text: string;
};

export type TaskCardState = {
  phase: "proposal" | "running" | "needs-check" | "finished";
  title: string;
  status: string;
  steps: TaskCardStep[];
  deliveries: TaskCardDelivery[];
  primaryDeliveryId: string | null;
};

const clip = (text: string | undefined, max = 48) => {
  const value = (text || "").replace(/\s+/gu, " ").trim();
  return value.length > max ? `${value.slice(0, max)}…` : value;
};

// Every step pins the immutable result it published, so a later version never rewrites this card.
function pinnedDeliveries(team: TaskCardTeam): TaskCardDelivery[] {
  const artifacts = new Map(team.artifacts.map(artifact => [artifact.id, artifact]));
  const messages = new Map(team.messages.map(message => [message.id, message]));
  return (team.taskTeam?.deliveries || []).flatMap(pin => {
    const artifact = artifacts.get(pin.artifactId);
    if (!artifact) return [];
    const message = (pin.messageId && messages.get(pin.messageId)) || team.messages.find(item => item.artifactId === pin.artifactId);
    return [{
      artifactId: pin.artifactId,
      runId: pin.runId,
      step: pin.step,
      title: artifact.title || "交付",
      summary: clip(message?.text, 80),
      files: (message?.attachments || []).map(attachment => attachment.name).filter(Boolean).slice(0, 2),
      materialId: `report:${team.id}:${pin.artifactId}`,
    }];
  });
}

function stepState(run: TaskCardRun, name: string, delivered: boolean): TaskCardStep {
  const step = run.groupTask?.step ?? 0;
  const base = { runId: run.id, step, name };
  if (run.requiresReconciliation || run.stopUnconfirmed || run.status === "unknown") return { ...base, state: "check", text: "需核查" };
  if (run.status === "completed") return { ...base, state: "done", text: delivered ? "已交付" : "已完成" };
  if (run.status === "verifying") return { ...base, state: "active", text: "正在保存交付" };
  if (run.status === "running") return { ...base, state: "active", text: clip(run.progress?.text) || "正在处理" };
  if (run.status === "needs_input") return { ...base, state: "waiting", text: "等待你确认" };
  if (run.status === "queued") return { ...base, state: "waiting", text: "已排队" };
  return { ...base, state: "stopped", text: clip(run.error) || "未完成" };
}

export function taskCardState({ decision, receipt, team, contacts }: {
  decision?: TaskCardProposal;
  receipt?: Message["taskTeamReceipt"];
  team?: TaskCardTeam;
  contacts: readonly Contact[];
}): TaskCardState {
  const nameOf = (id?: string) => contacts.find(contact => contact.id === id)?.name;
  const title = team?.title || decision?.taskTeamDraft?.title || receipt?.title || decision?.title || "临时组队";
  if (!team) {
    const draft = decision?.taskTeamDraft;
    const rejected = decision?.decision?.choice === "reject";
    return {
      phase: "proposal",
      title,
      status: rejected ? "已取消" : decision?.state === "pending" ? "分工待确认" : "等待开始",
      steps: (draft?.steps || []).map((step, index) => ({
        runId: `draft-${index}`,
        step: index + 1,
        name: nameOf(step.contactId) || "待选负责人",
        state: "waiting" as const,
        text: clip(step.instruction) || "等待确认",
      })),
      deliveries: [],
      primaryDeliveryId: null,
    };
  }
  const teamRuns = team.runs.filter(run => run.groupTask && (team.taskTeam?.runIds?.includes(run.id) ?? true))
    .sort((left, right) => (left.groupTask?.step ?? 0) - (right.groupTask?.step ?? 0));
  const deliveries = pinnedDeliveries(team);
  const deliveredRuns = new Set(deliveries.map(delivery => delivery.runId));
  const completed = new Set(teamRuns.filter(run => run.status === "completed").map(run => run.id));
  const steps = teamRuns.map(run => {
    const step = stepState(run, run.contactSnapshot?.name || nameOf(run.contactId) || "助手", deliveredRuns.has(run.id));
    if (step.state === "waiting" && step.text === "已排队" && run.groupTask?.prerequisiteRunIds.some(id => !completed.has(id))) {
      return { ...step, text: "等待前序完成" };
    }
    return step;
  });
  const check = steps.some(step => step.state === "check");
  const finished = Boolean(team.taskTeam?.finishedAt);
  const active = steps.find(step => step.state === "active");
  const waiting = steps.filter(step => step.state === "waiting");
  const status = check ? "需核查"
    : finished ? (team.taskTeam?.outcome === "completed" ? "已完成" : "已结束")
    : active ? `${active.name}处理中`
    : waiting.length ? `等待${waiting.map(step => step.name).join("、")}完成`
    : steps.length > 0 && steps.every(step => step.state === "done") ? "交付已就绪"
    : "进行中";
  // The card keeps leading with the first delivery it pinned. A later step or a re-run adds a delivery; it never replaces this one.
  const primary = deliveries[0]?.artifactId ?? null;
  return { phase: check ? "needs-check" : finished ? "finished" : "running", title, status, steps, deliveries, primaryDeliveryId: primary };
}
