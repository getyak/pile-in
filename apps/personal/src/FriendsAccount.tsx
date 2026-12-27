import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useI18n } from "./use-i18n";
import { friendAction } from "./friend-api";
import { api } from "./api";
import type { FriendsState } from "./Friends";
import { startBrowserFriendsWatch, startFriendsRevisionWatch } from "./friends-account-live";
import { flushFriendOutbox } from "./friend-outbox-recovery";
import { isFriendQueueMounted } from "./use-friend-send-queue";
import { createFriendsAccountState } from "./friends-account-state";
import { desktopBridge } from "./native";
import { RequestError, retryFriendsRead } from "./friends-diagnostics";
import { accountIdentity, applyLocalOverlay, claimLocalIntent, enqueueLocalIntent, loadLocalFirstState,
  needsFirstSnapshotRefresh, requeueLocalIntent, resolveLocalIntent, saveLocalDraft, saveLocalSnapshot, saveLocalUi,
  type LocalDraftRecord, type LocalIntent, type LocalIntentKind, type LocalIntentResolution } from "./local-first";
import { LocalFirstContext, type LocalFirstContextValue } from "./local-first-context";
import type { Bootstrap, Contact } from "./types";

const FriendsAccountContext = createContext<ReturnType<typeof createFriendsAccountState> | null>(null);
const AccountRevisionWatchContext = createContext(false);

type LocalState = {
  owner?: string;
  ownerIdentity?: { origin: string; actorCode: string };
  ready: boolean;
  available: boolean;
  intents: LocalIntent[];
  drafts: Record<string, LocalDraftRecord>;
  ui: Record<string, unknown> | null;
  deviceUi: Record<string, unknown> | null;
  cache: { bootstrap?: Bootstrap; contacts?: Contact[] };
};

const emptyLocal: LocalState = { ready: false, available: false, intents: [], drafts: {}, ui: null, deviceUi: null, cache: {} };
const ownerKey = (identity?: { origin: string; actorCode: string }) => identity ? JSON.stringify([identity.origin, identity.actorCode]) : undefined;

export function FriendsAccountProvider({ children, keepFresh = false, liveBrowser = false, watchBrowserAuth = false, localFirst = true }: {
  children: ReactNode; keepFresh?: boolean; liveBrowser?: boolean; watchBrowserAuth?: boolean; localFirst?: boolean;
}) {
  const { t } = useI18n();
  const [writeWarning, setWriteWarning] = useState("");
  // A successful account snapshot says nothing about unsaved drafts or actions.
  const [snapshotFailed, setSnapshotFailed] = useState(false);
  const warning = writeWarning || (snapshotFailed ? t("chatlist.note.localSaveFailed") : "");
  const [local, setLocal] = useState<LocalState>(emptyLocal);
  const localRef = useRef(local);
  localRef.current = local;
  const supportedRef = useRef(false);
  const refreshedIdentity = useRef<string | undefined>(undefined);
  const [account] = useState(() => createFriendsAccountState(active => retryFriendsRead(async () => {
    const state = await api<FriendsState>("/friends");
    if (typeof state?.enabled !== "boolean" || !Array.isArray(state.relationships)) {
      throw new RequestError(t("friends.error.invalidAccountState"), "friends_invalid_response", 200);
    }
    if (accountIdentity(state) && supportedRef.current) {
      setSnapshotFailed(!await saveLocalSnapshot(state));
    }
    return state;
  }, active)));

  const snapshot = useSyncExternalStore(account.subscribe, account.getSnapshot);
  const state = snapshot.state;
  const identity = accountIdentity(state);
  const identityKey = ownerKey(identity);
  const identityRef = useRef(identity);
  identityRef.current = identity;
  const ownerMatches = !identityKey ? !local.owner : local.owner === identityKey;
  const activeIntents = useMemo(() => ownerMatches ? local.intents : [], [ownerMatches, local.intents]);
  const overlay = useMemo(() => applyLocalOverlay(state, activeIntents), [state, activeIntents]);
  const activeUi = ownerMatches ? (local.ui ?? local.deviceUi) : local.deviceUi;
  const uiOwner = ownerMatches && local.owner ? local.owner : "device";
  const activeDrafts = ownerMatches ? local.drafts : {};

  useEffect(() => {
    let alive = true;
    const start = async () => {
      // The hosted web entry has only the Friends API. Do not hold account
      // verification behind a probe for the personal workspace's device store.
      const stored = localFirst ? await loadLocalFirstState() : null;
      if (!alive) return;
      if (stored) {
        supportedRef.current = true;
        const cachedIdentity = stored.identity ?? (stored.account ? { origin: stored.account.origin, actorCode: stored.account.actorCode } : undefined);
        if (stored.account?.state && cachedIdentity) account.hydrate(stored.account.state);
        setLocal({
          owner: ownerKey(cachedIdentity), ownerIdentity: cachedIdentity, ready: true, available: true,
          intents: stored.account?.intents ?? [], drafts: stored.account?.drafts ?? {},
          ui: stored.account?.ui ?? null, deviceUi: stored.device.ui ?? null, cache: stored.device.cache ?? {},
        });
      } else if (alive) setLocal(previous => ({ ...previous, ready: true }));
      if (alive) await account.refresh();
    };
    void start();
    const stopWatch = liveBrowser || watchBrowserAuth ? startBrowserFriendsWatch(account, liveBrowser) : undefined;
    const stopRevisionWatch = keepFresh ? startFriendsRevisionWatch(account) : undefined;
    const unsubscribe = keepFresh ? desktopBridge()?.onChanged(change => {
      if (change?.friendsAccountChanged) {
        account.invalidateSession();
        void account.refresh({ fresh: true });
      }
    }) : undefined;
    const refresh = () => { void account.refresh(); };
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    return () => {
      alive = false;
      stopWatch?.();
      stopRevisionWatch?.();
      unsubscribe?.();
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
    };
  }, [account, keepFresh, liveBrowser, watchBrowserAuth, localFirst]);

  // When the live identity changes (sign-in, account switch, sign-out), load that
  // identity's own local queue and drafts instead of reusing the previous owner's.
  useEffect(() => {
    if (!localFirst || !local.ready || !state) return;
    const currentKey = identityKey;
    if ((currentKey ?? undefined) === (local.owner ?? undefined)) return;
    let alive = true;
    void (async () => {
      const stored = await loadLocalFirstState();
      if (!alive) return;
      const storedIdentity = stored?.identity ?? (stored?.account ? { origin: stored.account.origin, actorCode: stored.account.actorCode } : undefined);
      const storedKey = ownerKey(storedIdentity);
      const same = storedKey === currentKey;
      if (stored) supportedRef.current = true;
      const hasSnapshot = Boolean(same && stored?.account?.state);
      if (hasSnapshot) account.hydrate(stored!.account!.state);
      setLocal(previous => ({
        owner: same ? storedKey : undefined, ownerIdentity: same ? storedIdentity : undefined, ready: true,
        available: previous.available || Boolean(stored),
        intents: same ? stored?.account?.intents ?? [] : [], drafts: same ? stored?.account?.drafts ?? {} : {},
        ui: same ? stored?.account?.ui ?? null : null, deviceUi: stored?.device.ui ?? null, cache: stored?.device.cache ?? {},
      }));
      // A new account with no local snapshot yet still needs its first snapshot
      // stored under its own scope; otherwise the local-first state would keep
      // describing the previous account until an unrelated refresh happens.
      // Only do this when the server's active local-first identity already agrees:
      // otherwise the extra read would outlive the account switch and the next
      // focus refresh would join it, publishing the previous account's state.
      if (needsFirstSnapshotRefresh(currentKey, storedKey, hasSnapshot) && refreshedIdentity.current !== currentKey) {
        refreshedIdentity.current = currentKey;
        void account.refresh({ fresh: true });
      } else if (currentKey && hasSnapshot) {
        refreshedIdentity.current = currentKey;
      }
    })();
    return () => { alive = false; };
  }, [identityKey, local.ready, local.owner, state, localFirst]);

  const setIntents = useCallback((intents: LocalIntent[]) => setLocal(previous => ({ ...previous, intents })), []);

  const enqueue = useCallback(async (kind: LocalIntentKind, targetKey: string,
    payload: Record<string, unknown>, id?: string): Promise<{ intent?: LocalIntent; ignored?: boolean } | null> => {
    const current = identityRef.current;
    if (!current || !localRef.current.available) return null;
    const response = await enqueueLocalIntent(current, { id, kind, targetKey, payload });
    if (!response) { setWriteWarning(t("chatlist.note.localSaveFailed")); return null; }
    if (Array.isArray(response.intents)) setIntents(response.intents);
    const intent = response.intent as (LocalIntent & { ignored?: boolean }) | undefined;
    if (intent && intent.ignored) return { ignored: true };
    return intent && "id" in intent ? { intent } : {};
  }, [setIntents, t]);

  const resolve = useCallback(async (id: string, resolution: LocalIntentResolution, error?: string) => {
    const current = identityRef.current;
    if (!current) return;
    const response = await resolveLocalIntent(current, id, resolution, error);
    if (Array.isArray(response?.intents)) setIntents(response.intents);
  }, [setIntents]);

  const requeue = useCallback(async (id: string) => {
    const current = identityRef.current;
    if (!current) return null;
    const response = await requeueLocalIntent(current, id);
    if (Array.isArray(response?.intents)) setIntents(response.intents);
    return response;
  }, [setIntents]);

  const saveUi = useCallback(async (ui: Record<string, unknown>) => {
    const scoped = Boolean(identityRef.current);
    setLocal(previous => scoped ? { ...previous, ui } : { ...previous, deviceUi: ui });
    if (!localRef.current.available) return true;
    return saveLocalUi(ui, scoped);
  }, []);

  const saveDraft = useCallback(async (key: string, draft: LocalDraftRecord | null) => {
    const current = identityRef.current;
    if (!current) return false;
    if (!localRef.current.available) return true;
    const saved = await saveLocalDraft(current, key, draft);
    if (!saved) { setWriteWarning(t("chatlist.note.localSaveFailed")); return false; }
    setLocal(previous => {
      const drafts = { ...previous.drafts };
      if (draft && draft.text) drafts[key] = draft; else delete drafts[key];
      return { ...previous, drafts };
    });
    return true;
  }, [t]);

  const flushing = useRef(false);
  const ownerId = useRef(crypto.randomUUID());
  const prefVersion = (key: string) => {
    const current = account.getSnapshot().state;
    return current?.conversationPreferences?.find(item => item.key === key)?.version
      ?? current?.agentDirectoryPins?.find(item => item.key === key)?.version ?? 0;
  };
  const readVersion = (key: string) =>
    account.getSnapshot().state?.conversationReads?.find(item => item.key === key)?.version ?? 0;
  const sendIntent = (intent: LocalIntent, actorCode: string) => {
    const payload = intent.payload;
    if (intent.kind === "preference") {
      return friendAction("conversation-preferences-set", { actorCode, key: intent.targetKey,
        version: prefVersion(intent.targetKey), field: payload.field, value: payload.value });
    }
    if (intent.kind === "pin-swap") {
      const other = String(payload.other);
      return friendAction("conversation-pins-swap", { actorCode, key: intent.targetKey, other,
        version: prefVersion(intent.targetKey), otherVersion: prefVersion(other), requestId: intent.id });
    }
    if (intent.kind === "read-position") return friendAction("read-position", { actorCode, ...payload });
    return friendAction("conversation-read", { actorCode, key: intent.targetKey, ...payload,
      ...(payload.operation === "observe" ? {} : { version: readVersion(intent.targetKey) }) });
  };

  const flush = useCallback(async () => {
    const current = identityRef.current;
    if (!current || flushing.current || (typeof navigator !== "undefined" && navigator.onLine === false)) return;
    flushing.current = true;
    try {
      for (let round = 0; round < 32; round++) {
        const intent = await claimLocalIntent(current, ownerId.current);
        if (!intent) break;
        const now = identityRef.current;
        if (!now || now.actorCode !== current.actorCode || now.origin !== current.origin) break;
        let done = false;
        let failure = "";
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            await sendIntent(intent, current.actorCode);
            done = true;
            break;
          } catch (error) {
            if (error instanceof RequestError && (error.status === 401 || error.code === "friend_login_changed")) return;
            if (error instanceof RequestError && error.code === "friend_state_changed") {
              if (attempt === 0) {
                await account.refresh({ fresh: true });
                const fresh = identityRef.current;
                if (!fresh || fresh.actorCode !== current.actorCode || fresh.origin !== current.origin) return;
                continue;
              }
              failure = t("friends.error.conversationChanged");
              break;
            }
            if (error instanceof RequestError && [400, 403, 404].includes(error.status)) {
              failure = error.message;
              break;
            }
            break;
          }
        }
        if (!done && !failure) {
          // A transient failure must release the lease so the next retry (or a
          // reloaded window) replays this oldest intent before any later one.
          const released = await requeueLocalIntent(current, intent.id);
          if (Array.isArray(released?.intents)) setIntents(released.intents);
          break;
        }
        if (done) {
          // Keep the intent overlay until a snapshot that started after this mutation lands.
          // A watch-triggered refresh can supersede ours; join the newer read instead of
          // mistaking the supersession for a failed confirmation.
          let confirmed = await account.refresh({ fresh: true });
          for (let attempt = 0; !confirmed && attempt < 4; attempt++) confirmed = await account.refresh();
          const nowAfter = identityRef.current;
          if (nowAfter?.actorCode !== current.actorCode || nowAfter?.origin !== current.origin) return;
          if (!confirmed) break;
          const response = await resolveLocalIntent(current, intent.id, "done");
          if (Array.isArray(response?.intents)) setIntents(response.intents);
        } else if (failure) {
          const response = await resolveLocalIntent(current, intent.id, "error", failure);
          if (Array.isArray(response?.intents)) setIntents(response.intents);
        } else break;
      }
    } finally { flushing.current = false; }
  }, [account, setIntents, t]);

  // Recover friend and group queues without requiring each conversation to be opened.
  useEffect(() => {
    if (!identityKey) return;
    const controller = new AbortController();
    let task: Promise<void> | undefined;
    const wake = () => {
      if (controller.signal.aborted || task || (typeof navigator !== "undefined" && navigator.onLine === false)) return;
      const current = account.getSnapshot().state;
      const currentIdentity = accountIdentity(current);
      if (!current || !currentIdentity) return;
      task = flushFriendOutbox({ origin: currentIdentity.origin, actorCode: currentIdentity.actorCode, state: current,
        signal: controller.signal, isMounted: isFriendQueueMounted }).catch(() => {}).finally(() => { task = undefined; });
    };
    wake();
    const timer = window.setInterval(wake, 4000);
    window.addEventListener("online", wake);
    window.addEventListener("focus", wake);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener("online", wake);
      window.removeEventListener("focus", wake);
    };
  }, [account, identityKey]);

  const pending = activeIntents.some(intent => intent.state === "pending");
  useEffect(() => {
    if (!identityKey || !pending) return;
    void flush();
    const timer = window.setInterval(() => void flush(), 4000);
    const wake = () => void flush();
    window.addEventListener("online", wake);
    window.addEventListener("focus", wake);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", wake);
      window.removeEventListener("focus", wake);
    };
  }, [flush, identityKey, pending, local.intents.length]);

  const contextValue: LocalFirstContextValue = useMemo(() => ({
    ready: local.ready,
    available: local.available,
    warning,
    identity: ownerMatches ? local.ownerIdentity : identity,
    overlay, intents: activeIntents, drafts: activeDrafts, ui: activeUi, uiOwner, cache: local.cache,
    enqueue, resolve, requeue, saveUi, saveDraft, warn: setWriteWarning,
    clearWarning: () => { setWriteWarning(""); setSnapshotFailed(false); },
  }), [local.ready, local.available, warning, ownerMatches, local.ownerIdentity, identity, overlay, activeIntents, activeDrafts, activeUi, uiOwner, local.cache, enqueue, resolve, requeue, saveUi, saveDraft]);

  if (!local.ready) return null;
  return <FriendsAccountContext.Provider value={account}>
    <AccountRevisionWatchContext.Provider value={keepFresh}>
      <LocalFirstContext.Provider value={contextValue}>{children}</LocalFirstContext.Provider>
    </AccountRevisionWatchContext.Provider>
  </FriendsAccountContext.Provider>;
}

// Fetch only visible inbox candidates from an authenticated, read-position
// aware service. These are history reads, never visit or read receipts.
export function useWarmInbox() {
  const { state, pages } = useFriendsAccount();
  const actorCode = state?.profile?.code;
  const targets = state?.auth?.signedIn && state.readPositions && state.messageReactions ? [
    ...(state.friendInbox?.direct ?? []).filter(row => state.relationships.some(r => r.state === "accepted" && r.person.code === row.code))
      .map(row => ({ key: "direct/" + row.code, time: row.lastMessageAt })),
    ...(state.rooms ?? []).filter(room => room.membership === "joined" && room.lastMessageAt)
      .map(room => ({ key: "group/" + room.id, time: room.lastMessageAt! })),
    ...(state.devicePeers ?? []).filter(peer => peer.lastMessageAt)
      .map(peer => ({ key: "direct/" + peer.code, time: peer.lastMessageAt! })),
  ] : [];
  const keys = JSON.stringify(targets.sort((a, b) => b.time - a.time).slice(0, 4).map(row => row.key));
  useEffect(() => {
    if (!actorCode || document.hidden) return;
    let stopped = false;
    void (async () => {
      for (const key of JSON.parse(keys) as string[]) {
        if (stopped || document.hidden) break;
        if (pages.peek(key)) continue;
        const group = key.startsWith("group/");
        const id = key.slice(key.indexOf("/") + 1);
        await pages.read(key, () => friendAction(group ? "group-view" : "messages", {
          actorCode, includeOutgoingReceipts: true, ...(group ? { groupId: id } : { code: id }),
        })).catch(() => {});
      }
    })();
    return () => { stopped = true; };
  }, [actorCode, keys, pages]);
}

export function useConversationPages(owner?: string) {
  const { state, pages } = useFriendsAccount();
  return owner && state?.auth?.signedIn && state.profile?.code === owner ? pages : undefined;
}

export function useAccountRevisionWatch() {
  return useContext(AccountRevisionWatchContext);
}

export function useFriendsAccount() {
  const account = useContext(FriendsAccountContext);
  if (!account) throw new Error("Friends account provider is missing");
  const snapshot = useSyncExternalStore(account.subscribe, account.getSnapshot);
  const { browserAuthEpoch } = snapshot;
  const setState = useCallback((update: Parameters<typeof account.setState>[0]) =>
    account.setState(update, browserAuthEpoch), [account, browserAuthEpoch]);
  return { ...snapshot, getSnapshot: account.getSnapshot, setState, refresh: account.refresh, unconfirmedRequests: account.unconfirmedRequests };
}
