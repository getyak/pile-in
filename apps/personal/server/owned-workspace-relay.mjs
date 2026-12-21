import { publicFailure } from './execution-failure.mjs';
import { accountSource, scoutAgent, scoutThread, dialogAgent } from './account-im.mjs';
import { t } from './i18n.mjs';
import { publicAgentInfo } from './agent-info.mjs';
import { randomUUID } from 'node:crypto';
import { APIError, digest } from './store.mjs';
import { approvalChoices, approvalLabel, minimumRoomMembers, maximumRoomMembers, reviewFingerprint, ownedApprovalCategories, reviewableOwnedApproval } from './owned-workspace-approval.mjs';
import { OwnedWorkspaceSendQueue } from './owned-workspace-send-queue.mjs';

const identifier = /^[A-Za-z0-9_-]{1,128}$/;
const receipt = /^[A-Za-z0-9_-]{22,80}$/;
const claimToken = /^[A-Za-z0-9_-]{43}$/;
const heartbeatLifetime = 30_000;
const requestLifetime = 120_000;
const excerptReadLifetime = 25_000;
const maximumExcerptLength = 2_000;
const claimLifetime = 20_000;
const authorizationLifetime = 4_000;
const approvalAnswerWindow = 15_000;
// An empty agent ID marks a source-scoped request and cannot collide with an Agent ID.
const previewAgent = '';
const maximumQueuedPreviews = 20;
const maximumQueuedChatCommands = 24;
const maximumQueuedApprovalDecisions = 4;
export const maximumOwnedApprovalPreviews = 24;
const executionStates = new Set(['waiting-login', 'waiting-agent', 'running', 'needs-check', 'failed']);
export const maximumWorkspaceResultBytes = 60_000;
const invalid = () => new APIError(400, 'owned_workspace_invalid', t('servererrors.ownedWorkspaceInvalid'));
const unavailable = () => new APIError(404, 'owned_workspace_unavailable', t('servererrors.ownedWorkspaceUnavailable'));
const conflicted = () => new APIError(409, 'owned_workspace_changed', t('servererrors.ownedWorkspaceChanged'));
const offline = () => new APIError(503, 'owned_workspace_offline', t('servererrors.ownedWorkspaceOffline'));

export const ownedWorkspaceRelayActions = {
  'owned-history-read': ['actorCode', 'sourceId', 'agentId', 'threadId', 'beforeMessageId', 'afterHash'],
  'owned-history-append': ['actorCode', 'sourceId', 'agentId', 'threadId', 'generation', 'previousHash', 'messages', 'complete'],
  'owned-workspace-submit': ['actorCode', 'sourceId', 'agentId', 'threadId', 'operation', 'clientId', 'text',
    'decisionId', 'reviewRequestId', 'version', 'choice', 'beforeMessageId', 'messageId', 'runId'],
  'owned-workspace-result': ['actorCode', 'sourceId', 'requestId', 'clientId', 'agentId', 'threadId'],
  'owned-workspace-claim': ['actorCode', 'sourceId', 'epoch', 'claim', 'approvalPreview', 'approvalDecisions'],
  'owned-workspace-authorize-answer': ['actorCode', 'sourceId', 'epoch', 'requestId', 'claim'],
  'owned-workspace-finish': ['actorCode', 'sourceId', 'epoch', 'requestId', 'claim', 'result'],
  'owned-workspace-withdraw': ['actorCode', 'sourceId', 'epoch', 'offline'],
  'owned-workspace-send-enqueue': ['actorCode', 'sourceId', 'clientId', 'agentId', 'threadId', 'text', 'directoryKey'],
  'owned-workspace-send-status': ['actorCode', 'sourceId', 'clientId', 'agentId', 'threadId'],
  'owned-workspace-send-cancel': ['actorCode', 'sourceId', 'clientId', 'agentId', 'threadId'],
  'owned-workspace-send-claim': ['actorCode', 'sourceId', 'epoch', 'claim', 'directories'],
  'owned-workspace-send-finish': ['actorCode', 'sourceId', 'epoch', 'claim', 'clientId', 'agentId', 'threadId', 'result'],
};

const publisherActions = new Set(['owned-history-append', 'owned-workspace-claim', 'owned-workspace-authorize-answer', 'owned-workspace-finish',
  'owned-workspace-withdraw', 'owned-workspace-send-claim', 'owned-workspace-send-finish']);

function validate(value, pattern) {
  if (typeof value !== 'string' || !pattern.test(value)) throw invalid();
  return value;
}

function sendTarget(input) {
  return {
    clientId: validate(input.clientId, receipt), agentId: validate(input.agentId, identifier),
    threadId: validate(input.threadId, identifier),
  };
}

function looksUpSend(input) {
  return input.clientId !== undefined || input.agentId !== undefined || input.threadId !== undefined;
}

function command(input) {
  const clientId = validate(input.clientId, receipt);
  if (input.operation === 'retry-delivered') {
    if ([input.text, input.beforeMessageId, input.decisionId, input.reviewRequestId, input.version, input.choice]
      .some(value => value !== undefined)) throw invalid();
    return { operation: input.operation, clientId, agentId: validate(input.agentId, identifier),
      threadId: validate(input.threadId, identifier), messageId: validate(input.messageId, identifier),
      runId: validate(input.runId, identifier) };
  }
  if (input.messageId !== undefined || input.runId !== undefined) throw invalid();
  if (input.operation === 'history') {
    if ([input.text, input.decisionId, input.reviewRequestId, input.version, input.choice].some(value => value !== undefined)) throw invalid();
    return { operation: 'history', clientId, agentId: validate(input.agentId, identifier), threadId: validate(input.threadId, identifier),
      beforeMessageId: validate(input.beforeMessageId, identifier) };
  }
  if (input.beforeMessageId !== undefined) throw invalid();
  if (input.operation === 'approval-detail' && [input.text, input.reviewRequestId, input.version, input.choice].every(value => value === undefined)) {
    return { operation: input.operation, clientId, agentId: validate(input.agentId, identifier),
      threadId: validate(input.threadId, identifier), decisionId: validate(input.decisionId, identifier) };
  }
  if (input.operation === 'approval-answer' && [input.agentId, input.threadId, input.text, input.decisionId].every(value => value === undefined)
      && Number.isSafeInteger(input.version) && input.version >= 1 && input.version < Number.MAX_SAFE_INTEGER && approvalChoices.has(input.choice)) {
    return { operation: input.operation, clientId, reviewRequestId: validate(input.reviewRequestId, identifier), version: input.version, choice: input.choice };
  }
  if ([input.decisionId, input.reviewRequestId, input.version, input.choice].some(value => value !== undefined)) throw invalid();
  if (input.operation === 'approval-preview' && input.agentId === undefined && input.threadId === undefined && input.text === undefined) {
    return { operation: 'approval-preview', clientId };
  }
  const agentId = validate(input.agentId, identifier);
  if (['open', 'agent-info', 'directory-list'].includes(input.operation) && input.threadId === undefined && input.text === undefined) {
    return { operation: input.operation, agentId, clientId };
  }
  const threadId = validate(input.threadId, identifier);
  if (input.operation === 'read' && input.text === undefined) return { operation: 'read', agentId, threadId, clientId };
  if (input.operation === 'send' && typeof input.text === 'string' && input.text.length <= 30_000 && input.text.trim()) {
    return { operation: 'send', agentId, threadId, clientId, text: input.text.trim() };
  }
  throw invalid();
}

function projectedApprovals(value, agents) {
  if (!Array.isArray(value.approvals) || value.approvals.length > maximumOwnedApprovalPreviews) throw invalid();
  const ids = new Set();
  const approvals = value.approvals.map(row => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw invalid();
    const { id, agentId, threadId, category, originalAppOnly, createdAt } = row;
    for (const field of [id, agentId, threadId]) validate(field, identifier);
    if (ids.has(id) || !agents.has(agentId) || !ownedApprovalCategories.has(category) || typeof originalAppOnly !== 'boolean') throw invalid();
    if (createdAt !== undefined && (typeof createdAt !== 'string' || createdAt.length !== 24 ||
        !Number.isFinite(Date.parse(createdAt)) || new Date(createdAt).toISOString() !== createdAt)) throw invalid();
    ids.add(id);
    const canReview = reviewableOwnedApproval(row);
    return { id, agentId, threadId, category, originalAppOnly, ...(createdAt && { createdAt }), ...(canReview && { canReview }) };
  });
  return { approvals };
}

function isWritingApproval(operation) {
  return operation === 'approval-detail' || operation === 'approval-answer';
}

function projectedApprovalDetail(value, request, agents) {
  const detail = value.approvalDetail, command = JSON.parse(request.approval_scope);
  if (!detail || detail.id !== command.decisionId || detail.agentId !== request.agent_id || detail.threadId !== request.thread_id
      || detail.kind !== 'create-local-group' || !Number.isSafeInteger(detail.version) || detail.version < 1
      || !approvalLabel(detail.title) || !Array.isArray(detail.members) || detail.members.length < minimumRoomMembers
      || detail.members.length > maximumRoomMembers || typeof value.reviewTag !== 'string' || !reviewFingerprint.test(value.reviewTag)) throw invalid();
  const ids = new Set();
  const members = detail.members.map(member => {
    if (!member || typeof member.id !== 'string' || !identifier.test(member.id) || ids.has(member.id)
        || !approvalLabel(member.name) || (member.id === 'self' ? member.name !== '本人' : !agents.has(member.id))) throw invalid();
    ids.add(member.id);
    return { id: member.id, name: member.name };
  });
  if (!ids.has('self') || !ids.has(detail.agentId)) throw invalid();
  const { id, agentId, threadId, kind, version, title } = detail;
  return { approvalDetail: { id, agentId, threadId, version, kind, title, members }, reviewTag: value.reviewTag };
}

function projectedApprovalReceipt(value, request) {
  const result = value.approvalReceipt;
  if (!result || typeof result !== 'object' || Array.isArray(result)) throw invalid();
  if (result.state === 'changed' || result.state === 'unavailable') return { approvalReceipt: { state: result.state } };
  const command = JSON.parse(request.approval_scope);
  if (result.state !== 'recorded' || request.authorized_until === null || result.choice !== command.choice
      || result.version !== command.version + 1 || typeof result.decidedAt !== 'string' || result.decidedAt.length !== 24
      || !Number.isFinite(Date.parse(result.decidedAt)) || new Date(result.decidedAt).toISOString() !== result.decidedAt) throw invalid();
  return { approvalReceipt: { state: 'recorded', choice: result.choice, version: result.version, decidedAt: result.decidedAt } };
}

function projectDirectories(entries, thread) {
  if (!Array.isArray(entries) || entries.length > 64) throw invalid();
  return entries.map(item => {
    if (!item || typeof item.name !== 'string' || !item.name.trim() || item.name.length > 80 ||
        /[\\/\p{Cc}\p{Cf}]/u.test(item.name)) throw invalid();
    return { name: item.name, tag: validate(item.tag, /^[0-9a-f]{64}$/),
      ...(thread && { key: validate(item.key, /^[0-9a-f]{64}$/) }) };
  });
}

function projectedResult(value, request) {
  if (value?.unavailable === true && Object.keys(value).length === 1) return value;
  const thread = value?.thread;
  if (!thread || !identifier.test(thread.id ?? '') || thread.agentId !== request.agent_id ||
      request.thread_id && thread.id !== request.thread_id ||
      typeof thread.title !== 'string' || thread.title.length > 140 ||
      !Array.isArray(thread.messages) || thread.messages.length > 100) throw invalid();
  const messages = thread.messages.map(message => {
    if (!message || !identifier.test(message.id ?? '') || !['user', 'assistant'].includes(message.role) ||
        typeof message.text !== 'string' || typeof message.createdAt !== 'string' || message.createdAt.length > 64) throw invalid();
    const executionState = message.role === 'user' && executionStates.has(message.executionState) ? message.executionState : undefined;
    const replyRetryRunId = executionState === 'failed' && typeof message.replyRetryRunId === 'string' &&
      identifier.test(message.replyRetryRunId) ? message.replyRetryRunId : undefined;
    const outgoingClientId = message.role === 'user' && typeof message.outgoingClientId === 'string' &&
      receipt.test(message.outgoingClientId) ? message.outgoingClientId : undefined;
    const author = message.groupAuthor;
    if (author !== undefined && (!request.group || message.role !== 'assistant' || !author ||
        typeof author.id !== 'string' || !identifier.test(author.id) || author.id === 'self' ||
        typeof author.name !== 'string' || !author.name || author.name.length > 80 ||
        !['agent', 'human'].includes(author.kind) || !message.text.startsWith(author.name + ' · '))) throw invalid();
    return { id: message.id, role: message.role, text: message.text, createdAt: message.createdAt,
      ...(executionState && { executionState }),
      ...(executionState === 'failed' && publicFailure(message.failureCode) && { failureCode: message.failureCode }),
      ...(replyRetryRunId && { replyRetryRunId }),
      ...(outgoingClientId && { outgoingClientId }),
      ...(author && { groupAuthor: { id: author.id, name: author.name, kind: author.kind } }) };
  });
  const { historyCursor, readSequence, readBaseline } = thread;
  if (historyCursor !== undefined && (historyCursor !== messages[0]?.id || !identifier.test(historyCursor))) throw invalid();
  if (readSequence !== undefined && (!Number.isSafeInteger(readSequence) ||
      readSequence < messages.filter(message => message.role === 'assistant').length) ||
      readBaseline !== undefined && (!Number.isSafeInteger(readBaseline) || readBaseline < 0 ||
        readSequence === undefined || readBaseline > readSequence)) throw invalid();
  const directories = thread.directories === undefined ? [] : projectDirectories(thread.directories, true);
  const sentMessageId = request.operation === 'send' && messages.find(message => message.id === thread.sentMessageId && message.role === 'user')?.id;
  return { thread: { id: thread.id, agentId: thread.agentId, title: thread.title, messages, ...(directories?.length && { directories }),
    ...(request.operation !== 'history' && readSequence !== undefined && { readSequence, readBaseline }),
    ...(thread.truncated === true && { truncated: true }), ...(historyCursor && { historyCursor }),
    ...(sentMessageId && { sentMessageId }) } };
}

export class OwnedWorkspaceRelay {
  constructor(directory, dataDir) {
    this.directory = directory;
    this.db = directory.db;
    this.clock = directory.clock;
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS owned_workspace_presence (
        owner TEXT NOT NULL, source_id TEXT NOT NULL, epoch INTEGER NOT NULL, seen_at INTEGER NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 0, approval_preview_seen_at INTEGER NOT NULL DEFAULT 0,
        approval_decisions_seen_at INTEGER NOT NULL DEFAULT 0,
        source_session TEXT REFERENCES friend_login_sessions(token_hash) ON DELETE SET NULL,
        PRIMARY KEY(owner,source_id), FOREIGN KEY(owner,source_id) REFERENCES mobile_sources(owner,source_id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS owned_workspace_requests (
        id TEXT PRIMARY KEY, owner TEXT NOT NULL, source_id TEXT NOT NULL, epoch INTEGER NOT NULL,
        browser_session TEXT NOT NULL REFERENCES friend_login_sessions(token_hash) ON DELETE CASCADE,
        client_id TEXT NOT NULL, agent_id TEXT NOT NULL, thread_id TEXT, request_hash TEXT NOT NULL,
        command TEXT, claim_hash TEXT, claim_expires_at INTEGER, result TEXT, result_hash TEXT, expires_at INTEGER NOT NULL,
        operation TEXT, authorized_until INTEGER, approval_scope TEXT,
        UNIQUE(owner,source_id,browser_session,client_id),
        FOREIGN KEY(owner,source_id) REFERENCES mobile_sources(owner,source_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS owned_workspace_request_expiry ON owned_workspace_requests(expires_at);
      CREATE INDEX IF NOT EXISTS owned_workspace_request_queue ON owned_workspace_requests(owner,source_id,epoch);
      CREATE TRIGGER IF NOT EXISTS owned_workspace_approval_agent_removed
      AFTER UPDATE OF agents ON mobile_sources
      WHEN OLD.agents != NEW.agents AND EXISTS (
        SELECT 1 FROM json_each(OLD.agents) a WHERE json_extract(a.value,'$.id') NOT IN (
          SELECT json_extract(b.value,'$.id') FROM json_each(NEW.agents) b
        )
      )
      BEGIN
        DELETE FROM owned_workspace_requests WHERE owner=NEW.owner AND source_id=NEW.source_id AND agent_id='';
      END;
    `);
    const columns = this.db.prepare('PRAGMA table_info(owned_workspace_presence)').all();
    if (!columns.some(column => column.name === 'enabled')) {
      this.directory.transaction(() => this.db.exec(`
        ALTER TABLE owned_workspace_presence ADD COLUMN enabled INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE owned_workspace_presence ADD COLUMN source_session TEXT REFERENCES friend_login_sessions(token_hash) ON DELETE SET NULL;
        DELETE FROM owned_workspace_requests;
      `));
    }
    if (!columns.some(column => column.name === 'approval_preview_seen_at')) {
      this.db.exec('ALTER TABLE owned_workspace_presence ADD COLUMN approval_preview_seen_at INTEGER NOT NULL DEFAULT 0');
    }
    if (!columns.some(column => column.name === 'approval_decisions_seen_at')) {
      this.db.exec('ALTER TABLE owned_workspace_presence ADD COLUMN approval_decisions_seen_at INTEGER NOT NULL DEFAULT 0');
    }
    const requestColumns = this.db.prepare('PRAGMA table_info(owned_workspace_requests)').all();
    if (!requestColumns.some(column => column.name === 'operation')) this.db.exec('ALTER TABLE owned_workspace_requests ADD COLUMN operation TEXT');
    if (!requestColumns.some(column => column.name === 'authorized_until')) this.db.exec('ALTER TABLE owned_workspace_requests ADD COLUMN authorized_until INTEGER');
    if (!requestColumns.some(column => column.name === 'approval_scope')) this.db.exec('ALTER TABLE owned_workspace_requests ADD COLUMN approval_scope TEXT');
    this.db.exec(`CREATE TRIGGER IF NOT EXISTS owned_workspace_review_agent_removed
      AFTER UPDATE OF agents ON mobile_sources
      WHEN OLD.agents != NEW.agents AND EXISTS (
        SELECT 1 FROM json_each(OLD.agents) a WHERE json_extract(a.value,'$.id') NOT IN (
          SELECT json_extract(b.value,'$.id') FROM json_each(NEW.agents) b
        )
      )
      BEGIN
        DELETE FROM owned_workspace_requests WHERE owner=NEW.owner AND source_id=NEW.source_id
          AND operation IN ('approval-detail','approval-answer');
      END;`);
    this.sendQueue = new OwnedWorkspaceSendQueue(this.db, dataDir, owner => this.directory.bump(owner));
    this.im = directory.mobileSources.im;
    // A source retirement or ordinary receipt expiry must never authorize a
    // second execution of the same account request on a different Mac.
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS account_scout_receipts (
        owner TEXT NOT NULL REFERENCES people(code) ON DELETE CASCADE, client_id TEXT NOT NULL,
        source_id TEXT NOT NULL, thread_id TEXT NOT NULL, request_hash TEXT, state TEXT NOT NULL, message_id TEXT,
        PRIMARY KEY(owner,client_id)
      );
      CREATE TRIGGER IF NOT EXISTS account_scout_retire AFTER DELETE ON owned_workspace_sends
      WHEN OLD.agent_id='${scoutAgent}' BEGIN
        INSERT OR IGNORE INTO account_scout_receipts VALUES (OLD.owner,OLD.client_id,OLD.source_id,OLD.thread_id,
          OLD.request_hash,CASE WHEN OLD.state='queued' THEN 'unknown' ELSE OLD.state END,OLD.message_id);
      END;
      CREATE TRIGGER IF NOT EXISTS account_im_send_state AFTER UPDATE OF state ON owned_workspace_sends
      WHEN NEW.state IN ('canceled','unavailable','unknown') BEGIN
        DELETE FROM account_im_events WHERE NEW.state='canceled' AND owner=NEW.owner AND executor=NEW.source_id
          AND client_id=NEW.client_id AND local_id IS NULL;
        UPDATE account_im_events SET revision=revision+1,payload=json_set(payload,'$.executionState',
          CASE WHEN NEW.state='unknown' THEN 'needs-check' ELSE 'failed' END)
          WHERE NEW.state<>'canceled' AND owner=NEW.owner AND executor=NEW.source_id AND client_id=NEW.client_id AND local_id IS NULL;
      END;`);
  }

  expireSends() {
    this.directory.transaction(() => this.sendQueue.expire(this.clock()));
  }

  usesPreviewBudget(input, session, browser, token) {
    if (!browser) return false;
    if (input.action === 'owned-workspace-submit') return input.operation === 'approval-preview' || isWritingApproval(input.operation);
    if (input.action !== 'owned-workspace-result') return false;
    if (looksUpSend(input)) return false;
    if (typeof input.requestId !== 'string' || !identifier.test(input.requestId) ||
        typeof input.sourceId !== 'string' || !identifier.test(input.sourceId)) return true;
    const request = this.db.prepare(`SELECT agent_id,operation FROM owned_workspace_requests
      WHERE id=? AND owner=? AND source_id=? AND browser_session=?`)
      .get(input.requestId, session.code, input.sourceId, digest(token));
    // Removed or expired preview receipts can race the next result poll.
    return !request || request.agent_id === previewAgent || isWritingApproval(request.operation);
  }

  act(input, session, browser, token) {
    const isPublisher = publisherActions.has(input.action);
    if (!session || isPublisher && browser) throw new APIError(401, 'friend_login_required', t('servererrors.friendLoginRequired'));
    if (input.actorCode !== session.code) throw new APIError(409, 'friend_login_changed', t('servererrors.friendLoginChanged'));
    let sourceId = validate(input.sourceId, identifier);
    return this.directory.transaction(() => {
      const now = this.clock();
      this.db.prepare('DELETE FROM owned_workspace_requests WHERE expires_at<=?').run(now);
      const accountScout = sourceId === accountSource;
      if (accountScout) {
        if (input.action === 'owned-workspace-result' && !looksUpSend(input)) {
          const row = this.db.prepare(`SELECT source_id,thread_id FROM owned_workspace_requests
            WHERE id=? AND owner=? AND agent_id=? AND browser_session=?`)
            .get(validate(input.requestId, identifier), session.code, scoutAgent, digest(token));
          if (!row) throw unavailable();
          return this.scoutRetry(session.code, row, input, digest(token), now);
        }
        if (isPublisher || input.agentId !== scoutAgent || input.threadId !== scoutThread || input.directoryKey !== undefined) throw unavailable();
        const routes = this.im.scouts(session.code);
        if (!routes.length) throw unavailable();
        const online = route => {
          const source = this.db.prepare('SELECT * FROM mobile_sources WHERE owner=? AND source_id=?').get(session.code, route.source_id);
          const p = this.presence(source, now);
          return Boolean(p?.enabled && p.signed_in && now - p.seen_at < heartbeatLifetime);
        };
        if (input.action === 'owned-workspace-submit' && input.operation === 'retry-delivered') {
          const retry = command(input);
          const event = this.db.prepare(`SELECT executor AS source_id,local_thread AS thread_id,local_id,payload
            FROM account_im_events WHERE owner=? AND source=? AND thread=? AND message_id=? AND client_id IS NOT NULL`)
            .get(session.code, accountSource, scoutThread, retry.messageId);
          if (!event?.local_id || JSON.parse(event.payload).replyRetryRunId !== retry.runId) {
            throw new APIError(409, 'owned_workspace_retry_unavailable', t('servererrors.ownedWorkspaceRetryUnavailable'));
          }
          return this.scoutRetry(session.code, event, { ...retry, messageId: event.local_id, threadId: event.thread_id }, digest(token), now);
        }
        if (input.action === 'owned-history-read') return this.im.read(session.code, input, routes.some(online), null, conflicted);
        if (!['owned-workspace-send-enqueue','owned-workspace-send-status','owned-workspace-send-cancel'].includes(input.action)) throw unavailable();
        const clientId = validate(input.clientId, receipt);
        this.sendQueue.expire(now);
        const prior = this.db.prepare('SELECT * FROM account_scout_receipts WHERE owner=? AND client_id=?').get(session.code, clientId);
        if (prior) {
          if (input.action === 'owned-workspace-send-enqueue' && prior.request_hash) {
            if (typeof input.text !== 'string') throw invalid();
            return this.sendQueue.enqueue(prior, { clientId, agentId: scoutAgent, threadId: prior.thread_id },
              input.text.trim(), prior, digest(token), false, now);
          }
          return this.sendQueue.project(prior, false);
        }
        const target = this.im.executor(session.code, clientId, online);
        if (!target) throw unavailable();
        sourceId = target.source_id;
        input = { ...input, sourceId, threadId: target.thread_id };
      } else if (!isPublisher && (input.agentId === scoutAgent ||
          input.agentId === dialogAgent && input.action === 'owned-workspace-submit')) throw unavailable();
      const source = this.db.prepare('SELECT * FROM mobile_sources WHERE owner=? AND source_id=?').get(session.code, sourceId);
      if (!source || (isPublisher && source.publisher_device !== session.device)) throw unavailable();
      const agents = new Set(JSON.parse(source.agents).map(agent => agent.id));
      const sessionHash = digest(token);
      switch (input.action) {
        case 'owned-history-read':
        case 'owned-history-append': return this.syncHistory(source, agents, input, now);
        case 'owned-workspace-submit':
          if (!browser && (input.operation === 'approval-preview' || isWritingApproval(input.operation))) throw unavailable();
          return this.submit(source, agents, input, sessionHash, now);
        case 'owned-workspace-result': return this.result(source, agents, input, sessionHash, now);
        case 'owned-workspace-claim': return this.claim(source, agents, input, sessionHash, now);
        case 'owned-workspace-authorize-answer': return this.authorizeAnswer(source, agents, input, sessionHash, now);
        case 'owned-workspace-finish': return this.finish(source, agents, input, sessionHash, now);
        case 'owned-workspace-withdraw': return this.withdraw(source, input, now);
        case 'owned-workspace-send-enqueue':
        case 'owned-workspace-send-status':
        case 'owned-workspace-send-cancel':
          return this.sendOperation(source, agents, input, sessionHash, now);
        case 'owned-workspace-send-claim':
        case 'owned-workspace-send-finish':
          return this.publisherSendOperation(source, agents, input, sessionHash, now);
        default: throw invalid();
      }
    });
  }

  syncHistory(source, agents, input, now) {
    const { agentId, threadId, beforeMessageId, afterHash } = input;
    const append = input.action === 'owned-history-append';
    const key = [source.owner, source.source_id, validate(threadId, identifier)];
    const presence = this.presence(source, now);
    if (!agents.has(validate(agentId, identifier))) throw unavailable();
    const route = this.im.route(...key);
    if (!append && route && route.agent_id === agentId) {
      return this.im.read(source.owner, input, Boolean(presence?.enabled && presence.signed_in &&
        now - presence.seen_at < heartbeatLifetime), route, conflicted);
    }
    // The authenticated publisher can import before its first worker heartbeat.
    if (!presence?.enabled && !(append && route && !presence)) throw unavailable();
    const indexed = this.db.prepare(`SELECT t.* FROM mobile_source_threads t JOIN mobile_source_thread_indexes i
      ON i.owner=t.owner AND i.source_id=t.source_id AND i.active=t.generation
      WHERE t.owner=? AND t.source_id=? AND t.thread_id=? AND t.agent_id=?`).get(...key, agentId);
    if (!indexed?.history_version) throw unavailable();
    const all = 'owner=? AND source_id=? AND thread_id=?';
    const scope = all + ' AND staged=0';
    const last = this.db.prepare(`SELECT position,hash,replies FROM workspace_history WHERE ${all} AND staged=?
      ORDER BY position DESC LIMIT 1`);
    const tail = last.get(...key, 0);
    const empty = digest('');
    const version = append ? indexed.history_version : tail?.hash ?? empty;
    if (append) {
      const { previousHash, messages, complete } = input;
      if (input.generation !== indexed.generation) throw conflicted();
      if (!Array.isArray(messages) || messages.length > 100 || typeof complete !== 'boolean' ||
          !complete && !messages.length) throw invalid();
      // Accept a lost final acknowledgment without ever rewriting a sealed generation.
      if ((tail?.hash ?? empty) === version) {
        this.db.prepare(`DELETE FROM workspace_history WHERE ${all} AND staged=1`).run(...key);
        return { hash: version, complete: true };
      }
      const cursor = last.get(...key, 1) ?? tail;
      let position = cursor?.position ?? 0, replies = cursor?.replies ?? 0;
      if (previousHash === empty) {
        this.db.prepare(`DELETE FROM workspace_history WHERE ${all} AND staged=1`).run(...key);
        position = replies = 0;
      } else if (!cursor || cursor.hash !== previousHash) throw conflicted();
      const canonical = projectedResult({ thread: { id: threadId, title: indexed.title, agentId, messages } },
        { agent_id: agentId, thread_id: threadId, operation: 'read', group: indexed.account_kind === 'group' }).thread.messages;
      let hash = previousHash;
      const insert = this.db.prepare('INSERT OR IGNORE INTO workspace_history VALUES (?,?,?,?,?,?,?,?,1,?)');
      for (const message of canonical) {
        validate(message.id, identifier);
        if (!Number.isFinite(Date.parse(message.createdAt))) throw invalid();
        const payload = JSON.stringify(message);
        hash = digest(hash + payload);
        if (message.role === 'assistant') replies++;
        if (!insert.run(...key, agentId, ++position, message.id, hash, payload, replies).changes) throw invalid();
        if (hash === version && message !== canonical.at(-1)) throw invalid();
      }
      if (complete !== (hash === version)) throw conflicted();
      if (complete) {
        if (replies !== indexed.read_sequence) throw conflicted();
        // Promote the verified suffix within this transaction. A reset beginning at
        // position one replaces the whole transcript, including a reset to empty.
        const start = this.db.prepare(`SELECT min(position) AS first FROM workspace_history WHERE ${all} AND staged=1`)
          .get(...key).first ?? 1;
        this.db.prepare(`DELETE FROM workspace_history WHERE ${scope} AND position>=?`).run(...key, start);
        this.db.prepare(`UPDATE workspace_history SET staged=0 WHERE ${all} AND staged=1`).run(...key);
        if (route) this.im.ingest(route, start);
        const committed = this.db.prepare(`SELECT payload FROM workspace_history WHERE ${scope}
          ORDER BY position DESC LIMIT 1`).get(...key);
        if (committed) this.im.touch(indexed, Date.parse(JSON.parse(committed.payload).createdAt));
        this.im.bumpHistory(source.owner, source.source_id);
        const keys = [`workspace/${source.source_id}/${threadId}`];
        if (route?.agent_id === scoutAgent) keys.push(`workspace/${accountSource}/${scoutThread}`);
        this.directory.reconcileWorkspaceReads?.(source.owner, { notify: false, keys });
        this.directory.bump(source.owner);
      }
      return { hash, complete };
    }
    if (beforeMessageId !== undefined && afterHash !== undefined) throw invalid();
    if (!tail && indexed.history_version !== empty) return { pending: true };
    const online = Boolean(presence.signed_in && now - presence.seen_at < heartbeatLifetime);
    const base = { id: threadId, agentId, title: indexed.title, updatedAt: new Date(indexed.updated_at).toISOString() };
    let end = (tail?.position ?? 0) + 1;
    if (beforeMessageId !== undefined) {
      const row = this.db.prepare(`SELECT position FROM workspace_history WHERE ${scope} AND message_id=?`)
        .get(...key, validate(beforeMessageId, identifier));
      if (!row) throw conflicted();
      end = row.position;
    } else {
      base.readSequence = tail?.replies ?? 0;
      base.readBaseline = Math.min(base.readSequence, indexed.read_baseline ?? 0);
    }
    const rows = this.db.prepare(`SELECT position,hash,payload FROM workspace_history
      WHERE ${scope} AND position<? ORDER BY position DESC LIMIT 101`).all(...key, end);
    const messages = [];
    let remaining = 240_000;
    for (const row of rows) {
      if (afterHash !== undefined && row.hash === afterHash) {
        return { online, version, delta: true, thread: { ...base, messages } };
      }
      remaining -= Buffer.byteLength(row.payload) + 1;
      if (remaining < 0 || messages.length === 100) break;
      messages.unshift(JSON.parse(row.payload));
    }
    // A new device, a rewritten prefix or a gap larger than a page needs a fresh tail.
    const truncated = end > messages.length + 1;
    return { online, version, thread: { ...base, messages,
      ...(truncated && { truncated, historyCursor: messages[0].id }) } };
  }

  presence(source, now) {
    return this.db.prepare(`SELECT p.epoch,p.seen_at,p.enabled,p.approval_preview_seen_at,p.approval_decisions_seen_at,
      p.source_session,s.expires_at AS session_expires_at,s.token_hash IS NOT NULL AS signed_in
      FROM owned_workspace_presence p
      LEFT JOIN friend_login_sessions s ON s.token_hash=p.source_session AND s.expires_at>? AND s.browser=0
        AND s.code=p.owner AND s.device_key=?
      WHERE p.owner=? AND p.source_id=?`).get(now, source.publisher_device, source.owner, source.source_id);
  }

  sendOperation(source, agents, input, sessionHash, now) {
    const target = sendTarget(input);
    this.sendQueue.expire(now);
    const row = this.sendQueue.find(source, target);
    const presence = this.presence(source, now);
    const sourceOnline = Boolean(presence?.enabled && presence.signed_in && now - presence.seen_at < heartbeatLifetime);
    if (input.action === 'owned-workspace-send-status') {
      if (!row) throw unavailable();
      return this.sendQueue.project(row, sourceOnline);
    }
    if (input.action === 'owned-workspace-send-cancel') {
      const result = this.sendQueue.cancel(source, target, row, sourceOnline, now);
      if (row?.state === 'queued' && result.state === 'canceled') {
        const route = this.im.route(source.owner, source.source_id, target.threadId);
        if (route && route.agent_id === target.agentId) this.im.restoreActivity(route, target.agentId, row.prior_activity);
        this.directory.bump(source.owner);
      }
      return result;
    }
    if (!row && ((!presence?.enabled && (presence || !this.im.route(source.owner, source.source_id, target.threadId))) ||
        !agents.has(target.agentId))) throw unavailable();
    if (typeof input.text !== 'string' || input.text.length > 30_000 || !input.text.trim()) throw invalid();
    if (input.directoryKey !== undefined && (typeof input.directoryKey !== 'string' || !/^[a-f0-9]{64}$/.test(input.directoryKey))) throw invalid();
    let payload = input.directoryKey ? { text: input.text.trim(), directoryKey: input.directoryKey } : input.text.trim();
    const route = this.im.route(source.owner, source.source_id, target.threadId);
    if ([scoutAgent, dialogAgent].includes(target.agentId) && !route) throw unavailable();
    if (target.agentId === dialogAgent) {
      if (input.directoryKey) throw invalid();
      payload = { text: input.text.trim(), audience: route.audience };
    }
    if (route && route.agent_id !== target.agentId) throw unavailable();
    const result = this.sendQueue.enqueue(source, target, payload, row, sessionHash, sourceOnline, now);
    if (!row && route && result.state === 'queued') {
      const prior = this.sendQueue.baselineActivity(source, target) ?? route.updated_at;
      this.im.accept(route, target.clientId, input.text.trim(), now);
      this.sendQueue.rememberActivity(source, target, prior);
      this.directory.bump(source.owner);
    }
    return result;
  }

  publisherSendOperation(source, agents, input, sessionHash, now) {
    const epoch = this.assertEpoch(input);
    const proof = digest(validate(input.claim, claimToken));
    const presence = this.presence(source, now);
    if (!presence?.enabled || !presence.signed_in || presence.epoch !== epoch || presence.source_session !== sessionHash ||
        now - presence.seen_at >= heartbeatLifetime) throw unavailable();
    if (input.action === 'owned-workspace-send-claim') {
      const publisherDeadline = Math.min(presence.session_expires_at, presence.seen_at + heartbeatLifetime);
      const claim = this.sendQueue.claim(source, agents, epoch, proof, now, claimLifetime, publisherDeadline, input.directories === true);
      if (claim.request?.agentId === scoutAgent) {
        claim.request.scoutHistory = this.im.context(source.owner, source.source_id, claim.request.clientId);
      }
      return claim;
    }
    const target = sendTarget(input);
    const { result } = input;
    if (!result || typeof result !== 'object' || Array.isArray(result) || Object.keys(result).length !== 1) throw invalid();
    const denied = result.unavailable === true;
    const messageId = denied ? null : validate(result.messageId, identifier);
    return this.sendQueue.finish(source, target, proof, epoch, denied ? 'unavailable' : 'delivered', messageId, now);
  }

  browserSources(owner, sources) {
    const now = this.clock();
    const seen = new Map(this.db.prepare(`SELECT p.source_id,p.seen_at,p.approval_preview_seen_at,p.approval_decisions_seen_at,s.token_hash IS NOT NULL AS signed_in
      FROM owned_workspace_presence p JOIN mobile_sources m ON m.owner=p.owner AND m.source_id=p.source_id
      LEFT JOIN friend_login_sessions s ON p.source_session=s.token_hash AND s.expires_at>? AND s.browser=0
        AND m.publisher_device=s.device_key AND s.code=m.owner
      WHERE p.owner=? AND p.enabled=1`).all(now, owner).map(row => [row.source_id, row]));
    return this.im.catalog(owner, sources.map(source => {
      const presence = seen.get(source.id);
      if (!presence) return source;
      const online = Boolean(presence.signed_in) && now - presence.seen_at < heartbeatLifetime;
      return { ...source, webChat: { online }, ...(presence.approval_preview_seen_at && {
        webApprovalPreview: { online: online && now - presence.approval_preview_seen_at < heartbeatLifetime },
      }), ...(presence.approval_decisions_seen_at && {
        webApprovalDecisions: { online: online && now - presence.approval_decisions_seen_at < heartbeatLifetime
          && Boolean(presence.approval_preview_seen_at) && now - presence.approval_preview_seen_at < heartbeatLifetime },
      }) };
    }));
  }

  requireApprovalPreview(presence, now) {
    if (!presence?.approval_preview_seen_at || !presence.enabled || !presence.signed_in) throw unavailable();
    if (now - presence.seen_at >= heartbeatLifetime || now - presence.approval_preview_seen_at >= heartbeatLifetime) throw offline();
  }

  requireApprovalDecisions(presence, now) {
    if (!presence?.approval_decisions_seen_at) throw unavailable();
    this.requireApprovalPreview(presence, now);
    if (now - presence.approval_decisions_seen_at >= heartbeatLifetime) throw offline();
  }

  review(source, agents, session, epoch, reviewRequestId) {
    const row = this.db.prepare(`SELECT result FROM owned_workspace_requests WHERE id=? AND owner=? AND source_id=?
      AND browser_session=? AND epoch=? AND operation='approval-detail'`).get(reviewRequestId, source.owner, source.source_id, session, epoch);
    const review = row?.result && JSON.parse(row.result);
    if (!review?.approvalDetail || !review.approvalDetail.members.every(member => member.id === 'self' || agents.has(member.id))) throw unavailable();
    return review;
  }

  // A retry stays on the executor that issued the receipt. Never return
  // that Mac's private thread or local IDs to the account conversation.
  scoutRetry(owner, target, input, sessionHash, now) {
    const source = this.db.prepare('SELECT * FROM mobile_sources WHERE owner=? AND source_id=?').get(owner, target.source_id);
    if (!source || this.im.route(owner, target.source_id, target.thread_id)?.agent_id !== scoutAgent) throw unavailable();
    const agents = new Set(JSON.parse(source.agents).map(agent => agent.id));
    if (input.operation === 'retry-delivered') return this.submit(source, agents, input, sessionHash, now);
    const result = this.result(source, agents, input, sessionHash, now);
    if (result.state === 'waiting') return result;
    if (!result.thread) throw new APIError(409, 'owned_workspace_retry_unavailable', t('servererrors.ownedWorkspaceRetryUnavailable'));
    const scope = { sourceId: accountSource, agentId: scoutAgent, threadId: scoutThread };
    return { state: 'complete', thread: this.im.read(owner, scope, true, null, conflicted).thread };
  }

  submit(source, agents, input, browserSession, now) {
    const presence = this.presence(source, now);
    if (presence && !presence.enabled) throw source.source_origin ? unavailable() : offline();
    if (presence && !presence.signed_in) throw offline();
    const operation = command(input);
    const preview = operation.operation === 'approval-preview';
    const approval = isWritingApproval(operation.operation);
    if (preview) this.requireApprovalPreview(presence, now);
    if (approval) this.requireApprovalDecisions(presence, now);
    if (!preview && operation.operation !== 'approval-answer' && !agents.has(operation.agentId)) throw unavailable();
    const content = JSON.stringify(operation);
    const fingerprint = digest(content);
    const existing = this.db.prepare(`SELECT id,request_hash FROM owned_workspace_requests
      WHERE owner=? AND source_id=? AND browser_session=? AND client_id=?`)
      .get(source.owner, source.source_id, browserSession, operation.clientId);
    if (existing) {
      if (existing.request_hash !== fingerprint) throw conflicted();
      return { requestId: existing.id };
    }
    if (!presence || now - presence.seen_at >= heartbeatLifetime) throw offline();
    const count = this.db.prepare(`SELECT count(*) AS n FROM owned_workspace_requests WHERE owner=? AND result IS NULL
      AND (agent_id=?)=? AND (COALESCE(operation,'') IN ('approval-detail','approval-answer'))=?`)
      .get(source.owner, previewAgent, Number(preview), Number(approval));
    if (count.n >= (approval ? maximumQueuedApprovalDecisions : preview ? maximumQueuedPreviews : maximumQueuedChatCommands)) {
      throw new APIError(429, 'owned_workspace_busy', t('servererrors.ownedWorkspaceBusy'));
    }
    let queued = operation;
    if (operation.operation === 'approval-answer') {
      const { approvalDetail, reviewTag } = this.review(source, agents, browserSession, presence.epoch, operation.reviewRequestId);
      if (operation.version !== approvalDetail.version) throw conflicted();
      const receiptKey = digest(JSON.stringify(['owned-web-review-v1', source.owner, source.source_id, presence.epoch,
        browserSession, operation.reviewRequestId, operation.clientId, reviewTag]));
      queued = { ...operation, decisionId: approvalDetail.id, agentId: approvalDetail.agentId,
        threadId: approvalDetail.threadId, reviewTag, receiptKey };
    }
    const id = randomUUID();
    const queuedCommand = JSON.stringify(queued);
    const approvalScope = approval ? JSON.stringify({ decisionId: queued.decisionId, choice: queued.choice, version: queued.version }) : null;
    this.db.prepare(`INSERT INTO owned_workspace_requests
      (id,owner,source_id,epoch,browser_session,client_id,agent_id,thread_id,request_hash,command,expires_at,operation,approval_scope)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(id, source.owner, source.source_id, presence.epoch, browserSession, operation.clientId, queued.agentId ?? previewAgent,
        queued.threadId ?? null, fingerprint, queuedCommand, now + requestLifetime,
        approval || ['send', 'read', 'agent-info', 'directory-list'].includes(operation.operation) ? operation.operation : null, approvalScope);
    return { requestId: id };
  }

  readExcerpt(input, actor, browserSession, now) {
    const [sourceId, agentId, threadId, messageId, reviewedReadId, freshReadId] =
      [input.sourceId, input.agentId, input.threadId, input.messageId, input.reviewedReadId, input.freshReadId]
        .map(value => validate(value, identifier));
    const { start, end } = input;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start ||
        end - start > maximumExcerptLength) throw invalid();
    const source = this.db.prepare('SELECT * FROM mobile_sources WHERE owner=? AND source_id=?').get(actor.code, sourceId);
    if (!source || !JSON.parse(source.agents).some(agent => agent.id === agentId)) throw unavailable();
    const presence = this.presence(source, now);
    if (!presence?.enabled || !presence.signed_in || now - presence.seen_at >= heartbeatLifetime) throw unavailable();
    const reads = this.db.prepare(`SELECT rowid AS ordinal,id,result,expires_at FROM owned_workspace_requests
      WHERE owner=? AND source_id=? AND browser_session=? AND epoch=? AND agent_id=? AND thread_id=? AND operation='read'
        AND result IS NOT NULL AND expires_at>? AND id IN (?,?) ORDER BY ordinal`)
      .all(actor.code, sourceId, browserSession, presence.epoch, agentId, threadId, now, reviewedReadId, freshReadId);
    const [reviewed, fresh] = reads;
    if (!fresh || reviewed.id !== reviewedReadId || fresh.id !== freshReadId ||
        now - (fresh.expires_at - requestLifetime) > excerptReadLifetime || fresh.expires_at - requestLifetime > now) throw unavailable();
    const originalText = read => {
      const { thread } = JSON.parse(read.result);
      if (thread?.id !== threadId || thread.agentId !== agentId || thread.truncated) throw unavailable();
      const messages = thread.messages.filter(message => message.id === messageId);
      if (messages.length !== 1 || messages[0].role !== 'assistant') throw unavailable();
      return messages[0].text;
    };
    const text = originalText(fresh);
    if (text !== originalText(reviewed)) throw unavailable();
    const selected = text.slice(start, end);
    if (end > text.length || !selected.trim() || !selected.isWellFormed()) throw invalid();
    return selected;
  }

  result(source, agents, input, browserSession, now) {
    const recoverSend = looksUpSend(input);
    if (recoverSend && input.requestId !== undefined) throw invalid();
    const row = recoverSend ? this.db.prepare(`SELECT agent_id,epoch,result,operation FROM owned_workspace_requests
      WHERE owner=? AND source_id=? AND browser_session=? AND client_id=? AND agent_id=? AND thread_id=? AND operation='send'`)
      .get(source.owner, source.source_id, browserSession, validate(input.clientId, receipt),
        validate(input.agentId, identifier), validate(input.threadId, identifier))
      : this.db.prepare(`SELECT agent_id,epoch,result,operation FROM owned_workspace_requests
      WHERE id=? AND owner=? AND source_id=? AND browser_session=?`)
        .get(validate(input.requestId, identifier), source.owner, source.source_id, browserSession);
    const presence = this.presence(source, now);
    if (!row || !presence?.signed_in || !presence.enabled || presence.epoch !== row.epoch) throw unavailable();
    if (row.agent_id === scoutAgent && input.sourceId !== accountSource) throw unavailable();
    if (row.agent_id === previewAgent) this.requireApprovalPreview(presence, now);
    else if (!agents.has(row.agent_id)) throw unavailable();
    if (isWritingApproval(row.operation)) this.requireApprovalDecisions(presence, now);
    if (!row.result) return { state: 'waiting' };
    const result = JSON.parse(row.result);
    if (recoverSend) {
      if (result.thread?.id !== input.threadId || result.thread?.agentId !== input.agentId) throw unavailable();
      return { state: 'complete' };
    }
    if (row.operation === 'directory-list' && result.eligible) result.eligible = result.eligible.filter(id => agents.has(id));
    if (row.operation === 'approval-detail' && result.approvalDetail) return { state: 'complete', approvalDetail: result.approvalDetail };
    if (row.agent_id === previewAgent && result.approvals) {
      const showReview = presence.approval_decisions_seen_at && now - presence.approval_decisions_seen_at < heartbeatLifetime;
      result.approvals = result.approvals.filter(row => agents.has(row.agentId)).map(({ canReview, ...row }) =>
        showReview && canReview ? { ...row, canReview } : row);
    }
    return { state: 'complete', ...result };
  }

  assertEpoch(input) {
    if (!Number.isSafeInteger(input.epoch) || input.epoch < 1) throw invalid();
    return input.epoch;
  }

  activeRequest(source, now, where, argumentsForRequest) {
    return this.db.prepare(`SELECT r.* FROM owned_workspace_requests r
      JOIN friend_login_sessions s ON s.token_hash=r.browser_session AND s.expires_at>? AND s.code=r.owner
      WHERE r.owner=? AND r.source_id=? AND ${where}`)
      .get(now, source.owner, source.source_id, ...argumentsForRequest);
  }

  claim(source, agents, input, sessionHash, now) {
    const epoch = this.assertEpoch(input);
    const proof = digest(validate(input.claim, claimToken));
    if (input.approvalPreview !== undefined && typeof input.approvalPreview !== 'boolean') throw invalid();
    const preview = input.approvalPreview === true;
    if (input.approvalDecisions !== undefined && typeof input.approvalDecisions !== 'boolean' || input.approvalDecisions === true && !preview) throw invalid();
    const approvals = input.approvalDecisions === true;
    const existing = this.presence(source, now);
    if (existing && (existing.epoch > epoch || existing.epoch === epoch &&
        (!existing.enabled || existing.source_session !== sessionHash))) throw conflicted();
    if (existing && existing.epoch < epoch) {
      this.db.prepare('DELETE FROM owned_workspace_requests WHERE owner=? AND source_id=?').run(source.owner, source.source_id);
    } else if (existing && (Boolean(existing.approval_preview_seen_at) !== preview || now - existing.seen_at >= heartbeatLifetime ||
        preview && now - existing.approval_preview_seen_at >= heartbeatLifetime)) {
      this.db.prepare('DELETE FROM owned_workspace_requests WHERE owner=? AND source_id=? AND agent_id=?')
        .run(source.owner, source.source_id, previewAgent);
    }
    if (existing && (Boolean(existing.approval_decisions_seen_at) !== approvals || now - existing.seen_at >= heartbeatLifetime
        || approvals && now - existing.approval_decisions_seen_at >= heartbeatLifetime)) {
      this.db.prepare(`DELETE FROM owned_workspace_requests WHERE owner=? AND source_id=?
        AND operation IN ('approval-detail','approval-answer')`).run(source.owner, source.source_id);
    }
    this.db.prepare(`INSERT INTO owned_workspace_presence (owner,source_id,epoch,seen_at,enabled,source_session,approval_preview_seen_at,approval_decisions_seen_at)
      VALUES (?,?,?,?,1,?,?,?)
      ON CONFLICT(owner,source_id) DO UPDATE SET epoch=excluded.epoch,seen_at=excluded.seen_at,enabled=1,
        source_session=excluded.source_session,approval_preview_seen_at=excluded.approval_preview_seen_at,
        approval_decisions_seen_at=excluded.approval_decisions_seen_at`)
      .run(source.owner, source.source_id, epoch, now, sessionHash, preview ? now : 0, approvals ? now : 0);
    if (!existing?.enabled || !existing.signed_in || now - existing.seen_at >= heartbeatLifetime ||
        Boolean(existing.approval_decisions_seen_at) !== approvals) this.directory.bump(source.owner);
    const row = this.activeRequest(source, now, `r.epoch=? AND r.command IS NOT NULL AND r.result IS NULL AND
      (r.claim_hash=? OR r.authorized_until IS NULL AND (r.claim_expires_at IS NULL OR r.claim_expires_at<=?))
      ORDER BY (r.claim_hash IS NOT ?) ASC,(r.agent_id=?) ASC,r.rowid LIMIT 1`, [epoch, proof, now, proof, previewAgent]);
    const durableSend = this.sendQueue.claimable(source, epoch, proof, now) ? { durableSendPending: true, directoryDelivery: true } : {};
    if (!row) return { request: null, ...durableSend };
    if ((row.agent_id === previewAgent ? !preview : !agents.has(row.agent_id)) || isWritingApproval(row.operation) && !approvals) {
      this.db.prepare('DELETE FROM owned_workspace_requests WHERE id=?').run(row.id);
      return { request: null, ...durableSend };
    }
    this.db.prepare('UPDATE owned_workspace_requests SET claim_hash=?,claim_expires_at=? WHERE id=?').run(proof, now + claimLifetime, row.id);
    return { request: { id: row.id, ...JSON.parse(row.command) }, ...durableSend };
  }

  authorizeAnswer(source, agents, input, sessionHash, now) {
    const epoch = this.assertEpoch(input);
    const proof = digest(validate(input.claim, claimToken));
    const row = this.activeRequest(source, now, `r.id=? AND r.epoch=? AND r.claim_hash=?
      AND r.operation='approval-answer' AND r.result IS NULL`, [validate(input.requestId, identifier), epoch, proof]);
    const presence = this.presence(source, now);
    if (!row || presence?.epoch !== epoch || presence.source_session !== sessionHash || row.claim_expires_at <= now) throw unavailable();
    this.requireApprovalDecisions(presence, now);
    const command = JSON.parse(row.command);
    const { approvalDetail, reviewTag } = this.review(source, agents, row.browser_session, epoch, command.reviewRequestId);
    if (approvalDetail.version !== command.version || reviewTag !== command.reviewTag) throw unavailable();
    if (row.authorized_until !== null) {
      if (row.authorized_until <= now) throw unavailable();
      return { authorized: true, validForMs: row.authorized_until - now };
    }
    // Receipts remain readable longer than the time in which a new write can execute.
    const until = Math.min(now + authorizationLifetime, row.expires_at - requestLifetime + approvalAnswerWindow, row.claim_expires_at,
      presence.seen_at + heartbeatLifetime, presence.approval_decisions_seen_at + heartbeatLifetime);
    if (until <= now) throw unavailable();
    this.db.prepare('UPDATE owned_workspace_requests SET authorized_until=? WHERE id=?').run(until, row.id);
    return { authorized: true, validForMs: until - now };
  }

  finish(source, agents, input, sessionHash, now) {
    const epoch = this.assertEpoch(input);
    const proof = digest(validate(input.claim, claimToken));
    const row = this.activeRequest(source, now, 'r.id=? AND r.epoch=? AND r.claim_hash=?',
      [validate(input.requestId, identifier), epoch, proof]);
    const presence = this.presence(source, now);
    if (!row || !presence?.enabled || presence.epoch !== epoch ||
        presence.source_session !== sessionHash) throw unavailable();
    const preview = row.agent_id === previewAgent;
    if (preview) this.requireApprovalPreview(presence, now);
    else if (!agents.has(row.agent_id)) throw unavailable();
    const approval = isWritingApproval(row.operation);
    if (approval) this.requireApprovalDecisions(presence, now);
    const result = input.result;
    if (!result || typeof result !== 'object' || Array.isArray(result)) throw invalid();
    const unavailableResult = result.unavailable === true && Object.keys(result).length === 1;
    let projected;
    if (row.operation === 'directory-list' && !unavailableResult) {
      if (!Array.isArray(result.eligible)) throw invalid();
      projected = { directories: projectDirectories(result.directories, false), eligible: result.eligible.filter(id => agents.has(id)) };
    } else if (row.operation === 'agent-info' && !unavailableResult) {
      if (result.agentId !== row.agent_id || !result.agentInfo || typeof result.agentInfo !== 'object') throw invalid();
      projected = { agentId: row.agent_id, agentInfo: publicAgentInfo(result.agentInfo) };
    } else if (row.operation === 'approval-detail' && !unavailableResult) projected = projectedApprovalDetail(result, row, agents);
    else if (row.operation === 'approval-answer') projected = projectedApprovalReceipt(result, row);
    else projected = preview && !unavailableResult ? projectedApprovals(result, agents) : projectedResult(result, row);
    const value = JSON.stringify(projected);
    if (Buffer.byteLength(value) > maximumWorkspaceResultBytes) throw invalid();
    const fingerprint = digest(value);
    if (row.result_hash) {
      if (row.result_hash !== fingerprint) throw conflicted();
      return { ok: true };
    }
    if (row.claim_expires_at <= now) throw unavailable();
    this.db.prepare('UPDATE owned_workspace_requests SET command=NULL,result=?,result_hash=? WHERE id=?').run(value, fingerprint, row.id);
    return { ok: true };
  }

  withdraw(source, input, now) {
    const epoch = this.assertEpoch(input);
    if (input.offline !== undefined && typeof input.offline !== 'boolean') throw invalid();
    const existing = this.presence(source, now);
    if (existing && epoch < existing.epoch) throw conflicted();
    const remainsAvailable = input.offline === true && existing?.enabled === 1;
    this.db.prepare('DELETE FROM owned_workspace_requests WHERE owner=? AND source_id=?').run(source.owner, source.source_id);
    let clamped = false;
    if (!remainsAvailable) {
      this.sendQueue.withdraw(source, now);
      this.db.prepare('DELETE FROM workspace_history WHERE owner=? AND source_id=?').run(source.owner, source.source_id);
      this.db.prepare('UPDATE mobile_source_threads SET history_version=NULL,account_kind=NULL WHERE owner=? AND source_id=?')
        .run(source.owner, source.source_id);
      this.im.prune(source.owner, source.source_id);
      clamped = this.directory.reconcileWorkspaceReads?.(source.owner, { notify: false, source: source.source_id }) ?? false;
    }
    this.db.prepare(`INSERT INTO owned_workspace_presence (owner,source_id,epoch,seen_at,enabled,source_session)
      VALUES (?,?,?,0,?,NULL) ON CONFLICT(owner,source_id) DO UPDATE SET epoch=excluded.epoch,seen_at=0,
        enabled=excluded.enabled,source_session=NULL,approval_preview_seen_at=0,approval_decisions_seen_at=0`)
      .run(source.owner, source.source_id, epoch, Number(remainsAvailable));
    if (existing?.enabled || clamped || !remainsAvailable) this.directory.bump(source.owner);
    return { ok: true };
  }
}
