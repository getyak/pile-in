import { t } from "@agentstudio/i18n";
import type { Contact, Message, Run } from "./types";
import { taskLifecycle, taskRunNeedsCheck, type TaskPhase } from "./task-lifecycle";

// A card reads a task's shape, not its whole chat history, so the work list can project only these fields.
export type TaskCardRun = Pick<Run, "id" | "status" | "groupTask" | "contactId" | "contactSnapshot" | "progress" | "requiresReconciliation" | "stopUnconfirmed" | "cancelPending" | "error" | "usage">;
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
  author: string;
  summary: string;
  files: string[];
  materialId: string;
};

export type TaskCardStep = {
  usage?: Run["usage"];
  contactId?: string;
  runId: string;
  step: number;
  name: string;
  state: "waiting" | "active" | "done" | "check" | "stopped";
  text: string;
};

export type TaskCardState = {
  phase: "proposal" | TaskPhase;
  currentRunId?: string;
  completed: number;
  total: number;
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
function pinnedDeliveries(team: TaskCardTeam, nameOf: (id?: string) => string | undefined): TaskCardDelivery[] {
  // Follow-ups can publish their own deliveries without becoming original plan steps.
  const runs = new Map(team.runs.map(run => [run.id, run]));
  const artifacts = new Map(team.artifacts.map(artifact => [artifact.id, artifact]));
  const messages = new Map(team.messages.map(message => [message.id, message]));
  return (team.taskTeam?.deliveries || []).flatMap(pin => {
    const artifact = artifacts.get(pin.artifactId);
    if (!artifact) return [];
    const run = runs.get(pin.runId);
    const message = (pin.messageId && messages.get(pin.messageId)) || team.messages.find(item => item.artifactId === pin.artifactId);
    return [{
      artifactId: pin.artifactId,
      runId: pin.runId,
      author: run?.contactSnapshot?.name || nameOf(run?.contactId) || t("timeline.run.assistant"),
      step: pin.step,
      title: artifact.title || t("task.delivery.titleFallback"),
      summary: clip(message?.text, 80),
      files: (message?.attachments || []).map(attachment => attachment.name).filter(Boolean).slice(0, 2),
      materialId: `report:${team.id}:${pin.artifactId}`,
    }];
  });
}

function stepState(run: TaskCardRun, name: string, delivered: boolean): TaskCardStep {
  const step = run.groupTask?.step ?? 0;
  const base = { runId: run.id, step, name, ...(run.usage && { usage: run.usage, contactId: run.contactId }) };
  if (taskRunNeedsCheck(run)) return { ...base, state: "check", text: t("task.needsCheck") };
  if (run.cancelPending) return { ...base, state: "active", text: t("runs.status.confirmingStop") };
  if (run.status === "completed") return { ...base, state: "done", text: delivered ? t("task.step.delivered") : t("timeline.run.completed") };
  if (run.status === "verifying") return { ...base, state: "active", text: t("task.step.savingDelivery") };
  if (run.status === "running") return { ...base, state: "active", text: clip(run.progress?.text) || t("task.step.processing") };
  if (run.status === "needs_input") return { ...base, state: "waiting", text: t("task.work.detail.answer") };
  if (run.status === "queued") return { ...base, state: "waiting", text: t("runs.delivery.queued.label") };
  const label = run.status === "cancelled" ? "runs.status.cancelled" : run.status === "blocked" ? "connections.run.blocked" : "runs.status.failed";
  return { ...base, state: "stopped", text: clip(run.error) || t(label) };
}

export function taskCardState({ decision, receipt, team, contacts }: {
  decision?: TaskCardProposal;
  receipt?: Message["taskTeamReceipt"];
  team?: TaskCardTeam;
  contacts: readonly Contact[];
}): TaskCardState {
  const nameOf = (id?: string) => contacts.find(contact => contact.id === id)?.name;
  const title = team?.title || decision?.taskTeamDraft?.title || receipt?.title || decision?.title || t("task.title.fallback");
  if (!team) {
    const draft = decision?.taskTeamDraft;
    const rejected = decision?.decision?.choice === "reject";
    return {
      phase: "proposal",
      completed: 0, total: draft?.steps?.length ?? 0,
      title,
      status: rejected ? t("task.proposal.cancelled") : decision?.state === "pending" ? t("task.proposal.pending") : t("task.proposal.waiting"),
      steps: (draft?.steps || []).map((step, index) => ({
        runId: `draft-${index}`,
        step: index + 1,
        name: nameOf(step.contactId) || t("task.proposal.unassigned"),
        state: "waiting" as const,
        text: clip(step.instruction) || t("runs.activity.waitingInput.label"),
      })),
      deliveries: [],
      primaryDeliveryId: null,
    };
  }
  const { plan, phase, current, label, hasPrerequisites, completed, total } = taskLifecycle(team);
  const deliveries = pinnedDeliveries(team, nameOf);
  const deliveredRuns = new Set(deliveries.map(delivery => delivery.runId));
  const steps = plan.map(run => {
    const step = stepState(run, run.contactSnapshot?.name || nameOf(run.contactId) || t("timeline.run.assistant"), deliveredRuns.has(run.id));
    // A queued step whose prerequisite has not finished waits on that step rather than on the queue.
    if (run.status === "queued" && step.state === "waiting" && !hasPrerequisites(run)) {
      return { ...step, text: t("task.step.waitingPrerequisite") };
    }
    return step;
  });
  const handler = steps.find(step => step.runId === current?.id);
  const status = label ? t(label)
    : handler?.state === "active" ? t("task.status.active", { name: handler.name })
    : handler ? t("task.status.waiting", { names: handler.name })
    : t("task.status.running");
  // The card keeps leading with the first delivery it pinned. A later step or a re-run adds a delivery; it never replaces this one.
  const primary = deliveries[0]?.artifactId ?? null;
  return { phase, completed, total, currentRunId: current?.id, title, status, steps, deliveries, primaryDeliveryId: primary };
}
