import { t } from "@agentstudio/i18n";
import { RequestError } from "./friends-diagnostics";

export type WorkspaceIssue = "credentials" | "restoreFailed" | "offline" | "bridge" | "timeout" | "stopped" | "invalidResponse";

export function workspaceIssue(error: unknown): WorkspaceIssue | undefined {
  if (!(error instanceof RequestError)) return "offline";
  if (error.code === "personal_runtime_unavailable") {
    switch (error.hint) {
      case "workspace_ipc": return "bridge";
      case "workspace_timeout": return "timeout";
      case "workspace_stopped": return "stopped";
      case "workspace_invalid_response": return "invalidResponse";
      default: return "offline";
    }
  }
  if (error.code === "native_restore_failed") return error.hint === "credentials_unavailable" ? "credentials" : "restoreFailed";
}

// An IPC exception can include method names, local paths and a nested error.
// Only show known recovery instructions. Keep ordinary application copy intact.
export function noticeText(value: unknown, fallback = t("common.error.cannotComplete")) {
  const message = value instanceof Error ? value.message : value;
  if (typeof message !== "string" || !message.trim()) return fallback;
  if (message.includes(t("desktopstatus.services.keychainUnavailable"))) return t("messenger.connection.credentials");
  if (message.includes(t("desktopstatus.services.savedConnectionsNotRestored"))) return t("messenger.connection.restoreFailed");
  if (/Error invoking remote method|agentstudio:personal:|^\w*Error:|^E[A-Z]+:|\n\s*at .+\(.*:\d+:\d+\)/.test(message)) return fallback;
  return message;
}
