import { t } from "@agentstudio/i18n";
import type { FriendsState } from "./Friends";
import type { RequestError } from "./friends-diagnostics";
import type { OwnedWorkspaceThread } from "./web-agent-api";

export type FriendContactPreference = {
  code: string;
  version: number;
  alias: string;
  note: string;
  labels: string[];
  labelsSet?: boolean;
  favorite: boolean;
  hidden: boolean;
};

export function hasSyncedContactLabels(preference: FriendContactPreference | undefined, envelope?: boolean) {
  return (envelope ?? preference?.labelsSet) === true || Boolean(preference?.labels.length);
}

export function contactPreferenceRequest(value: FriendContactPreference, labelsEdited: boolean, state: FriendsState) {
  const { code, version, alias, note, labels, favorite, hidden } = value;
  const contact = { code, version, alias, note, favorite, hidden };
  if (state.contactLabelOverrides) return { ...contact, labels: labelsEdited ? labels : [], labelsSet: labelsEdited };
  const previous = state.contactPreferences?.find(item => item.code === code)?.labels ?? [];
  return { ...contact, labels: labelsEdited ? labels : previous };
}

type Relationship = FriendsState["relationships"][number];
export function applyFriendDecision(state: FriendsState | null, actorCode: string, receipt: Relationship) {
  if (!state || state.profile?.code !== actorCode || (state.auth?.required && !state.auth.signedIn)) return state;
  const previous = state.relationships.find(item => item.person.code === receipt.person.code);
  if (!previous || previous.version !== receipt.version - 1) return state;
  return { ...state, relationships: state.relationships.map(item => item === previous ? receipt : item) };
}

const agentPagePrefix = (agent: string) => "agent/" + JSON.stringify(agent) + "/";
export const agentPageKey = (agent: string, version?: string | null) => agentPagePrefix(agent) + JSON.stringify(version ?? null);

// Only the newest page lives here. This object belongs to one signed-in
// Friends account and is discarded, including pending reads, at sign-out.
export class ConversationPages {
  private pages = new Map<string, unknown>();
  private reads = new Map<string, Promise<unknown>>();
  private clearListeners = new Set<(agent: string, epoch: number) => void>();

  onAgentClear(listener: (agent: string, epoch: number) => void) {
    this.clearListeners.add(listener);
    return () => { this.clearListeners.delete(listener); };
  }

  // A clear belongs to the conversation even if the initiating pane has gone
  // away or the hosted provider changed while the write was in flight.
  agentCleared(agent: string, epoch: number) {
    const prefix = agentPagePrefix(agent);
    for (const key of new Set([...this.pages.keys(), ...this.reads.keys()])) {
      if (key.startsWith(prefix) && (this.peek<{ epoch?: number }>(key)?.epoch ?? 0) < epoch) this.forget(key);
    }
    for (const listener of this.clearListeners) listener(agent, epoch);
  }

  peek<T>(key: string) { return this.pages.get(key) as T | undefined; }

  supersede(key: string) { this.reads.delete(key); }

  forget(key: string) {
    this.pages.delete(key);
    this.supersede(key);
  }

  clear() {
    this.pages.clear();
    this.reads.clear();
    this.clearListeners.clear();
  }

  put<T>(key: string, value: T) {
    this.forget(key);
    this.pages.set(key, value);
    if (this.pages.size > 32) this.pages.delete(this.pages.keys().next().value!);
  }

  // A click can join the read started by the inbox. A later write or
  // invalidation supersedes it, even when the response arrives out of order.
  read<T>(key: string, fetch: () => Promise<T>): Promise<T> {
    const current = this.reads.get(key);
    if (current) return current as Promise<T>;
    const request = fetch().then(value => {
      if (this.reads.get(key) !== request) throw new DOMException("Superseded", "AbortError");
      this.put(key, value);
      return value;
    }, error => {
      if (this.reads.get(key) !== request) throw new DOMException("Superseded", "AbortError");
      throw error;
    }).finally(() => {
      if (this.reads.get(key) === request) this.reads.delete(key);
    });
    this.reads.set(key, request);
    return request;
  }
}

type Snapshot = {
  state: FriendsState | null;
  error: string;
  failure?: unknown;
  refreshCount: number;
  manualRefreshing: boolean;
  browserAuthEpoch: number;
  browserAuthPending: boolean;
  pages: ConversationPages;
  ownedWorkspaceHistory: Map<string, Pick<OwnedWorkspaceThread, "id" | "title" | "messages" | "truncated"> & { sourceId: string }>;
};
type StateUpdate = FriendsState | null | ((state: FriendsState | null) => FriendsState | null);

export function createFriendsAccountState(load: (active: () => boolean) => Promise<FriendsState>) {
  let snapshot: Snapshot = { state: null, error: "", refreshCount: 0, manualRefreshing: false, browserAuthEpoch: 0, browserAuthPending: false,
    pages: new ConversationPages(), ownedWorkspaceHistory: new Map() };
  let version = 0;
  let pending: { request: Promise<FriendsState | null>; revalidate: boolean } | undefined;
  let browserAuthPending = false;
  let browserAuthEpoch = 0;
  const listeners = new Set<() => void>();
  const unconfirmedRequests = new Map<string, { version: number; error: RequestError }>();

  // A service read never carries the expiry, so keep it until the account is signed in again.
  let sessionExpired = false;
  const withSession = (state: FriendsState | null) => {
    if (state?.auth?.signedIn === true) { sessionExpired = false; return state; }
    if (!state || !sessionExpired || state.sessionExpired) return state;
    return { ...state, sessionExpired: true };
  };

  const publish = (state: FriendsState | null, error = "", refreshCount = snapshot.refreshCount, failure?: unknown) => {
    if (state?.sessionExpired === true) sessionExpired = true;
    const next = withSession(state);
    const accountChanged = next?.profile?.code !== snapshot.state?.profile?.code || next?.origin !== snapshot.state?.origin;
    if (accountChanged) unconfirmedRequests.clear();
    let { ownedWorkspaceHistory, pages } = snapshot;
    if (accountChanged || next?.auth?.signedIn !== true) {
      pages.clear();
      pages = new ConversationPages();
      ownedWorkspaceHistory.clear();
      ownedWorkspaceHistory = new Map();
    }
    if (next && !accountChanged) {
      const accepted = new Map(next.relationships.filter(row => row.state === "accepted").map(row => [row.person.code, row.version]));
      const joined = new Map(next.rooms?.filter(room => room.membership === "joined").map(room => [room.id, room.historyScope]));
      const devices = new Set(next.devicePeers?.map(peer => peer.code));
      for (const peer of snapshot.state?.devicePeers ?? []) {
        if (!devices.has(peer.code)) pages.forget("direct/" + peer.code);
      }
      for (const old of snapshot.state?.relationships ?? []) {
        if (accepted.get(old.person.code) !== old.version) {
          pages.forget("direct/" + old.person.code);
        }
      }
      for (const old of snapshot.state?.rooms ?? []) {
        if (!joined.has(old.id) || joined.get(old.id) !== old.historyScope) pages.forget("group/" + old.id);
      }
      if (!next.officialFeedback) pages.forget("feedback");
    }
    snapshot = { state: next, pages, error, failure, refreshCount, manualRefreshing: false, browserAuthEpoch, browserAuthPending, ownedWorkspaceHistory };
    for (const listener of listeners) listener();
    return next;
  };
  // Only a manual action shows progress. A superseding read inherits it
  // until the effective result (or an account transition) is published.
  const showManualProgress = () => {
    if (snapshot.manualRefreshing) return;
    snapshot = { ...snapshot, manualRefreshing: true };
    for (const listener of listeners) listener();
  };
  const withOrigin = (state: FriendsState | null) =>
    state && !state.origin && snapshot.state?.origin ? { ...state, origin: snapshot.state.origin } : state;

  const staleRevision = (current: FriendsState | null, incoming: FriendsState | null) => {
    if (!current || !incoming || current.profile?.code !== incoming.profile?.code || current.origin !== incoming.origin) return false;
    if (incoming.serviceId && current.serviceId && incoming.serviceId !== current.serviceId) return false;
    return Number.isSafeInteger(incoming.revision) && Number.isSafeInteger(current.revision) &&
      (incoming.revision as number) < (current.revision as number);
  };
  return {
    getSnapshot: () => snapshot,
    unconfirmedRequests,
    // Publish a validated, same-machine account snapshot before any network read.
    // Cache has no authority: a later sign-out or fresh server answer replaces it.
    hydrate(state: FriendsState) {
      if (snapshot.state || browserAuthPending || !state || state.sessionExpired) return;
      publish(withOrigin(state));
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    invalidateSession() {
      // A trusted host transition supersedes both the cached profile and
      // in-flight readers, even if the new session is temporarily unreachable.
      browserAuthEpoch++;
      version++;
      pending = undefined;
      publish(null);
    },
    setBrowserAuthPending(active: boolean) {
      if (browserAuthPending === active) return;
      browserAuthPending = active;
      if (!active) return;
      browserAuthEpoch++;
      version++;
      pending = undefined;
      publish(null);
    },
    setState(update: StateUpdate, expectedBrowserAuthEpoch = browserAuthEpoch) {
      if (browserAuthPending || expectedBrowserAuthEpoch !== browserAuthEpoch) return;
      const state = typeof update === "function" ? update(snapshot.state) : update;
      if (state === snapshot.state) return;
      version++;
      pending = undefined;
      publish(withOrigin(state));
    },
    refresh({ fresh = false, background = false, manual = false } = {}) {
      if (browserAuthPending) return Promise.resolve(null);
      if (pending && (!fresh || (manual && snapshot.manualRefreshing))) {
        // A heartbeat or manual retry can join the desktop account timer.
        if (!background) pending.revalidate = true;
        const { request } = pending;
        if (manual) showManualProgress();
        return request;
      }
      const current = ++version;
      const request = Promise.resolve().then(() => load(() => current === version)).then(
        state => {
          if (current !== version) return null;
          // Healthy account-only polling must not fetch a full conversation
          // page. Revision changes and recovery still revalidate the view.
          const revalidate = pending?.revalidate || snapshot.failure != null;
          pending = undefined;
          const next = withOrigin(state);
          if (staleRevision(snapshot.state, next)) return snapshot.state;
          return publish(next, "", snapshot.refreshCount + Number(revalidate));
        },
        error => {
          if (current === version) {
            const message = error instanceof Error ? error.message : t("friendsign.error.unreachableRetry");
            pending = undefined;
            publish(snapshot.state, message, snapshot.refreshCount, error);
          }
          return null;
        },
      ).finally(() => {
        if (pending?.request === request) pending = undefined;
      });
      pending = { request, revalidate: !background };
      if (manual) showManualProgress();
      return request;
    },
  };
}
