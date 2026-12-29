export type DraftContext = { targetAgentId?: string; replyTo?: string };
export type DraftContent = DraftContext & { text: string };
export type AccountDraftValue = DraftContent & { version: number };
export type AccountDraftReceipt = { identity: string; actorCode: string; key: string; version?: number; editId?: string };

export type AccountDraftState = DraftContent & {
  version?: number;
  dirty: boolean;
  conflict?: AccountDraftValue;
};

export function draftContent({ text, targetAgentId, replyTo }: DraftContent): DraftContent {
  return { text, ...(targetAgentId && { targetAgentId }), ...(replyTo && { replyTo }) };
}

export function sameDraft(a: DraftContent, b: DraftContent) {
  return a.text === b.text && (a.targetAgentId || "") === (b.targetAgentId || "") && a.replyTo === b.replyTo;
}

// Before the first word the picker and quote belong to this composer. They must survive a background read,
// but an empty draft in the account always represents a clear.
function storedContent(draft: DraftContent) {
  return draft.text ? draftContent(draft) : { text: "" };
}

export function editAccountDraft(draft: AccountDraftState, text: string, context: DraftContext = {}): AccountDraftState {
  const next = { ...draft, text, ...context };
  if (sameDraft(next, draft) && next.targetAgentId === draft.targetAgentId) return draft;
  if (draft.conflict && sameDraft(next, draft.conflict)) return useOtherAccountDraft(draft);
  return { ...next, dirty: draft.dirty || !!draft.text || !!text };
}

export function observeAccountDraft(draft: AccountDraftState, remote: AccountDraftValue, supportsContext = true): AccountDraftState {
  if (remote.version < Math.max(draft.version ?? 0, draft.conflict?.version ?? 0)) return draft;
  if (!draft.text && !remote.text) return { ...draft, version: remote.version, dirty: false, conflict: undefined };
  if (sameDraft(draft, remote)) return { ...remote, dirty: false };
  // A server rollback must not strip a recipient or quote from a previously synced local record.
  if (!supportsContext && draft.text && (draft.replyTo || draft.targetAgentId)) {
    return draft.version === remote.version || (draft.version === undefined && !remote.text)
      ? { ...draft, version: remote.version, dirty: true } : { ...draft, conflict: remote };
  }
  if (!draft.dirty) {
    if (!draft.text && (draft.replyTo || draft.targetAgentId)) return { ...draft, conflict: remote };
    return { ...remote, dirty: false };
  }
  if (draft.version === remote.version || (draft.version === undefined && remote.text === "")) {
    return { ...draftContent(draft), version: remote.version, dirty: true };
  }
  return { ...draft, conflict: remote };
}

export function saveAccountDraft(draft: AccountDraftState, saved: AccountDraftValue): AccountDraftState {
  if (saved.version < Math.max(draft.version ?? 0, draft.conflict?.version ?? 0)) return draft;
  return { ...draftContent(draft), version: saved.version, dirty: !sameDraft(storedContent(draft), saved) };
}

export function pendingAccountDraft(draft: AccountDraftState, supportsContext = true): AccountDraftValue | undefined {
  if (draft.version === undefined || !draft.dirty || draft.conflict) return undefined;
  if (!supportsContext && draft.text && (draft.targetAgentId || draft.replyTo)) return undefined;
  return { ...storedContent(draft), version: draft.version };
}

export function useOtherAccountDraft(draft: AccountDraftState): AccountDraftState {
  return draft.conflict ? { ...draft.conflict, dirty: false } : draft;
}

export function keepLocalAccountDraft(draft: AccountDraftState): AccountDraftState {
  if (!draft.conflict) return draft;
  return { ...draftContent(draft), version: draft.conflict.version, dirty: true };
}
