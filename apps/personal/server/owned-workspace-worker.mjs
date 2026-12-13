import { t } from './i18n.mjs';
import { randomBytes } from 'node:crypto';
import { maximumWorkspaceResultBytes } from './owned-workspace-relay.mjs';
import { APIError } from './store.mjs';

function boundedResult(value, directories) {
  const { id, title, agentId, messages, readSequence, readBaseline, sentMessageId } = value.thread;
  const thread = { id, title, agentId, messages: [], ...(directories?.length && { directories }), truncated: value.thread.truncated === true,
    ...(readSequence !== undefined && { readSequence, readBaseline }) };
  // Reserve response space for the optional history cursor and send acknowledgement.
  let remaining = maximumWorkspaceResultBytes - Buffer.byteLength(JSON.stringify({ thread })) - 320;
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    const size = Buffer.byteLength(JSON.stringify(message)) + 1;
    if (remaining < size) {
      thread.truncated = true;
      if (!thread.messages.length) {
        const shorter = { ...message, text: message.text.slice(0, 6000).toWellFormed() };
        if (Buffer.byteLength(JSON.stringify(shorter)) + 1 <= remaining) thread.messages.unshift(shorter);
      }
      break;
    }
    thread.messages.unshift(message);
    remaining -= size;
  }
  if (thread.truncated && thread.messages.length) thread.historyCursor = thread.messages[0].id;
  if (sentMessageId && thread.messages.some(message => message.id === sentMessageId)) thread.sentMessageId = sentMessageId;
  return { thread };
}

const gateRequestMs = 1_250;
const maximumDurableSendGrantMs = 4000;

function liveDurableSendGrant(validForMs, startedAt, wallStart) {
  if (!Number.isSafeInteger(validForMs) || validForMs < 1 || validForMs > maximumDurableSendGrantMs) return false;
  const elapsed = performance.now() - startedAt;
  const wallElapsed = Date.now() - wallStart;
  // A sleeping Mac can resume with the response still buffered on a clock that did not advance during sleep.
  return elapsed >= 0 && elapsed < validForMs && wallElapsed >= 0 && wallElapsed < validForMs;
}

async function serviceDurableSends({ pending, directories, scope, current, isStopped, send, authorize, refreshAgents, beginMutation, chats }) {
  if (!pending && !chats.hasDeferredSends()) return;
  if (refreshAgents) await refreshAgents();
  if (isStopped()) return;
  authorize(current);
  const done = beginMutation();
  try { chats.resumeDeferredSends(); }
  finally { done(); }
  if (!pending) return;

  const claimSignal = AbortSignal.timeout(gateRequestMs);
  const startedAt = performance.now(), wallStart = Date.now();
  const { request, validForMs } = await send({ action: 'owned-workspace-send-claim', ...scope, ...(directories && { directories: true }) }, claimSignal);
  if (!request || isStopped()) return;
  authorize(current);
  const grantCurrent = () => !isStopped() && current() && !claimSignal.aborted && liveDurableSendGrant(validForMs, startedAt, wallStart);
  const { clientId, agentId, threadId } = request;
  let result;
  const finishMutation = beginMutation();
  try {
    if (!grantCurrent()) return;
    result = chats.receiveDurableSend(request, () => {
      if (!grantCurrent()) throw new APIError(503, 'owned_workspace_send_grant_expired', t('servererrors.owned_workspace_send_grant_expired'));
    });
  } catch (error) {
    if (![400, 403, 404].includes(error?.status) && error?.code !== 'idempotency_conflict') throw error;
    result = { unavailable: true };
  } finally { finishMutation(); }
  if (!isStopped() && current()) {
    await send({ action: 'owned-workspace-send-finish', ...scope, clientId, agentId, threadId, result });
  }
}

export function createOwnedWorkspaceWorker({ captureSession, send, source, nextEpoch, authorize, refreshAgents, beginMutation, chats, agentInfo,
  approvalPreview, roomApprovals }) {
  let stopped = false;
  let timer;
  let task;
  let active;
  const tick = () => {
    if (stopped || task) return;
    task = (async () => {
      const session = captureSession();
      if (!session) return;
      if (active?.sessionId !== session.id) {
        active = { sessionId: session.id, preview: Boolean(approvalPreview), approvals: Boolean(roomApprovals),
          scope: { sourceId: source().sourceId, epoch: nextEpoch(), claim: randomBytes(32).toString('base64url') } };
      }
      const { scope } = active;
      const current = session.current;
      const serviceSends = (response, refreshed = false) => chats?.receiveDurableSend && serviceDurableSends({
        pending: response.durableSendPending === true, directories: response.directoryDelivery === true, scope, current, isStopped: () => stopped,
        send, authorize, refreshAgents: refreshed ? undefined : refreshAgents, beginMutation, chats,
      });
      const claim = async () => {
        const input = { action: 'owned-workspace-claim', ...scope };
        if (active.approvals) {
          try { return await send({ ...input, approvalPreview: true, approvalDecisions: true }); }
          catch (error) {
            if (error?.status !== 400 || error.code !== 'invalid_input' || !current() || stopped) throw error;
            active.approvals = false;
          }
        }
        if (!active.preview) return send(input);
        try { return await send({ ...input, approvalPreview: true }); }
        catch (error) {
          if (error?.status !== 400 || error.code !== 'invalid_input' || !current() || stopped) throw error;
          active.preview = false;
          return send(input);
        }
      };
      const initial = await claim();
      if (stopped || !current()) return;
      if (!initial.request) return serviceSends(initial);
      await refreshAgents();
      const claimed = await claim();
      const { request } = claimed;
      if (stopped) return;
      if (request?.id !== initial.request.id) return serviceSends(claimed, true);
      authorize(current);
      const preview = request.operation === 'approval-preview';
      const detail = request.operation === 'approval-detail';
      const answering = request.operation === 'approval-answer';
      let result;
      try {
        if (request.operation === 'agent-info') result = { agentId: request.agentId, agentInfo: agentInfo(request.agentId) };
        else if (request.operation === 'directory-list') result = chats.directoryCatalog(request.agentId);
        else if (preview) result = active.preview ? approvalPreview(active.approvals) : { unavailable: true };
        else if (detail) result = active.approvals ? roomApprovals.detail(request) : { unavailable: true };
        else if (answering) {
          const unavailable = { approvalReceipt: { state: 'unavailable' } };
          result = active.approvals ? roomApprovals.replay(request) : { unavailable: true };
          if (!result) {
            const input = { action: 'owned-workspace-authorize-answer', ...scope, requestId: request.id };
            let deadline = 0;
            // A lost reply can replay the same claim only while the original authorization is still live.
            for (let attempt = 0; attempt < 2 && !stopped && current(); attempt++) {
              const started = performance.now();
              try {
                const granted = await send(input, AbortSignal.timeout(gateRequestMs));
                if (granted.authorized === true && Number.isSafeInteger(granted.validForMs) && granted.validForMs > 0 && granted.validForMs <= 4000) {
                  deadline = started + granted.validForMs;
                }
                break;
              } catch (error) {
                if (error?.status && error.status !== 503) break;
              }
            }
            authorize(current);
            if (stopped || performance.now() >= deadline) result = unavailable;
            else {
              const done = beginMutation();
              try { result = roomApprovals.answer(request); }
              finally { done(); }
            }
          }
        } else {
          const done = beginMutation();
          try {
            const value = chats.run(request);
            const choices = ['read', 'open'].includes(request.operation) ? chats.directoryChoices?.(value.thread.id) : undefined;
            result = boundedResult(value, choices);
          }
          finally { done(); }
        }
      } catch {
        result = answering ? { approvalReceipt: { state: 'unavailable' } } : { unavailable: true };
      }
      if (!stopped && current()) await send({ action: 'owned-workspace-finish', ...scope, requestId: request.id, result });
      if (!stopped && current()) await serviceSends(claimed, true);
    })().catch(() => {}).finally(() => { task = null; });
  };

  return {
    start() {
      if (timer || stopped) return;
      tick();
      timer = setInterval(tick, 1500);
      timer.unref();
    },
    async stop() {
      stopped = true;
      clearInterval(timer);
      await task;
      if (active) {
        const { sourceId, epoch } = active.scope;
        const withdrawal = { action: 'owned-workspace-withdraw', sourceId, epoch };
        try { await send({ ...withdrawal, offline: true }); }
        catch (error) {
          if (error?.status === 400 && error.code === 'invalid_input') await send(withdrawal).catch(() => {});
        }
      }
    },
  };
}
