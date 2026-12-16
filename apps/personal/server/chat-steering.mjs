import { isDeepStrictEqual } from 'node:util';
import { agentWorkspaceContext } from './agent-workspaces.mjs';
import { conversational } from './chat-reply.mjs';
import { now } from './store.mjs';

// Keep the ordinary admission, snapshots and FIFO order. Only the first waiting
// owner message may cross into the exact turn named by its sender.
function compatible(store, thread, parent, next) {
  if (!next || next.steerRunId !== parent.id || parent.status !== 'running' ||
      parent.cancelPending || parent.stopUnconfirmed || parent.requiresReconciliation ||
      thread.decisions.some(item => item.state === 'pending')) return false;
  if (![parent, next].every(run => conversational(thread, run) && run.localAgentId === 'codex' &&
      !run.workingProject && !run.managedOnce && !run.projectSnapshot && !run.action &&
      thread.messages.some(m => m.id === run.messageId && m.role === 'user' && m.contactId === 'self' && !m.groupShareId))) return false;
  const message = thread.messages.find(m => m.id === next.messageId);
  if (message.replyTo || message.attachments?.length || !message.text.trim()) return false;
  const fields = ['contactId', 'contactSnapshot', 'executionSnapshot', 'memoryIds', 'resourceLinksSnapshot', 'imPolicy', 'responsePolicy'];
  return fields.every(key => isDeepStrictEqual(parent[key], next[key])) &&
    isDeepStrictEqual(agentWorkspaceContext(store, thread, parent), agentWorkspaceContext(store, thread, next));
}

export function offerSteering(worker, job) {
  if (!job?.steer || job.steering || job.controller.signal.aborted || worker.closed) return;
  const { store } = worker;
  const { threadId, runId } = job;
  const thread = store.require('thread', threadId);
  const parent = thread.runs.find(run => run.id === runId);
  const next = thread.runs.find(run => run.status === 'queued');
  if (!parent || !compatible(store, thread, parent, next)) return;
  try { if (!worker.assertPublishable(threadId, runId)) return; } catch { return; }

  // Transfer custody before writing to stdio. A lost ack must never replay
  // the input as a second turn, even after process death.
  const position = thread.runs.indexOf(next);
  const reserved = store.updateThread(threadId, item => {
    item.runs.splice(position, 1);
    const message = item.messages.find(m => m.id === next.messageId);
    message.steering = { runId, state: 'sending' };
    item.events = item.events.filter(event => event.runId !== next.id);
    store.event(item, 'steering', '正在补充到当前对话', { runId, messageId: message.id });
    item.summary = '正在处理';
  });
  const message = reserved.messages.find(m => m.id === next.messageId);
  job.steering = true;
  const settle = state => {
    job.steering = false;
    store.updateThread(threadId, item => {
      const input = item.messages.find(m => m.id === message.id);
      if (input?.steering?.state !== 'sending') return;
      if (state === 'rejected') {
        delete input.steering;
        delete next.steerRunId;
        item.runs.splice(position, 0, next);
        store.event(item, 'queued', '补充已排队', { runId: next.id });
        return;
      }
      input.steering.state = state;
      if (state === 'accepted') {
        worker.conversations.recordSteering(runId, input);
        const run = item.runs.find(r => r.id === runId);
        if (run.inputReceipt) run.inputReceipt.messageIds.push(input.id);
        input.steering.acceptedAt = now();
      }
    });
    worker.notify({ threadId });
    if (state === 'accepted') offerSteering(worker, job);
    else worker.kick();
  };
  job.steer(message, settle);
  worker.notify({ threadId });
}
