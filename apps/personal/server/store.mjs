import { t } from './i18n.mjs';
import { hasNativeBindings } from './native-workspace.mjs';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, chmodSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { CredentialVault } from './vault.mjs';
import { LibraryMaterialIndex } from './library-material-index.mjs';
import { ConversationOrder, orderedConversationKinds } from './conversation-order.mjs';
import { isActiveRunStatus, isRunUnresolved, isProcessingRunStatus } from './run-phase.mjs';

export const now = () => new Date().toISOString();
export const id = (prefix) => `${prefix}_${randomUUID()}`;
export const digest = (text) => createHash('sha256').update(text).digest('hex');
export const matrixOwnAgentPurpose = 'matrix_dm_agent';
export const groupTaskMissingResult = '前一步没有可见的答复，这一步没有执行。';
// A run in one of these states has settled; anything else is still moving or waiting.
export const terminal = ['completed', 'failed', 'cancelled', 'blocked', 'unknown'];
export const connectionIdentity = connection => ({ connectionId: connection.id, url: connection.url,
  credentialRef: connection.credentialRef || null, credentialVersion: connection.credentialVersion || 0 });

export class APIError extends Error {
  constructor(status, code, message, retryAfter, hint) {
    super(message); this.status = status; this.code = code;
    // A caller that has to wait learns how long, the way Telegram's FLOOD_WAIT_X states it.
    if (Number.isFinite(retryAfter) && retryAfter > 0) this.retryAfter = Math.ceil(retryAfter);
    // A way out of this error that does not depend on reading its message, which the
    // client renders in the language of the request.
    if (hint) this.hint = hint;
  }
}

function matrixAgentProcessAbsent(pid) {
  if (!Number.isSafeInteger(pid) || pid < 2) return false;
  return (process.platform === 'win32' ? [pid] : [pid, -pid]).every(target => {
    try { process.kill(target, 0); return false; }
    catch (error) { return error.code === 'ESRCH'; }
  });
}

// A historical event with type "queued" is not itself a queued run.
// Include escaped Unicode and nonstandard rows conservatively. SQLite
// compacts whitespace in imported arrays without changing their contents.
const possibleQueue = String.raw`kind='thread' AND (
  instr(body, '\u') > 0 OR CASE
    WHEN instr(body, '"queued"') = 0 THEN 0
    WHEN json_valid(body) THEN instr(json(body), '"status":"queued"') > 0
    ELSE 1 END
)`;

// SQLite owns the durable queue, transcripts, decisions, and immutable deliverables.
// A separate rollback-journal SQLite connection holds an OS-backed exclusive lock
// for the entire worker lifetime. Never unlink its inode: process death releases it.
export class PersonalStore {
  constructor(dataDir, { connectorFree = false } = {}) {
    this.dataDir = dataDir;
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    chmodSync(dataDir, 0o700);
    this.lockPath = join(dataDir, 'worker-lock.sqlite');
    this.lockDb = new DatabaseSync(this.lockPath);
    // Never open/close this inode through fs: POSIX close would release another
    // SQLite connection's process lock. SQLite must manage every descriptor.
    try { chmodSync(this.lockPath, 0o600); this.lockDb.exec('PRAGMA busy_timeout=100; BEGIN EXCLUSIVE;'); }
    catch { this.lockDb.close(); this.lockDb = null; throw new Error('Personal workspace is already open in another process'); }
    this.databasePath = join(dataDir, 'personal.sqlite');
    try {
      this.db = new DatabaseSync(this.databasePath);
      chmodSync(this.databasePath, 0o600);
      this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS documents(kind TEXT NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(kind,id));
      CREATE TABLE IF NOT EXISTS chat_attachments(id TEXT PRIMARY KEY,thread_id TEXT NOT NULL,message_id TEXT,name TEXT NOT NULL,
        mime TEXT NOT NULL,kind TEXT NOT NULL,size INTEGER NOT NULL,sha TEXT NOT NULL,bytes BLOB NOT NULL,created_at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS chat_attachments_drafts ON chat_attachments(message_id,created_at);
      CREATE TABLE IF NOT EXISTS idempotency(route TEXT NOT NULL, key TEXT NOT NULL, fingerprint TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(route,key));`);
      if (!this.db.prepare('PRAGMA table_info(documents)').all().some(column => column.name === 'thread_id')) this.db.exec('ALTER TABLE documents ADD COLUMN thread_id TEXT;');
      // An interrupted migration may already have added the column. Version the
      // backfill separately and atomically, including every thread-owned kind.
      if (this.db.prepare('PRAGMA user_version').get().user_version < 1) {
        this.db.exec(`BEGIN;
          UPDATE documents SET thread_id=json_extract(body,'$.threadId') WHERE json_type(body,'$.threadId')='text';
          INSERT OR IGNORE INTO documents(kind,id,body,thread_id)
          SELECT 'artifact_tool_receipt',id,json_object('id',id,'threadId',thread_id,'contactId',json_extract(body,'$.contactId'),'name',json_extract(body,'$.name'),'state',json_extract(body,'$.state'),'ok',json_extract(body,'$.ok'),'createdAt',json_extract(body,'$.createdAt')),thread_id
          FROM documents WHERE kind='artifact_tool_operation' AND thread_id IS NOT NULL;
          PRAGMA user_version=1; COMMIT;`);
      }
      // Version 1 stored the complete thread returned by every message send as
      // the idempotency body, so receipt storage grew with the square of the
      // transcript. Keep only the message id; replays rebuild the response from
      // the current thread.
      if (this.db.prepare('PRAGMA user_version').get().user_version < 2) {
        this.db.exec('BEGIN;');
        try {
          const update = this.db.prepare('UPDATE idempotency SET body=? WHERE route=? AND key=?');
          // Each legacy body may contain the entire conversation. Finish each
          // read before updating its row and keep just one snapshot in memory.
          const next = this.db.prepare(`SELECT rowid,route,key,body FROM idempotency
            WHERE rowid > ? AND route LIKE 'threads:%:messages' ORDER BY rowid LIMIT 1`);
          next.setReadBigInts(true);
          for (let row = next.get(0); row; row = next.get(row.rowid)) {
            let body;
            try { body = JSON.parse(row.body); } catch { continue; }
            if (!body || typeof body !== 'object' || Array.isArray(body) || !Array.isArray(body.messages) || typeof body.ownedMessageId === 'string') continue;
            const message = body.messages.findLast(item => item?.role === 'user' && typeof item.id === 'string');
            if (!message) continue;
            update.run(JSON.stringify({ ownedMessageId: message.id }), row.route, row.key);
          }
          this.db.exec('PRAGMA user_version=2; COMMIT;');
        } catch (error) { this.db.exec('ROLLBACK'); throw error; }
      }
      this.db.exec('CREATE INDEX IF NOT EXISTS documents_thread ON documents(kind,thread_id);');
      this.db.exec(`CREATE INDEX IF NOT EXISTS documents_possible_queue ON documents(kind) WHERE ${possibleQueue}`);
      // Filter escaped candidates after the sparse index lookup. A pasted
      // Windows path must not wake every conversation. Decode the whole
      // object because the runs key itself can also be Unicode-escaped.
      this.possibleQueue = this.db.prepare(String.raw`
        SELECT 1 FROM documents WHERE ${possibleQueue} AND CASE
          WHEN instr(body, '\u') = 0 OR NOT json_valid(body) THEN 1
          ELSE EXISTS (SELECT 1 FROM json_tree(documents.body) WHERE key='status' AND atom='queued')
        END LIMIT 1`);
      // Recheck under the exclusive worker lock before starting recovery,
      // approval polling or any other process that can send on a stored binding.
      if (connectorFree && hasNativeBindings(this.db)) throw new Error('Native registrations require a compatibility workspace');
      this.secureFiles();
      this.vault = new CredentialVault(dataDir);
      this.conversationOrder = new ConversationOrder(this.db);
      this.materialIndex = new LibraryMaterialIndex(this);
    } catch (error) {
      this.db?.close(); this.db = null;
      this.lockDb.close(); this.lockDb = null;
      throw error;
    }
  }

  secureFiles() {
    for (const path of [this.databasePath, `${this.databasePath}-wal`, `${this.databasePath}-shm`]) {
      if (existsSync(path)) chmodSync(path, 0o600);
    }
  }

  get(kind, key) {
    const row = this.db.prepare('SELECT body FROM documents WHERE kind=? AND id=?').get(kind, key);
    return row ? JSON.parse(row.body) : null;
  }

  require(kind, key) {
    const value = this.get(kind, key);
    if (!value) throw new APIError(404, 'not_found', t('servererrors.recordMissing'));
    return value;
  }

  list(kind) {
    return this.db.prepare('SELECT body FROM documents WHERE kind=? ORDER BY rowid DESC').all(kind).map((row) => JSON.parse(row.body));
  }

  threadsWithPendingWebReads() {
    return this.db.prepare(`
      SELECT thread.body FROM documents AS thread
      WHERE thread.kind = 'thread' AND EXISTS (
        SELECT 1 FROM json_each(thread.body, '$.decisions') AS card
        JOIN documents AS request ON request.kind = 'mcp_request'
          AND request.id = json_extract(card.value, '$.runId')
        WHERE json_extract(card.value, '$.state') = 'pending'
          AND json_extract(request.body, '$.web') = 1
      )
    `).all().map(row => JSON.parse(row.body));
  }

  threadsForProviderCard(connectionId, cardId) {
    // Restrict the result in SQLite so a poll never materializes unrelated transcripts.
    // Compare opaque card IDs as JSON strings to preserve escaped code units.
    return this.db.prepare(`
      SELECT thread.body FROM documents AS thread
      WHERE thread.kind = 'thread' AND EXISTS (
        SELECT 1 FROM json_each(thread.body, '$.decisions') AS decision
        WHERE decision.type = 'object'
          AND json_extract(decision.value, '$.providerConnectionId') = ?
          AND json_extract(decision.value, '$.providerCardId') = json_extract(?, '$')
      )
      ORDER BY thread.rowid DESC
    `).all(connectionId, JSON.stringify(cardId)).map(row => JSON.parse(row.body));
  }

  threadForProviderRun(connectionId, runId) {
    const row = this.db.prepare(`
      SELECT thread.body FROM documents AS thread
      WHERE thread.kind = 'thread' AND EXISTS (
        SELECT 1 FROM json_each(thread.body, '$.runs') AS run
        WHERE run.type = 'object'
          AND json_extract(run.value, '$.connectionId') = ?
          AND json_extract(run.value, '$.id') = ?
      )
      ORDER BY thread.rowid DESC LIMIT 1
    `).get(connectionId, runId);
    return row ? JSON.parse(row.body) : null;
  }

  listForThread(kind, threadId, limit = 100) {
    const select = 'SELECT body FROM documents WHERE kind=? AND thread_id=? ORDER BY rowid DESC';
    const rows = limit === null ? this.db.prepare(select).all(kind, threadId)
      : this.db.prepare(select + ' LIMIT ?').all(kind, threadId, Math.min(Math.max(limit, 1), 200));
    return rows.map(row => JSON.parse(row.body));
  }
  assertExecutorReady(agentId) {
    const threads = this.list('thread');
    this.reconcileMatrixOwnAgentStops(threads);
    if (this.list('local_reply_process').some(record => record.agentId === agentId && record.uncertain)
      || threads.some(thread => thread.runs.some(run => run.stopUnconfirmed && (run.localAgentId || 'codex') === agentId)) || this.list('play_job').some(job => job.backend === agentId && ['unknown', 'stopping'].includes(job.status)) || this.list('agent_card_execution_fence').some(job => job.backend === agentId)) throw new APIError(409, 'local_agent_stop_unconfirmed', t('servererrors.localAgentStopUnconfirmed'));
  }

  reconcileMatrixOwnAgentStops(threads = this.list('thread')) {
    for (const thread of threads) {
      if (thread.purpose !== matrixOwnAgentPurpose) continue;
      let changed = false;
      for (const run of thread.runs) {
        if (!run.stopUnconfirmed || !matrixAgentProcessAbsent(run.matrixOwnAgentPid)) continue;
        run.stopUnconfirmed = false; run.requiresReconciliation = false; run.status = 'blocked';
        run.error = '原私聊 Agent 进程已退出，本次回复没有完成';
        thread.summary = run.error; this.event(thread, 'recovery', run.error, { runId: run.id }); changed = true;
      }
      if (changed) { this.refreshThread(thread); thread.updatedAt = now(); this.put('thread', thread); }
    }
  }

  put(kind, value, { historical = false } = {}) {
    value = this.vault ? this.vault.redact(value) : value;
    const ordered = !historical && orderedConversationKinds.has(kind);
    const write = () => {
      if (ordered) this.conversationOrder.record(kind, value, this.get(kind, value.id));
      this.db.prepare('INSERT INTO documents(kind,id,body,thread_id) VALUES(?,?,?,?) ON CONFLICT(kind,id) DO UPDATE SET body=excluded.body,thread_id=excluded.thread_id')
        .run(kind, value.id, JSON.stringify(value), value.threadId || null);
      if (kind === 'thread') this.materialIndex.update(value);
    };
    if ((ordered || kind === 'thread') && !this.transactionDepth) this.transaction(write); else write();
    this.secureFiles();
    return value;
  }

  delete(kind, key) {
    const remove = () => {
      this.db.prepare('DELETE FROM documents WHERE kind=? AND id=?').run(kind, key);
      if (kind === 'thread') {
        this.materialIndex.removeThread.run(key);
        this.conversationOrder.remove.run(key);
      }
    };
    if (kind === 'thread' && !this.transactionDepth) this.transaction(remove); else remove();
  }

  transaction(fn) {
    const depth=this.transactionDepth || 0,savepoint=`personal_${depth}`;
    this.db.exec(depth ? `SAVEPOINT ${savepoint}` : 'BEGIN IMMEDIATE');this.transactionDepth=depth+1;
    try {const result=fn();this.db.exec(depth ? `RELEASE SAVEPOINT ${savepoint}` : 'COMMIT');return result;}
    catch(error){this.db.exec(depth ? `ROLLBACK TO SAVEPOINT ${savepoint}` : 'ROLLBACK');if(depth)this.db.exec(`RELEASE SAVEPOINT ${savepoint}`);throw error;}
    finally{this.transactionDepth=depth;}
  }

  idempotent(route, key, input, fn, previousInput) {
    if (typeof key !== 'string' || key.length < 8 || key.length > 160) {
      throw new APIError(400, 'bad_request', t('servererrors.clientIdInvalid'));
    }
    const fingerprint = digest(JSON.stringify(input));
    return this.transaction(() => {
      const previous = this.db.prepare('SELECT fingerprint,body FROM idempotency WHERE route=? AND key=?').get(route, key);
      if (previous) {
        if (previous.fingerprint !== fingerprint &&
            (previousInput === undefined || previous.fingerprint !== digest(JSON.stringify(previousInput)))) {
          throw new APIError(409, 'idempotency_conflict', t('servererrors.idempotencyConflict'));
        }
        return JSON.parse(previous.body);
      }
      const result = this.vault.redact(fn());
      this.db.prepare('INSERT INTO idempotency(route,key,fingerprint,body) VALUES(?,?,?,?)').run(route, key, fingerprint, JSON.stringify(result));
      return result;
    });
  }

  replay(route, key, input) {
    if (typeof key !== 'string' || key.length < 8 || key.length > 160) throw new APIError(400, 'bad_request', t('servererrors.clientIdInvalid'));
    const previous = this.db.prepare('SELECT fingerprint,body FROM idempotency WHERE route=? AND key=?').get(route, key);
    if (!previous) return { found: false };
    if (previous.fingerprint !== digest(JSON.stringify(input))) throw new APIError(409, 'idempotency_conflict', t('servererrors.idempotencyConflict'));
    return { found: true, value: JSON.parse(previous.body) };
  }

  updateThread(threadId, fn) {
    return this.transaction(() => {
      const thread = this.require('thread', threadId);
      fn(thread);
      this.refreshThread(thread);
      thread.updatedAt = now();
      return this.put('thread', thread);
    });
  }

  event(thread, type, text, extra = {}) {
    thread.events.push({ id: id('evt'), type, text, createdAt: now(), ...extra });
  }

  unresolved(run) {
    return isRunUnresolved(run);
  }

  groupTaskState(thread, run) {
    if (!run.groupTask || run.phase === 'conversation_reconcile' || (thread.taskTeam && run.phase === 'reconcile' && run.externalTaskId)) return 'ready';
    const member = thread.members.find(item => item.contactId === run.contactId);
    const accepted = run.participantMemberships.find(item => item.contactId === run.contactId);
    if (!member || member.membershipId !== accepted?.membershipId || thread.responsePolicies[run.contactId] === 'manual') return 'membership_changed';
    let waiting = false;
    for (const prerequisiteId of run.groupTask.prerequisiteRunIds) {
      const prior = thread.runs.find(item => item.id === prerequisiteId && item.messageId === run.messageId);
      if (prior && (isActiveRunStatus(prior.status) || this.unresolved(prior))) waiting = true;
      else if (prior?.status !== 'completed' || !thread.messages.some(message =>
        message.runId === prior.id && message.role === 'assistant' && message.text?.trim() && message.recipientIds?.includes(run.contactId))) return 'missing_result';
    }
    return waiting ? 'waiting' : 'ready';
  }

  mayHaveQueuedRuns() {
    return Boolean(this.possibleQueue.get());
  }

  nextQueuedRun(thread, eligible = () => true) {
    if (thread.kind === 'group') {
      return thread.runs.find((run, index) => run.status === 'queued' && this.groupTaskState(thread, run) === 'ready' && eligible(run) && !thread.runs.slice(0, index).some(previous =>
        previous.contactId === run.contactId && (isActiveRunStatus(previous.status) || this.unresolved(previous)))) || null;
    }
    let index = thread.runs.findIndex((run) => run.status === 'queued');
    // A recovered DSH turn must reclaim its continuation before its approved
    // MCP child can run. Only a fresh timer tick can yield its queue position.
    const waitingTick = run => run.agentSchedule && !run.dshWaitingFor;
    const ownerIndex = thread.runs.findIndex(run => run.status === 'queued' && !run.agentSchedule);
    if (ownerIndex >= 0 && !thread.runs.slice(0, ownerIndex).some(run => (isProcessingRunStatus(run.status) || run.status === 'needs_input') || this.unresolved(run) || (run.status === 'queued' && !waitingTick(run)))) index = ownerIndex;
    if (index < 0 || thread.runs.slice(0, index).some((run) => (isProcessingRunStatus(run.status) || run.status === 'needs_input') || this.unresolved(run) || (run.status === 'queued' && (!waitingTick(run) || thread.runs[index].agentSchedule)))) return null;
    return eligible(thread.runs[index]) ? thread.runs[index] : null;
  }

  refreshThread(thread) {
    for (const run of thread.runs) {
      if (run.status !== 'queued' || !run.groupTask) continue;
      const state = this.groupTaskState(thread, run);
      if (state !== 'membership_changed' && state !== 'missing_result') continue;
      run.status = 'blocked';
      run.finishedAt = now();
      if (thread.taskTeam?.runIds?.includes(run.id)) run.taskTeamBlock = state;
      run.error = state === 'membership_changed' ? '伙伴已离开群聊、重新加入或暂停回应，这一步没有执行。' : groupTaskMissingResult;
      thread.summary = run.error;
      this.event(thread, 'blocked', run.error, { runId: run.id });
    }
    const unknown = thread.runs.find((run) => this.unresolved(run) && !run.cancelPending);
    const stopping = thread.runs.find(run => run.cancelPending);
    const queued = thread.runs.filter((run) => run.status === 'queued');
    const active = thread.runs.find((run) => isProcessingRunStatus(run.status));
    const pending = thread.runs.find((run) => run.status === 'needs_input');
    if (unknown) {
      thread.status = 'unknown';
      thread.summary = queued.length ? '原任务结果尚未确认；补充已保存，核查后再继续' : unknown.error || '远端执行尚未确认，请先核查原任务';
    } else if (stopping) {
      thread.status = 'running'; thread.summary = '已请求停止，正在确认本机助手退出';
    } else if (active) {
      thread.status = active.status;
      if (queued.length) thread.summary = '补充已保存，会在当前运行结束后接着处理';
    } else if (pending) {
      thread.status = 'needs_input';
      if (queued.length) thread.summary = '等待核对当前预览；补充已保存，之后接着处理';
    } else if (queued.length) {
      thread.status = 'queued';
      thread.summary = queued.length > 1 || thread.runs.length > 1 ? '补充已保存，会按顺序接着处理' : '等待开始';
    } else if (thread.runs.length) thread.status = thread.runs.at(-1).status;
  }

  createThread(input) {
    const thread = {
      id: id('thr'), title: input.text.split('\n')[0].slice(0, 60) || '整理资料',
      status: 'queued', summary: '等待开始', createdAt: now(), updatedAt: now(),
      messages: [], runs: [], artifacts: [], decisions: [], events: [], memoryIds: input.memoryIds || [],
    };
    this.appendRun(thread, input);
    return this.put('thread', thread);
  }

  appendRun(thread, input, preparedTarget) {
    if (thread.taskTeam?.finishedAt) throw new APIError(409, 'task_team_finished', t('servererrors.taskTeamFinished'));
    if (thread.runs.some((run) => (thread.kind !== 'group' || run.contactId === input.contactId) && (this.unresolved(run) || run.requiresReconciliation))) {
      throw new APIError(409, 'unknown_execution', t('servererrors.unknownExecution'));
    }
    const pending = thread.runs.filter((run) => run.status === 'needs_input' && (thread.kind !== 'group' || run.contactId === input.contactId));
    if (!input.preservePending && (!input.reuseMessageId || (thread.kind === 'group' && input.contactId))) for (const previous of pending) {
      previous.status = 'cancelled'; previous.finishedAt = now(); previous.cancellationReason = '用户补充了要求，旧预览已失效';
      for (const decision of thread.decisions.filter((item) => item.runId === previous.id && item.state === 'pending')) {
        decision.state = 'cancelled'; decision.version += 1; decision.cancellationReason = previous.cancellationReason;
      }
      this.event(thread, 'cancelled', previous.cancellationReason, { runId: previous.id });
    }
    const message = input.reuseMessageId ? thread.messages.find((item) => item.id === input.reuseMessageId) : {
      id: id('msg'), role: 'user', text: input.text, createdAt: now(),
      attachments: (input.attachments || []).map((item) => ({ id: id('att'), name: item.name, text: item.text, size: item.media?.size ?? Buffer.byteLength(item.text), ...(item.media ? { media: item.media } : {}) })),
    };
    if (!input.reuseMessageId) thread.messages.push(message);
    const run = { id: id('run'), status: 'queued', mode: input.mode || 'codex', connectionId: input.connectionId || null,
      localAgentId: input.localAgentId || 'codex',
      ...(input.executionSnapshot ? { executionSnapshot: structuredClone(input.executionSnapshot) } : {}),
      ...(input.resourceLinksSnapshot ? { resourceLinksSnapshot: structuredClone(input.resourceLinksSnapshot) } : {}),
      ...(input.projectSnapshot ? { projectSnapshot: structuredClone(input.projectSnapshot) } : {}),
      ...(input.workingProject ? { workingProject: structuredClone(input.workingProject) } : {}),
      ...(input.managedOnce && { managedOnce: true }),
      ...(input.sharedGroup ? { sharedGroup: structuredClone(input.sharedGroup) } : {}),
      ...(input.groupOrigin ? { groupOrigin: structuredClone(input.groupOrigin) } : {}),
      ...(input.groupTask ? { groupTask: structuredClone(input.groupTask) } : {}),
      ...(input.contactId ? { contactId: input.contactId, contactSnapshot: input.contactSnapshot,
        participantSnapshot: input.participantSnapshot, conversationSnapshot: input.conversationSnapshot, visibleAfterMessageId: input.visibleAfterMessageId,
        responsePolicy: input.responsePolicy, imPolicy: input.imPolicy, participantMemberships: input.participantMemberships } : {}),
      messageId: message.id, memoryIds: input.memoryIds || thread.memoryIds || [], createdAt: now(),
      action: input.action || null, phase: 'prepare', deliveryState: 'not_sent', actionState: 'not_started', verificationState: 'not_started' };
    if (input.contactId && input.contactSnapshot && run.mode === 'connection') {
      const connection = preparedTarget ?? this.require('connection', run.connectionId);
      if (connection.type === 'a2a') {
        // This record is private: accepting Send binds chat to this exact transport,
        // without inventing an approval or exposing credential references to the UI.
        const binding = input.connectionIdentityId ? this.get('message_identity', input.connectionIdentityId) : connectionIdentity(connection);
        if (binding) this.put('message_identity', { ...binding, id: run.id });
      }
    }
    thread.runs.push(run);
    thread.status = 'queued'; thread.summary = '等待开始'; thread.updatedAt = now();
    this.event(thread, 'queued', run.mode === 'local' ? '已排队：本地整理，无需模型' : '任务已排队', { runId: run.id });
    this.refreshThread(thread);
    return run;
  }

  saveArtifact(threadId, runId, title, body, source) {
    body = this.vault.redactString(body);
    const artifact = { id: id('art'), threadId, runId, title, mimeType: 'text/markdown', size: Buffer.byteLength(body),
      sha256: digest(body), createdAt: now(), source, body };
    this.put('artifact', artifact);
    const readback = this.require('artifact', artifact.id);
    if (digest(readback.body) !== artifact.sha256) throw new Error('Artifact readback mismatch');
    artifact.verifiedAt = now();
    this.put('artifact', artifact);
    const { body: _body, ...metadata } = artifact;
    return metadata;
  }

  // Neither public reads nor desktop actions have a remote reconciliation
  // endpoint. Keep uncertain attempts visible and never replay them.
  interruptHostOperation(thread, run, status = 'failed') {
    if (run.mode !== 'connection') return false;
    const request = this.get('mcp_request', run.id);
    if (!request?.web && !request?.uiTarget) return false;
    const attempt = this.get('decision_attempt', run.id);
    if (run.deliveryState === 'sending') run.deliveryState = 'unknown';
    if (run.actionState === 'running') run.actionState = 'unknown';
    run.status = status;
    run.requiresReconciliation = false;
    run.finishedAt = now();
    run.error = request.uiTarget ? (attempt ? '本机操作中断，部分步骤可能已执行。请先核对，不会自动重试。' : '本机操作已停止，未执行。')
      : !attempt ? '网页请求已停止，未发出。' : run.action?.toolName === 'web_search'
      ? '搜索中断，可能已计费。不会自动重发。' : '网页请求中断，不会自动重发。';
    if (attempt && attempt.state === 'claimed') this.put('decision_attempt', { ...attempt, state: 'unknown' });
    const decision = thread.decisions.find(item => item.runId === run.id && item.state === 'decided');
    if (decision) {
      decision.deliveryState = run.deliveryState;
      decision.actionState = run.actionState;
    }
    thread.summary = run.error;
    thread.status = status;
    this.event(thread, status, run.error, { runId: run.id });
    return true;
  }

  recover() {
    for (const thread of this.list('thread')) {
      let changed = false;
      for (const message of thread.messages) {
        if (message.steering?.state === 'sending') { message.steering.state = 'unknown'; changed = true; }
      }
      for (const decision of thread.decisions) if (decision.kind === 'acp_permission' && decision.state === 'pending') {
        decision.state = 'cancelled'; decision.version++; changed = true;
      }
      for (const run of thread.runs) {
        // Only DSH can reclaim a parked tool call after a process restart.
        const ui = run.mode === 'connection' && ['needs_input', 'queued'].includes(run.status) && this.get('mcp_request', run.id);
        if (ui?.uiTarget && !thread.runs.some(parent => parent.id === ui.parentRunId && parent.localAgentId === 'dsh' &&
            parent.dshWaitingFor === run.id && ['queued', 'running'].includes(parent.status))) {
          for (const card of thread.decisions.filter(d => d.runId === run.id && d.state === 'pending')) {
            card.state = 'cancelled'; card.version++;
          }
          this.interruptHostOperation(thread, run, 'cancelled');
          changed = true; continue;
        }
        const stoppedBeforePrompt = thread.purpose === matrixOwnAgentPurpose && run.stopUnconfirmed && !Number.isSafeInteger(run.matrixOwnAgentPid);
        if (!isProcessingRunStatus(run.status) && !run.cancelPending && !stoppedBeforePrompt) continue;
        delete run.remoteReconnecting;
        if (run.mode === 'codex' && run.localAgentId === 'dsh' && run.status === 'running' &&
            !run.cancelPending && run.dshWaitingFor && !run.requiresReconciliation &&
            this.get('mcp_request', run.dshWaitingFor)?.parentRunId === run.id &&
            thread.runs.some(child => child.id === run.dshWaitingFor && child.mode === 'connection')) {
          // Wait on the original operation, never redispatch it after a restart.
          run.status = 'queued';
          this.event(thread, 'recovery', '继续等待原工具请求', { runId: run.id });
          changed = true; continue;
        }
        if (thread.purpose === matrixOwnAgentPurpose) {
          const uncertain = Number.isSafeInteger(run.matrixOwnAgentPid) && !matrixAgentProcessAbsent(run.matrixOwnAgentPid);
          run.status = uncertain ? 'unknown' : 'blocked';
          run.stopUnconfirmed = uncertain; run.requiresReconciliation = uncertain;
          run.finishedAt = now(); run.error = '服务重启中断了本次私聊 Agent 回复'; thread.summary = run.error;
          this.event(thread, 'recovery', run.error, { runId: run.id }); changed = true; continue;
        }
        if (thread.purpose === 'federated_tool' && this.get('mcp_request', run.id)?.federatedCallId && !this.get('decision_attempt', run.id)
          && !run.cancelPending && !run.stopUnconfirmed && !run.requiresReconciliation && run.deliveryState === 'not_sent') {
          run.status = 'queued'; run.phase = 'prepare'; delete run.finishedAt; delete run.error;
          this.event(thread, 'recovery', '恢复未派发的联邦工具操作，等待核对原授权', { runId: run.id }); changed = true; continue;
        }
        if (thread.federatedAgentScope && run.federatedCallId) {
          const attempted = this.get('federated_call_attempt', run.federatedCallId);
          if (!attempted && !run.cancelPending && !run.stopUnconfirmed) {
            run.status = 'queued'; run.phase = 'prepare'; delete run.finishedAt; delete run.error;
            this.event(thread, 'recovery', '恢复联邦调用的原排队记录，尚未派发', { runId: run.id }); changed = true; continue;
          }
          run.stopUnconfirmed = true;
          run.requiresReconciliation = true;
        }
        const input=this.get('conversation_input',run.id);
        if (run.directoryDispatch && run.cancelPending) run.directoryCancelled = true;
        const dispatchedWithoutReceipt = run.directoryDispatch && ['prepared', 'not_sent'].includes(input?.state);
        if(input && !dispatchedWithoutReceipt && !run.cancelPending && !run.stopUnconfirmed){run.status='queued';run.phase=input.state==='prepared'?'prepare':'conversation_reconcile';delete run.finishedAt;delete run.error;this.event(thread,'recovery','核对原会话回执；已发送的输入不会重发',{runId:run.id});changed=true;continue;}
        if (run.workingProject?.locationRevision > 0 && run.status === 'running' && !run.directoryDispatch &&
            run.deliveryState === 'not_sent' && !run.cancelPending && !run.stopUnconfirmed && !run.requiresReconciliation) {
          run.status = 'queued'; run.phase = 'prepare'; delete run.startedAt; delete run.error;
          this.event(thread, 'recovery', '恢复尚未派发的目录任务，重新核实原目录', { runId: run.id });
          changed = true; continue;
        }
        const unclaimed = thread.decisions.find(item => item.runId === run.id && !['provider_approval', 'chat_action', 'acp_permission'].includes(item.kind) && item.state === 'decided' && item.decision?.choice === 'approve');
        if (run.mode === 'connection' && run.remoteToolRound > 0 && run.remoteToolResults?.length === run.remoteToolRound
          && run.remoteRounds?.length === run.remoteToolRound && run.phase === 'prepare' && run.deliveryState === 'not_sent'
          && !run.externalTaskId && !run.cancelPending && !run.stopUnconfirmed && !run.requiresReconciliation) {
          run.status = 'queued'; delete run.finishedAt; delete run.error;
          this.event(thread, 'recovery', '恢复尚未派发的工具后续轮次', { runId: run.id }); changed = true; continue;
        }
        if (run.mode === 'connection' && !run.cancelPending && !run.stopUnconfirmed && !run.requiresReconciliation
          && unclaimed?.deliveryState === 'not_sent' && this.get('decision_identity', unclaimed.id)?.payloadHash
          && !this.get('decision_attempt', run.id) && !run.externalTaskId
          && (!run.deliveryState || run.deliveryState === 'not_sent') && (!run.actionState || run.actionState === 'not_started')) {
          run.status = 'queued'; run.phase = 'prepare'; delete run.finishedAt; delete run.error;
          this.event(thread, 'recovery', '原操作尚未派发，恢复排队并重新核对授权', { runId: run.id }); changed = true; continue;
        }
        if (this.interruptHostOperation(thread, run)) { changed = true; continue; }
        if (thread.taskTeam && run.mode === 'connection' && run.phase === 'prepare' && run.deliveryState === 'not_sent'
          && !run.externalTaskId && !run.cancelPending && !run.stopUnconfirmed && !run.requiresReconciliation && !this.get('decision_attempt', run.id)) {
          run.status = 'queued'; delete run.finishedAt; delete run.error;
          this.event(thread, 'recovery', '恢复尚未发送的原任务步骤', { runId: run.id }); changed = true; continue;
        }
        if (thread.taskTeam && run.mode === 'connection' && run.externalTaskId && !run.cancelPending && !run.stopUnconfirmed) {
          run.status = 'queued'; run.phase = 'reconcile'; run.requiresReconciliation = true;
          delete run.finishedAt; delete run.error;
          this.event(thread, 'recovery', '恢复核查原远端任务', { runId: run.id }); changed = true; continue;
        }
        if (thread.taskTeam && run.mode === 'connection') run.requiresReconciliation = true;
        if (run.cancelPending || run.sharedGroup && run.mode === 'codex') { run.stopUnconfirmed = true; run.requiresReconciliation = true; run.cancelPending = false; }
        run.status = run.mode === 'local' ? 'blocked' : 'unknown';
        run.error = run.mode === 'local' ? '服务重启中断了本地整理，可重试' : '服务重启时任务尚未确认结果；先核查，避免重复执行';
        run.finishedAt = now();
        if (run.deliveryState === 'sending') run.deliveryState = 'unknown';
        if (run.actionState === 'running') run.actionState = 'unknown';
        thread.status = run.status; thread.summary = run.error;
        const decision = thread.decisions.find((item) => item.runId === run.id && !['provider_approval', 'chat_action', 'acp_permission'].includes(item.kind) && item.state === 'decided');
        if (decision) {
          decision.deliveryState = run.deliveryState;
          decision.actionState = run.actionState;
          decision.verificationState = 'unknown';
        }
        this.event(thread, 'recovery', run.error, { runId: run.id });
        changed = true;
      }
      if (changed) { this.refreshThread(thread); thread.updatedAt = now(); this.put('thread', thread); }
    }
    this.reconcileMatrixOwnAgentStops();
  }

  close() {
    if (!this.db) return;
    this.vault?.close();
    this.db.close(); this.db = null;
    this.lockDb.close(); this.lockDb = null;
  }
}
