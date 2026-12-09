import { APIError } from './store.mjs';

const SELF = 'self';
const ACTIVE = ['running', 'verifying'];

// A queued run that still owns its own input: nothing has been prepared, sent or acknowledged for it.
export function undispatchedRun(store, run) {
  return run.status === 'queued' && run.phase === 'prepare' && run.deliveryState === 'not_sent' && run.actionState === 'not_started'
    && !run.externalTaskId && !store.get('conversation_input', run.id);
}

// No executor in this workspace can take new input while a turn is running: ACP sends one session/prompt per run, Pi needs
// exactly one user message per turn, and an A2A or MCP connection only offers cancel or read-back. Amending the current
// round therefore stays unavailable until an executor can prove otherwise, so the interface never offers it on a guess.
export function amendCapability() {
  return { available: false, reason: '当前执行器不支持在运行中追加输入' };
}

function openTeam(store, thread) {
  if (thread.taskTeam && !thread.taskTeam.finishedAt && thread.memberIds?.includes(SELF)) return thread;
  const decision = thread.decisions.find(item => item.taskTeamDraft && item.state === 'decided' && item.result?.threadId);
  const team = decision ? store.get('thread', decision.result.threadId) : null;
  return team?.taskTeam && !team.taskTeam.finishedAt && team.memberIds?.includes(SELF) ? team : null;
}

function currentRound(team) {
  const runs = team.runs.filter(run => run.groupTask);
  return runs.find(run => ACTIVE.includes(run.status)) || runs.find(run => run.status === 'needs_input')
    || runs.find(run => run.status === 'queued') || runs.at(-1) || null;
}

export function withdrawableSupplements(store, thread) {
  return thread.messages.filter(message => message.role === 'user' && message.contactId === SELF && !message.withdrawnAt
    && !(message.attachments || []).some(attachment => attachment.media)
    && thread.runs.some(run => run.messageId === message.id)
    && thread.runs.filter(run => run.messageId === message.id).every(run => undispatchedRun(store, run)))
    .map(message => ({ messageId: message.id, text: message.text, at: message.createdAt }));
}

// What a supplement typed in this chat would do, read from the task's own records.
export function appendOptions(store, thread) {
  const team = openTeam(store, thread);
  if (!team) return { target: null, queue: { available: false }, amend: amendCapability(), stopRedo: { available: false }, original: { available: false }, withdraw: [] };
  const run = currentRound(team);
  const contact = run?.contactId ? store.get('contact', run.contactId) : null;
  const unknown = team.runs.find(item => item.status === 'unknown' || item.requiresReconciliation || item.stopUnconfirmed);
  const stopping = Boolean(run && (run.cancelPending || run.stopUnconfirmed || run.requiresReconciliation));
  return {
    target: { threadId: team.id, title: team.title, runId: run?.id || null, status: run?.status || null,
      handler: contact ? { contactId: contact.id, name: contact.name, handle: contact.handle } : null },
    queue: { available: true },
    amend: amendCapability(),
    stopRedo: stopping ? { available: false, runId: run.id, waiting: 'stop_receipt' }
      : run && [...ACTIVE, 'needs_input'].includes(run.status) ? { available: true, runId: run.id } : { available: false },
    original: unknown ? { available: true, runId: unknown.id } : { available: false },
    withdraw: withdrawableSupplements(store, team),
  };
}

export function withdrawSupplement(store, thread, messageId, stamp) {
  const message = thread.messages.find(item => item.id === messageId);
  if (!message || message.role !== 'user' || message.contactId !== SELF) throw new APIError(404, 'not_found', '找不到这条补充');
  if (message.withdrawnAt) throw new APIError(409, 'already_withdrawn', '这条补充已经取回');
  const runs = thread.runs.filter(run => run.messageId === message.id);
  if (!runs.length) throw new APIError(409, 'nothing_queued', '这条消息没有排队中的补充');
  if (!runs.every(run => undispatchedRun(store, run))) throw new APIError(409, 'supplement_dispatched', '这条补充已经派发，无法取回');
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
