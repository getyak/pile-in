import { t } from "@agentstudio/i18n";
import type { Run } from "./types";

export type MessageDeliveryStatus =
  | { state: "queued"; sourceOnline: boolean }
  | { state: "delivered"; storedAt?: string }
  | { state: "local" | "delivering" | "canceling" | "unavailable" | "checking" | "unknown" | "canceled" };

export type AgentExecutionState = "waiting-login" | "waiting-agent" | "waiting-input" | "running" |
  "verifying" | "failed" | "needs-check" | "stopping" | "stopped";

type StatusPresentation = { label: string; detail?: string };

export function deliveryPresentation(status: MessageDeliveryStatus, sourceName?: string): StatusPresentation {
  switch (status.state) {
    case "local": return { label: t("runs.delivery.local.label"), detail: t("runs.delivery.local.detail") };
    case "queued": return { label: t("runs.delivery.queued.label"), detail: status.sourceOnline ? t("runs.delivery.queued.delivering") : t("runs.delivery.queued.offline", { source: sourceName || t("runs.delivery.queued.sourceFallback") }) };
    case "delivering": return { label: t("runs.delivery.delivering.label") };
    case "delivered": return { label: t("runs.delivery.delivered.label"), detail: sourceName ? t("runs.delivery.delivered.detailWithSource", { source: sourceName }) : t("runs.delivery.delivered.detail") };
    case "canceling": return { label: t("runs.delivery.canceling.label") };
    case "canceled": return { label: t("runs.delivery.canceled.label") };
    case "unavailable": return { label: t("runs.delivery.unavailable.label"), detail: t("runs.delivery.unavailable.detail") };
    case "checking": return { label: t("runs.delivery.checking.label") };
    case "unknown": return { label: t("runs.delivery.unknown.label"), detail: t("runs.delivery.unknown.detail") };
  }
}

export function agentActivityPresentation(state: AgentExecutionState, agentName: string, sourceName?: string): StatusPresentation {
  switch (state) {
    case "waiting-login": return { label: t("runs.activity.waitingLogin.label"), detail: sourceName ? t("runs.activity.waitingLogin.detailThere", { source: sourceName, agent: agentName }) : t("runs.activity.waitingLogin.detailHere", { agent: agentName }) };
    case "waiting-agent": return { label: t("runs.activity.waitingAgent.label") };
    case "waiting-input": return { label: t("runs.activity.waitingInput.label") };
    case "running": return { label: t("runs.status.running") };
    case "verifying": return { label: t("runs.status.verifying") };
    case "stopping": return { label: t("runs.status.confirmingStop") };
    case "stopped": return { label: t("runs.status.cancelled") };
    case "failed": return { label: t("runs.activity.failed.label") };
    case "needs-check": return { label: t("runs.activity.needsCheck.label"), detail: sourceName ? t("runs.activity.needsCheck.detail", { source: sourceName }) : undefined };
  }
}


export function localWorkspaceRunActivity(run: Pick<Run, "status" | "deliveryState" | "remoteReconnecting" |
  "requiresReconciliation" | "stopUnconfirmed" | "cancelPending">): AgentExecutionState | undefined {
  if (run.status === "completed") return;
  if (run.requiresReconciliation || run.stopUnconfirmed || run.status === "unknown" || run.remoteReconnecting) {
    return "needs-check";
  }
  if (run.cancelPending) return "stopping";
  switch (run.status) {
    case "queued": return "waiting-agent";
    case "running": return "running";
    case "verifying": return "verifying";
    case "needs_input": return "waiting-input";
    case "cancelled": return "stopped";
    case "failed":
    case "blocked": return run.deliveryState === "sending" || run.deliveryState === "unknown" ? "needs-check" : "failed";
  }
}
