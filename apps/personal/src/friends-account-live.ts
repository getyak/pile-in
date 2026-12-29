import { activeLocale } from "@agentstudio/i18n";
import { api, RequestError } from "./api";
import { readFriendsResponse } from "./friends-diagnostics";
import type { createFriendsAccountState } from "./friends-account-state";
import { subscribeBrowserFriendsAuth } from "./friends-browser-auth";

type Account = ReturnType<typeof createFriendsAccountState>;
type WatchResult = number | "expired" | "unsupported" | "retry" | { retryAt: number };
const fallbackInterval = 5000;
// A browser session has 36 watches per minute. The first change in a quiet
// conversation is immediate. Only a sustained stream needs pacing.
const watchSpacing = Math.ceil(60_000 / 34);
const browserAuthDeadline = 18_000;
const isRevision = (revision: unknown): revision is number =>
  typeof revision === "number" && Number.isSafeInteger(revision) && revision >= 0;

async function watchRevision(revision: number, signal: AbortSignal): Promise<WatchResult> {
  const response = await fetch("/api/friends", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Accept-Language": activeLocale() },
    body: JSON.stringify({ action: "watch", revision }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
  });
  if ([204, 404, 405, 501].includes(response.status)) return "unsupported";
  if (response.status === 429) {
    const failure = await readFriendsResponse<never>(response).catch(error => error);
    const delay = failure instanceof RequestError && failure.retryAfter ? failure.retryAfter * 1000 : fallbackInterval;
    return { retryAt: Date.now() + Math.max(fallbackInterval, delay) };
  }
  const result: { revision?: unknown; error?: { code?: unknown } } | null = await response.json();
  if (response.status === 401 && result?.error?.code === "friend_login_required") return "expired";
  if (response.status === 400 && result?.error?.code === "invalid_input") return "unsupported";
  if (!response.ok) return "retry";
  return isRevision(result?.revision) ? result.revision : "unsupported";
}

function waitForRetry(signal: AbortSignal, delay = fallbackInterval) {
  return new Promise<void>(resolve => {
    const done = () => {
      window.clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = window.setTimeout(done, delay);
    signal.addEventListener("abort", done, { once: true });
  });
}

// Retain just the next allowed time in this tab. A page reload should not
// repeat a rate-limited watch. No account or session identifiers are stored.
const watchRetryKey = "pile-in.friends.watch-after";
function readWatchRetry() {
  try {
    const deadline = Number(sessionStorage.getItem(watchRetryKey));
    const now = Date.now();
    if (Number.isSafeInteger(deadline) && deadline > now && deadline - now <= 86_400_000) return deadline;
  } catch { /* Storage may be disabled. */ }
  return 0;
}

function setWatchRetry(cooldown: { until: number }, deadline: number) {
  cooldown.until = deadline;
  persistWatchRetry(deadline);
}

function persistWatchRetry(deadline: number) {
  try {
    if (deadline) sessionStorage.setItem(watchRetryKey, String(deadline));
    else sessionStorage.removeItem(watchRetryKey);
  } catch { /* In-memory backoff still applies. */ }
}

async function follow(account: Account, code: string, signal: AbortSignal, cooldown: { until: number }) {
  let watchSupported = true;
  let nextSnapshot = 0;
  while (!signal.aborted) {
    if (cooldown.until) {
      const remaining = cooldown.until - Date.now();
      if (remaining > 0) {
        await waitForRetry(signal, Math.min(fallbackInterval, remaining));
        // The limit is per watch. Use the same snapshot fallback as an older
        // server so changes and access revocations can still reach this tab.
        if (!signal.aborted && Date.now() < cooldown.until) await account.refresh();
        continue;
      }
      setWatchRetry(cooldown, 0);
    }
    const revision = account.getSnapshot().state?.revision;
    if (!watchSupported || !isRevision(revision)) {
      await waitForRetry(signal);
      if (!signal.aborted) await account.refresh();
      continue;
    }
    const result = await watchRevision(revision, signal).catch(() => "retry" as const);
    if (signal.aborted) return;
    if (typeof result === "object") {
      setWatchRetry(cooldown, result.retryAt);
      await account.refresh({ fresh: true });
      continue;
    }
    if (result === "expired") {
      const current = account.getSnapshot().state;
      if (current?.profile?.code !== code || current.auth?.signedIn !== true) return;
      // Fence older reads before removing private data and checking the current cookie.
      account.setState({
        enabled: current.enabled, profile: null, relationships: [], invitation: null,
        auth: { ...current.auth, signedIn: false }, sessionExpired: true,
      });
      await account.refresh({ fresh: true });
      return;
    }
    if (result === "unsupported") watchSupported = false;
    // One send also wakes the watch for its draft and read position. Collect
    // adjacent changes in one snapshot, without delaying session expiry above.
    if (isRevision(result) && result !== revision) {
      await waitForRetry(signal, Math.max(80, nextSnapshot - Date.now()));
      if (signal.aborted) return;
    }
    // A fresh snapshot confirms the current revision after delivery or heartbeat.
    const state = await account.refresh({ fresh: true });
    if (watchSupported && !signal.aborted &&
        (!isRevision(result) || !isRevision(state?.revision) || state.revision < result)) {
      await waitForRetry(signal);
    } else if (isRevision(result) && result !== revision) {
      nextSnapshot = Date.now() + watchSpacing;
    }
  }
}

const accountWatchFallback = 10_000;

type AccountWatchResult = { revision?: unknown; serviceId?: unknown };

async function followAccountWatch(account: Account, signal: AbortSignal) {
  let supported = true;
  let failures = 0;
  while (!signal.aborted) {
    const state = account.getSnapshot().state;
    if (state?.auth?.signedIn !== true) {
      await waitForRetry(signal, 2000);
      continue;
    }
    const revision = state.revision;
    if (!supported || !isRevision(revision)) {
      await waitForRetry(signal, supported ? 2000 : accountWatchFallback);
      if (!signal.aborted) await account.refresh({ background: true });
      continue;
    }
    const started = Date.now();
    let result: { revision: number; serviceId?: string } | "unsupported";
    try {
      const response = await api<AccountWatchResult>("/friends/watch", { revision }, "POST", signal);
      result = isRevision(response?.revision)
        ? { revision: response.revision, ...(typeof response.serviceId === "string" && response.serviceId ? { serviceId: response.serviceId } : {}) }
        : "unsupported";
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof RequestError && ([404, 405, 501].includes(error.status) ||
          (error.status === 400 && error.code === "invalid_input"))) {
        supported = false;
        continue;
      }
      if (error instanceof RequestError && (error.status === 401 || error.code === "friend_login_changed" ||
          error.code === "friend_login_required")) {
        await account.refresh({ fresh: true });
        failures++;
        await waitForRetry(signal, Math.min(10_000, 1000 * failures));
        continue;
      }
      failures++;
      await waitForRetry(signal, Math.min(10_000, 1000 * failures));
      continue;
    }
    if (signal.aborted) return;
    if (result === "unsupported") {
      supported = false;
      continue;
    }
    failures = 0;
    const latest = account.getSnapshot().state;
    if (latest?.auth?.signedIn !== true) continue;
    const rebuilt = Boolean(result.serviceId && latest.serviceId && result.serviceId !== latest.serviceId);
    if (result.revision === latest.revision && !rebuilt) {
      // A heartbeat that confirms our revision needs no account read. Guard
      // against an older service answering immediately and spinning the loop.
      if (Date.now() - started < 1000) await waitForRetry(signal, 1000);
      continue;
    }
    await account.refresh({ fresh: true });
    const after = account.getSnapshot().state;
    const converged = after?.revision === result.revision && (!rebuilt || after?.serviceId === result.serviceId);
    if (!converged) {
      failures++;
      await waitForRetry(signal, Math.min(10_000, 1000 * failures));
    }
  }
}

// Keep one long-poll per visible, signed-in account. Revision gaps and service
// rebuilds trigger a fresh snapshot; unsupported older services fall back to a
// periodic refresh without sending concurrent reads.
export function startFriendsRevisionWatch(account: Account) {
  let active: { code: string; controller: AbortController } | undefined;
  const reconcile = () => {
    const state = account.getSnapshot().state;
    const code = !document.hidden && state?.auth?.signedIn === true ? state.profile?.code : undefined;
    if (active?.code === code) return;
    active?.controller.abort();
    if (!code) {
      active = undefined;
      return;
    }
    const controller = new AbortController();
    active = { code, controller };
    void followAccountWatch(account, controller.signal);
  };
  const onVisibility = () => {
    reconcile();
    if (!document.hidden) void account.refresh({ fresh: true });
  };
  const unsubscribe = account.subscribe(reconcile);
  document.addEventListener("visibilitychange", onVisibility);
  reconcile();
  return () => {
    unsubscribe();
    document.removeEventListener("visibilitychange", onVisibility);
    active?.controller.abort();
  };
}

export function startBrowserFriendsWatch(account: Account, watchRevisions = true) {
  let active: { code: string; controller: AbortController } | undefined;
  const cooldown = { until: watchRevisions ? readWatchRetry() : 0 };
  let previousCode: string | undefined;
  const reconcile = () => {
    const state = account.getSnapshot().state;
    const signedIn = state?.auth?.signedIn === true ? state.profile?.code : undefined;
    if (cooldown.until && (state?.auth?.signedIn === false || (signedIn && previousCode && signedIn !== previousCode))) {
      setWatchRetry(cooldown, 0);
    }
    if (signedIn) previousCode = signedIn;
    const code = watchRevisions && !document.hidden ? signedIn : undefined;
    if (active?.code === code) return;
    active?.controller.abort();
    if (!code) {
      active = undefined;
      return;
    }
    const controller = new AbortController();
    active = { code, controller };
    if (cooldown.until > Date.now()) persistWatchRetry(cooldown.until);
    void follow(account, code, controller.signal, cooldown);
  };
  const onVisibility = () => {
    reconcile();
    if (!document.hidden) void account.refresh({ fresh: true });
  };
  const unsubscribe = account.subscribe(reconcile);
  const pendingAuth = new Map<string, number>();
  const refreshAuth = () => {
    if (pendingAuth.size) return;
    account.setBrowserAuthPending(false);
    if (!document.hidden) void account.refresh({ fresh: true });
  };
  const settleAuth = (id: string) => {
    const timer = pendingAuth.get(id);
    if (timer === undefined) account.setBrowserAuthPending(true);
    else {
      window.clearTimeout(timer);
      pendingAuth.delete(id);
    }
    refreshAuth();
  };
  const restored = (event: PageTransitionEvent) => {
    if (!event.persisted) return;
    account.setBrowserAuthPending(true);
    refreshAuth();
  };
  const unsubscribeBrowserAuth = subscribeBrowserFriendsAuth(event => {
    // Another tab may replace this session before the next account read.
    // A reload mid-change must not inherit another account's deadline. Keep it
    // in memory until we know whether the original account is still signed in.
    if (cooldown.until) persistWatchRetry(0);
    if (event.phase === "settled") {
      settleAuth(event.id);
    } else if (!pendingAuth.has(event.id)) {
      account.setBrowserAuthPending(true);
      pendingAuth.set(event.id, window.setTimeout(() => settleAuth(event.id), browserAuthDeadline));
    }
  });
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("pageshow", restored);
  reconcile();
  return () => {
    unsubscribe();
    unsubscribeBrowserAuth?.();
    for (const timer of pendingAuth.values()) window.clearTimeout(timer);
    account.setBrowserAuthPending(false);
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("pageshow", restored);
    active?.controller.abort();
  };
}
