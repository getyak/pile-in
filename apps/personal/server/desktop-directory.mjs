import { randomUUID } from 'node:crypto';
import { assistantReadPosition } from './unread.mjs';

const validId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
const label = value => typeof value === 'string' && !/(?:[a-z]+:\/\/|[\\/]|[\x00-\x1f\x7f])/i.test(value)
  ? value.trim().slice(0, 80).replace(/[\uD800-\uDBFF]$/, '').trimEnd() : '';
const count = n => Number.isSafeInteger(n) && n >= 0;

// A connector without a custom label may use the hostname (or "host 的工具")
// as its name. Apply this check before truncation, including derived DM names.
export function directoryName(value, connection) {
  const fallback = connection?.type === 'mcp' ? 'MCP' : 'A2A';
  if (!connection) return label(value);
  let host;
  try { host = new URL(connection.url).hostname.toLowerCase(); } catch { /* No URL for some native integrations. */ }
  if (host && typeof value === 'string' && value.toLowerCase().includes(host)) return fallback;
  return label(value) || fallback;
}

export function directoryContactName(store, contact, value = contact.name) {
  const binding = contact.binding;
  return directoryName(value, binding?.type === 'connection' ? store.get('connection', binding.connectionId) : undefined);
}

// Only display metadata crosses this boundary. In particular a connection name
// can default to its URL, and a legacy task title can contain the user's prompt.
export function desktopRows(store, routed, accountIM = false) {
  const rows = [];
  const names = new Map();
  for (const person of store.list('contact')) {
    if (accountIM && person.systemRole === 'guide') continue;
    if (person.id === 'self' || !validId(person.id) || person.externalGuest || person.groupLegacy ||
        !['agent', 'human'].includes(person.kind)) continue;
    const name = directoryContactName(store, person);
    if (!name) continue;
    names.set(person.id, { name, kind: person.kind });
    rows.push({ kind: person.kind, id: person.id, name });
  }
  for (const connection of store.list('connection')) {
    if (!validId(connection.id)) continue;
    const kind = connection.type === 'mcp' ? 'mcp' : 'a2a';
    rows.push({ kind, id: connection.id, name: directoryName(connection.name, connection) });
  }
  for (const thread of store.list('thread')) {
    if (routed.has(thread.id) || !validId(thread.id) || !['direct', 'group'].includes(thread.kind) ||
        thread.purpose || thread.sharedAgent || thread.federatedAgentScope || thread.friendAgentGrant ||
        thread.taskTeam?.finishedAt) continue;
    const members = (thread.memberIds ?? []).filter(id => id !== 'self');
    const peer = thread.kind === 'direct' && members.length === 1 ? names.get(members[0]) : undefined;
    const name = thread.kind === 'direct' ? (members.length === 1 ? peer?.name :
      label(members.map(id => names.get(id)?.name).filter(Boolean).join(' ↔ '))) : label(thread.title);
    if (!name) continue;
    const { readSequence, readBaseline } = assistantReadPosition(store, thread);
    rows.push({ kind: thread.kind, id: thread.id, name, updatedAt: Math.max(0, Date.parse(thread.updatedAt) || 0),
      readSequence, readBaseline, ...(thread.kind === 'direct' && { peerKind: peer?.kind ?? 'agent' }) });
  }
  return rows.sort((a, b) => a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id));
}

export async function publishDesktopRows(rows, previous, send) {
  const generation = randomUUID();
  // Keep individual requests within the existing authenticated JSON envelope.
  for (let offset = 0; offset < Math.max(1, rows.length); offset += 100) {
    await send({ generation, previous, batch: offset / 100, rows: rows.slice(offset, offset + 100), complete: offset + 100 >= rows.length });
  }
  return generation;
}

export class DesktopDirectory {
  constructor(db, { invalid, conflict, forbidden, changed }) {
    Object.assign(this, { db, invalid, conflict, forbidden, changed });
    db.exec(`
      CREATE TABLE IF NOT EXISTS desktop_indexes (
        owner TEXT, source TEXT, active TEXT, pending TEXT, next INTEGER,
        PRIMARY KEY(owner,source), FOREIGN KEY(owner,source) REFERENCES mobile_sources(owner,source_id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS desktop_rows (
        owner TEXT, source TEXT, generation TEXT, category TEXT, id TEXT, item TEXT NOT NULL,
        PRIMARY KEY(owner,source,generation,category,id),
        FOREIGN KEY(owner,source) REFERENCES desktop_indexes(owner,source) ON DELETE CASCADE
      );
      CREATE TEMP VIEW IF NOT EXISTS current_desktop_rows AS
        SELECT r.* FROM desktop_rows r JOIN desktop_indexes s ON r.owner=s.owner AND r.source=s.source AND r.generation=s.active;
    `);
  }

  generation(owner, source) {
    return this.db.prepare('SELECT active FROM desktop_indexes WHERE owner=? AND source=?').get(owner, source)?.active ?? null;
  }

  publish({ code: owner, device }, { sourceId: source, generation, previous, batch, complete, rows }) {
    if (!validId(source) || !validId(generation) || generation === previous || !(previous === null || validId(previous)) ||
        !count(batch) || typeof complete !== 'boolean' || !Array.isArray(rows) || rows.length > 100 ||
        (!complete && rows.length !== 100)) throw this.invalid();
    if (!this.db.prepare('SELECT 1 FROM mobile_sources WHERE owner=? AND source_id=? AND publisher_device=?')
      .get(owner, source, device)) throw this.forbidden();
    const state = this.db.prepare('SELECT * FROM desktop_indexes WHERE owner=? AND source=?').get(owner, source);
    if ((state?.active ?? null) !== previous) throw this.conflict();
    if (!batch) {
      this.db.prepare('DELETE FROM desktop_rows WHERE owner=? AND source=? AND generation IS NOT ?').run(owner, source, previous);
      this.db.prepare(`INSERT INTO desktop_indexes VALUES (?,?,NULL,?,0)
        ON CONFLICT(owner,source) DO UPDATE SET pending=excluded.pending,next=0`).run(owner, source, generation);
    } else if (state?.pending !== generation || state.next !== batch) throw this.conflict();
    const insert = this.db.prepare('INSERT OR IGNORE INTO desktop_rows VALUES (?,?,?,?,?,?)');
    for (const row of rows) {
      if (!row || !validId(row.id) || !label(row.name) || label(row.name) !== row.name) throw this.invalid();
      const { kind, id, name, updatedAt, readSequence, readBaseline } = row;
      const thread = kind === 'direct' || kind === 'group';
      const category = thread ? 'chat' : ['agent', 'human'].includes(kind) ? 'contact' : ['mcp', 'a2a'].includes(kind) ? 'connection' : null;
      if (!category || Object.keys(row).length !== (kind === 'direct' ? 7 : thread ? 6 : 3) ||
          kind === 'direct' && !['agent', 'human'].includes(row.peerKind) ||
          thread && (!count(updatedAt) || !count(readSequence) || !count(readBaseline) || readBaseline > readSequence)) throw this.invalid();
      const item = { kind, id, name };
      if (kind === 'direct') item.peerKind = row.peerKind;
      if (thread) {
        const prior = this.thread(owner, source, id);
        Object.assign(item, { updatedAt, readSequence, readBaseline: Math.min(readSequence, prior?.readBaseline ?? readBaseline) });
      }
      if (!insert.run(owner, source, generation, category, id, JSON.stringify(item)).changes) throw this.invalid();
    }
    if (!complete) {
      this.db.prepare('UPDATE desktop_indexes SET next=? WHERE owner=? AND source=?').run(batch + 1, owner, source);
    } else {
      this.db.prepare('UPDATE desktop_indexes SET active=pending,pending=NULL,next=NULL WHERE owner=? AND source=?').run(owner, source);
      this.db.prepare('DELETE FROM desktop_rows WHERE owner=? AND source=? AND generation<>?').run(owner, source, generation);
      this.changed(owner, source);
    }
    return { ok: true };
  }

  thread(owner, source, id) {
    const row = this.db.prepare("SELECT item FROM current_desktop_rows WHERE owner=? AND source=? AND category='chat' AND id=?").get(owner, source, id);
    return row && JSON.parse(row.item);
  }

  sources(owner, sources) {
    const active = new Map(this.db.prepare('SELECT source,active FROM desktop_indexes WHERE owner=? AND active IS NOT NULL').all(owner)
      .map(row => [row.source, row.active]));
    const read = this.db.prepare('SELECT category,item FROM current_desktop_rows WHERE owner=? AND source=? ORDER BY category,id');
    return sources.filter(source => active.has(source.id)).map(source => {
      const contacts = [], connections = [], chats = [];
      for (const row of read.all(owner, source.id)) {
        (row.category === 'chat' ? chats : row.category === 'contact' ? contacts : connections).push(JSON.parse(row.item));
      }
      return { id: source.id, name: source.name, contacts, connections, chats,
        agents: source.webChat ? source.agents.map(agent => agent.id) : [], online: Boolean(source.webChat?.online) };
    });
  }
}
