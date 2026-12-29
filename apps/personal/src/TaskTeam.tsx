import { useRef, useState } from "react";
import { t } from "@agentstudio/i18n";
import { isRunUnresolved } from "../server/run-phase.mjs";
import { useI18n } from "./use-i18n";
import { api, key } from "./api";
import { Modal } from "./ConversationPanels";
import type { Connection, Contact, Decision, TaskTeamStep, Thread } from "./types";
import { taskLifecycle } from "./task-lifecycle";

const emptyStep = (contact?: Contact): TaskTeamStep => ({ contactId: contact?.id ?? "", instruction: "", expectedIdentity: contact?.taskTeamIdentity });
const errorMessage = (error: unknown) => error instanceof Error ? error.message : t("task.dialog.error.saveFailed");

export function TaskTeamDialog({ source, proposal, contacts, connections, onClose, onStarted }: {
  source: Thread; proposal?: Decision; contacts: Contact[]; connections: Connection[];
  onClose: () => void; onStarted: (thread: Thread) => void;
}) {
  useI18n();
  const proposed = proposal?.taskTeamDraft;
  const lastRequest = proposed?.sourceMessageId ? source.messages.find(message => message.id === proposed.sourceMessageId)
    : source.messages.findLast(message => message.role === "user");
  const available = contacts.filter(contact => contact.kind === "agent" && contact.availability === "ready" && contact.added !== false && !contact.externalGuest &&
    (contact.binding?.type === "local" || connections.some(connection => contact.binding?.type === "connection" &&
      connection.id === contact.binding.connectionId && connection.type === "a2a" && !connection.nativeService)));
  const firstContact = available.find(contact => source.memberIds?.includes(contact.id));
  const [title, setTitle] = useState(proposed?.title ?? t("task.title.fallback"));
  const [text, setText] = useState(proposed?.text ?? (lastRequest?.text || "").slice(0, 8000));
  const [steps, setSteps] = useState(proposed?.steps ?? [emptyStep(firstContact), emptyStep()]);
  const [attachmentIds, setAttachmentIds] = useState<string[]>(proposed?.attachmentIds ?? []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submission = useRef<{ payload: string; clientId: string }>(null);
  const submitting = useRef(false);
  const attachments = lastRequest?.attachments?.filter(attachment => attachment.id && !attachment.media && attachment.text.trim()) ?? [];
  const distinct = new Set(steps.map(step => step.contactId)).size;
  const ready = title.trim() && text.trim() && distinct >= 2 && distinct <= 3 &&
    steps.every(step => step.instruction.trim() && step.expectedIdentity && available.some(contact => contact.id === step.contactId && contact.taskTeamIdentity === step.expectedIdentity));
  const changeStep = (index: number, change: Partial<TaskTeamStep>) =>
    setSteps(previous => previous.map((step, position) => position === index ? { ...step, ...change } : step));

  const start = async () => {
    if (!ready || submitting.current) return;
    const task = { title, text, steps, attachmentIds };
    const command = { ...task, sourceMessageId: lastRequest?.id };
    const payload = JSON.stringify(command);
    if (submission.current?.payload !== payload) submission.current = { payload, clientId: key() };
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const clientId = submission.current.clientId;
      if (proposal) {
        const result = await api<Thread>(`/decisions/${proposal.id}`, { choice: "approve", version: proposal.version, clientId, taskTeam: task });
        const teamId = result.decisions.find(decision => decision.id === proposal.id)?.result?.threadId;
        if (!teamId) throw new Error(t("task.dialog.error.receiptMissing"));
        onStarted(await api<Thread>(`/threads/${teamId}`));
      } else {
        onStarted(await api<Thread>(`/chats/${source.id}/task-team`, { ...command, clientId }));
      }
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };

  return <Modal title={t("task.title.fallback")} className="im-dialog" onClose={() => { if (!submitting.current) onClose(); }}>
    <form className="im-form im-task-team-form" data-testid="im-task-team-form" onSubmit={event => { event.preventDefault(); void start(); }}>
      <label className="im-field">{t("task.dialog.field.title")}<input data-testid="im-task-team-title" maxLength={80} required disabled={busy} value={title} onChange={event => setTitle(event.target.value)} /></label>
      <label className="im-field">{t("task.dialog.field.summary")}<textarea data-testid="im-task-team-summary" maxLength={8000} rows={3} required disabled={busy} value={text} onChange={event => setText(event.target.value)} /></label>
      <p className="im-field-hint">{t("task.dialog.hint.selectAgents")}</p>
      {steps.map((step, index) => {
        const selected = available.find(contact => contact.id === step.contactId);
        const remote = selected?.binding?.type === "connection";
        const changed = Boolean(step.contactId && selected?.taskTeamIdentity !== step.expectedIdentity);
        return <fieldset key={index} className="im-task-team-step" disabled={busy}>
          <legend>{index > 0 ? t("task.dialog.step.afterPrevious", { step: index + 1 }) : t("task.card.step", { step: index + 1 })}</legend>
          <label className="im-field">{t("task.dialog.field.owner")}<select data-testid={`im-task-team-agent-${index}`} value={step.contactId} required
            onChange={event => changeStep(index, { contactId: event.target.value, expectedIdentity: available.find(contact => contact.id === event.target.value)?.taskTeamIdentity, sharePrevious: false, shareAttachments: false })}>
            <option value="">{t("social.editor.chooseAgent")}</option>
            {available.map(contact => <option key={contact.id} value={contact.id}>{contact.binding?.type === "connection" ? t("task.dialog.option.remoteAgent", { name: contact.name }) : contact.name}</option>)}
          </select></label>
          <label className="im-field">{t("task.dialog.field.work")}<textarea data-testid={`im-task-team-instruction-${index}`} maxLength={2000} rows={2} required
            value={step.instruction} onChange={event => changeStep(index, { instruction: event.target.value })} /></label>
          {changed && <p className="im-error">{t("task.dialog.error.changed")}</p>}
          {remote && <p className="im-field-hint">{t("task.dialog.hint.remote")}</p>}
          {remote && index > 0 && <label><input type="checkbox" data-testid={`im-task-team-share-previous-${index}`} checked={Boolean(step.sharePrevious)}
            onChange={event => changeStep(index, { sharePrevious: event.target.checked })} /> {t("task.dialog.share.previous")}</label>}
          {remote && attachmentIds.length > 0 && <label><input type="checkbox" data-testid={`im-task-team-share-attachments-${index}`} checked={Boolean(step.shareAttachments)}
            onChange={event => changeStep(index, { shareAttachments: event.target.checked })} /> {t("task.dialog.share.attachments")}</label>}
          {steps.length > 2 && <button type="button" className="im-text-button" onClick={() => setSteps(previous => previous.filter((_, position) => position !== index))}>{t("task.dialog.action.removeStep")}</button>}
        </fieldset>;
      })}
      {steps.length < 4 && <button type="button" className="im-text-button" data-testid="im-task-team-add-step" disabled={busy} onClick={() => setSteps(previous => [...previous, emptyStep()])}>{t("task.dialog.action.addStep")}</button>}
      {attachments.length > 0 && <details><summary>{t("task.dialog.attachments.summary")}</summary>
        {attachments.map(attachment => <label className="im-task-team-attachment" key={attachment.id}>
          <input type="checkbox" data-testid="im-task-team-attachment" disabled={busy} checked={attachmentIds.includes(attachment.id!)}
            onChange={event => setAttachmentIds(previous => event.target.checked ? [...previous, attachment.id!] : previous.filter(id => id !== attachment.id))} /> {attachment.name}
        </label>)}
      </details>}
      {available.length < 2 && <p className="im-callout">{t("task.dialog.callout.needAgents")}</p>}
      {error && <p role="alert" className="im-error" data-testid="im-task-team-error">{error}</p>}
      <footer className="im-form-actions"><button type="submit" className="im-primary" data-testid="im-task-team-start" disabled={!ready || busy}>
        {busy ? t("task.dialog.action.starting") : t("task.dialog.action.start")}</button></footer>
    </form>
  </Modal>;
}

// Key this control by run so a refresh that changes eligibility also discards the open confirmation.
function TaskTeamStopCheck({ busy, onConfirm }: { busy: boolean; onConfirm: () => void }) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="im-text-button" disabled={busy}
      data-testid="im-task-team-check-stop" onClick={() => setOpen(true)}>{t("task.progress.action.checkStop")}</button>
    {open && <Modal title={t("task.progress.modal.title")} className="im-dialog" onClose={() => { if (!busy) setOpen(false); }}>
      <p>{t("task.progress.modal.body")}</p>
      <button type="button" className="im-primary" data-testid="im-task-team-confirm-stop" disabled={busy}
        onClick={onConfirm}>{t("task.progress.modal.confirm")}</button>
    </Modal>}
  </>;
}

export function TaskTeamProgress({ thread, onUpdated }: { thread: Thread; onUpdated: (thread: Thread) => void }) {
  useI18n();
  const team = thread.taskTeam!;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<{ action: string; clientId: string }>(null);
  const locked = useRef(false);
  const { plan: runs, completed, total, canFinish, phase, label } = taskLifecycle(thread);
  // A pending cancellation alone never authorizes manual confirmation.
  const unconfirmedStop = thread.runs.find(run => run.mode === "connection" && (!run.externalTaskId || run.phase === "reconcile") &&
    !run.cancelPending && isRunUnresolved(run));
  // Old teams can display inferred steps, but retry requires explicit plan membership.
  const resumable = runs.find(run => team.runIds?.includes(run.id) && run.mode === "connection" && run.status === "blocked" && run.phase === "prepare" &&
    run.deliveryState === "not_sent" && run.actionState === "not_started" && !run.taskTeamBlock &&
    !run.externalTaskId && !run.stopUnconfirmed && !run.cancelPending && !run.requiresReconciliation &&
    (run.taskTeamRetries ?? 0) < 2 && !thread.decisions.some(decision => decision.runId === run.id) &&
    run.groupTask?.prerequisiteRunIds.every(id => runs.some(prior => prior.id === id && prior.status === "completed")));
  const stepCount = t("task.progress.steps", { completed, total });
  const progress = team.finishedAt
    ? team.outcome === "completed" ? t("task.progress.completed") : `${t("task.status.ended")} · ${stepCount}`
    : phase === "blocked" && resumable ? t("task.progress.stepUnsent", { steps: stepCount, step: String(resumable.groupTask?.step) })
    : label ? `${stepCount} · ${t(label)}` : stepCount;
  const update = async (action: "retry" | "acknowledge-task-team-stop" | "finish-task-team", runId?: string) => {
    if (locked.current) return;
    locked.current = true;
    const requestKey = runId ? `${action}:${runId}` : action;
    if (request.current?.action !== requestKey) request.current = { action: requestKey, clientId: key() };
    setBusy(true);
    setError("");
    try {
      const resource = action === "retry" ? "threads" : "chats";
      const saved = await api<Thread>(`/${resource}/${thread.id}/${action}`, { clientId: request.current.clientId, ...(runId ? { runId } : {}) });
      request.current = null;
      onUpdated(saved);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      locked.current = false;
      setBusy(false);
    }
  };
  return <div className="im-task-team-progress" data-testid="im-task-team-progress" data-phase={phase}>
    <span>{progress}</span>
    {resumable && !team.finishedAt && <button type="button" className="im-text-button" disabled={busy}
      data-testid="im-task-team-retry" onClick={() => void update("retry", resumable.id)}>
      {t("task.progress.action.resume", { step: String(resumable.groupTask?.step) })}
    </button>}
    {!team.finishedAt && <button type="button" className="im-text-button" disabled={!canFinish || busy} data-testid="im-task-team-finish" onClick={() => void update("finish-task-team")}>
      {total > 0 && completed === total ? t("task.progress.action.complete") : t("task.progress.action.end")}</button>}
    {unconfirmedStop && !team.finishedAt && <TaskTeamStopCheck key={unconfirmedStop.id} busy={busy}
      onConfirm={() => void update("acknowledge-task-team-stop", unconfirmedStop.id)} />}
    {error && <p role="alert" className="im-error">{error}</p>}
  </div>;
}
