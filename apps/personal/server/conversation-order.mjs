const threadEvents = [
  ['messages', 'message'],
  ['runs', 'run'],
  ['decisions', 'decision'],
];

const linkKey = link => `link:${link.id}:${link.publicationVersion ?? link.version ?? 1}`;
const delivered = work => work?.status === 'completed' && Boolean(work.finalRevisionId);
const publishedProposal = proposal => proposal?.state && proposal.state !== 'draft';
const validDate = value => typeof value === 'string' && Number.isFinite(Date.parse(value));

/** Keep only identities and order here. Existing workspace documents remain authoritative for visibility and content. */
export class ConversationOrder {
  constructor(db) {
    db.exec(`CREATE TABLE IF NOT EXISTS conversation_order (
      thread_id TEXT NOT NULL, event_key TEXT NOT NULL, sequence INTEGER NOT NULL, at TEXT NOT NULL,
      PRIMARY KEY(thread_id, event_key), UNIQUE(thread_id, sequence)
    )`);
    this.append = db.prepare(`INSERT INTO conversation_order(thread_id, event_key, sequence, at)
      SELECT ?, ?, COALESCE(MAX(sequence), 0) + 1, ? FROM conversation_order WHERE thread_id = ?
      ON CONFLICT(thread_id, event_key) DO NOTHING`);
    this.list = db.prepare('SELECT event_key, sequence, at FROM conversation_order WHERE thread_id = ? ORDER BY sequence');
    this.remove = db.prepare('DELETE FROM conversation_order WHERE thread_id = ?');
  }

  record(kind, value, before) {
    const threadId = kind === 'thread' ? value.id : value.threadId;
    if (!threadId) return;
    const record = (key, createdAt) => this.append.run(threadId, key, validDate(createdAt) ? createdAt : new Date().toISOString(), threadId);

    switch (kind) {
      case 'thread':
        for (const [field, prefix] of threadEvents) {
          const existing = new Set(before?.[field]?.map(entry => entry.id));
          for (const entry of value[field] ?? []) {
            if (entry.id && !existing.has(entry.id)) record(`${prefix}:${entry.id}`, entry.createdAt);
          }
        }
        break;
      case 'creation_proposal':
        if (publishedProposal(value) && !publishedProposal(before)) record(`proposal:${value.id}`, value.publishedAt ?? value.createdAt);
        break;
      case 'capability_request':
        if (!before) record(`permission:${value.id}`, value.createdAt);
        break;
      case 'collaboration':
        if (!before) record(`work:${value.id}`, value.createdAt);
        if (delivered(value) && !delivered(before)) record(`delivery:${value.id}`, value.finishedAt);
        break;
      case 'artifact_link':
        if (value.state === 'active' && (before?.state !== 'active' || linkKey(before) !== linkKey(value))) {
          record(linkKey(value), value.createdAt);
        }
        break;
    }
  }

  project(thread, creation, { scoped = false } = {}) {
    const visible = new Set();
    for (const [field, prefix] of threadEvents) {
      for (const entry of thread[field] ?? []) visible.add(`${prefix}:${entry.id}`);
    }
    if (creation) {
      for (const proposal of creation.proposals) visible.add(`proposal:${proposal.id}`);
      for (const permission of creation.permissionRequests) visible.add(`permission:${permission.id}`);
      for (const work of creation.collaborations) {
        visible.add(`work:${work.id}`);
        if (work.status === 'completed') visible.add(`delivery:${work.id}`);
      }
      for (const link of creation.links) visible.add(linkKey(link));
    }
    const visibleOrder = this.list.all(thread.id).filter(row => visible.has(row.event_key));
    // Invitees get the same reading order with no holes that could reveal private publications.
    return Object.fromEntries(visibleOrder.map(({ event_key, sequence, at }, i) => [
      event_key, { sequence: scoped ? i + 1 : sequence, at },
    ]));
  }
}

export const orderedConversationKinds = new Set(['thread', 'creation_proposal', 'capability_request', 'collaboration', 'artifact_link']);
