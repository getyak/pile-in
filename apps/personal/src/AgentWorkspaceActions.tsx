import { useEffect, useState } from "react";
import { activeLocale, dateTimeFormat, t, type MessageId } from "@agentstudio/i18n";
import { api, key } from "./api";
import { useI18n } from "./use-i18n";
import type { WorkspaceFile } from "./AgentWorkspaceEditor";

type Receipt = { runId: string; threadId: string; status: string };
type Lifecycle = {
  supported: boolean;
  bootstrap: Receipt | null;
  heartbeat: { version: number; enabled: boolean; intervalMinutes: number; nextRunAt: string | null; lastRun: Receipt | null; lastError?: string | null };
};
type Proposal = { id: string; senderMxid: string; state: string; version: number; path: string; expectedRevision: number; text: string; baseText?: string };
const statusIds: Record<string, MessageId> = {
  queued: "runs.delivery.queued.label",
  running: "task.work.group.running",
  verifying: "agentprofile.run.verifying",
  completed: "timeline.run.completed",
  blocked: "connections.run.blocked",
  cancelled: "runs.status.cancelled",
  unknown: "agentworkspace.status.unknown",
  unavailable: "agentworkspace.status.unavailable",
};
const statusLabel = (value: string) => { const id = statusIds[value]; return id ? t(id) : value; };

export function AgentWorkspaceActions({ endpoint, files, editing, receiveFile }: {
  endpoint: string; files: WorkspaceFile[]; editing: boolean; receiveFile: (file: WorkspaceFile) => void;
}) {
  const [lifecycle, setLifecycle] = useState<Lifecycle | null>(null);
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [minutes, setMinutes] = useState(60);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useI18n();
  const heartbeat = lifecycle?.heartbeat;

  useEffect(() => {
    let cancelled = false;
    void Promise.all([api<Lifecycle>(`${endpoint}/lifecycle`), api<{ proposals: Proposal[] }>(`${endpoint}/proposals`)]).then(([next, reviews]) => {
      if (cancelled) return;
      setLifecycle(next);
      setMinutes(next.heartbeat.intervalMinutes);
      setProposals(reviews.proposals.filter(review => review.state === "pending"));
    }).catch(error => { if (!cancelled) setError(error instanceof Error ? error.message : t("agentworkspace.error.readFailed")); });
    return () => { cancelled = true; };
  }, [endpoint]);

  async function act(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try { await action(); }
    catch (error) { setError(error instanceof Error ? error.message : t("agentworkspace.error.actionFailed")); }
    finally { setBusy(false); }
  }

  return <div className="im-agent-workspace-controls">
    {lifecycle && (lifecycle.supported || heartbeat?.enabled || lifecycle.bootstrap) && <details>
      <summary data-testid="im-agent-workspace-lifecycle">{t("agentworkspace.lifecycle.summary")}</summary>
      <div className="im-agent-actions">
        <button className="im-secondary" type="button" data-testid="im-agent-workspace-bootstrap" disabled={!lifecycle.supported || busy || editing || !!lifecycle.bootstrap || !files.some(file => file.path === "BOOTSTRAP.md" && file.text.trim())}
          onClick={() => void act(async () => { await api(`${endpoint}/bootstrap`, { clientId: key() }); setLifecycle(await api<Lifecycle>(`${endpoint}/lifecycle`)); })}>{t("agentworkspace.lifecycle.bootstrap")}</button>
        {lifecycle.bootstrap && <span className="im-field-hint">{statusLabel(lifecycle.bootstrap.status)}</span>}
      </div>
      {heartbeat && <form className="im-agent-workspace-add" onSubmit={event => {
        event.preventDefault();
        void act(async () => {
          const next = await api<Lifecycle>(`${endpoint}/heartbeat`, { clientId: key(), version: heartbeat.version, intervalMinutes: minutes, enabled: !heartbeat.enabled });
          setLifecycle(next);
        });
      }}>
        <label className="im-agent-field">{t("agentworkspace.heartbeat.interval")}<input type="number" value={minutes} min={15} max={1440} step={1} required
          data-testid="im-agent-workspace-heartbeat-minutes" disabled={busy || heartbeat.enabled} onChange={event => setMinutes(Number(event.target.value))} /></label>
        <button className="im-secondary" type="submit" data-testid="im-agent-workspace-heartbeat" disabled={busy || (!heartbeat.enabled && (!lifecycle.supported || editing || !files.some(file => file.path === "HEARTBEAT.md" && file.text.trim())))}>{heartbeat.enabled ? t("agentworkspace.heartbeat.stop") : t("agentworkspace.heartbeat.start")}</button>
      </form>}
      {heartbeat?.nextRunAt && <p className="im-field-hint">{t("agentworkspace.heartbeat.next", { date: dateTimeFormat(activeLocale(), { year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" }).format(new Date(heartbeat.nextRunAt)) })}</p>}
    </details>}
    {proposals.map(proposal => <details key={proposal.id}>
      <summary data-testid="im-agent-workspace-proposal">{t("agentworkspace.proposal.summary", { sender: proposal.senderMxid, path: proposal.path })}</summary>
      <p className="im-field-hint">{t("agentworkspace.proposal.base", { revision: proposal.expectedRevision })}</p>
      {proposal.baseText !== undefined && <pre>{proposal.baseText}</pre>}
      <pre>{proposal.text}</pre>
      <div className="im-agent-actions">{(["approve", "reject"] as const).map(choice => <button key={choice} type="button" className={choice === "approve" ? "im-primary" : "im-secondary"}
        data-testid={`im-agent-workspace-proposal-${choice}`} disabled={busy || (choice === "approve" && editing)} onClick={() => void act(async () => {
          const result = await api<{ file?: WorkspaceFile; state: string }>(`${endpoint}/proposals/${proposal.id}`, { clientId: key(), choice, version: proposal.version });
          if (result.file) receiveFile(result.file);
          if (result.state === "conflict") setError(t("agentworkspace.error.localUpdated"));
          setProposals(previous => previous.filter(item => item.id !== proposal.id));
        })}>{choice === "approve" ? t("approvals.relationship.acceptChange") : t("approvals.relationship.rejectChange")}</button>)}</div>
    </details>)}
    {error && <p className="im-agent-error" role="alert">{error}</p>}
  </div>;
}
