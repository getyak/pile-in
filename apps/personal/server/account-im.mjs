import { GUIDE_NAME } from './guide-name.mjs';
// Logical conversations belong to a Friends account. Physical source/thread
// pairs are execution routes and import cursors, never Scout's public identity.
import { digest } from './store.mjs';

export const accountSource = 'pile-in-account';
export const scoutAgent = 'pile-in-scout';
export const dialogAgent = 'pile-in-dialog';
export const scoutThread = 'scout';
const appearance = { color: 'teal', icon: 'auto', avatar: null, avatarAgent: 'agentroom' };
const guide = { id: scoutAgent, name: GUIDE_NAME, description: '', status: 'ready', appearance };
// Keep the append sequence for synchronization and read counts. Imported
// Scout history uses event time, with the append sequence breaking ties.
// Some older publishers used +0000 instead of +00:00. Never let a
// previously accepted date produce a NULL key that breaks tuple pagination.
const timestamp = "json_extract(payload,'$.createdAt')";
const eventTime = `coalesce(julianday(${timestamp}), julianday(substr(${timestamp},1,length(${timestamp}) - 2) || ':' || substr(${timestamp},-2)), 0)`;
const chronological = `${eventTime} DESC, sequence DESC`;
export const scoutMessageId = (executor, localThread, messageId) => digest(JSON.stringify([executor, localThread, messageId]));
const conversation = (source, thread, agent) => agent === scoutAgent ? [accountSource, scoutThread] : [source, thread];

// Only a committed, readable history tail may supply an inbox excerpt.
// null represents confirmed empty history. Metadata-only indexes omit preview.
export function historyPreview(payload) {
  if (!payload) return null;
  const { text, role, createdAt } = JSON.parse(payload);
  return { kind: 'text', text: text.slice(0, 160).replace(/[\uD800-\uDBFF]$/, ''), mine: role === 'user', at: Date.parse(createdAt) };
}

export class AccountIM {
  constructor(db) {
    this.db = db;
    db.exec(`
      CREATE TABLE IF NOT EXISTS account_im_events (
        sequence INTEGER PRIMARY KEY AUTOINCREMENT, owner TEXT NOT NULL, source TEXT NOT NULL, thread TEXT NOT NULL,
        executor TEXT NOT NULL, local_thread TEXT NOT NULL, local_id TEXT, client_id TEXT,
        message_id TEXT NOT NULL, payload TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1,
        UNIQUE(owner,executor,local_thread,local_id), UNIQUE(owner,executor,client_id),
        UNIQUE(owner,source,thread,message_id),
        FOREIGN KEY(owner,executor) REFERENCES mobile_sources(owner,source_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS account_im_order ON account_im_events(owner,source,thread,sequence);
      CREATE INDEX IF NOT EXISTS account_im_scout_time ON account_im_events(owner,source,thread,${eventTime},sequence);
      CREATE VIEW IF NOT EXISTS account_im_routes AS
        SELECT t.* FROM mobile_source_threads t JOIN mobile_source_thread_indexes i
          ON i.owner=t.owner AND i.source_id=t.source_id AND i.active=t.generation
        WHERE t.account_kind IS NOT NULL AND t.history_version IS NOT NULL;
    `);
  }

  route(owner, source, thread) {
    return this.db.prepare('SELECT * FROM account_im_routes WHERE owner=? AND source_id=? AND thread_id=?').get(owner, source, thread);
  }

  scouts(owner) {
    return this.db.prepare(`SELECT r.*,m.agents FROM account_im_routes r JOIN mobile_sources m
      ON r.owner=m.owner AND r.source_id=m.source_id WHERE r.owner=? AND r.agent_id=? ORDER BY m.rowid,r.thread_id`).all(owner, scoutAgent);
  }

  catalog(owner, sources) {
    const routes = this.scouts(owner);
    if (!routes.length) return sources;
    const result = sources.map(source => ({ ...source, agents: source.agents.filter(agent => agent.id !== scoutAgent) }));
    const online = routes.some(route => sources.some(source => source.id === route.source_id && source.webChat?.online));
    result.push({ id: accountSource, name: 'Pile In', agents: [guide], webChat: { online },
      updatedAt: new Date(Math.max(...routes.map(route => route.updated_at))).toISOString() });
    return result;
  }

  // A request remains bound to the same executor across retries, even if
  // presence changes between enqueue, status and cancellation.
  executor(owner, clientId, online) {
    const prior = this.db.prepare(`SELECT source_id,thread_id FROM owned_workspace_sends
      WHERE owner=? AND agent_id=? AND client_id=?`).get(owner, scoutAgent, clientId);
    const routes = this.scouts(owner);
    if (prior) return routes.find(r => r.source_id === prior.source_id && r.thread_id === prior.thread_id);
    const ready = r => JSON.parse(r.agents).some(a => a.id === scoutAgent && a.status === 'ready');
    return routes.find(r => ready(r) && online(r)) ?? routes.find(ready) ?? routes.find(online) ?? routes[0];
  }

  prune(owner, source, { removingSource = false } = {}) {
    const orphan = `e.owner=? AND e.executor=? AND (? OR NOT EXISTS
      (SELECT 1 FROM account_im_routes r WHERE r.owner=e.owner AND r.source_id=e.executor AND r.thread_id=e.local_thread
       AND (r.agent_id=?)=(e.source=?)))`;
    const args = [owner, source, Number(removingSource), scoutAgent, accountSource];
    // Scout replies from multiple Macs share one read prefix. Count only the
    // deleted replies inside that prefix, before the source FK can cascade.
    const key = `workspace/${accountSource}/${scoutThread}`;
    const read = this.db.prepare('SELECT sequence FROM friend_conversation_reads WHERE owner=? AND key=?').get(owner, key);
    if (read?.sequence > 0 && this.db.prepare(`SELECT 1 FROM account_im_events e WHERE ${orphan} AND e.source=? LIMIT 1`)
      .get(...args, accountSource)) {
      const { removed } = this.db.prepare(`SELECT count(*) AS removed FROM (
        SELECT owner,source,executor,local_thread FROM account_im_events
        WHERE owner=? AND source=? AND thread=? AND json_extract(payload,'$.role')='assistant'
        ORDER BY sequence LIMIT ?
      ) e WHERE ${orphan}`).get(owner, accountSource, scoutThread, read.sequence, ...args);
      if (removed) this.db.prepare('UPDATE friend_conversation_reads SET sequence=sequence-? WHERE owner=? AND key=?')
        .run(removed, owner, key);
    }
    this.db.prepare(`DELETE FROM account_im_events AS e WHERE ${orphan}`).run(...args);
  }

  bumpHistory(owner, source) {
    this.db.prepare(`UPDATE mobile_source_thread_indexes SET history_revision=history_revision+1
      WHERE owner=? AND source_id=?`).run(owner, source);
  }

  // Imported snapshots may replace a prefix when delivery metadata changes.
  // They cannot truncate the account log or reorder another executor's messages.
  ingest(route, first) {
    const { owner, source_id: executor, thread_id: localThread, agent_id: agent } = route;
    const [source, thread] = conversation(executor, localThread, agent);
    const rows = this.db.prepare(`SELECT payload,position FROM workspace_history WHERE owner=? AND source_id=?
      AND thread_id=? AND staged=0 AND position>=? ORDER BY position`);
    const insert = this.db.prepare(`INSERT INTO account_im_events
      (owner,source,thread,executor,local_thread,local_id,message_id,payload) VALUES (?,?,?,?,?,?,?,?)
      ON CONFLICT(owner,executor,local_thread,local_id) DO UPDATE SET payload=excluded.payload, revision=revision+1
      WHERE payload<>excluded.payload`);
    for (const row of rows.iterate(owner, executor, localThread, first)) {
      const message = JSON.parse(row.payload);
      const id = agent === scoutAgent ? scoutMessageId(executor, localThread, message.id) : message.id;
      if (message.outgoingClientId) {
        const pending = this.db.prepare(`SELECT sequence,message_id,payload FROM account_im_events
          WHERE owner=? AND executor=? AND local_thread=? AND client_id=?`).get(owner, executor, localThread, message.outgoingClientId);
        if (pending) {
          const accepted = JSON.parse(pending.payload);
          const payload = JSON.stringify({ ...message, id: pending.message_id, text: accepted.text, createdAt: accepted.createdAt });
          this.db.prepare(`UPDATE account_im_events SET local_id=?,payload=?,revision=revision+1
            WHERE sequence=? AND payload<>?`).run(message.id, payload, pending.sequence, payload);
          continue;
        }
      }
      // Coalesce only the generated welcome, never equal user-authored messages.
      if (agent === scoutAgent && row.position === 1 && message.role === 'assistant' &&
          message.text.startsWith('嗨，我是') && this.db.prepare(`SELECT 1 FROM account_im_events
            WHERE owner=? AND source=? AND thread=? AND json_extract(payload,'$.text')=? AND executor<>? LIMIT 1`)
            .get(owner, source, thread, message.text, executor)) continue;
      insert.run(owner, source, thread, executor, localThread, message.id, id, JSON.stringify({ ...message, id }));
    }
  }

  accept(route, clientId, text, now) {
    const { owner, source_id: executor, thread_id: localThread, agent_id: agent } = route;
    const [source, thread] = conversation(executor, localThread, agent);
    const id = 'im_' + digest(JSON.stringify([owner, source, thread, clientId]));
    const payload = JSON.stringify({ id, role: 'user', text, createdAt: new Date(now).toISOString(),
      queued: true, executionState: 'waiting-agent', outgoingClientId: clientId });
    this.db.prepare(`INSERT INTO account_im_events
      (owner,source,thread,executor,local_thread,client_id,message_id,payload) VALUES (?,?,?,?,?,?,?,?)`)
      .run(owner, source, thread, executor, localThread, clientId, id, payload);
    this.touch(route, now);
    this.bumpHistory(owner, executor);
  }

  // The index row carries the ordering and pagination key for every activity
  // source, so a conversation cannot rank by one clock and page by another.
  touch(route, at) {
    if (!Number.isFinite(at) || at <= 0) return;
    this.db.prepare(`UPDATE mobile_source_threads SET updated_at=?
      WHERE owner=? AND source_id=? AND thread_id=? AND agent_id=? AND generation=? AND updated_at<?`)
      .run(at, route.owner, route.source_id, route.thread_id, route.agent_id, route.generation, at);
  }

  // A canceled queued send removes its queued event, so restore the ordering
  // key to the later of the remaining activity and the value before acceptance.
  restoreActivity(route, agent, prior) {
    const { owner, source_id: executor, thread_id: localThread } = route;
    const [source, thread] = conversation(executor, localThread, agent);
    this.bumpHistory(owner, executor);
    const remaining = this.summary(owner, source, thread).updatedAt;
    // Rows written before prior_activity existed have no baseline to restore.
    // Keeping the acceptance time is consistent with the detail view; writing
    // zero would move the conversation to 1970.
    if (!Number.isFinite(prior) && remaining === 0) return;
    const at = Math.max(remaining, Number.isFinite(prior) ? prior : 0);
    if (at <= 0) return;
    this.db.prepare(`UPDATE mobile_source_threads SET updated_at=?
      WHERE owner=? AND source_id=? AND thread_id=? AND agent_id=? AND generation=? AND updated_at>?`)
      .run(at, route.owner, route.source_id, route.thread_id, route.agent_id, route.generation, at);
  }

  // Only committed earlier messages from other executors belong here. The
  // current Mac already supplies its own local turns to the model.
  context(owner, executor, clientId) {
    const current = this.db.prepare('SELECT sequence FROM account_im_events WHERE owner=? AND executor=? AND client_id=?')
      .get(owner, executor, clientId);
    if (!current) return [];
    const rows = this.db.prepare(`SELECT payload FROM account_im_events WHERE owner=? AND source=? AND thread=?
      AND sequence<? AND executor<>? AND local_id IS NOT NULL ORDER BY ${chronological} LIMIT 100`)
      .all(owner, accountSource, scoutThread, current.sequence, executor);
    const history = [];
    let remaining = 240_000;
    for (const row of rows) {
      remaining -= Buffer.byteLength(row.payload);
      if (remaining < 0) break;
      const { id, role, text, createdAt } = JSON.parse(row.payload);
      history.unshift({ id, role, text, createdAt });
    }
    return history;
  }

  summary(owner, source, thread) {
    const row = this.db.prepare(`SELECT max(sequence) AS tail, sum(revision) AS revision,
      count(*) FILTER (WHERE json_extract(payload,'$.role')='assistant') AS replies
      FROM account_im_events WHERE owner=? AND source=? AND thread=?`).get(owner, source, thread);
    const tail = this.db.prepare(`SELECT payload FROM account_im_events
      WHERE owner=? AND source=? AND thread=? ORDER BY ${source === accountSource ? chronological : 'sequence DESC'} LIMIT 1`).get(owner, source, thread);
    const preview = historyPreview(tail?.payload);
    return { historyVersion: digest(JSON.stringify(source === accountSource ? ['time-v1', row] : row)), readSequence: row.replies, updatedAt: preview?.at ?? 0, preview };
  }

  scout(owner, online) {
    const routes = this.scouts(owner);
    if (!routes.length) return;
    const state = this.summary(owner, accountSource, scoutThread);
    return { sourceId: accountSource, sourceName: 'Pile In', agentId: scoutAgent, id: scoutThread,
      title: GUIDE_NAME, online, appearance, accountKind: 'scout', ...state,
      readBaseline: Math.min(state.readSequence, routes[0].read_baseline ?? 0) };
  }

  read(owner, input, online, route, conflict) {
    const { sourceId, threadId, agentId, beforeMessageId, afterHash } = input;
    const key = [owner, sourceId, threadId];
    const state = this.summary(...key);
    const version = state.historyVersion;
    // The conversation list uses max(event activity, indexed activity); the
    // detail must expose the same ordering clock.
    const updatedAt = Math.max(state.updatedAt, route?.updated_at ?? 0);
    const base = { id: threadId, agentId, title: route?.title ?? GUIDE_NAME, updatedAt: new Date(updatedAt).toISOString() };
    const scope = 'owner=? AND source=? AND thread=?';
    const scout = sourceId === accountSource;
    let boundary = '';
    const params = [...key];
    if (beforeMessageId !== undefined) {
      if (typeof beforeMessageId !== 'string' || afterHash !== undefined) throw conflict();
      const cursor = this.db.prepare(`SELECT sequence,${eventTime} AS at FROM account_im_events WHERE ${scope} AND message_id=?`).get(...key, beforeMessageId);
      if (!cursor) throw conflict();
      boundary = scout ? `AND (${eventTime},sequence)<(?,?)` : 'AND sequence<?';
      if (scout) params.push(cursor.at);
      params.push(cursor.sequence);
    } else {
      base.readSequence = state.readSequence;
      base.readBaseline = Math.min(base.readSequence, route?.read_baseline ?? this.scouts(owner)[0]?.read_baseline ?? 0);
    }
    const messages = [];
    if (afterHash === version) return { online, version, delta: true, thread: { ...base, messages } };
    const rows = this.db.prepare(`SELECT payload FROM account_im_events WHERE ${scope} ${boundary}
      ORDER BY ${scout ? chronological : 'sequence DESC'} LIMIT 101`).all(...params);
    let remaining = 240_000;
    for (const row of rows) {
      remaining -= Buffer.byteLength(row.payload) + 1;
      if (remaining < 0 || messages.length === 100) break;
      messages.unshift(JSON.parse(row.payload));
    }
    return { online, version, thread: { ...base, messages,
      ...(rows.length > messages.length && { truncated: true, historyCursor: messages[0].id }) } };
  }
}
