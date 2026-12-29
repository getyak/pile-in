import { activeLocale, t, type MessageId } from "@agentstudio/i18n";
import { RequestError } from "./api";

export type RunnerTurnStatus = "queued" | "running" | "cancelling" | "completed" | "failed" | "cancelled";
export const runnerIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export const runnerTaskHref = (runner: string, job: string) => "/app?" + new URLSearchParams({ runner, job });

export type PairedRunner = {
  id: string;
  name: string;
  platform: "darwin" | "linux" | "wsl2";
  harness: "codex" | "pi";
  ready: boolean;
  status: "waiting" | "ready" | "offline" | "stopped" | "configuration_changed" | "stop_unconfirmed" | "revoked";
  lastSeenAt: string | null;
  revoked: boolean;
  lastTurn?: { id: string; status: RunnerTurnStatus; at: string } | null;
};

export async function pairedRunnerAction<T>(actorCode: string | undefined, action: string,
  fields: Record<string, unknown> = {}, signal?: AbortSignal): Promise<T> {
  const timeout = AbortSignal.timeout(8_000);
  const response = await fetch("/api/agent-runner", {
    method: "POST", credentials: "same-origin", redirect: "error", signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    headers: { "Content-Type": "application/json", "Accept-Language": activeLocale() }, body: JSON.stringify({ ...fields, action, actorCode }),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload) {
    throw new RequestError(payload?.error?.message || t("runner.error.connect"), payload?.error?.code || "request_failed", response.status);
  }
  return payload as T;
}

export async function readPairedRunnerCatalog(actorCode?: string, signal?: AbortSignal) {
  return (await pairedRunnerAction<{ runners: PairedRunner[] }>(actorCode, "state", {}, signal)).runners;
}

const harnessName = { codex: "Codex", pi: "Pi" };
const pairedRunnerPlatformName = (platform: PairedRunner["platform"]) =>
  platform === "wsl2" ? t("runner.platform.wsl2") : platform === "darwin" ? "macOS" : "Linux";
const runnerStatus: Record<PairedRunner["status"], MessageId> = {
  waiting: "runner.status.waiting", ready: "runner.status.ready", offline: "contacts.presence.offline", stopped: "runs.status.cancelled",
  configuration_changed: "runner.status.configurationChanged", stop_unconfirmed: "runner.status.stopUnconfirmed", revoked: "approvals.status.revoked",
};
export const pairedRunnerStatusLabel = (runner: PairedRunner) => t(runnerStatus[runner.status]);
export const pairedRunnerSummary = (runner: PairedRunner) =>
  `${pairedRunnerPlatformName(runner.platform)} · ${harnessName[runner.harness]} · ${pairedRunnerStatusLabel(runner)}`;
