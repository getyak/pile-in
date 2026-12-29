import { useCallback, useEffect, useRef, useState } from "react";
import { t } from "@agentstudio/i18n";
import { RequestError } from "./api";
import { friendAction } from "./friend-api";
import { friendDraftScope } from "./friend-draft-handoff";
import { useFriendsAccount } from "./FriendsAccount";
import { desktopBridge } from "./native";
import { draftContent, sameDraft, editAccountDraft, keepLocalAccountDraft, observeAccountDraft, pendingAccountDraft, saveAccountDraft,
  useOtherAccountDraft, type DraftContent, type DraftContext, type AccountDraftReceipt, type AccountDraftState, type AccountDraftValue } from "./account-draft-state";
import { useI18n } from "./use-i18n";
import { useLocalFirst } from "./local-first-context";
import "./account-conversation-draft.css";

type DraftReply = { draft: AccountDraftValue & { key: string } };
type LocalDraft = { text: string; release: () => void };
export type AccountDraftDelivery = { generation: number; receipt?: AccountDraftReceipt };
const storageKey = (scope: string) => `agentroom.conversation-draft.${scope}`;
const draftStorage = () => desktopBridge() ? localStorage : sessionStorage;

function ownDraftScope(state: ReturnType<typeof useFriendsAccount>["state"]) {
  const known = friendDraftScope(state);
  if (known || desktopBridge() || !state) return known;
  return friendDraftScope({ ...state, origin: location.origin });
}

function readLocalDraft(scope: string) {
  try {
    const value = JSON.parse(draftStorage().getItem(storageKey(scope)) ?? "null");
    if (typeof value?.text === "string") return {
      text: value.text as string, version: typeof value.version === "number" ? value.version as number : undefined,
      replyTo: typeof value.replyTo === "string" ? value.replyTo as string : undefined,
      targetAgentId: typeof value.targetAgentId === "string" ? value.targetAgentId as string : undefined,
      dirty: typeof value.dirty === "boolean" ? value.dirty : true,
      editId: typeof value.editId === "string" ? value.editId as string : undefined,
    };
  } catch { /* The in-memory draft remains usable when tab storage is unavailable. */ }
}

function storeLocalDraft(scope: string, draft: AccountDraftState, editId?: string) {
  try {
    if (draft.text) draftStorage().setItem(storageKey(scope), JSON.stringify({ ...draftContent(draft), version: draft.version, dirty: draft.dirty, editId }));
    else draftStorage().removeItem(storageKey(scope));
    return true;
  } catch { /* The in-memory draft remains usable when tab storage is unavailable. */ }
  return false;
}

function receiptScope(receipt: AccountDraftReceipt) { return JSON.stringify([receipt.identity, receipt.key]); }

export function useAccountConversationDraft(actorCode: string | undefined, key: string | undefined, initialText = "",
  migrateLocalDraft?: () => LocalDraft | undefined) {
  const account = useFriendsAccount();
  const localFirst = useLocalFirst();
  const localFirstRef = useRef(localFirst);
  localFirstRef.current = localFirst;
  const identity = ownDraftScope(account.state);
  const scope = identity && account.state?.conversationDrafts && account.state.profile?.code === actorCode && key
    ? JSON.stringify([identity, key])
    : undefined;
  const supportsContext = Boolean(account.state?.conversationDraftContext && key && /^(direct|group)\//.test(key));
  const session = account.browserAuthEpoch;
  const [recovery, setRecovery] = useState<DraftContent>();
  const getSnapshot = account.getSnapshot;
  const [frame, render] = useState<AccountDraftState>({ text: initialText, dirty: Boolean(initialText) });
  const model = useRef(frame);
  const edits = useRef(0);
  const editId = useRef<string | undefined>(undefined);
  const worker = useRef<{ scope: string; schedule: (read?: boolean) => void }>(undefined);
  const activeScope = useRef<string | undefined>(undefined);
  const recentDrafts = useRef({
    identity, session, values: new Map<string, { draft: AccountDraftState; editId?: string }>(),
  });
  const requestedScope = useRef(scope);
  requestedScope.current = scope;
  const localDraft = useRef(migrateLocalDraft);
  localDraft.current = migrateLocalDraft;

  const apply = useCallback((update: (draft: AccountDraftState) => AccountDraftState, observed = false, restoredEditId?: string) => {
    const previous = model.current;
    const next = update(previous);
    if (next === previous) return;
    if (!sameDraft(previous, next) || observed && (
      previous.version !== undefined && previous.version !== next.version || previous.conflict?.version !== next.conflict?.version)) {
      edits.current++;
      editId.current = restoredEditId ?? crypto.randomUUID();
    }
    if (restoredEditId) editId.current = restoredEditId;
    model.current = next;
    if (activeScope.current) {
      storeLocalDraft(activeScope.current, next, editId.current);
      const context = localFirstRef.current;
      if (context?.identity) {
        void context.saveDraft(activeScope.current, next.text
          ? { ...draftContent(next), version: next.version, editId: editId.current, dirty: next.dirty }
          : null);
      }
    }
    render(next);
  }, []);

  useEffect(() => {
    const previousScope = activeScope.current;
    const recent = recentDrafts.current;
    const sameSession = recent.identity === identity && recent.session === session;
    if (!sameSession) {
      recent.values.clear();
      recent.identity = identity;
      recent.session = session;
    }
    if (previousScope !== scope || !sameSession) {
      edits.current++;
      setRecovery(undefined);
    }
    if (previousScope && (previousScope !== scope || !sameSession)) {
      if (sameSession) {
        if (recent.values.size >= 24) {
          const oldest = recent.values.keys().next().value;
          if (oldest !== undefined) recent.values.delete(oldest);
        }
        recent.values.set(previousScope, { draft: model.current, editId: editId.current });
      }
      activeScope.current = undefined;
      apply(() => ({ text: "", dirty: false }));
      editId.current = undefined;
    }
    activeScope.current = scope;
    if (!scope || !key) return;
    const remembered = recent.values.get(scope);
    recent.values.delete(scope);
    const stored = localFirstRef.current?.drafts?.[scope];
    const saved = readLocalDraft(scope) ?? (stored ? {
      ...draftContent(stored), version: stored.version, dirty: stored.dirty ?? true, editId: stored.editId,
    } : undefined);
    const cached = saved ? { draft: saved, editId: saved.editId } : remembered;
    if (cached && !model.current.dirty) apply(() => cached.draft, true, cached.editId);
    const local = !cached && !model.current.dirty ? localDraft.current?.() : undefined;
    if (local) {
      const moved = editAccountDraft(model.current, local.text);
      if (storeLocalDraft(scope, moved)) {
        apply(() => moved);
        local.release();
      }
    }
    let alive = true, inFlight = false, readRequested = true;
    let timer: number | undefined;
    let retryAt = 0;
    const active = () => {
      const current = getSnapshot();
      return alive && requestedScope.current === scope && current.browserAuthEpoch === session &&
        ownDraftScope(current.state) === identity;
    };
    const schedule = (read = false, delay = read ? 0 : 450) => {
      readRequested ||= read;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void synchronize(), Math.max(delay, retryAt - Date.now()));
    };
    const synchronize = async () => {
      if (!active() || inFlight || !navigator.onLine) return;
      inFlight = true;
      let retry = false, blocked = false;
      try {
        const capability = supportsContext ? { contextVersion: 1 } : {};
        if (readRequested) {
          readRequested = false;
          const { draft } = await friendAction<DraftReply>("conversation-draft", { actorCode, key, ...capability });
          if (!active() || draft.key !== key) return;
          apply(current => observeAccountDraft(current, { ...draftContent(draft), version: draft.version }, supportsContext), true);
        }
        const pending = pendingAccountDraft(model.current, supportsContext);
        if (!pending) return;
        const { draft } = await friendAction<DraftReply>("conversation-draft-set", { actorCode, key, ...capability, ...pending, editId: editId.current });
        if (!active() || draft.key !== key) return;
        apply(current => saveAccountDraft(current, { ...draftContent(draft), version: draft.version }));
      } catch (error) {
        if (!active()) return;
        if (error instanceof RequestError && error.code === "friend_state_changed") {
          readRequested = true;
          retry = true;
        } else if (error instanceof RequestError && (error.status === 401 || error.code === "friend_login_changed")) {
          blocked = true;
          setRecovery(undefined);
          apply(() => ({ text: "", dirty: false }));
        } else if (error instanceof RequestError && [400, 403, 404].includes(error.status)) {
          blocked = true;
          if (error.status !== 400) {
            setRecovery(undefined);
            if (model.current.version !== undefined) apply(() => ({ text: "", dirty: false }));
          }
        } else {
          if (error instanceof RequestError && error.retryAfter) retryAt = Date.now() + error.retryAfter * 1000;
          readRequested = true;
          retry = true;
        }
      } finally {
        inFlight = false;
        if (active() && !blocked && (retry || readRequested || pendingAccountDraft(model.current, supportsContext))) {
          schedule(readRequested, retry ? 1000 : 450);
        }
      }
    };
    worker.current = { scope, schedule };
    const refresh = () => schedule(true);
    window.addEventListener("online", refresh);
    window.addEventListener("focus", refresh);
    refresh();
    return () => {
      alive = false;
      window.clearTimeout(timer);
      window.removeEventListener("online", refresh);
      window.removeEventListener("focus", refresh);
      if (worker.current?.scope === scope) worker.current = undefined;
    };
  }, [scope, identity, key, session, getSnapshot, actorCode, supportsContext, apply]);

  // Opening a conversation already reads its draft. Coalesce account-wide
  // changes, but bound the delay even when messages keep arriving. A preview
  // is a hint only: different drafts can share the same prefix.
  const revision = account.state?.revision;
  const preview = key ? account.state?.conversationDraftPreviews?.[key] : undefined;
  const observed = useRef({ scope, session, revision, preview, since: 0 });
  useEffect(() => {
    const last = observed.current;
    const current = { scope, session, revision, preview, since: 0 };
    observed.current = current;
    if (!scope || scope !== last.scope || session !== last.session || revision === last.revision) return;
    current.since = last.since || Date.now();
    const idle = !preview && !model.current.text && !model.current.dirty;
    const delay = preview !== last.preview ? 100
      : Math.min(idle ? 2500 : 1200, current.since + (idle ? 6000 : 3000) - Date.now());
    const timer = window.setTimeout(() => {
      current.since = 0;
      worker.current?.schedule(true);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [scope, session, revision, preview]);

  const edit = useCallback((value: string | ((current: string) => string), context?: DraftContext) => {
    apply(current => editAccountDraft(current, typeof value === "function" ? value(current.text) : value, context));
    worker.current?.schedule();
  }, [apply]);
  const captureDelivery = (): AccountDraftDelivery => ({
    generation: edits.current,
    ...(scope && scope === activeScope.current && identity && actorCode && key && {
      receipt: { identity, actorCode, key, version: model.current.version, editId: editId.current },
    }),
  });
  const clearSent = useCallback((delivery: { generation?: number; receipt?: AccountDraftReceipt }) => {
    const { receipt } = delivery;
    const resetContext = { replyTo: undefined, targetAgentId: undefined };
    if (!receipt) {
      if (!requestedScope.current && delivery.generation === edits.current) edit("", resetContext);
      return;
    }
    const snapshot = getSnapshot();
    const account = snapshot.state;
    if (ownDraftScope(account) !== receipt.identity || account?.profile?.code !== receipt.actorCode) return;
    const savedScope = receiptScope(receipt);
    const applyingHere = worker.current?.scope === savedScope && requestedScope.current === savedScope && delivery.generation !== undefined;
    if (applyingHere) {
      if (delivery.generation !== edits.current) return;
      setRecovery(undefined);
      apply(current => editAccountDraft(current, "", resetContext));
    } else {
      const local = readLocalDraft(savedScope);
      const remembered = recentDrafts.current.values.get(savedScope);
      if ((local && (!receipt.editId || local.editId !== receipt.editId)) ||
          (remembered?.draft.dirty && (!receipt.editId || remembered.editId !== receipt.editId))) return;
      if (local) {
        storeLocalDraft(savedScope, { text: "", dirty: false });
        void localFirstRef.current?.saveDraft(savedScope, null);
      }
      if (remembered && (receipt.editId && receipt.editId === remembered.editId ||
          !remembered.draft.dirty && receipt.version !== undefined && receipt.version === remembered.draft.version)) {
        recentDrafts.current.values.delete(savedScope);
      }
    }
    const clearedGeneration = edits.current;
    const workerInScope = () => requestedScope.current === savedScope && worker.current?.scope === savedScope &&
      getSnapshot().browserAuthEpoch === snapshot.browserAuthEpoch ? worker.current : undefined;

    // Send this receipt separately from the editor's debounce so it can complete after navigation.
    if (receipt.version !== undefined || receipt.editId) {
      void friendAction<DraftReply>("conversation-draft-clear", {
        ...(account.conversationDraftContext && /^(direct|group)\//.test(receipt.key) && { contextVersion: 1 }),
        actorCode: receipt.actorCode, key: receipt.key, version: receipt.version, editId: receipt.editId,
      }).then(({ draft }) => {
        const currentWorker = workerInScope();
        if (!currentWorker || draft.key !== receipt.key) return;
        if (applyingHere) apply(current => saveAccountDraft(current, draft));
        currentWorker.schedule(!applyingHere);
      }).catch(error => {
        const currentWorker = workerInScope();
        if (!currentWorker) return;
        if (applyingHere && clearedGeneration === edits.current && error instanceof RequestError &&
            error.code === "friend_state_changed") {
          apply(current => ({ ...current, dirty: false, conflict: undefined }));
        }
        currentWorker.schedule(true);
      });
    } else if (applyingHere) {
      workerInScope()?.schedule(true);
    }
  }, [apply, edit, getSnapshot]);
  const current = activeScope.current === scope && recentDrafts.current.session === session ? frame : undefined;
  const choose = (other: boolean) => {
    if (!current?.conflict || model.current !== current) return;
    setRecovery(draftContent(other ? current : current.conflict));
    apply(other ? useOtherAccountDraft : keepLocalAccountDraft, true);
    if (!other) worker.current?.schedule();
  };
  const recover = () => {
    if (!recovery || !current || current.conflict || model.current !== current) return;
    setRecovery(draftContent(current));
    edit(recovery.text, { replyTo: recovery.replyTo, targetAgentId: recovery.targetAgentId });
  };
  return { enabled: Boolean(scope), text: current?.text ?? "", replyTo: current?.replyTo, targetAgentId: current?.targetAgentId,
    edit, captureDelivery, clearSent, changedOnAnotherDevice: Boolean(current?.conflict), conflict: current?.conflict,
    localOnly: !!scope && !supportsContext && !!current?.text && !!(current.replyTo || current.targetAgentId),
    choose, recovery: current && recovery, recover, dismiss: () => setRecovery(undefined) };
}

function DraftVersion({ value, label, testId, action, choose, describe }: {
  value: DraftContent; label: string; testId: string; action: string; choose: () => void;
  describe?: (value: DraftContent) => string;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const [status, setStatus] = useState("");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value.text);
      setStatus(t("social.share.copied"));
    } catch {
      field.current?.select();
      setStatus(t("social.share.copiedManual"));
    }
  };
  return <section>
    <strong>{label}</strong>
    {describe && <small>{describe(value)}</small>}
    <textarea readOnly dir="auto" aria-label={label} ref={field} value={value.text} placeholder={t("friendmedia.draft.empty")}
      data-testid={testId + "-text"} />
    <div className="draft-compare-actions">
      <button type="button" className="friends-button" data-testid={testId + "-copy"} disabled={!value.text}
        aria-label={t("social.share.copyOf", { label })} onClick={copy}>{t("social.share.copy")}</button>
      <button type="button" className="friends-button" data-testid={testId} onClick={choose}>{action}</button>
    </div>
    <small role="status">{status}</small>
  </section>;
}

export function AccountDraftConflict({ draft, describe }: { draft: ReturnType<typeof useAccountConversationDraft>;
  describe?: (value: DraftContent) => string }) {
  useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const { conflict, recovery } = draft;
  const showRecovery = !conflict && recovery;
  if (!conflict && !showRecovery) return draft.localOnly
    ? <small role="status">{t("friendmedia.draft.localOnly")}</small> : null;
  const title = t(conflict ? "friendmedia.draft.compare" : "friendmedia.draft.review");
  const decide = (other: boolean) => {
    dialog.current?.close();
    if (conflict) draft.choose(other);
    else draft.recover();
  };
  return <div className="draft-compare-actions" data-testid={conflict ? "account-draft-conflict" : "account-draft-recovery"}>
    {conflict && <span className="friends-muted" role="status">{t("friendmedia.draft.conflictHint")}</span>}
    <button type="button" className="friends-text" data-testid="account-draft-compare" aria-haspopup="dialog"
      onClick={() => dialog.current?.showModal()}>{title}</button>
    {showRecovery && <button type="button" className="friends-text" data-testid="account-draft-dismiss"
      onClick={draft.dismiss}>{t("friendmedia.draft.dismiss")}</button>}
    <dialog className="draft-compare" ref={dialog} aria-label={title} data-testid="account-draft-dialog">
      <header><strong>{title}</strong>
        <button type="button" className="friends-text" data-testid="account-draft-close"
          onClick={() => dialog.current?.close()}>{t("friendmedia.draft.close")}</button>
      </header>
      {conflict ? <>
        <DraftVersion value={draft} describe={describe} label={t("friendmedia.draft.here")} testId="account-draft-keep-local"
          action={t("friendmedia.draft.keepLocal")} choose={() => decide(false)} />
        <DraftVersion key={conflict.version} value={conflict} describe={describe} label={t("friendmedia.draft.there")} testId="account-draft-use-remote"
          action={t("friendmedia.draft.useRemote")} choose={() => decide(true)} />
      </> : recovery && <DraftVersion value={recovery} describe={describe} label={t("friendmedia.draft.previous")} testId="account-draft-recover"
        action={t("friendmedia.draft.restore")} choose={() => decide(true)} />}
    </dialog>
  </div>;
}

export function MissingDraftReply({ find, remove }: { find?: () => void; remove: () => void }) {
  useI18n();
  return <div className="draft-compare-actions" data-testid="account-draft-missing-reply">
    <span role="status">{t("friendmedia.draft.missingReply")}</span>
    {find && <button type="button" className="friends-text" onClick={find}
      data-testid="account-draft-find-reply">{t("friendmedia.reply.viewQuoted")}</button>}
    <button type="button" className="friends-text" data-testid="account-draft-remove-reply"
      onClick={remove}>{t("matrixchat.reply.cancel")}</button>
  </div>;
}
