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
    case "local": return { label: "已保存在此设备", detail: "联网后自动发送" };
    case "queued": return { label: "已排队", detail: status.sourceOnline ? "等待送达" : `等待 ${sourceName || "来源 Mac"} 上线` };
    case "delivering": return { label: "正在送达" };
    case "delivered": return { label: "已送达", detail: sourceName ? `已保存到 ${sourceName} 的原会话` : "已保存到原会话" };
    case "canceling": return { label: "正在撤销" };
    case "canceled": return { label: "已撤销" };
    case "unavailable": return { label: "无法送达", detail: "原会话或 Agent 当前不可用" };
    case "checking": return { label: "正在核对送达状态" };
    case "unknown": return { label: "送达待确认", detail: "可在原会话核对" };
  }
}

export function agentActivityPresentation(state: AgentExecutionState, agentName: string, sourceName?: string): StatusPresentation {
  const device = sourceName ? `在 ${sourceName}` : "在此 Mac";
  switch (state) {
    case "waiting-login": return { label: "等待登录", detail: `${device} 登录 ${agentName} 后自动继续。` };
    case "waiting-agent": return { label: "等待处理" };
    case "waiting-input": return { label: "等待确认" };
    case "running": return { label: "正在回复" };
    case "verifying": return { label: "正在保存回复" };
    case "stopping": return { label: "正在确认停止" };
    case "stopped": return { label: "已停止" };
    case "failed": return { label: "回复失败" };
    case "needs-check": return { label: "结果待核对", detail: sourceName ? `在 ${sourceName} 的原会话查看运行结果。` : undefined };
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
