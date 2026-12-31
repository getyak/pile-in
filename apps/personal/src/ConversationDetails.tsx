import { useId, useLayoutEffect, useRef } from "react";
import { FileText, History } from "lucide-react";
import { activeLocale, dateTimeFormat, numberFormat, t, type MessageId } from "@agentstudio/i18n";
import { DecisionView, Modal } from "./ConversationPanels";
import { RunUsageLine } from "./ExecutionUsage";
import { MCPAccess } from "./MCPAccess";
import { agentActivityPresentation, localWorkspaceRunActivity } from "./conversation-status";
import { useI18n } from "./use-i18n";
import type { Artifact, Connection, Contact, Decision, Run, Thread } from "./types";

const statusText: Record<string, MessageId> = {
  queued: "runs.status.queued", running: "runs.status.running", verifying: "runs.status.verifying", needs_input: "runs.status.needs_input",
  blocked: "runs.status.blocked", unknown: "runs.status.unknown", failed: "runs.status.failed", cancelled: "runs.status.cancelled", completed: "runs.status.completed",
};
const dispatchModes: Record<string, MessageId> = { bootstrap: "runs.dispatch.mode.bootstrap", delta: "runs.dispatch.mode.delta", rebuild: "runs.dispatch.mode.rebuild" };
const dispatchStates: Record<string, MessageId> = {
  prepared: "runs.dispatch.state.prepared", sending: "runs.dispatch.state.sending", result_received: "runs.dispatch.state.result_received",
  completed: "runs.dispatch.state.completed", unknown: "runs.dispatch.state.unknown", not_sent: "runs.dispatch.state.not_sent",
  cancelled: "runs.dispatch.state.cancelled", closed_without_reply: "runs.dispatch.state.closed_without_reply",
};

/** The wording of a run status; a status without an entry keeps having no wording. */
export function runStatusText(status: string) {
  const id = statusText[status];
  return id ? t(id) : undefined;
}
const dispatchText = (ids: Record<string, MessageId>, key: string) => {
  const id = ids[key];
  return id ? t(id) : undefined;
};
const confirmedRemoteFailure = (run: Run) => run.mode === "connection" && run.status === "failed" &&
  !run.requiresReconciliation && !run.stopUnconfirmed && !run.cancelPending &&
  (run.remoteStatus === "failed" || run.remoteStatus === "rejected");

export function runLabel(run: Run) {
  if (run.cancelPending) return t("runs.status.confirmingStop");
  if (run.remoteReconnecting) return t("runs.status.reconnecting");
  if (run.status === "blocked" && run.remoteStatus === "input-required" && run.tormieNoteReview) return t("runs.status.waitingTormieReview");
  if (run.requiresReconciliation || run.stopUnconfirmed) return t("runs.status.unknown");
  if (confirmedRemoteFailure(run)) return t("runs.status.remoteFailed");
  if (run.status === "failed" && run.deliveryState === "not_sent") return t("runs.status.notSent");
  if (run.status === "completed" && run.participation?.action === "silence") return t("runs.status.silence");
  if (run.status === "completed" && run.participation?.action === "reaction") return t("runs.status.reacted", { emoji: run.participation.emoji ?? "" });
  return runStatusText(run.status);
}

export function canContinueCodexChat(thread: Thread, run: Run) {
  return thread.kind === "direct" && !thread.purpose && !thread.sharedAgent && !thread.federatedAgentScope &&
    run.mode === "codex" && run.localAgentId === "codex" && run.executionSnapshot?.runtime?.protocol !== "acp" &&
    run.status === "unknown" && (run.contextDispatch?.receiptState === "unknown" ||
      run.contextDispatch?.receiptState === "sending") && !run.cancelPending;
}

export function runRecovery(run: Run) {
  if ((run.directoryDispatch && run.executionUnverified) || (run.directoryBlocked && run.status === "blocked")) return null;
  if (run.contextDispatch?.receiptState === "closed_without_reply") return null;
  if (confirmedRemoteFailure(run)) return run.groupTask ? null : { action: "details", label: t("runs.recovery.viewRecords") };
  const hasReceipt = run.externalTaskId || run.contextDispatch && ["unknown", "result_received"].includes(run.contextDispatch.receiptState);
  if ((!run.groupTask || run.requiresReconciliation) && hasReceipt && !run.stopUnconfirmed && !run.cancelPending) {
    return { action: "reconcile", label: t("runs.recovery.reconcile") };
  }
  if (run.status === "unknown" || run.requiresReconciliation) {
    return run.mode === "connection" ? { action: "connection", label: t("runs.recovery.checkConnection") } : { action: "details", label: t("runs.recovery.viewRecords") };
  }
  return run.groupTask ? null : { action: "retry", label: t("runs.recovery.retry") };
}

type ReceiptSummary = { tool?: string; outcome: string; text?: string; resources: number; structured: boolean; readback?: string };
/** The readable part of a saved remote receipt; the raw JSON stays below it. */
function receiptSummary(receipt: unknown): ReceiptSummary | null {
  if (!receipt || typeof receipt !== "object") return null;
  const value = receipt as { toolName?: unknown; isError?: unknown; result?: unknown; readback?: unknown };
  const result = value.result && typeof value.result === "object" ? value.result as { content?: unknown; structuredContent?: unknown } : undefined;
  if (typeof value.toolName !== "string" && !result) return null;
  const parts = Array.isArray(result?.content) ? result!.content as { type?: unknown; text?: unknown }[] : [];
  const text = parts.filter(part => part && typeof part === "object" && part.type === "text" && typeof part.text === "string").map(part => part.text as string).join("\n");
  const readback = value.readback && typeof value.readback === "object" ? (value.readback as { expectedMatch?: unknown }).expectedMatch : undefined;
  return {
    tool: typeof value.toolName === "string" ? value.toolName : undefined,
    outcome: value.isError === true ? t("runs.receipt.outcomeError") : t("runs.receipt.outcomeSuccess"),
    text: text ? (text.length > 600 ? `${text.slice(0, 600)}…` : text) : undefined,
    resources: parts.filter(part => part && typeof part === "object" && part.type === "resource").length,
    structured: result?.structuredContent !== undefined && result?.structuredContent !== null,
    readback: readback === true ? t("runs.receipt.readbackMatch") : readback === false ? t("runs.receipt.readbackMismatch") : undefined,
  };
}
export function ConversationDetails({ thread, initialRunId, initialDecisionId, directoryFailureIds, contacts, connections, busy, onClose, onRead, onRun, onDecide }: {
  initialDecisionId?: string; initialRunId?: string; directoryFailureIds?: string[]; thread: Thread; contacts: Contact[]; connections: Connection[]; busy: string; onClose: () => void;
  onRead: (artifact: Artifact) => void; onRun: (run: Run, action: string) => void;
  onDecide: (decision: Decision, choice: string) => void;
}) {
  useI18n();
  const initialRecord = useRef<HTMLDivElement>(null);
  const headingId = useId();
  useLayoutEffect(() => {
    const record = initialRecord.current;
    if (!record) return;
    record.scrollIntoView({ block: "center" });
    record.focus({ preventScroll: true });
  }, [initialRunId, initialDecisionId]);
  const tools = thread.creation?.toolActivity ?? [];
  const workspaceMessages = new Set(thread.messages.filter(message => message.role === "user" && message.contactId === "self" &&
    message.ownedWorkspaceExecution).map(message => message.id));
  return <Modal title={t("runs.details.title")} className="im-details-dialog" onClose={onClose}>
    <div className="im-conversation-details" data-testid="im-conversation-details">
      <MCPAccess threadId={thread.id} refreshToken={thread.memberIds?.join(",")} />
      <section><h3><FileText size={17} />{t("runs.details.artifacts")}<span>{thread.artifacts.length}</span></h3>
        {thread.artifacts.length ? thread.artifacts.map((artifact, i) => <button type="button" key={artifact.id} className="im-result-row" data-testid="im-artifact" onClick={() => onRead(artifact)}><FileText size={21} /><span><strong>{artifact.title}</strong><small>{[t("runs.details.artifactOrder", { index: i + 1 }), artifact.verifiedAt ? t("runs.details.artifactVerified") : t("runs.details.artifactUnverified"), t("runs.details.artifactSize", { bytes: numberFormat(activeLocale()).format(artifact.size) })].join(" · ")}</small></span></button>) : <p className="im-field-hint">{t("runs.details.artifactsEmpty")}</p>}
      </section>
      <section><h3><History size={17} />{t("runs.details.runs")}<span>{thread.runs.length}</span></h3>
        {thread.runs.map(run => {
          const state = workspaceMessages.has(run.messageId) ? localWorkspaceRunActivity(run) : undefined;
          const action = !directoryFailureIds?.includes(run.id) && (["blocked", "failed", "unknown"].includes(run.status) || (run.status === "cancelled" && run.requiresReconciliation)) ? runRecovery(run) : null;
          const recovery = state === "needs-check" && action?.action === "retry" ? null : action;
          const label = state ? agentActivityPresentation(state, run.contactSnapshot?.name || t("runs.details.agentFallback")).label : runLabel(run);
          const target = initialRunId === run.id;
          return <div key={run.id} className="im-execution-record" data-testid="im-execution-record"
            ref={target ? initialRecord : undefined} tabIndex={target ? -1 : undefined}
            role={target ? "group" : undefined} aria-labelledby={target ? headingId : undefined}>
          <div className="im-execution-heading" id={target ? headingId : undefined}><strong>{run.contactSnapshot?.name || (run.mode === "local" ? t("runs.details.localName") : run.mode === "connection" ? connections.find(c => c.id === run.connectionId)?.name || t("runs.details.connectionFallback") : t("runs.details.assistantName"))}</strong><span>{label}</span></div>
          <time>{dateTimeFormat(activeLocale(), { dateStyle: "short", timeStyle: "medium" }).format(new Date(run.createdAt))}</time>
          {run.mode === "codex" && run.usage && run.usage.source === run.localAgentId && <RunUsageLine usage={run.usage} />}
          {run.directoryDispatch && <p>{t("workdirs.recovery.dispatch", run.directoryDispatch)}</p>}
          {run.managedOnce && <p>{t("workdirs.picker.managedDirectory")}</p>}
          {run.error && <p className="im-error">{run.error}</p>}
          {recovery && recovery.action !== "details" && <button type="button" className="im-text-button" disabled={busy === run.id} onClick={() => onRun(run, recovery.action)}>{recovery.label}</button>}
          {canContinueCodexChat(thread, run) && <button type="button" className="im-text-button" disabled={busy === run.id} data-testid="im-codex-continue-chat"
            title={t("runs.details.continueTitle")} onClick={() => onRun(run, "continue-chat")}>{t("runs.details.continueChat")}</button>}
          {run.status === "cancelled" && run.externalTaskId && action?.action !== "reconcile" && <button type="button" className="im-text-button" disabled={busy === run.id} onClick={() => onRun(run, "reconcile")}>{t("runs.recovery.reconcile")}</button>}
          <details><summary data-testid="im-execution-toggle">{t("runs.details.executionDetails")}</summary>{run.contextDispatch ? <p data-testid="im-context-dispatch">{dispatchText(dispatchModes, run.contextDispatch.mode)} · {t("runs.dispatch.summary", { messages: run.contextDispatch.messageCount, retained: run.contextDispatch.retainedMessageCount, bytes: numberFormat(activeLocale()).format(run.contextDispatch.bytes) })}<br />{dispatchText(dispatchStates, run.contextDispatch.receiptState)}{run.contextDispatch.reason && ` · ${run.contextDispatch.reason === "identity_or_membership_changed" ? t("runs.dispatch.reason.identity") : t("runs.dispatch.reason.scope")}`}</p> : run.contactId && <p data-testid="im-context-dispatch">{t("runs.dispatch.compat")}</p>}{run.inputReceipt && <p>{run.inputReceipt.state === "acknowledged" ? t("runs.dispatch.inputAcknowledged") : t("runs.dispatch.inputSubmitted")} · {t("runs.dispatch.inputCount", { count: run.inputReceipt.messageIds.length })}</p>}{run.participation?.action === "silence" && <p>{t("runs.dispatch.silence", { reason: run.participation.reason ?? "" })}</p>}{run.routingReason && <p>{run.routingReason}</p>}{run.externalTaskId && <p>{t("runs.dispatch.taskId", { id: run.externalTaskId })}</p>}{run.remoteReceipt !== undefined && (() => { const receipt = receiptSummary(run.remoteReceipt); return <><h4>{t("runs.receipt.title")}</h4>{receipt && <dl className="im-receipt-summary" data-testid="im-receipt-summary">{receipt.tool && <><dt>{t("runs.receipt.tool")}</dt><dd>{receipt.tool}</dd></>}<dt>{t("runs.receipt.outcome")}</dt><dd>{receipt.outcome}</dd>{receipt.text && <><dt>{t("runs.receipt.text")}</dt><dd>{receipt.text}</dd></>}{receipt.resources > 0 && <><dt>{t("runs.receipt.resources")}</dt><dd>{t("runs.receipt.resourceCount", { count: receipt.resources })}</dd></>}{receipt.structured && <><dt>{t("runs.receipt.structured")}</dt><dd>{t("runs.receipt.structuredValue")}</dd></>}{receipt.readback && <><dt>{t("runs.receipt.readback")}</dt><dd>{receipt.readback}</dd></>}</dl>}<details><summary data-testid="im-receipt-raw-toggle">{t("runs.receipt.rawJson")}</summary><pre tabIndex={0}>{JSON.stringify(run.remoteReceipt, null, 2)}</pre></details></>; })()}{run.externalVerification !== undefined && <><h4>{t("runs.receipt.verification")}</h4><pre tabIndex={0}>{JSON.stringify(run.externalVerification, null, 2)}</pre></>}</details>
          </div>;
        })}
        {!thread.runs.length && <p className="im-field-hint">{t("runs.details.runsEmpty")}</p>}
      </section>
      {tools.length > 0 && <section>
        <details className="creation-activity" data-testid="artifact-tool-activity">
          <summary>{t("runs.details.toolCalls", { count: tools.length })}</summary>
          {tools.map(item => <p key={item.id}>
            <span>{contacts.find(contact => contact.id === item.contactId)?.name || item.contactId}</span>
            <code>{item.name}</code><small>{item.state === "pending" ? t("runs.details.toolPending") : item.ok ? t("runs.details.toolDone") : t("runs.status.failed")}</small>
          </p>)}
        </details>
      </section>}
      {thread.decisions.length > 0 && <section><h3>{t("runs.details.decisions")}</h3>{thread.decisions.map(decision => {
        const target = initialDecisionId === decision.id;
        const view = <DecisionView key={decision.id} decision={decision} actor={thread.runs.find(run => run.id === decision.runId)?.contactSnapshot?.name} busy={busy === decision.id} onDecide={choice => onDecide(decision, choice)} />;
        return target ? <div key={decision.id} ref={initialRecord} tabIndex={-1} data-reply-focus="" data-testid="im-approval-record">{view}</div> : view;
      })}</section>}
      {thread.events.length > 0 && <section><h3>{t("runs.details.events")}</h3><ol className="event-list">{thread.events.map(event => <li key={event.id}><time>{dateTimeFormat(activeLocale(), { hour: "2-digit", minute: "2-digit" }).format(new Date(event.createdAt))}</time><span>{event.text}</span></li>)}</ol></section>}
    </div>
  </Modal>;
}
