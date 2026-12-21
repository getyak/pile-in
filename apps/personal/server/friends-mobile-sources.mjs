import { AccountIM, historyPreview, accountSource, scoutAgent, scoutThread, dialogAgent } from './account-im.mjs';
import { randomBytes } from 'node:crypto';
import { readSharedAppearance } from './peer-avatars.mjs';
import { APIError, digest } from './store.mjs';
import { t } from './i18n.mjs';

const emptyHistory = digest('');
const proofLifetime = 60_000;
const discoveryOnlineWindow = 100_000;
const sourceIdPattern = /^[A-Za-z0-9_-]{1,128}$/;
export const mobileThreadIndexBatchSize = 50;
const invalid = () => new APIError(400, 'mobile_invalid_source', t('serverfriends.mobile.invalidSource'));
const absentProof = () => new APIError(401, 'mobile_proof_invalid', t('serverfriends.mobile.proofInvalid'));
const retiredSource = () => new APIError(403, 'mobile_source_retired', t('serverfriends.mobile.sourceRetired'));
const missingSource = () => new APIError(404, 'mobile_source_unavailable', t('serverfriends.mobile.sourceUnavailable'));
const changedIndex = () => new APIError(409, 'mobile_thread_index_changed', t('serverfriends.mobile.threadIndexChanged'));
const indexedId = value => typeof value === 'string' && sourceIdPattern.test(value);

// Both the badge and read acknowledgments must describe the same visible rows.
// A publisher can advertise newer metadata before its final history batch arrives.
const visibleThreads = `
  SELECT thread.source_id,thread.thread_id,thread.agent_id,thread.account_kind,thread.avatar_members,thread.group_members,thread.title,thread.updated_at,
    CASE WHEN thread.history_version IS NULL THEN thread.read_sequence ELSE COALESCE(tail.replies,0) END AS read_sequence,
    CASE WHEN thread.history_version IS NULL THEN thread.read_baseline
      ELSE min(COALESCE(thread.read_baseline,0),COALESCE(tail.replies,0)) END AS read_baseline,
    COALESCE(tail.hash,thread.history_version) AS history_version,
    CASE WHEN thread.account_kind IS NULL THEN tail.payload END AS preview_payload
  FROM mobile_source_thread_indexes index_state JOIN mobile_source_threads thread
    ON thread.owner=index_state.owner AND thread.source_id=index_state.source_id AND thread.generation=index_state.active
  LEFT JOIN workspace_history tail ON tail.rowid=(
    SELECT h.rowid FROM workspace_history h WHERE thread.history_version IS NOT NULL
      AND h.owner=thread.owner AND h.source_id=thread.source_id AND h.thread_id=thread.thread_id
      AND h.staged=0 AND h.agent_id=thread.agent_id ORDER BY h.position DESC LIMIT 1
  )`;

function matrixConnection(value) {
  if (value === undefined) return null;
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 2 ||
      typeof value.origin !== 'string' || value.origin.length > 300 ||
      typeof value.userId !== 'string' || !/^@[^:\s]+:[^\s]+$/.test(value.userId) || value.userId.length > 300) throw invalid();
  let url;
  try { url = new URL(value.origin); } catch { throw invalid(); }
  if (url.protocol !== 'https:' || value.origin !== url.origin) throw invalid();
  return JSON.stringify({ origin: url.origin, userId: value.userId });
}

function agentCatalog(agents) {
  if (!Array.isArray(agents) || agents.length > 102 ||
      agents.filter(agent => ![scoutAgent, dialogAgent].includes(agent?.id)).length > 100) throw invalid();
  const ids = new Set();
  return agents.map(agent => {
    if (!agent || typeof agent !== 'object' || Object.keys(agent).some(key => !['id', 'name', 'description', 'status', 'appearance'].includes(key)) ||
        !indexedId(agent.id) || ids.has(agent.id) ||
        typeof agent.name !== 'string' || !agent.name.trim() || agent.name.length > 80 ||
        typeof agent.description !== 'string' || agent.description.length > 400 ||
        typeof agent.status !== 'string' || agent.status.length > 40) throw invalid();
    const appearance = readSharedAppearance(agent.appearance);
    if (agent.appearance !== undefined && !appearance) throw invalid();
    ids.add(agent.id);
    return { id: agent.id, name: agent.name.trim(), description: agent.description, status: agent.status,
      ...(appearance && { appearance }) };
  });
}

export class FriendsMobileSources {
  constructor(db, clock, onChange, onHistoryChange) {
    this.db = db;
    this.clock = clock;
    this.onChange = onChange;
    this.onHistoryChange = onHistoryChange;
    db.exec(`
      CREATE TABLE IF NOT EXISTS mobile_source_proofs (
        proof_hash TEXT PRIMARY KEY, session_hash TEXT NOT NULL REFERENCES friend_login_sessions(token_hash) ON DELETE CASCADE,
        source_origin TEXT NOT NULL, expires_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS mobile_proof_expiry ON mobile_source_proofs(expires_at);
      CREATE TABLE IF NOT EXISTS mobile_sources (
        owner TEXT NOT NULL REFERENCES people(code), source_id TEXT NOT NULL, source_origin TEXT NOT NULL,
        source_name TEXT NOT NULL, agents TEXT NOT NULL, updated_at INTEGER NOT NULL,
        publisher_device TEXT,
        PRIMARY KEY(owner, source_id)
      );
      CREATE TABLE IF NOT EXISTS mobile_discovered_sources (
        owner TEXT NOT NULL REFERENCES people(code), source_id TEXT NOT NULL,
        source_name TEXT NOT NULL, agents TEXT NOT NULL, updated_at INTEGER NOT NULL,
        publisher_device TEXT NOT NULL, matrix_connection TEXT, PRIMARY KEY(owner, source_id)
      );
      CREATE TABLE IF NOT EXISTS mobile_discovery_publisher_retirements (
        owner TEXT NOT NULL REFERENCES people(code), publisher_device TEXT NOT NULL, PRIMARY KEY(owner,publisher_device)
      );
      CREATE TABLE IF NOT EXISTS mobile_source_retirements (
        owner TEXT NOT NULL REFERENCES people(code), source_id TEXT NOT NULL, origin_hash TEXT NOT NULL,
        PRIMARY KEY(owner, source_id)
      );
      CREATE INDEX IF NOT EXISTS mobile_source_retired_origin ON mobile_source_retirements(owner,origin_hash);
      CREATE TABLE IF NOT EXISTS mobile_source_portraits (
        owner TEXT NOT NULL REFERENCES people(code), source_id TEXT NOT NULL,
        agent_id TEXT NOT NULL, revision TEXT NOT NULL, png TEXT NOT NULL,
        PRIMARY KEY(owner,source_id,agent_id)
      );
      CREATE TABLE IF NOT EXISTS mobile_source_thread_indexes (
        owner TEXT NOT NULL, source_id TEXT NOT NULL, active TEXT, pending TEXT, next_batch INTEGER, pending_agents TEXT,
        PRIMARY KEY(owner,source_id), FOREIGN KEY(owner,source_id) REFERENCES mobile_sources(owner,source_id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS mobile_source_threads (
        owner TEXT NOT NULL, source_id TEXT NOT NULL, generation TEXT NOT NULL,
        thread_id TEXT NOT NULL, agent_id TEXT NOT NULL, title TEXT NOT NULL, updated_at INTEGER NOT NULL,
        read_sequence INTEGER, read_baseline INTEGER,
        PRIMARY KEY(owner,source_id,generation,thread_id),
        FOREIGN KEY(owner,source_id) REFERENCES mobile_sources(owner,source_id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS workspace_history (
        owner TEXT NOT NULL, source_id TEXT NOT NULL, thread_id TEXT NOT NULL, agent_id TEXT NOT NULL,
        position INTEGER NOT NULL, message_id TEXT NOT NULL, hash TEXT NOT NULL, payload TEXT NOT NULL,
        staged INTEGER NOT NULL, replies INTEGER NOT NULL,
        PRIMARY KEY(owner,source_id,thread_id,staged,position),
        UNIQUE(owner,source_id,thread_id,staged,message_id),
        FOREIGN KEY(owner,source_id) REFERENCES mobile_sources(owner,source_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS mobile_source_thread_order ON mobile_source_threads(owner,updated_at DESC,source_id DESC,thread_id DESC);
      CREATE TABLE IF NOT EXISTS mobile_source_migrations (
        name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL
      );
    `);
    const columns = db.prepare('PRAGMA table_info(mobile_sources)').all();
    if (!columns.some(column => column.name === 'publisher_device')) {
      db.exec('ALTER TABLE mobile_sources ADD COLUMN publisher_device TEXT');
    }
    if (!db.prepare('PRAGMA table_info(mobile_source_thread_indexes)').all().some(column => column.name === 'history_revision')) {
      db.exec('ALTER TABLE mobile_source_thread_indexes ADD COLUMN history_revision INTEGER NOT NULL DEFAULT 0');
    }
    const threadColumns = db.prepare('PRAGMA table_info(mobile_source_threads)').all().map(column => column.name);
    if (!threadColumns.includes('read_sequence')) db.exec('ALTER TABLE mobile_source_threads ADD COLUMN read_sequence INTEGER');
    if (!threadColumns.includes('history_version')) db.exec('ALTER TABLE mobile_source_threads ADD COLUMN history_version TEXT');
    if (!threadColumns.includes('account_kind')) db.exec('ALTER TABLE mobile_source_threads ADD COLUMN account_kind TEXT');
    if (!threadColumns.includes('audience')) db.exec('ALTER TABLE mobile_source_threads ADD COLUMN audience TEXT');
    this.im = new AccountIM(db);
    if (!threadColumns.includes('read_baseline')) db.exec('ALTER TABLE mobile_source_threads ADD COLUMN read_baseline INTEGER');
    if (!threadColumns.includes('group_members')) db.exec('ALTER TABLE mobile_source_threads ADD COLUMN group_members TEXT');
    if (!threadColumns.includes('avatar_members')) db.exec('ALTER TABLE mobile_source_threads ADD COLUMN avatar_members TEXT');
    this.migrateActivity();
  }

  // Rows written before activity updates followed accepted sends and committed
  // history may carry a stale ordering key. Reconcile them once without moving
  // any key backwards, then rely on the write paths to keep it current.
  migrateActivity() {
    const name = 'thread-activity-v2';
    if (this.db.prepare('SELECT 1 FROM mobile_source_migrations WHERE name=?').get(name)) return;
    const sources = this.db.prepare('SELECT owner,source_id FROM mobile_source_thread_indexes WHERE active IS NOT NULL').all();
    for (const row of sources) this.refreshActivity(row.owner, row.source_id);
    this.db.prepare('INSERT INTO mobile_source_migrations(name,applied_at) VALUES (?,?)').run(name, this.clock());
  }

  // A publisher can start uploading a new generation before acceptance or a
  // history append. Recheck only this source's active rows at the commit boundary.
  refreshActivity(owner, sourceId) {
    const rows = this.db.prepare(`SELECT t.owner,t.source_id,t.thread_id,t.agent_id,t.generation,
      t.account_kind,t.updated_at FROM mobile_source_threads t JOIN mobile_source_thread_indexes i
      ON i.owner=t.owner AND i.source_id=t.source_id AND i.active=t.generation
      WHERE t.owner=? AND t.source_id=? AND t.history_version IS NOT NULL`).all(owner, sourceId);
    const centralTail = this.db.prepare(`SELECT payload FROM account_im_events
      WHERE owner=? AND source=? AND thread=? ORDER BY sequence DESC LIMIT 1`);
    const committed = this.db.prepare(`SELECT payload FROM workspace_history
      WHERE owner=? AND source_id=? AND thread_id=? AND agent_id=? AND staged=0
      ORDER BY position DESC LIMIT 1`);
    const update = this.db.prepare(`UPDATE mobile_source_threads SET updated_at=?
      WHERE owner=? AND source_id=? AND thread_id=? AND agent_id=? AND generation=? AND updated_at<?`);
    for (const row of rows) {
      let activity = row.updated_at;
      const tail = committed.get(row.owner, row.source_id, row.thread_id, row.agent_id);
      if (tail) {
        const at = Date.parse(JSON.parse(tail.payload).createdAt);
        if (Number.isFinite(at) && at > activity) activity = at;
      }
      if (row.account_kind) {
        const [source, thread] = row.agent_id === scoutAgent
          ? [accountSource, scoutThread] : [row.source_id, row.thread_id];
        const event = centralTail.get(row.owner, source, thread);
        if (event) {
          const at = Date.parse(JSON.parse(event.payload).createdAt);
          if (Number.isFinite(at) && at > activity) activity = at;
        }
      }
      if (activity > row.updated_at) {
        update.run(activity, row.owner, row.source_id, row.thread_id, row.agent_id, row.generation, activity);
      }
    }
  }

  mint(sessionToken, sourceOrigin) {
    this.db.prepare('DELETE FROM mobile_source_proofs WHERE expires_at<=?').run(this.clock());
    const proof = randomBytes(32).toString('base64url');
    this.db.prepare('INSERT INTO mobile_source_proofs VALUES (?,?,?,?)')
      .run(digest(proof), digest(sessionToken), sourceOrigin, this.clock() + proofLifetime);
    return { proof };
  }

  verify(proof, sourceOrigin, sourceId) {
    if (sourceId !== undefined && (typeof sourceId !== 'string' || !sourceIdPattern.test(sourceId))) throw invalid();
    if (!proof) throw absentProof();
    const now = this.clock();
    const phone = this.db.prepare(`
      SELECT people.code, people.name, session.token_hash AS session_hash FROM mobile_source_proofs proof
      JOIN friend_login_sessions session ON session.token_hash=proof.session_hash
      JOIN people ON people.code=session.code
      WHERE proof.proof_hash=? AND proof.source_origin=? AND proof.expires_at>? AND session.expires_at>? AND session.browser=0
    `).get(digest(proof), sourceOrigin, now, now);
    if (!phone) throw absentProof();
    const profile = { code: phone.code, name: phone.name };
    if (sourceId && this.retired(profile.code, sourceId)) throw retiredSource();
    const active = sourceId && this.db.prepare('SELECT source_origin FROM mobile_sources WHERE owner=? AND source_id=?')
      .get(profile.code, sourceId);
    if (active && active.source_origin !== sourceOrigin) throw absentProof();
    if (!active && this.db.prepare('SELECT 1 FROM mobile_source_retirements WHERE owner=? AND origin_hash=?')
      .get(profile.code, digest(sourceOrigin))) throw retiredSource();
    return { profile, pairingSession: digest(JSON.stringify(['mobile-pairing-v1', sourceOrigin, sourceId ?? null, phone.session_hash])) };
  }

  retired(owner, sourceId) {
    return this.db.prepare('SELECT 1 FROM mobile_source_retirements WHERE owner=? AND source_id=?').get(owner, sourceId);
  }

  authorizeCardWrite(session, { sourceOrigin, sourceId, proof }) {
    if (typeof sourceId !== 'string' || !sourceIdPattern.test(sourceId)) throw invalid();
    const { profile } = this.verify(proof, sourceOrigin, sourceId);
    if (profile.code !== session.code) throw absentProof();
    const source = this.db.prepare('SELECT publisher_device FROM mobile_sources WHERE owner=? AND source_id=?')
      .get(session.code, sourceId);
    if (source?.publisher_device && source.publisher_device !== session.device) throw absentProof();
  }

  publish(owner, sourceOrigin, { sourceId, sourceName, agents }, publisherDevice) {
    this.checkCatalogSource(owner, sourceId, sourceName);
    const projection = agentCatalog(agents);
    const identifiers = new Set(projection.map(agent => agent.id));
    if (this.db.prepare('SELECT 1 FROM mobile_discovered_sources WHERE owner=? AND source_id=?').get(owner, sourceId)) {
      throw new APIError(409, 'mobile_source_changed', t('serverfriends.mobile.usePairedId'));
    }
    const present = this.db.prepare('SELECT source_name,agents FROM mobile_sources WHERE owner=? AND source_id=?').get(owner, sourceId);
    if (!present && this.db.prepare('SELECT count(*) AS count FROM mobile_sources WHERE owner=?').get(owner).count >= 20) throw invalid();
    const result = this.db.prepare(`
      INSERT INTO mobile_sources (owner,source_id,source_origin,source_name,agents,updated_at,publisher_device) VALUES (?,?,?,?,?,?,?)
      ON CONFLICT(owner,source_id) DO UPDATE SET source_name=excluded.source_name,
        agents=excluded.agents,updated_at=excluded.updated_at,publisher_device=excluded.publisher_device
      WHERE mobile_sources.source_origin=excluded.source_origin AND
        (mobile_sources.publisher_device IS NULL OR mobile_sources.publisher_device=excluded.publisher_device)
    `).run(owner, sourceId, sourceOrigin, sourceName.trim(), JSON.stringify(projection), this.clock(), publisherDevice);
    if (!result.changes) throw new APIError(409, 'mobile_source_changed', t('serverfriends.mobile.removeOldAddress'));
    const previousAgents = present && JSON.parse(present.agents);
    const agentsChanged = previousAgents && (previousAgents.length !== identifiers.size || previousAgents.some(agent => !identifiers.has(agent.id)));
    if (agentsChanged) {
      const index = this.db.prepare('SELECT pending FROM mobile_source_thread_indexes WHERE owner=? AND source_id=?').get(owner, sourceId);
      if (index?.pending) {
        this.db.prepare('DELETE FROM mobile_source_threads WHERE owner=? AND source_id=? AND generation=?').run(owner, sourceId, index.pending);
        this.db.prepare('UPDATE mobile_source_thread_indexes SET pending=NULL,next_batch=NULL,pending_agents=NULL WHERE owner=? AND source_id=?')
          .run(owner, sourceId);
      }
    }
    const removed = this.db.prepare(`
      DELETE FROM mobile_source_threads WHERE owner=? AND source_id=? AND agent_id NOT IN (SELECT value FROM json_each(?))
    `).run(owner, sourceId, JSON.stringify([...identifiers]));
    if (removed.changes) {
      this.pruneHistory(owner, sourceId);
      this.im.prune(owner, sourceId);
      this.onHistoryChange?.(owner, sourceId);
    }
    this.pruneAgentPortraits(owner, sourceId, projection);
    if (!present || present.source_name !== sourceName.trim() || present.agents !== JSON.stringify(projection) ||
        removed.changes) this.onChange?.(owner);
    const entry = this.db.prepare('SELECT active FROM mobile_source_thread_indexes WHERE owner=? AND source_id=?').get(owner, sourceId);
    return { ok: true, threadIndexGeneration: entry?.active ?? null, threadReadSequences: true, groupRosterVersion: 1, historyProtocol: 1, ...this.missingPortraits(owner, sourceId, projection) };
  }

  checkCatalogSource(owner, sourceId, sourceName) {
    if (!indexedId(sourceId) || sourceId === accountSource || typeof sourceName !== 'string' || !sourceName.trim() || sourceName.length > 80) throw invalid();
    if (this.retired(owner, sourceId)) throw retiredSource();
  }

  publishDiscovery(session, { sourceId, sourceName, agents, matrix }) {
    const { code, device } = session;
    this.checkCatalogSource(code, sourceId, sourceName);
    if (this.db.prepare('SELECT 1 FROM mobile_discovery_publisher_retirements WHERE owner=? AND publisher_device=?').get(code, device)) {
      throw retiredSource();
    }
    const projection = agentCatalog(agents);
    if (this.db.prepare('SELECT 1 FROM mobile_sources WHERE owner=? AND source_id=?').get(code, sourceId)) {
      throw new APIError(409, 'mobile_source_changed', t('serverfriends.mobile.alreadyPaired'));
    }
    const prior = this.db.prepare('SELECT source_name,agents,matrix_connection FROM mobile_discovered_sources WHERE owner=? AND source_id=?').get(code, sourceId);
    if (!prior && this.db.prepare('SELECT count(*) AS count FROM mobile_discovered_sources WHERE owner=?').get(code).count >= 20) throw invalid();
    const connection = matrixConnection(matrix);
    const catalog = JSON.stringify(projection);
    const changed = this.db.prepare(`
      INSERT INTO mobile_discovered_sources VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(owner,source_id) DO UPDATE SET source_name=excluded.source_name,
        agents=excluded.agents, updated_at=excluded.updated_at, matrix_connection=excluded.matrix_connection
      WHERE mobile_discovered_sources.publisher_device=excluded.publisher_device
    `).run(code, sourceId, sourceName.trim(), catalog, this.clock(), device, connection);
    if (!changed.changes) throw new APIError(409, 'mobile_source_changed', t('serverfriends.mobile.updateFromOriginal'));
    this.pruneAgentPortraits(code, sourceId, projection);
    if (!prior || prior.source_name !== sourceName.trim() || prior.agents !== catalog || prior.matrix_connection !== connection) {
      this.onChange?.(code);
    }
    return { ok: true, ...this.missingPortraits(code, sourceId, projection) };
  }

  pruneHistory(owner, sourceId) {
    this.db.prepare(`DELETE FROM workspace_history AS h WHERE h.owner=? AND h.source_id=? AND NOT EXISTS (
      SELECT 1 FROM mobile_source_threads t JOIN mobile_source_thread_indexes i
        ON i.owner=t.owner AND i.source_id=t.source_id AND i.active=t.generation
      WHERE t.owner=h.owner AND t.source_id=h.source_id AND t.thread_id=h.thread_id AND t.agent_id=h.agent_id
        AND t.history_version IS NOT NULL)`).run(owner, sourceId);
  }

  publishThreads(session, { sourceId, generation, previous, batch, threads, complete }) {
    if (!indexedId(sourceId) || !indexedId(generation) || (previous !== null && !indexedId(previous)) ||
        generation === previous || !Number.isSafeInteger(batch) || batch < 0 || typeof complete !== 'boolean' ||
        !Array.isArray(threads) || threads.length > mobileThreadIndexBatchSize || !complete && !threads.length) throw invalid();
    const owner = session.code;
    if (this.retired(owner, sourceId)) throw retiredSource();
    const source = this.db.prepare('SELECT agents,publisher_device FROM mobile_sources WHERE owner=? AND source_id=?').get(owner, sourceId);
    if (!source || source.publisher_device !== session.device) throw missingSource();
    const agents = new Set(JSON.parse(source.agents).map(agent => agent.id));
    const agentList = JSON.stringify([...agents].sort());
    const current = this.db.prepare('SELECT * FROM mobile_source_thread_indexes WHERE owner=? AND source_id=?').get(owner, sourceId);
    if ((current?.active ?? null) !== previous) throw changedIndex();
    if (batch === 0) {
      if (current?.pending === generation) throw changedIndex();
      this.db.prepare('DELETE FROM mobile_source_threads WHERE owner=? AND source_id=? AND generation IS NOT ?')
        .run(owner, sourceId, previous);
      this.db.prepare(`
        INSERT INTO mobile_source_thread_indexes(owner,source_id,active,pending,next_batch,pending_agents) VALUES (?,?,?,?,1,?)
        ON CONFLICT(owner,source_id) DO UPDATE SET pending=excluded.pending,next_batch=1,pending_agents=excluded.pending_agents
      `).run(owner, sourceId, previous, generation, agentList);
    } else if (current?.pending !== generation || current.next_batch !== batch || current.pending_agents !== agentList) {
      throw changedIndex();
    }
    const insert = this.db.prepare(`
      INSERT OR IGNORE INTO mobile_source_threads(owner,source_id,generation,thread_id,agent_id,title,updated_at,read_sequence,read_baseline,history_version,account_kind,audience,avatar_members,group_members)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    `);
    const prior = this.db.prepare(`
      SELECT read_baseline FROM mobile_source_threads WHERE owner=? AND source_id=? AND generation=? AND thread_id=?
    `);
    const checkpoints = [];
    const cursor = this.db.prepare(`SELECT position,hash FROM workspace_history WHERE owner=? AND source_id=?
      AND thread_id=? AND agent_id=? AND staged=? ORDER BY position DESC LIMIT 1`);
    for (const thread of threads) {
      // An oversized local transcript is not a withdrawal. Carry forward only
      // this publisher's previous row for the same thread and Agent.
      if (thread?.retainHistory === true) {
        if (!indexedId(thread.id) || !agents.has(thread.agentId) || Object.keys(thread).length !== 3) throw invalid();
        // Retained rows borrow the active clock at activation, since an accepted
        // send may be cancelled during upload. Negative timestamps are reserved
        // for staged rows and cannot be supplied by a publisher.
        this.db.prepare(`INSERT INTO mobile_source_threads
          (owner,source_id,generation,thread_id,agent_id,title,updated_at,read_sequence,read_baseline,history_version,account_kind,audience,avatar_members,group_members)
          SELECT owner,source_id,?,thread_id,agent_id,title,-1,read_sequence,read_baseline,history_version,account_kind,audience,avatar_members,group_members
          FROM mobile_source_threads WHERE owner=? AND source_id=? AND generation=? AND thread_id=? AND agent_id=?
          AND history_version IS NOT NULL`).run(generation, owner, sourceId, previous, thread.id, thread.agentId);
        continue;
      }
      if (!thread || typeof thread !== 'object' || Array.isArray(thread) ||
          Object.keys(thread).some(key => !['id', 'agentId', 'title', 'updatedAt', 'readSequence', 'readBaseline', 'historyVersion', 'accountKind', 'audience', 'avatarMembers', 'groupMembers'].includes(key)) ||
          !indexedId(thread.id) || !agents.has(thread.agentId) ||
          typeof thread.title !== 'string' || !thread.title.trim() || thread.title.length > 80 ||
          !Number.isSafeInteger(thread.updatedAt) || thread.updatedAt < 0 || thread.updatedAt > 8.64e15) throw invalid();
      if ((thread.agentId === dialogAgent) !== ['group','pair','human'].includes(thread.accountKind) ||
          (thread.agentId === dialogAgent ? typeof thread.audience !== 'string' || !/^[a-f0-9]{64}$/.test(thread.audience) :
            thread.audience !== undefined)) throw invalid();
      if ((thread.agentId === scoutAgent) !== (thread.accountKind === 'scout') ||
          thread.accountKind !== undefined && (!['scout', 'agent', 'human', 'group', 'pair'].includes(thread.accountKind) ||
            !thread.historyVersion)) throw invalid();
      // Group avatars carry the publisher's member identifiers; no other kind uses them.
      if (thread.avatarMembers !== undefined && (thread.accountKind !== 'group' || !Array.isArray(thread.avatarMembers) ||
          thread.avatarMembers.length < 1 || thread.avatarMembers.length > 9 ||
          thread.avatarMembers.some(id => !indexedId(id)) || new Set(thread.avatarMembers).size !== thread.avatarMembers.length)) throw invalid();
      // A portrait is a preview. Only an explicit, complete roster is displayed as membership.
      const roster = thread.groupMembers;
      if (roster !== undefined && (thread.accountKind !== 'group' || !Array.isArray(roster) ||
          !roster.length || roster.length > 31 || roster.some(person => !person || !indexedId(person.id) ||
            !['human', 'agent'].includes(person.kind) || typeof person.name !== 'string' || !person.name.trim() ||
            person.name.length > 80 || Object.keys(person).length !== 3) ||
          new Set(roster.map(p => p.id)).size !== roster.length ||
          JSON.stringify(roster.slice(0, 9).map(p => p.id)) !== JSON.stringify(thread.avatarMembers))) throw invalid();
      const { readSequence, readBaseline } = thread;
      if (readSequence !== undefined && (!Number.isSafeInteger(readSequence) || readSequence < 0) ||
          readBaseline !== undefined && (!Number.isSafeInteger(readBaseline) || readBaseline < 0 ||
            readSequence === undefined || readBaseline > readSequence)) throw invalid();
      if (thread.historyVersion !== undefined) {
        if (typeof thread.historyVersion !== 'string' || !/^[a-f0-9]{64}$/.test(thread.historyVersion) ||
            readSequence === undefined) throw invalid();
        const key = [owner, sourceId, thread.id, thread.agentId];
        const sealed = cursor.get(...key, 0);
        const staged = sealed?.hash !== thread.historyVersion && cursor.get(...key, 1);
        if (staged) checkpoints.push({ id: thread.id, ...staged, staged: true });
        else if (sealed) checkpoints.push({ id: thread.id, ...sealed });
      }
      // Seed old transcripts once with the publisher's existing local read position.
      const baseline = prior.get(owner, sourceId, previous, thread.id)?.read_baseline ??
        readBaseline ?? (readSequence === undefined ? null : 0);
      if (!insert.run(owner, sourceId, generation, thread.id, thread.agentId, thread.title.trim(), thread.updatedAt,
        readSequence ?? null, baseline, thread.historyVersion ?? null, thread.accountKind ?? null, thread.audience ?? null,
        thread.avatarMembers ? JSON.stringify(thread.avatarMembers) : null, roster ? JSON.stringify(roster) : null).changes) throw invalid();
    }
    if (!complete) {
      this.db.prepare('UPDATE mobile_source_thread_indexes SET next_batch=? WHERE owner=? AND source_id=?').run(batch + 1, owner, sourceId);
    } else {
      this.db.prepare(`UPDATE mobile_source_threads AS staged SET updated_at=(
        SELECT active.updated_at FROM mobile_source_threads AS active
        WHERE active.owner=staged.owner AND active.source_id=staged.source_id AND active.generation=?
          AND active.thread_id=staged.thread_id AND active.agent_id=staged.agent_id
      ) WHERE staged.owner=? AND staged.source_id=? AND staged.generation=? AND staged.updated_at=-1`)
        .run(previous, owner, sourceId, generation);
      this.db.prepare('UPDATE mobile_source_thread_indexes SET active=?,pending=NULL,next_batch=NULL,pending_agents=NULL WHERE owner=? AND source_id=?')
        .run(generation, owner, sourceId);
      this.db.prepare('DELETE FROM mobile_source_threads WHERE owner=? AND source_id=? AND generation<>?').run(owner, sourceId, generation);
      this.pruneHistory(owner, sourceId);
      this.im.prune(owner, sourceId);
      // A v1 transcript may already have the exact hash, so no new upload will follow.
      for (const route of this.db.prepare(`SELECT * FROM account_im_routes r WHERE owner=? AND source_id=?
        AND NOT EXISTS (SELECT 1 FROM account_im_events e WHERE e.owner=r.owner AND e.executor=r.source_id
          AND e.local_thread=r.thread_id AND e.local_id IS NOT NULL)`).all(owner, sourceId)) this.im.ingest(route, 1);
      this.refreshActivity(owner, sourceId);
      this.onHistoryChange?.(owner, sourceId);
      this.onChange?.(owner);
    }
    return { ok: true, ...(checkpoints.length && { checkpoints }) };
  }

  indexedThread(owner, sourceId, threadId) {
    return this.db.prepare(`
      ${visibleThreads}
      WHERE thread.owner=? AND thread.source_id=? AND thread.thread_id=?
    `).get(owner, sourceId, threadId);
  }

  hasThread(owner, sourceId, threadId) {
    if (sourceId === accountSource) return threadId === scoutThread && this.im.scouts(owner).length > 0;
    return Boolean(this.indexedThread(owner, sourceId, threadId));
  }

  // Sources that own at least one addressable workspace conversation. The
  // account-wide Scout thread belongs to the synthetic account source and
  // becomes addressable as soon as one executor publishes it.
  preferenceSources(owner) {
    const sources = this.db.prepare('SELECT source_id FROM mobile_source_thread_indexes WHERE owner=? AND active IS NOT NULL ORDER BY source_id')
      .all(owner).map(row => row.source_id);
    if (this.hasThread(owner, accountSource, scoutThread)) sources.push(accountSource);
    return sources;
  }

  threadReadSequence(owner, sourceId, threadId) {
    if (sourceId === accountSource || this.im.route(owner, sourceId, threadId)) return this.im.summary(owner, sourceId, threadId).readSequence;
    return this.indexedThread(owner, sourceId, threadId)?.read_sequence ?? undefined;
  }

  readThreadIndex(owner, sources, before) {
    if (before !== undefined && (!before || typeof before !== 'object' || Array.isArray(before) ||
        Object.keys(before).length !== 3 || !Number.isSafeInteger(before.updatedAt) || before.updatedAt < 0 ||
        !indexedId(before.sourceId) || !indexedId(before.threadId))) throw invalid();
    const sourcesById = new Map(sources.filter(source => source.webChat).map(source => [source.id, source]));
    const active = new Map(this.db.prepare('SELECT source_id,active,history_revision FROM mobile_source_thread_indexes WHERE owner=?').all(owner)
      .map(row => [row.source_id, [row.active, row.history_revision]]));
    const pins = this.db.prepare(`SELECT key FROM friend_conversation_preferences
      WHERE owner=? AND pinned=1 AND key GLOB 'workspace/*' ORDER BY key`).all(owner);
    const snapshot = digest(JSON.stringify([pins, [...sourcesById.values()].map(source =>
      [source.id, source.name, active.get(source.id), source.agents.map(agent => [agent.id, agent.appearance])])]));
    if (!sourcesById.size) return { threads: [], snapshot };
    const position = before ? 'AND (thread.updated_at,thread.source_id,thread.thread_id)<(?,?,?)' : '';
    // Pinned rows travel with page one and never consume a recent cursor slot.
    const page = pinned => this.db.prepare(`
      ${visibleThreads}
      WHERE thread.owner=? AND thread.agent_id<>'${scoutAgent}' AND thread.source_id IN (${[...sourcesById.keys()].map(() => '?').join(',')}) ${position}
        ${pins.length ? `AND ${pinned ? '' : 'NOT'} EXISTS (SELECT 1 FROM friend_conversation_preferences p
          WHERE p.owner=thread.owner AND p.key='workspace/'||thread.source_id||'/'||thread.thread_id AND p.pinned=1)` : ''}
      ORDER BY thread.updated_at DESC,thread.source_id DESC,thread.thread_id DESC LIMIT ${pinned ? -1 : 51}
    `).all(owner, ...sourcesById.keys(), ...(before ? [before.updatedAt, before.sourceId, before.threadId] : []));
    const rows = page(false);
    const firstPins = pins.length && !before ? page(true) : [];
    const threads = [...firstPins, ...rows.slice(0, 50)].map(row => {
      const source = sourcesById.get(row.source_id);
      const appearance = source.agents.find(agent => agent.id === row.agent_id)?.appearance;
      const central = row.account_kind && this.im.summary(owner, source.id, row.thread_id);
      const preview = central ? central.preview : historyPreview(row.preview_payload);
      return { sourceId: source.id, sourceName: source.name, online: source.webChat.online,
        id: row.thread_id, agentId: row.agent_id, title: row.title, updatedAt: row.updated_at,
        ...(row.history_version && { historyVersion: row.history_version }),
        ...(appearance && { appearance }),
        ...(row.read_sequence !== null && { readSequence: row.read_sequence, readBaseline: Math.min(row.read_baseline ?? 0, row.read_sequence) }),
        ...(central && { ...central, accountKind: row.account_kind, updatedAt: Math.max(central.updatedAt, row.updated_at),
          readBaseline: Math.min(central.readSequence, row.read_baseline ?? 0) }),
        ...(row.account_kind === 'group' && row.group_members && { groupMembers: JSON.parse(row.group_members) }),
        ...(row.account_kind === 'group' && row.avatar_members && { avatarMembers: JSON.parse(row.avatar_members) }),
        preview: preview ?? (row.history_version === emptyHistory ? null : undefined) };
    });
    const last = rows[49];
    const scout = !before && this.im.scout(owner, sourcesById.get(accountSource)?.webChat?.online ?? false);
    if (scout) threads.unshift(scout);
    return { threads, snapshot, ...(rows.length > 50 && { nextCursor: { updatedAt: last.updated_at, sourceId: last.source_id, threadId: last.thread_id } }) };
  }

  catalogRevision(owner) {
    const paired = this.db.prepare(`
      SELECT source_id,source_name,source_origin,publisher_device,agents FROM mobile_sources
      WHERE owner=? ORDER BY source_id
    `).all(owner);
    const discovered = this.db.prepare(`
      SELECT source_id,source_name,publisher_device,agents,matrix_connection FROM mobile_discovered_sources
      WHERE owner=? ORDER BY source_id
    `).all(owner);
    return digest(JSON.stringify([paired, discovered]));
  }

  list(owner, { includeOrigin = false, includeDiscovered = false, knownSourceIds } = {}) {
    if (typeof includeDiscovered !== 'boolean') throw invalid();
    if (knownSourceIds !== undefined && (!Array.isArray(knownSourceIds) || knownSourceIds.length > 100 ||
        knownSourceIds.some(id => typeof id !== 'string' || !sourceIdPattern.test(id)))) throw invalid();
    const rows = this.db.prepare('SELECT * FROM mobile_sources WHERE owner=? ORDER BY source_name,source_id').all(owner);
    const sources = rows.map(row => ({ id: row.source_id, name: row.source_name,
      ...(includeOrigin && row.source_origin && { origin: row.source_origin }),
      ...(!row.source_origin && { webChat: { online: false } }),
      agents: JSON.parse(row.agents), updatedAt: new Date(row.updated_at).toISOString() }));
    const result = { sources };
    if (includeDiscovered) {
      const pairedDevices = new Set(rows.map(row => row.publisher_device));
      const discovered = this.db.prepare('SELECT * FROM mobile_discovered_sources WHERE owner=? ORDER BY source_name,source_id').all(owner);
      result.matrixConnections = [...new Set(discovered.map(row => row.matrix_connection).filter(Boolean))]
        .map(connection => JSON.parse(connection));
      for (const row of discovered) {
        if (pairedDevices.has(row.publisher_device)) continue;
        sources.push({ id: row.source_id, name: row.source_name, agents: JSON.parse(row.agents),
          online: this.clock() - row.updated_at < discoveryOnlineWindow, updatedAt: new Date(row.updated_at).toISOString() });
      }
    }
    if (knownSourceIds) result.retiredSourceIds = [...new Set(knownSourceIds)].filter(id => this.retired(owner, id));
    return result;
  }

  pruneAgentPortraits(owner, sourceId, agents) {
    this.db.prepare(`
      DELETE FROM mobile_source_portraits WHERE owner=? AND source_id=? AND NOT EXISTS (
        SELECT 1 FROM json_each(?) WHERE json_extract(value, '$.id')=agent_id
          AND json_extract(value, '$.appearance.photo')=revision
      )
    `).run(owner, sourceId, JSON.stringify(agents));
  }

  missingPortraits(owner, sourceId, agents) {
    const wanted = agents.filter(agent => agent.appearance?.photo);
    if (!wanted.length) return {};
    const ready = new Set(this.db.prepare('SELECT agent_id FROM mobile_source_portraits WHERE owner=? AND source_id=?')
      .all(owner, sourceId).map(row => row.agent_id));
    return { missingPhotoAgentIds: wanted.filter(agent => !ready.has(agent.id)).map(agent => agent.id) };
  }

  avatarAgent(owner, sourceId, agentId) {
    if (!indexedId(sourceId) || !indexedId(agentId)) throw invalid();
    const source = this.db.prepare('SELECT agents,publisher_device FROM mobile_sources WHERE owner=? AND source_id=?').get(owner, sourceId) ??
      this.db.prepare('SELECT agents,publisher_device FROM mobile_discovered_sources WHERE owner=? AND source_id=?').get(owner, sourceId);
    const agent = source && JSON.parse(source.agents).find(agent => agent.id === agentId);
    if (!agent || this.retired(owner, sourceId)) throw missingSource();
    return { appearance: agent.appearance, device: source.publisher_device };
  }

  agentPortrait(owner, sourceId, agentId) {
    const { appearance } = this.avatarAgent(owner, sourceId, agentId);
    const portraitPng = appearance?.photo && this.db.prepare(
      'SELECT png FROM mobile_source_portraits WHERE owner=? AND source_id=? AND agent_id=? AND revision=?'
    ).get(owner, sourceId, agentId, appearance.photo)?.png;
    return { appearance, portraitPng };
  }

  publishAgentPortrait(session, { sourceId, agentId, revision }, png) {
    const { appearance, device } = this.avatarAgent(session.code, sourceId, agentId);
    if (session.device !== device) throw missingSource();
    if (!appearance?.photo || revision !== appearance.photo) throw changedIndex();
    const previous = this.db.prepare('SELECT revision,png FROM mobile_source_portraits WHERE owner=? AND source_id=? AND agent_id=?')
      .get(session.code, sourceId, agentId);
    if (previous?.revision === revision && previous.png === png) return { ok: true };
    this.db.prepare(`INSERT INTO mobile_source_portraits VALUES (?,?,?,?,?)
      ON CONFLICT(owner,source_id,agent_id) DO UPDATE SET revision=excluded.revision,png=excluded.png`)
      .run(session.code, sourceId, agentId, revision, png);
    this.onChange?.(session.code);
    return { ok: true };
  }

  remove(owner, sourceId) {
    if (typeof sourceId !== 'string' || sourceId === accountSource || !sourceIdPattern.test(sourceId)) throw invalid();
    const source = this.db.prepare('SELECT source_origin,publisher_device FROM mobile_sources WHERE owner=? AND source_id=?').get(owner, sourceId);
    if (source?.publisher_device) {
      this.db.prepare(`DELETE FROM mobile_source_portraits WHERE owner=? AND source_id IN
        (SELECT source_id FROM mobile_discovered_sources WHERE owner=? AND publisher_device=?)`)
        .run(owner, owner, source.publisher_device);
      this.db.prepare('INSERT OR IGNORE INTO mobile_discovery_publisher_retirements VALUES (?,?)')
        .run(owner, source.publisher_device);
      this.db.prepare('DELETE FROM mobile_discovered_sources WHERE owner=? AND publisher_device=?')
        .run(owner, source.publisher_device);
    }
    const discovery = this.db.prepare('DELETE FROM mobile_discovered_sources WHERE owner=? AND source_id=?').run(owner, sourceId);
    if (source || discovery.changes) {
      this.db.prepare('INSERT OR IGNORE INTO mobile_source_retirements(owner,source_id,origin_hash) VALUES (?,?,?)')
        .run(owner, sourceId, digest(source?.source_origin ?? ''));
      this.onChange?.(owner);
    }
    this.db.prepare('DELETE FROM mobile_source_portraits WHERE owner=? AND source_id=?').run(owner, sourceId);
    if (source) this.im.prune(owner, sourceId, { removingSource: true });
    this.db.prepare('DELETE FROM mobile_sources WHERE owner=? AND source_id=?').run(owner, sourceId);
    this.onHistoryChange?.(owner, sourceId);
    return { ok: true };
  }
}
