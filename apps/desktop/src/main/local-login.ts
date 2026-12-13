import { spawn, type ChildProcess } from "node:child_process";
import { accessSync, constants, realpathSync } from "node:fs";
import { delimiter, join } from "node:path";
import { homedir } from "node:os";
import { randomUUID } from "node:crypto";
import type { NativeIntegrationReply } from "@agentstudio/personal/desktop-contract";
import { t } from "../shared/locale";

export function localExecutionEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return { ...env, PATH: [env.PATH, join(homedir(), ".local/bin"), "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"].filter(Boolean).join(delimiter) };
}

type Flow = { agentId: "codex" | "claude"; child: ChildProcess; progress: NativeIntegrationReply; timer: ReturnType<typeof setTimeout>; killTimer?: ReturnType<typeof setTimeout> };

/** Fixed vendor login only. No command, URL, shell or credential is accepted. */
export class LocalLoginHost {
  private flows = new Map<string, Flow>();
  private stopped = false;
  constructor(private options: { env?: NodeJS.ProcessEnv; onChanged(): void; timeoutMs?: number }) {}

  begin(agentId: "codex" | "claude"): NativeIntegrationReply {
    if (process.env.AGENTROOM_AUTOMATION_MODE === "background") return { state: "failed", message: t("desktopstatus.login.automationNoBrowser") };
    if (this.stopped) return { state: "failed", message: t("desktopstatus.login.quitting") };
    for (const flow of this.flows.values()) if (flow.agentId === agentId && flow.progress.state === "waiting") return flow.progress;
    const env = localExecutionEnv(this.options.env);
    const command = agentId === "codex" ? env.AGENTSTUDIO_CODEX_BIN || "codex" : "claude";
    const candidates = command.includes("/") ? [command] : String(env.PATH).split(delimiter).filter(Boolean).map(path => join(path, command));
    const executable = candidates.find(path => { try { accessSync(path, constants.X_OK); return true; } catch { return false; } });
    if (!executable) return { state: "failed", message: t("desktopstatus.login.assistantNotFound") };
    const flowId = randomUUID();
    const progress: NativeIntegrationReply = { flowId, state: "waiting", message: t("desktopstatus.login.completeInBrowser") };
    // Ignore all output: it may contain short-lived login links or credentials.
    const child = spawn(realpathSync(executable), agentId === "codex" ? ["login"] : ["auth", "login"], { env, stdio: "ignore", windowsHide: true });
    const flow: Flow = { agentId, child, progress, timer: setTimeout(() => {
      if (flow.progress.state !== "waiting") return;
      flow.progress = { flowId, state: "failed", message: t("desktopstatus.login.waitEnded") };
      this.terminate(flow); this.options.onChanged();
    }, this.options.timeoutMs || 300_000) };
    flow.timer.unref(); this.flows.set(flowId, flow);
    child.once("error", () => { clearTimeout(flow.timer); flow.progress = { flowId, state: "failed", message: t("desktopstatus.login.didNotStart") }; this.options.onChanged(); });
    child.once("close", code => {
      clearTimeout(flow.timer); if (flow.killTimer) clearTimeout(flow.killTimer);
      if (flow.progress.state === "waiting") flow.progress = { flowId, state: code === 0 ? "ready" : "failed",
        message: code === 0 ? t("desktopstatus.login.finished") : t("desktopstatus.login.notConfirmed") };
      this.options.onChanged();
    });
    return progress;
  }

  status(id: string): NativeIntegrationReply { return this.flows.get(id)?.progress || { state: "failed", message: t("desktopstatus.login.waitEndedStatus") }; }
  cancel(id: string): NativeIntegrationReply {
    const flow = this.flows.get(id);
    if (!flow) return { state: "cancelled", flowId: id };
    if (flow.progress.state !== "waiting") return flow.progress;
    clearTimeout(flow.timer); flow.progress = { state: "cancelled", flowId: id }; this.terminate(flow); return flow.progress;
  }
  private terminate(flow: Flow) {
    if (flow.child.exitCode !== null || flow.child.signalCode !== null) return;
    flow.child.kill("SIGTERM");
    flow.killTimer = setTimeout(() => { if (flow.child.exitCode === null && flow.child.signalCode === null) flow.child.kill("SIGKILL"); }, 1500);
    flow.killTimer.unref();
  }
  stop() { this.stopped = true; for (const [id, flow] of this.flows) if (flow.progress.state === "waiting") this.cancel(id); }
  hasPendingLogin() { return [...this.flows.values()].some(flow => flow.child.exitCode === null && flow.child.signalCode === null); }
}
