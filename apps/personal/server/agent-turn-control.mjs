// Owner chat ingress only. Never interpret model output, quoted material or attachments.
// Dispatch outside the model's generation queue so a busy turn can be interrupted.
export function isStopRequest(text) {
  return typeof text === 'string' && /^(?:请(?:你)?\s*)?(?:停一下|先停一下|停下|停止(?:生成|回复|当前任务)?|别再生成了|不用继续了|暂停生成|\/?stop(?: generating)?|please stop(?: generating)?)[。.!！]*$/iu.test(text.trim());
}

export function requestedTurn(thread, body, contact) {
  if (!thread.memberIds?.includes('self') || thread.purpose || thread.federatedAgentScope ||
      thread.taskTeam?.finishedAt || body.replyTo || body.attachments?.length || body.workspaceFiles?.length || body.artifactHandoff ||
      typeof body.text !== 'string') return;
  const mention = /^@([^\s]+)\s+(.+)$/u.exec(body.text.trim());
  if (!isStopRequest(mention ? mention[2] : body.text)) return;
  const candidates = thread.runs.filter(run => !run.collaboration && !run.sharedGroup &&
    !run.cancelPending && !run.stopUnconfirmed && !run.requiresReconciliation &&
    ['running', 'verifying', 'queued', 'needs_input'].includes(run.status) &&
    (!mention || (run.contactId && contact(run.contactId)?.handle === mention[1])));
  const running = candidates.filter(run => run.status !== 'queued');
  const targets = running.length ? running : candidates;
  return targets.length === 1 ? targets[0] : undefined;
}
