import { t } from './i18n.mjs';
import { blocksTaskTeamFinish, runUsage } from './run-phase.mjs';
import { APIError, now } from './store.mjs';
import { isOpenTaskTeamFor } from './task-identity.mjs';

const decisionCardView = decision => ({ id: decision.id, state: decision.state, title: decision.title, createdAt: decision.createdAt });
const proposalCardView = decision => ({ ...decisionCardView(decision), decision: decision.decision ? { choice: decision.decision.choice } : null,
  taskTeamDraft: { title: decision.taskTeamDraft.title,
    steps: (decision.taskTeamDraft.steps || []).map(step => ({ contactId: step.contactId, instruction: step.instruction })) } });
const clip = (text, max) => (typeof text === 'string' && text.length > max ? text.slice(0, max) + '…' : text);

function runView(run) {
  const state = { id: run.id, status: run.status,
    ...(run.cancelPending && { cancelPending: true }), ...(run.requiresReconciliation && { requiresReconciliation: true }),
    ...(run.stopUnconfirmed && { stopUnconfirmed: true }) };
  // A plain follow-up can still block finishing. It contributes no plan step, identity or transcript.
  if (!run.groupTask) return state;
  // Only first-party executor receipts are part of the work projection.
  const usage = run.mode === 'codex' && run.usage?.scope === 'run' && run.usage.source === run.localAgentId
    ? runUsage(run.localAgentId, run.usage) : undefined;
  return { ...state, ...(usage && { usage }), contactId: run.contactId, groupTask: run.groupTask,
    ...(run.contactSnapshot && { contactSnapshot: { id: run.contactSnapshot.id, name: run.contactSnapshot.name } }),
    ...(run.progress && { progress: { phase: run.progress.phase, text: clip(run.progress.text, 200), updatedAt: run.progress.updatedAt } }),
    ...(run.error && { error: clip(run.error, 200) }) };
}

function teamView(thread, deliveries) {
  const team = thread.taskTeam;
  const messages = new Set(deliveries.map(pin => pin.messageId));
  const artifacts = new Set(deliveries.map(pin => pin.artifactId));
  return {
    id: thread.id, title: thread.title, updatedAt: thread.updatedAt,
    taskTeam: { sourceThreadId: team.sourceThreadId, sourceMessageId: team.sourceMessageId ?? null,
      // Legacy teams without runIds use all their group steps on both the card and the work list.
      ...(Array.isArray(team.runIds) && { runIds: team.runIds }), ...(team.finishedAt && { finishedAt: team.finishedAt }),
      ...(team.outcome && { outcome: team.outcome }), deliveries },
    runs: thread.runs.filter(run => run.groupTask || blocksTaskTeamFinish(run) || run.stopUnconfirmed).map(runView),
    messages: thread.messages.filter(message => messages.has(message.id) && artifacts.has(message.artifactId))
      .map(message => ({ id: message.id, artifactId: message.artifactId, text: clip(message.text, 400),
        attachments: (message.attachments || []).map(attachment => ({ name: attachment.name })) })),
    artifacts: thread.artifacts.filter(artifact => artifacts.has(artifact.id))
      .map(artifact => ({ id: artifact.id, title: artifact.title, createdAt: artifact.createdAt })),
    decisions: thread.decisions.filter(decision => decision.state === 'pending').map(decisionCardView),
  };
}

function sourceIndex(thread) {
  const decisions = new Map(), receipts = new Map(), proposals = [];
  for (const decision of thread.decisions) {
    if (!decision.taskTeamDraft) continue;
    const id = decision.result?.threadId;
    if (id && !decisions.has(id)) decisions.set(id, decision);
    if (!id && decision.state === 'pending') proposals.push(decision);
  }
  for (const message of thread.messages) {
    const id = message.taskTeamReceipt?.threadId;
    if (id && !receipts.has(id)) receipts.set(id, message.id);
  }
  return { thread, decisions, receipts, proposals };
}

function matchesPin(report, threadId, pin, artifact) {
  return report?.threadId === threadId && Boolean(pin.runId) && report.runId === pin.runId &&
    artifact?.runId === pin.runId &&
    (!pin.messageId || pin.messageId === report.messageId);
}

// PersonalStore uses JSON.stringify. This prefix includes taskTeam, taskTeamDraft and
// taskTeamReceipt. A text match is only a candidate, never authority to view a thread.
const candidateFilter = `kind='thread' AND instr(body, '"taskTeam') > 0`;

export class AgentWork {
  #projection;
  #expiry;

  constructor(store) {
    this.store = store;
    this.version = store.db.prepare('SELECT total_changes() AS writes, data_version AS commits FROM pragma_data_version');
    // SQLite maintains this sparse index on writes. Polls visit candidate rows in
    // the existing rowid order without scanning every conversation body.
    store.db.exec(`CREATE INDEX IF NOT EXISTS documents_agent_work ON documents(kind) WHERE ${candidateFilter}`);
    this.candidates = store.db.prepare(`SELECT body FROM documents WHERE ${candidateFilter} ORDER BY rowid DESC`);
    // The material index already checks the message audience, completed run and verified
    // report when a thread changes. Check ownership and author visibility when building the projection.
    this.report = store.db.prepare(`
      SELECT a.thread_id AS threadId, json_extract(a.body, '$.runId') AS runId,
        json_extract(m.metadata, '$.source.messageId') AS messageId,
        seen.id IS NOT NULL AS seen
      FROM documents a
      JOIN library_materials m ON m.id='report:' || a.thread_id || ':' || a.id AND m.thread_id=a.thread_id
      LEFT JOIN documents author ON author.kind='contact' AND author.id=json_extract(m.metadata,'$.authorId')
      LEFT JOIN documents seen ON seen.kind='agent_work_seen' AND seen.id=a.id
      WHERE a.kind='artifact' AND a.id=? AND COALESCE(json_extract(author.body,'$.externalGuest'),0)=0
    `);
  }

  // HTTP polling and click-time lookup often read the very same state.
  // total_changes covers local writes (including triggers), data_version
  // covers commits by other connections. Never reuse a transaction's view.
  // A new credential can appear without a database write. Reuse encoded
  // bytes only when the vault was empty and is still empty. Otherwise
  // redact the small projection again against the current secret set.
  responseJSON() {
    const { db, vault } = this.store;
    // The projection consists only of plain JSON. With no active secrets,
    // encoding can consume it directly without copying every field first.
    const encode = data => JSON.stringify(vault.secrets.size ? vault.redact(data) : data);
    if (db.isTransaction !== false) return encode(this.list());
    const { writes, commits } = this.version.get();
    const prior = this.#projection;
    if (prior && prior.writes === writes && prior.commits === commits) {
      return prior.encoded && !vault.secrets.size ? prior.encoded : encode(prior.data);
    }

    this.clearProjection();
    const data = this.list();
    const encoded = encode(data);
    // Hold at most one short-lived projection per workspace.
    if (Buffer.byteLength(encoded) <= 2 * 1024 * 1024) {
      this.#projection = { writes, commits, data, encoded: vault.secrets.size ? undefined : encoded };
      this.#expiry = setTimeout(() => this.clearProjection(), 15_000);
      this.#expiry.unref();
    }
    return encoded;
  }

  clearProjection() {
    clearTimeout(this.#expiry);
    this.#projection = undefined;
  }

  list() {
    const sources = new Map(), teams = [], bySource = new Map();
    for (const row of this.candidates.iterate()) {
      const thread = JSON.parse(row.body);
      if (!thread.memberIds?.includes('self')) continue;
      sources.set(thread.id, sourceIndex(thread));
      if (!thread.taskTeam) continue;
      teams.push(thread);
      const sourceId = thread.taskTeam.sourceThreadId;
      if (!bySource.has(sourceId)) bySource.set(sourceId, []);
      bySource.get(sourceId).push(thread);
    }

    const seen = new Set(), byTeam = new Map();
    const tasks = teams.map(thread => {
      const threadId = thread.taskTeam.sourceThreadId;
      const source = sources.get(threadId);
      const decision = source?.decisions.get(thread.id);
      const receiptMessageId = source?.receipts.get(thread.id);
      const artifacts = new Map(thread.artifacts.map(artifact => [artifact.id, artifact]));
      const deliveries = [];
      for (const pin of thread.taskTeam.deliveries || []) {
        const report = this.report.get(pin.artifactId);
        if (!matchesPin(report, thread.id, pin, artifacts.get(pin.artifactId))) continue;
        deliveries.push({ runId: pin.runId, step: pin.step, artifactId: pin.artifactId, messageId: report.messageId, at: pin.at });
        if (report.seen) seen.add(pin.artifactId);
      }
      const task = { team: teamView(thread, deliveries), decision: decision ? decisionCardView(decision) : undefined,
        origin: { threadId, ...(decision && { decisionId: decision.id, decisionPending: decision.state === 'pending' }),
          ...(receiptMessageId && { receiptMessageId }) } };
      byTeam.set(thread.id, task);
      return task;
    });

    for (const { thread, proposals } of sources.values()) {
      for (const decision of proposals) {
        // Keep a matching manual team and proposal on one row. The approval path uses the same identity check.
        const twin = bySource.get(thread.id)?.find(team => isOpenTaskTeamFor(team, thread, decision.taskTeamDraft, decision.createdAt));
        const task = twin && byTeam.get(twin.id);
        if (task && !task.origin.supersededProposalId) { task.origin.supersededProposalId = decision.id; continue; }
        tasks.push({ team: null, decision: proposalCardView(decision), origin: { threadId: thread.id, decisionId: decision.id, decisionPending: true } });
      }
    }
    return { tasks, seen: [...seen] };
  }

  markSeen(artifactId) {
    const report = this.report.get(artifactId);
    const thread = report && this.store.get('thread', report.threadId);
    const artifact = thread?.artifacts.find(item => item.id === artifactId);
    const visible = thread?.memberIds?.includes('self') && thread.taskTeam?.deliveries?.some(pin =>
      pin.artifactId === artifactId && matchesPin(report, thread.id, pin, artifact));
    if (!visible) throw new APIError(404, 'not_found', t('servercore.workspace.deliveryNotFound'));
    if (!report.seen) this.store.put('agent_work_seen', { id: artifactId, seenAt: now() });
    return { seen: true };
  }
}
