import { directoryContactName } from './desktop-directory.mjs';
import { runFailure } from './execution-failure.mjs';
import { scoutAgent, dialogAgent } from './account-im.mjs';
import { t } from './i18n.mjs';
import { APIError, connectionIdentity, digest } from './store.mjs';
import { assistantReadPosition } from './unread.mjs';
import { isProcessingRunStatus } from './run-phase.mjs';

const deferredSendKind = 'owned_workspace_deferred_send';
const durableReceiptKind = 'owned_workspace_send_receipt';
const terminalRunFailures = new Set(['failed', 'blocked', 'cancelled']);
const temporaryExecutionErrors = new Set(['agent_unavailable', 'unknown_execution', 'local_agent_stop_unconfirmed']);

// Use the same safe label for membership and the generated author prefix.
export function workspaceMember(store, id, snapshot) {
  const current = store.get('contact', id);
  const contact = snapshot || current;
  if (!contact || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) return;
  const name = directoryContactName(store, current?.binding ? current : contact, snapshot?.name || current?.name);
  if (!name) return;
  return { id, name, kind: (contact.kind ?? current?.kind) === 'agent' ? 'agent' : 'human' };
}

export function audienceVersion(thread) {
  return digest(JSON.stringify([thread.version, thread.memberIds, thread.members]));
}

// Desktop and iPhone encode a reply as a leading Markdown quote, a blank
// line and the new text. Keep the original text in history and receipts.
export function groupReplyBody(text) {
  if (!text.startsWith('> ')) return;
  const separator = text.indexOf('\n\n');
  if (separator < 0 || !text.slice(0, separator).split('\n').every(line => line.startsWith('> '))) return;
  return text.slice(separator + 2).trim();
}

function privateDialog(store, thread) {
  if (!thread.memberIds?.includes('self') || thread.messages?.some(m => m.groupShareId || m.contactSnapshot?.externalGuest) ||
      thread.runs?.some(run => run.sharedGroup || run.participantSnapshot?.some(member => member.externalGuest)) ||
      store.list('play_room').some(room => room.threadId === thread.id)) return false;
  return !thread.members?.some(member => store.get('contact', member.contactId)?.externalGuest);
}

export function projectWorkspaceAgentThread(store, thread, agentId, { includeReadPosition = true } = {}) {
  const { id, title, summary, updatedAt, status } = thread;
  const result = { id, agentId, title, summary, updatedAt, status };
  if (!includeReadPosition) return result;
  const { readSequence, readBaseline } = assistantReadPosition(store, thread);
  return { ...result, readSequence, readBaseline };
}

export function createWorkspaceAgentChats({ store, messenger, selectedAgents, accountIM = () => false, failureDetails = false, appendMessage, executionProjects, onThreadChanged, missing, durableSendScope }) {
  function availableAgent(id) {
    if (accountIM() && id === scoutAgent) {
      const guide = store.get('setting', 'workspace-guide');
      const contact = guide && store.get('contact', guide.contactId);
      return contact?.systemRole === 'guide' ? contact : null;
    }
    if (accountIM() && id === dialogAgent) return { id, kind: 'agent', name: 'Pile In', availability: 'ready' };
    const contact = selectedAgents.has(id) && store.get('contact', id);
    return contact?.kind === 'agent' && contact.added !== false && !contact.systemRole && !contact.externalGuest && !contact.groupLegacy
      ? contact : null;
  }

  function requireAgent(id) {
    const contact = availableAgent(id);
    if (!contact) throw missing();
    return contact;
  }

  function threadAgent(thread) {
    if (accountIM() && thread && !thread.purpose && !thread.sharedAgent && !thread.federatedAgentScope &&
        !thread.friendAgentGrant && !thread.taskTeam && ['direct', 'group'].includes(thread.kind)) {
      const guide = store.get('setting', 'workspace-guide');
      const members = thread.memberIds?.filter(id => id !== 'self') ?? [];
      if (thread.id === guide?.threadId && members.length === 1 && members[0] === guide.contactId && availableAgent(scoutAgent)) return scoutAgent;
      if (members.length && privateDialog(store, thread) && members.every(id => {
        const person = store.get('contact', id);
        return person && !person.systemRole && !person.externalGuest && !person.groupLegacy &&
          (person.kind === 'human' || availableAgent(id));
      }) && (thread.kind === 'group' || members.length > 1 || store.get('contact', members[0]).kind === 'human')) return dialogAgent;
    }
    if (thread?.kind !== 'direct' || thread.purpose || thread.memberIds?.length !== 2 || !thread.memberIds.includes('self')) return null;
    const agentId = thread.memberIds.find(member => member !== 'self');
    return availableAgent(agentId) ? agentId : null;
  }

  function requireThread(id) {
    const thread = store.get('thread', id);
    if (!threadAgent(thread)) throw missing();
    return thread;
  }

  function executionKey(scope, binding) {
    return digest(JSON.stringify([scope.ownerCode, scope.sourceId, binding]));
  }

  function needsExecutionCheck(run) {
    return run.status === 'unknown' || run.stopUnconfirmed || run.cancelPending || run.requiresReconciliation ||
      terminalRunFailures.has(run.status) && ['sending', 'unknown'].includes(run.deliveryState);
  }

  function retryableRun(thread, message, run, contact) {
    if (!run || !contact || run.contactId !== contact.id || !['failed', 'blocked'].includes(run.status) || needsExecutionCheck(run) ||
        run.externalTaskId || run.deliveryState !== 'not_sent' || thread.messages.some(message => message.role === 'assistant' && message.runId === run.id)) return false;
    const conversation = store.get('conversation_input', run.id);
    if (conversation && !['prepared', 'not_sent'].includes(conversation.state)) return false;
    const scope = durableSendScope?.();
    return Boolean(scope && message.ownedWorkspaceExecutionKey === executionKey(scope, bindingFingerprint(contact, run.workingProject?.remoteKey)));
  }

  function executionStatus(thread, message, contact) {
    if (!message.ownedWorkspaceExecution) return {};
    if (message.ownedWorkspaceExecution === 'failed') return { executionState: 'failed' };
    const run = thread.runs.findLast(run => run.messageId === message.id);
    if (!run) return { executionState: contact?.availability === 'login_required' ? 'waiting-login' : 'waiting-agent' };
    if (needsExecutionCheck(run)) return { executionState: 'needs-check' };
    if (terminalRunFailures.has(run.status)) return { executionState: 'failed',
      ...(failureDetails && runFailure(run) && { failureCode: runFailure(run) }),
      ...(contact?.availability === 'ready' && retryableRun(thread, message, run, contact) && { replyRetryRunId: run.id }) };
    if (isProcessingRunStatus(run.status)) return { executionState: 'running' };
    return run.status === 'completed' ? {} : { executionState: 'waiting-agent' };
  }

  function threadDetail(thread, beforeMessageId, includeOutgoingReceipts = false, fullHistory = false, includeGroupAuthors = false) {
    const messages = (thread.messages || []).filter(message => ['user', 'assistant'].includes(message.role) && typeof message.text === 'string');
    const end = beforeMessageId === undefined ? messages.length : messages.findIndex(message => message.id === beforeMessageId);
    if (end < 0) throw missing();
    const start = fullHistory ? 0 : Math.max(0, end - 100);
    const agentId = threadAgent(thread);
    const visible = messages.slice(start, end);
    const contact = agentId === dialogAgent ? undefined :
      visible.some(message => message.ownedWorkspaceExecution) ? messenger.publicContact(requireAgent(agentId)) : undefined;
    const scope = includeOutgoingReceipts && (contact || agentId === dialogAgent) ? durableSendScope?.() : undefined;
    const page = visible.map(message => {
      const { id, role, text, createdAt } = message;
      const receipt = scope && (message.ownedWorkspaceExecution || agentId === dialogAgent) && store.get(durableReceiptKind, id);
      const outgoingClientId = receipt?.ownerCode === scope?.ownerCode && receipt?.sourceId === scope?.sourceId ? receipt?.clientId : undefined;
      const author = agentId === dialogAgent && role === 'assistant' && message.contactId &&
        workspaceMember(store, message.contactId, message.contactSnapshot);
      const display = author ? author.name + ' · ' + text : text;
      return { id, role, text: display, createdAt,
        ...(includeGroupAuthors && author && author.id !== 'self' && thread.kind === 'group' && !thread.agentDirect && { groupAuthor: author }),
        ...executionStatus(thread, message, contact), ...(outgoingClientId && { outgoingClientId }) };
    });
    // Read metadata belongs to the newest page, where the current reply can be visible.
    const summary = projectWorkspaceAgentThread(store, thread, agentId, { includeReadPosition: beforeMessageId === undefined });
    return { thread: { ...summary, ...(start > 0 && { truncated: true, historyCursor: page[0].id }), messages: page } };
  }

  function open(agentId, clientId) {
    if ([dialogAgent, scoutAgent].includes(agentId)) throw missing();
    requireAgent(agentId);
    const command = { kind: 'direct', memberIds: [agentId], clientId };
    const result = store.idempotent('chats:create', clientId, command, () => messenger.createChat(command));
    onThreadChanged(result.id, false);
    return threadDetail(requireThread(result.id));
  }

  function send(threadId, command) {
    requireThread(threadId);
    const attached = Boolean(command.attachments?.length);
    const ownerMessageId = thread => thread.messages.findLast(message => message.role === 'user' && message.contactId === 'self')?.id;
    // Previous relay releases serialized text-only sends with the client ID first.
    const previousInput = attached ? undefined : { clientId: command.clientId, text: command.text };
    const receipt = store.idempotent('threads:' + threadId + ':messages', command.clientId, command, () => {
      const accepted = appendMessage(requireThread(threadId), command);
      return { ownedMessageId: ownerMessageId(accepted) };
    }, previousInput);
    onThreadChanged(threadId, true);
    const detail = threadDetail(requireThread(threadId));
    const ownedMessageId = receipt.ownedMessageId ?? ownerMessageId(receipt);
    return { ...detail, thread: { ...detail.thread, ...(ownedMessageId && { sentMessageId: ownedMessageId }) },
      ...(attached && { ownedMessageId }) };
  }

  function bindingFingerprint(contact, directoryKey) {
    const connection = contact.binding?.type === 'connection' && store.get('connection', contact.binding.connectionId);
    return digest(JSON.stringify([contact.binding, contact.chatBackend, connection && connectionIdentity(connection), ...(directoryKey ? [directoryKey] : [])]));
  }

  function durableThreadAgent(thread) {
    if (thread?.sharedAgent || thread?.federatedAgentScope || thread?.friendAgentGrant || thread?.taskTeam) return null;
    return threadAgent(thread);
  }

  function receiveDurableSend({ agentId, threadId, clientId, text, directoryKey, audience, scoutHistory }, assertGrantCurrent) {
    if (directoryKey !== undefined && (!executionProjects || typeof directoryKey !== 'string' || !/^[a-f0-9]{64}$/.test(directoryKey))) throw missing();
    const directory = directoryKey ? { directoryKey } : {};
    const scope = durableSendScope?.();
    if (!scope) throw missing();
    let inserted = false;
    const receipt = store.transaction(() => {
      // BEGIN may wait for the write lock. Recheck inside the transaction and before COMMIT.
      assertGrantCurrent();
      const saved = store.idempotent(`owned-workspace:${scope.sourceId}:${threadId}:messages`, clientId,
        { agentId, text, ...scope, ...directory }, () => {
          const thread = requireThread(threadId);
          if (durableThreadAgent(thread) !== agentId) throw missing();
          if (agentId === dialogAgent) {
            if (directoryKey || audience !== audienceVersion(thread) || !privateDialog(store, thread)) throw missing();
            const replyBody = thread.kind === 'group' ? groupReplyBody(text) : undefined;
            const accepted = appendMessage(thread, { text }, { accountGroupReply: replyBody });
            const messageId = accepted.messages.findLast(m => m.contactId === 'self' && m.role === 'user')?.id;
            if (!messageId) throw missing();
            store.put(durableReceiptKind, { id: messageId, threadId, clientId, ...scope });
            inserted = true;
            return { messageId };
          }
          if (directoryKey) executionProjects.remoteSelection(thread, directoryKey);
          const binding = bindingFingerprint(requireAgent(agentId), directoryKey);
          const accepted = appendMessage(thread, { text }, { deferredExecutionKey: executionKey(scope, binding) });
          const messageId = accepted.messages.at(-1).id;
          store.put(deferredSendKind, { id: messageId, threadId, agentId, binding, ...scope, ...directory,
            ...(agentId === scoutAgent && Array.isArray(scoutHistory) && { scoutHistory }) });
          store.put(durableReceiptKind, { id: messageId, threadId, clientId, ...scope });
          inserted = true;
          return { messageId };
        });
      assertGrantCurrent();
      return saved;
    });
    if (inserted) onThreadChanged(threadId, agentId === dialogAgent);
    return receipt;
  }

  function deferredSends() {
    const scope = durableSendScope?.();
    return scope ? store.list(deferredSendKind).filter(send => send.ownerCode === scope.ownerCode && send.sourceId === scope.sourceId) : [];
  }

  function failDeferredSend(send) {
    store.updateThread(send.threadId, thread => {
      thread.messages.find(message => message.id === send.id).ownedWorkspaceExecution = 'failed';
    });
    store.delete(deferredSendKind, send.id);
    return false;
  }

  function resumeDeferredSend(send) {
    const thread = store.get('thread', send.threadId);
    const message = thread?.messages.find(message => message.id === send.id && message.ownedWorkspaceExecution === 'pending');
    if (!message || thread.runs.some(run => run.messageId === send.id)) {
      store.delete(deferredSendKind, send.id);
      return;
    }
    const contact = availableAgent(send.agentId);
    if (!contact || durableThreadAgent(thread) !== send.agentId || bindingFingerprint(contact, send.directoryKey) !== send.binding) {
      return failDeferredSend(send);
    }
    if (messenger.publicContact(contact).availability !== 'ready' || thread.runs.some(run => store.unresolved(run) || run.requiresReconciliation)) return;
    try {
      // Recheck after offline delivery or a login wait. Never fall back to a different folder.
      if (send.directoryKey && !executionProjects) return failDeferredSend(send);
      const workingProject = send.directoryKey && executionProjects.remoteSelection(thread, send.directoryKey);
      appendMessage(thread, { text: message.text }, { resumeMessageId: send.id, scoutHistory: send.scoutHistory, ...(workingProject && { workingProject }) });
    } catch (error) {
      if (temporaryExecutionErrors.has(error?.code)) return;
      if (![400, 403, 404, 409].includes(error?.status)) throw error;
      return failDeferredSend(send);
    }
    store.delete(deferredSendKind, send.id);
    return true;
  }

  function resumeDeferredSends() {
    const visited = new Set();
    for (const send of deferredSends().reverse()) {
      if (visited.has(send.threadId)) continue;
      visited.add(send.threadId);
      const dispatched = store.transaction(() => resumeDeferredSend(send));
      if (dispatched !== undefined) onThreadChanged(send.threadId, dispatched);
    }
  }

  function retryDeliveredSend(thread, { agentId, messageId, runId, clientId }) {
    const scope = durableSendScope?.();
    const message = thread.messages.find(message => message.id === messageId && message.role === 'user' && message.contactId === 'self');
    if (!scope || durableThreadAgent(thread) !== agentId || !message?.ownedWorkspaceExecutionKey) throw missing();
    let dispatched = false;
    store.idempotent(`owned-workspace:${scope.sourceId}:${thread.id}:reply-retry`, clientId, { agentId, messageId, runId, ...scope }, () => {
      const contact = messenger.publicContact(requireAgent(agentId));
      const run = thread.runs.findLast(run => run.messageId === messageId);
      if (run?.id !== runId || contact.availability !== 'ready' || !retryableRun(thread, message, run, contact)) {
        throw new APIError(409, 'owned_workspace_retry_unavailable', t('servererrors.ownedWorkspaceRetryUnavailable'));
      }
      if (run.mode === 'codex') store.assertExecutorReady(run.localAgentId);
      const retry = messenger.retryMessageRun(thread, run);
      store.put('thread', thread);
      dispatched = true;
      return { runId: retry.id };
    });
    if (dispatched) onThreadChanged(thread.id, true);
    return threadDetail(requireThread(thread.id), undefined, true);
  }

  function directoryCatalog(agentId) {
    requireAgent(agentId);
    if (!executionProjects?.enabled || !durableSendScope?.()) throw missing();
    const directories = executionProjects.sharedDirectories().map(({ name, tag }) => ({ name, tag }));
    const eligible = directories.length ? store.list('contact').flatMap(({ id }) => {
      if (!availableAgent(id)) return [];
      try { executionProjects.contact(id); return [id]; } catch { return []; }
    }) : [];
    return { directories, eligible };
  }

  function directoryChoices(threadId) {
    const thread = requireThread(threadId);
    if (!executionProjects || !durableThreadAgent(thread)) return [];
    return executionProjects.remoteChoices(thread).map(({ name, key, tag }) => ({ name, key, tag }));
  }

  function run(request) {
    if (request.operation === 'open') return open(request.agentId, request.clientId);
    if (request.agentId === dialogAgent || (request.agentId === scoutAgent && request.operation !== 'retry-delivered')) throw missing();
    const thread = requireThread(request.threadId);
    if (threadAgent(thread) !== request.agentId) throw missing();
    if (request.operation === 'read') return threadDetail(thread, undefined, true);
    if (request.operation === 'history') return threadDetail(thread, request.beforeMessageId, true);
    if (request.operation === 'send') return send(thread.id, { text: request.text, clientId: request.clientId });
    if (request.operation === 'retry-delivered') return retryDeliveredSend(thread, request);
    throw missing();
  }

  return { availableAgent, requireAgent, threadAgent, requireThread, threadDetail, open, send, run, directoryChoices, directoryCatalog,
    receiveDurableSend, resumeDeferredSends, hasDeferredSends: () => deferredSends().length > 0 };
}
