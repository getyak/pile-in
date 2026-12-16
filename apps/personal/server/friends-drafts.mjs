import { APIError } from './store.mjs';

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

  read(owner, key) {
    this.directory.requireConversationAccess(owner, key);
    const draft = this.directory.db.prepare('SELECT version,text FROM friend_conversation_drafts WHERE owner=? AND key=?').get(owner, key);
    return { key, version: draft?.version ?? 0, text: draft?.text ?? '' };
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

  set(owner, { key, version, text, editId }) {
    if (!Number.isSafeInteger(version) || version < 0 || typeof text !== 'string' ||
        !text.isWellFormed() || text.includes('\0') || text.length > 30_000 ||
        (editId !== undefined && (typeof editId !== 'string' || !draftEditIdentifier.test(editId)))) throw this.invalid();
    return this.directory.transaction(() => {
      const current = this.read(owner, key);
      if (current.text === text && (version === current.version || version + 1 === current.version)) return { draft: current };
      if (current.version !== version) throw this.conflict();
      return this.#advance(owner, current, text, editId);
    });
  }

  clearDelivered(owner, { key, version, editId }) {
    if (version === undefined && editId === undefined ||
        version !== undefined && (!Number.isSafeInteger(version) || version < 0) ||
        editId !== undefined && (typeof editId !== 'string' || !draftEditIdentifier.test(editId))) throw this.invalid();
    return this.directory.transaction(() => {
      const current = this.read(owner, key);
      const previous = this.directory.db.prepare('SELECT edit_id FROM friend_conversation_drafts WHERE owner=? AND key=?').get(owner, key);
      if (current.version !== version && (editId === undefined || editId !== previous?.edit_id)) throw this.conflict();
      if (!current.text && editId === undefined) return { draft: current };
      return this.#advance(owner, current, '');
    });
  }

  #advance(owner, current, text, editId) {
    const draft = { key: current.key, version: current.version + 1, text };
    this.directory.db.prepare(`
      INSERT INTO friend_conversation_drafts(owner,key,version,text,edit_id) VALUES (?,?,?,?,?)
      ON CONFLICT(owner,key) DO UPDATE SET version=excluded.version,text=excluded.text,edit_id=excluded.edit_id
    `).run(owner, draft.key, draft.version, text, editId ?? null);
    this.directory.bump(owner);
    return { draft };
  }
}
