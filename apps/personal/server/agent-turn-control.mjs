import { isActiveRunStatus } from './run-phase.mjs';

// Owner chat ingress only. Never interpret model output, quoted material or attachments.
// Dispatch outside the model's generation queue so a busy turn can be interrupted.
export function isStopRequest(text) {
  // Natural language is ordinary Agent input. Only explicit tool invocation bypasses the queue.
  return typeof text === 'string' && text.trim() === '/stop';
}

export function requestedTurn(thread, body, contact) {
  if (!thread.memberIds?.includes('self') || thread.purpose || thread.federatedAgentScope ||
      thread.taskTeam?.finishedAt || body.replyTo || body.attachments?.length || body.workspaceFiles?.length || body.artifactHandoff ||
      typeof body.text !== 'string') return;
  const mention = /^@([^\s]+)\s+(.+)$/u.exec(body.text.trim());
  if (!isStopRequest(mention ? mention[2] : body.text)) return;
  const candidates = thread.runs.filter(run => !run.collaboration && !run.sharedGroup &&
    !run.cancelPending && !run.stopUnconfirmed && !run.requiresReconciliation &&
    isActiveRunStatus(run.status) &&
    (!mention || (run.contactId && contact(run.contactId)?.handle === mention[1])));
  // A DSH continuation is part of its parent, not a second addressable turn.
  const waiting = new Set(candidates.filter(run => run.localAgentId === 'dsh').map(run => run.dshWaitingFor).filter(Boolean));
  const turns = candidates.filter(run => !waiting.has(run.id));
  const running = turns.filter(run => run.status !== 'queued');
  const targets = running.length ? running : turns;
  return targets.length === 1 ? targets[0] : undefined;
}
