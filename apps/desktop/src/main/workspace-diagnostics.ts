import { randomUUID } from "node:crypto";
import { renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export type WorkspaceFailure = "workspace_stopped" | "workspace_timeout" | "workspace_invalid_response" | "workspace_unreachable";
type Stage = "health" | "bootstrap" | "runtime" | "ipc";
type Outcome = WorkspaceFailure | "rejected" | "recovered";

// Keep the last failing session available after quitting. No request arguments,
// exception text, addresses, account identifiers or chat contents belong here.
export class WorkspaceDiagnostics {
  private readonly events: { at: string; stage: Stage; outcome: Outcome; elapsedMs: number }[] = [];
  private readonly file: string;

  constructor(directory: string) {
    this.file = join(directory, "workspace-connection.json");
  }

  record(stage: Stage, outcome: Outcome, elapsedMs = 0) {
    const last = this.events.at(-1);
    if (outcome === "recovered" && (!last || last.outcome === "recovered")) return;
    if (last?.stage === stage && last.outcome === outcome) return;
    this.events.push({ at: new Date().toISOString(), stage, outcome, elapsedMs: Math.max(0, Math.round(elapsedMs)) });
    if (this.events.length > 24) this.events.shift();
    const temp = this.file + "." + randomUUID();
    try {
      writeFileSync(temp, JSON.stringify(this.events), { flag: "wx", mode: 0o600 });
      renameSync(temp, this.file);
    } catch {
      // A full or read-only volume must not turn a failed probe into a failed IPC call.
      try { unlinkSync(temp); } catch { /* No temporary file. */ }
    }
  }
}
