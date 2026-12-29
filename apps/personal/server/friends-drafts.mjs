import { APIError } from './store.mjs';

const messageID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const draftEditIdentifier = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

// A list row can show the author's unsent words alongside the newest message. The account snapshot carries a short
// draft preview, and the conversation provides the full text.
const draftPreviewLimit = 120;
function draftPreview(text) {
  const collapsed = text.replace(/\s+/gu, ' ').trim();
  if (collapsed.length <= draftPreviewLimit) return collapsed;
  // Never cut a character in half: a trailing high surrogate would reach the row as a replacement character.
  const last = collapsed.charCodeAt(draftPreviewLimit - 1);
  return collapsed.slice(0, last >= 0xd800 && last <= 0xdbff ? draftPreviewLimit - 1 : draftPreviewLimit);
}

// Access, transaction ownership and revision notifications stay with FriendDirectory.
export class FriendsDrafts {
  constructor(directory, { invalid, conflict }) {
    this.directory = directory;
    this.invalid = invalid;
    this.conflict = conflict;
  }

  read(owner, key, contextVersion) {
    this.directory.requireConversationAccess(owner, key);
    if (contextVersion !== undefined && contextVersion !== 1) throw this.invalid();
    const draft = this.directory.db.prepare(`SELECT version,text,
      CASE WHEN version=context_version THEN reply_to END AS reply_to,
      CASE WHEN version=context_version THEN target_agent_id END AS target_agent_id FROM friend_conversation_drafts
      WHERE owner=? AND key=?`).get(owner, key);
    // A text-only client must not restore or replace a targeted draft as an ordinary group message.
    if ((draft?.reply_to || draft?.target_agent_id) && contextVersion !== 1) throw this.invalid();
    return { key, version: draft?.version ?? 0, text: draft?.text ?? '',
      ...(draft?.reply_to && { replyTo: draft.reply_to }), ...(draft?.target_agent_id && { targetAgentId: draft.target_agent_id }) };
  }

  // A conversation the author can no longer read takes its preview out of the snapshot with its preference row, so
  // the author's own words never outlive the access that let them write them.
  previews(owner) {
    const previews = {};
    for (const { key, text } of this.directory.db.prepare("SELECT key,text FROM friend_conversation_drafts WHERE owner=? AND text<>''").all(owner)) {
      const preview = draftPreview(text);
      if (!preview) continue;
      try {
        this.directory.requireConversationAccess(owner, key);
      } catch (error) {
        if (error instanceof APIError && [403, 404].includes(error.status)) continue;
        throw error;
      }
      previews[key] = preview;
    }
    return previews;
  }

  set(owner, { key, version, text, editId, contextVersion, replyTo, targetAgentId }) {
    if (!Number.isSafeInteger(version) || version < 0 || typeof text !== 'string' ||
        !text.isWellFormed() || text.includes('\0') || text.length > 30_000 ||
        (editId !== undefined && (typeof editId !== 'string' || !draftEditIdentifier.test(editId)))) throw this.invalid();
    return this.directory.transaction(() => {
      const current = this.read(owner, key, contextVersion);
      if (replyTo !== undefined && (typeof replyTo !== 'string' || !messageID.test(replyTo) || !/^(direct|group)\//.test(key)) ||
          targetAgentId !== undefined && (typeof targetAgentId !== 'string' || !/^[0-9a-f-]{36}$/.test(targetAgentId) || !key.startsWith('group/')) ||
          (replyTo || targetAgentId) && (contextVersion !== 1 || !text)) throw this.invalid();
      if (current.text === text && current.replyTo === replyTo && current.targetAgentId === targetAgentId &&
          (version === current.version || version + 1 === current.version)) return { draft: current };
      if (current.version !== version) throw this.conflict();
      // Validate new references without disclosing the message or Agent in a draft read. Keep an existing
      // inaccessible reference until the author explicitly removes it. The send endpoint rechecks access.
      const [kind, id] = key.split('/');
      if (replyTo && replyTo !== current.replyTo) {
        const visible = kind === 'group'
          ? this.directory.groups.visibleMessage(this.directory.groups.joined(owner, id), replyTo)
          : this.directory.visibleDirectMessage(this.directory.messagePair(owner, id), replyTo);
        if (!visible) throw this.invalid();
      }
      if (targetAgentId && targetAgentId !== current.targetAgentId) {
        const agent = this.directory.db.prepare('SELECT owner,recipients FROM friend_group_agents WHERE id=? AND group_id=? AND removed=0')
          .get(targetAgentId, id);
        if (!agent || this.directory.blocked(agent.owner, owner) ||
            agent.recipients && !this.directory.groups.sourceAudience(id, agent.owner, JSON.parse(agent.recipients), owner)) throw this.invalid();
      }
      return this.#advance(owner, current, text, editId, replyTo, targetAgentId);
    });
  }

  clearDelivered(owner, { key, version, editId, contextVersion }) {
    if (version === undefined && editId === undefined ||
        version !== undefined && (!Number.isSafeInteger(version) || version < 0) ||
        editId !== undefined && (typeof editId !== 'string' || !draftEditIdentifier.test(editId))) throw this.invalid();
    return this.directory.transaction(() => {
      const current = this.read(owner, key, contextVersion);
      const previous = this.directory.db.prepare('SELECT edit_id FROM friend_conversation_drafts WHERE owner=? AND key=?').get(owner, key);
      if (current.version !== version && (editId === undefined || editId !== previous?.edit_id)) throw this.conflict();
      if (!current.text && editId === undefined) return { draft: current };
      return this.#advance(owner, current, '');
    });
  }

  #advance(owner, current, text, editId, replyTo, targetAgentId) {
    const draft = { key: current.key, version: current.version + 1, text, ...(replyTo && { replyTo }), ...(targetAgentId && { targetAgentId }) };
    this.directory.db.prepare(`
      INSERT INTO friend_conversation_drafts(owner,key,version,text,edit_id,reply_to,target_agent_id,context_version) VALUES (?,?,?,?,?,?,?,?)
      ON CONFLICT(owner,key) DO UPDATE SET version=excluded.version,text=excluded.text,edit_id=excluded.edit_id,
        reply_to=excluded.reply_to,target_agent_id=excluded.target_agent_id,context_version=excluded.context_version
    `).run(owner, draft.key, draft.version, text, editId ?? null, replyTo ?? null, targetAgentId ?? null, draft.version);
    this.directory.bump(owner);
    return { draft };
  }
}
