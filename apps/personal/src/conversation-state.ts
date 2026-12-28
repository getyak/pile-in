import { t } from "@agentstudio/i18n";
import type { Attachment, Mode, Thread } from "./types";
import type { PendingConversationMessage } from "./conversation-rows";
import type { AccountDraftReceipt } from "./account-draft-state";

export type WorkspaceReference = { path: string; revision: number };
export type ArtifactHandoffDraft = { artifactId: string; revisionId: string; agentId: string; title: string; versionNumber: number };

export type ConversationDraft = {
  text: string;
  attachments: Attachment[];
  audience?: string;
  replyTo?: string;
  workspaceFiles?: WorkspaceReference[];
  artifactHandoff?: ArtifactHandoffDraft;
  forwardedText?: boolean;
  mode?: Mode;
  connectionId?: string;
  recoveryError?: string;
  revision: number;
  pending?: { body: Record<string, unknown>; revision: number; create?: boolean; localTextPreview?: true; outbox?: true; timeline?: Omit<PendingConversationMessage, "clientId">; accountDraft?: AccountDraftReceipt; workingDirectoryRejected?: true };
};
export const emptyDraft = (): ConversationDraft => ({ text: "", attachments: [], revision: 0 });

export function localPendingText(pending: ConversationDraft["pending"]) {
  if (!pending || !record(pending.body)) return;
  const { text, clientId, attachments } = pending.body;
  if (typeof clientId !== "string" || !clientId) return;
  if (typeof text === "string" && text.trim()) return { text, clientId };
  if (Array.isArray(attachments) && attachments.length) return { text: t("chatmedia.pending.attachments", { count: attachments.length }), clientId };
}
export function rejectWorkingDirectory(current: ConversationDraft, clientId: unknown): ConversationDraft {
  if (!current.pending || current.pending.body.clientId !== clientId) return current;
  return { ...current, pending: { ...current.pending, workingDirectoryRejected: true } };
}

export function retryWorkingDirectory(pending: NonNullable<ConversationDraft["pending"]>, projectId: string | null, clientId: string, managedOnce = false) {
  if (!pending.workingDirectoryRejected) return pending;
  const { managedOnce: _once, ...body } = pending.body;
  return { ...pending, body: { ...body, clientId, workingProjectId: projectId, ...(managedOnce && { managedOnce }) }, workingDirectoryRejected: undefined };
}

export function settleCreatedDraft(current: ConversationDraft, revision: number, destination: ConversationDraft, ownsView: boolean): { source: ConversationDraft; target: ConversationDraft | null } {
  const remaining = current.revision === revision ? { ...emptyDraft(), mode: current.mode, connectionId: current.connectionId } : { ...current, pending: undefined };
  const occupied = Boolean(destination.text || destination.attachments.length || destination.workspaceFiles?.length || destination.pending || destination.recoveryError);
  if (!ownsView || occupied) return { source: remaining, target: null };
  return { source: emptyDraft(), target: remaining };
}
const record = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object";
const valid = (value: unknown): value is ConversationDraft => record(value) && typeof value.text === "string" && Array.isArray(value.attachments) && value.attachments.every(a => record(a) && typeof a.name === "string" && typeof a.text === "string");

export function restoreDraft(modern: unknown, legacy: unknown, create = false): ConversationDraft {
  if (valid(modern)) {
    const workspaceFiles = Array.isArray(modern.workspaceFiles) ? modern.workspaceFiles.filter(file => record(file) && typeof file.path === "string" && Number.isSafeInteger(file.revision) && file.revision > 0).slice(0, 20) : undefined;
    const handoff = modern.artifactHandoff;
    const artifactHandoff = handoff && [handoff.artifactId, handoff.revisionId, handoff.agentId, handoff.title].every(value => typeof value === "string" && value.length)
      && Number.isSafeInteger(handoff.versionNumber) && handoff.versionNumber > 0 ? handoff : undefined;
    return { ...modern, workspaceFiles, artifactHandoff, revision: Number.isSafeInteger(modern.revision) ? modern.revision : 0 };
  }
  if (!valid(legacy)) return emptyDraft();
  const old = legacy as ConversationDraft & { requestId?: string; signature?: string; memoryIds?: string[] };
  const draft: ConversationDraft = { text: old.text, attachments: old.attachments, mode: old.mode || "codex", connectionId: old.connectionId || "", revision: 0 };
  if (!old.requestId) return draft;
  try {
    const original: unknown = JSON.parse(old.signature || "");
    if (!valid(original) || !["codex", "local", "connection"].includes(original.mode || "") || !Array.isArray(old.memoryIds) || !old.memoryIds.every(id => typeof id === "string")) throw new Error("Invalid recovery record");
    // The store fingerprints JSON.stringify(body). Keep the original field order
    // and attachment shape from the previous sender, including omitted undefined.
    const body = { text: original.text, clientId: old.requestId, attachments: original.attachments.map(({ name, text }) => ({ name, text })), mode: original.mode, connectionId: original.connectionId || undefined, memoryIds: old.memoryIds };
    const unchanged = JSON.stringify({ text: old.text, attachments: old.attachments, mode: old.mode, connectionId: old.connectionId }) === old.signature;
    draft.pending = { body, revision: unchanged ? draft.revision : -1, ...(create ? { create: true } : {}) };
  } catch {
    draft.recoveryError = t("chatmedia.draft.recoveryError");
  }
  return draft;
}

// Cache ordinary edits even when storage is full. A send or a migration needs
// a durable write before it can replace the last recoverable draft.
export function createDraftStore(storage: () => Pick<Storage, "getItem" | "setItem" | "removeItem">) {
  const cache = new Map<string, ConversationDraft>();
  const migratedGuides = new Set<string>();
  const key = (id: string) => `agentstudio.messenger.draft.${id}`;
  function load(name: string) {
    try { return JSON.parse(storage().getItem(name) || "null"); } catch { return null; }
  }
  function save(id: string, value: ConversationDraft, requireSaved = false) {
    try {
      storage().setItem(key(id), JSON.stringify(migratedGuides.has(id) ? { ...value, guideMigrated: true } : value));
    } catch {
      if (!requireSaved) cache.set(id, value);
      return false;
    }
    cache.set(id, value);
    return true;
  }
  function read(id: string, guide = false): ConversationDraft {
    let draft = cache.get(id);
    if (!draft) {
      const stored = load(key(id));
      if (stored?.guideMigrated === true) migratedGuides.add(id);
      draft = restoreDraft(stored, load(`agentstudio.personal.draft.${id}`), id === "new");
      cache.set(id, draft);
    }
    if (!guide || draft.text || draft.pending || migratedGuides.has(id)) return draft;
    const oldKey = "agentroom.roomie.draft";
    let text;
    try { text = storage().getItem(oldKey); } catch { return draft; }
    if (!text) return draft;
    const migrated = { ...draft, text, revision: draft.revision + 1 };
    // Persist this with the text so even interrupted cleanup cannot resurrect a cleared draft.
    migratedGuides.add(id);
    if (!save(id, migrated, true)) {
      migratedGuides.delete(id);
      return draft;
    }
    try { storage().removeItem(oldKey); } catch { /* The new draft is already durable. */ }
    return migrated;
  }
  return { read, save };
}
