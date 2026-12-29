import { t } from './i18n.mjs';
import { APIError, terminal } from './store.mjs';
import { currentTaskTeam, taskPlanRunIds } from './task-identity.mjs';
import { isProcessingRunStatus } from './run-phase.mjs';

const SELF = 'self';

// A queued run that still owns its own input: nothing has been prepared, sent or acknowledged for it.
export function undispatchedRun(store, run) {
  return run.status === 'queued' && run.phase === 'prepare' && run.deliveryState === 'not_sent' && run.actionState === 'not_started'
    && !run.externalTaskId && !store.get('conversation_input', run.id);
}

// No executor in this workspace can take new input while a turn is running: ACP sends one session/prompt per run, Pi needs
// exactly one user message per turn, and an A2A or MCP connection only offers cancel or read-back. Amending the current
// round therefore stays unavailable until an executor can prove otherwise, so the interface never offers it on a guess.
export function amendCapability() {
  return { available: false, reason: t('serverchat.append.amendUnsupported') };
}

function currentRound(team) {
  const runs = team.runs.filter(run => run.groupTask);
  return runs.find(run => isProcessingRunStatus(run.status)) || runs.find(run => run.status === 'needs_input')
    || runs.find(run => run.status === 'queued') || runs.at(-1) || null;
}

// The message that opened the task carries the plan itself; its runs are the plan's own steps, not a supplement.
function planMessage(thread, message) {
  const planRunIds = taskPlanRunIds(thread);
  const own = thread.runs.filter(run => run.messageId === message.id);
  return own.length > 0 && own.every(run => planRunIds.includes(run.id));
}

// A supplement the owner can still take back: their own message, still waiting to be dispatched, and not the plan itself.
function withdrawableSupplement(store, thread, message) {
  if (message.role !== 'user' || message.contactId !== SELF || message.withdrawnAt) return false;
  if ((message.attachments || []).some(attachment => attachment.media)) return false;
  const own = thread.runs.filter(run => run.messageId === message.id);
  if (!own.length) return false;
  if (planMessage(thread, message)) return false;
  return own.every(run => undispatchedRun(store, run));
}

export function withdrawableSupplements(store, thread) {
  return thread.messages.filter(message => withdrawableSupplement(store, thread, message))
    .map(message => ({ messageId: message.id, text: message.text, at: message.createdAt }));
}

// The reconcile entry only accepts a settled run whose result can really be read back; offering anything else leads to a refusal.
function reconcilable(store, run) {
  if (!terminal.includes(run.status)) return false;
  if (!store.unresolved(run) && !run.requiresReconciliation) return false;
  const conversation = store.get('conversation_input', run.id);
  if (conversation && ['cancelled', 'closed_without_reply'].includes(conversation.state)) return false;
  // A conversation that is still open can be read back; anything else needs a remote task to ask.
  if (conversation && !['prepared', 'not_sent'].includes(conversation.state)) return !run.stopUnconfirmed && !run.cancelPending;
  return run.mode === 'connection' && Boolean(run.externalTaskId);
}

// What a supplement typed in this chat would do, read from the task's own records.
export function appendOptions(store, thread) {
  const team = currentTaskTeam(store, thread);
  if (!team) return { target: null, queue: { available: false, reason: t('serverchat.append.noTask') }, amend: amendCapability(),
    stopRedo: { available: false }, original: { available: false }, withdraw: [] };
  const run = currentRound(team);
  const contact = run?.contactId ? store.get('contact', run.contactId) : null;
  const handler = contact?.handle ? { contactId: contact.id, name: contact.name, handle: contact.handle } : null;
  const unknown = team.runs.find(item => reconcilable(store, item));
  const stopping = Boolean(run && (run.cancelPending || run.stopUnconfirmed || run.requiresReconciliation));
  return {
    target: { threadId: team.id, title: team.title, runId: run?.id || null, status: run?.status || null, handler },
    // A supplement only reaches the handler through its mention, so without a reachable handle nobody would answer it.
    queue: handler ? { available: true }
      : { available: false, reason: run ? t('serverchat.append.handlerMissing') : t('serverchat.append.noHandler') },
    amend: amendCapability(),
    stopRedo: stopping ? { available: false, runId: run.id, waiting: 'stop_receipt' }
      : run && (isProcessingRunStatus(run.status) || run.status === 'needs_input') ? { available: true, runId: run.id } : { available: false },
    original: unknown ? { available: true, runId: unknown.id } : { available: false },
    withdraw: withdrawableSupplements(store, team),
  };
}

export function withdrawSupplement(store, thread, messageId, stamp) {
  const message = thread.messages.find(item => item.id === messageId);
  if (!message || message.role !== 'user' || message.contactId !== SELF) throw new APIError(404, 'not_found', t('servererrors.supplementMissing'));
  if (message.withdrawnAt) throw new APIError(409, 'already_withdrawn', t('servererrors.alreadyWithdrawn'));
  const runs = thread.runs.filter(run => run.messageId === message.id);
  if (!runs.length) throw new APIError(409, 'nothing_queued', t('servererrors.nothingQueued'));
  if (planMessage(thread, message)) throw new APIError(409, 'supplement_is_plan', t('servererrors.supplementIsPlan'));
  if ((message.attachments || []).some(attachment => attachment.media)) throw new APIError(409, 'supplement_has_attachment', t('servererrors.supplementHasAttachment'));
  if (!runs.every(run => undispatchedRun(store, run))) throw new APIError(409, 'supplement_dispatched', t('servererrors.supplementDispatched'));
  for (const run of runs) Object.assign(run, { status: 'cancelled', finishedAt: stamp, error: '已取回，未派发' });
  message.withdrawnAt = stamp;
  thread.summary = '已取回一条尚未派发的补充';
  store.event(thread, 'cancelled', thread.summary, { messageId: message.id });
  store.refreshThread(thread);
  thread.updatedAt = stamp;
  store.put('thread', thread);
  return { thread, message: { id: message.id, text: message.text, replyTo: message.replyTo || null,
    attachments: (message.attachments || []).map(({ name, text }) => ({ name, text })) } };
}
