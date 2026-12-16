import { createContext, useCallback, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { useI18n } from "./use-i18n";
import { friendAction } from "./friend-api";
import { api } from "./api";
import type { FriendsState } from "./Friends";
import { startBrowserFriendsWatch } from "./friends-account-live";
import { createFriendsAccountState } from "./friends-account-state";
import { desktopBridge } from "./native";
import { RequestError, retryFriendsRead } from "./friends-diagnostics";

const FriendsAccountContext = createContext<ReturnType<typeof createFriendsAccountState> | null>(null);

export function FriendsAccountProvider({ children, keepFresh = false, liveBrowser = false, watchBrowserAuth = false }: {
  children: ReactNode; keepFresh?: boolean; liveBrowser?: boolean; watchBrowserAuth?: boolean;
}) {
  const { t } = useI18n();
  const [account] = useState(() => createFriendsAccountState(active => retryFriendsRead(async () => {
    const state = await api<FriendsState>("/friends");
    if (typeof state?.enabled !== "boolean" || !Array.isArray(state.relationships)) {
      throw new RequestError(t("friends.error.invalidAccountState"), "friends_invalid_response", 200);
    }
    return state;
  }, active)));

  useEffect(() => {
    void account.refresh();
    const stopWatch = liveBrowser || watchBrowserAuth ? startBrowserFriendsWatch(account, liveBrowser) : undefined;
    const unsubscribe = keepFresh ? desktopBridge()?.onChanged(change => {
      if (change?.friendsAccountChanged) {
        account.invalidateSession();
        void account.refresh({ fresh: true });
      }
    }) : undefined;
    const refresh = () => { void account.refresh(); };
    const timer = keepFresh ? window.setInterval(() => void account.refresh({ background: true }), 10000) : undefined;
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    return () => {
      stopWatch?.();
      unsubscribe?.();
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
    };
  }, [account, keepFresh, liveBrowser, watchBrowserAuth]);

  return <FriendsAccountContext.Provider value={account}>{children}</FriendsAccountContext.Provider>;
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

export function useFriendsAccount() {
  const account = useContext(FriendsAccountContext);
  if (!account) throw new Error("Friends account provider is missing");
  const snapshot = useSyncExternalStore(account.subscribe, account.getSnapshot);
  const { browserAuthEpoch } = snapshot;
  const setState = useCallback((update: Parameters<typeof account.setState>[0]) =>
    account.setState(update, browserAuthEpoch), [account, browserAuthEpoch]);
  return { ...snapshot, getSnapshot: account.getSnapshot, setState, refresh: account.refresh, unconfirmedRequests: account.unconfirmedRequests };
}
