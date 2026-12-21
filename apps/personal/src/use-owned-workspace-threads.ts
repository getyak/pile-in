import { usePageWindow } from "./ConversationMore";
import { useEffect, useMemo, useState } from "react";
import { readCursorPages } from "./conversation-pages";
import { friendError } from "./friend-api";
import { useFriendsAccount } from "./FriendsAccount";
import { readOwnedThreadPage, type OwnedThreadCursor, type OwnedThreadIndexEntry, type OwnedThreadPage } from "./web-agent-api";

type Loaded = { actorCode: string; snapshot: string; threads: OwnedThreadIndexEntry[]; next?: OwnedThreadCursor; error?: string };

const cursorKey = (cursor?: OwnedThreadCursor) =>
  cursor ? JSON.stringify([cursor.updatedAt, cursor.sourceId, cursor.threadId]) : "";
const threadKey = (thread: OwnedThreadIndexEntry) => JSON.stringify([thread.sourceId, thread.id]);

function dedupeThreads(threads: OwnedThreadIndexEntry[]) {
  const seen = new Set<string>();
  const result: OwnedThreadIndexEntry[] = [];
  for (const thread of threads) {
    const key = threadKey(thread);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(thread);
  }
  return result;
}

export function useOwnedWorkspaceThreads(actorCode: string | undefined, initial?: OwnedThreadPage) {
  const [loaded, setLoaded] = useState<Loaded>();
  const { pages, attempt, loading, markReading, request } = usePageWindow(actorCode);
  const { refresh } = useFriendsAccount();
  const snapshot = actorCode && initial?.snapshot;
  const { updatedAt, sourceId, threadId } = initial?.nextCursor ?? {};
  const hasCursor = updatedAt !== undefined && Boolean(sourceId) && Boolean(threadId);
  // Keep the extra pages while the newer snapshot is being read, but only
  // while that snapshot still advertises a following page. A removed page or
  // source must disappear immediately, not linger as a retained row.
  const current = loaded?.actorCode === actorCode && (loaded?.snapshot === snapshot || hasCursor) ? loaded : undefined;
  const first = useMemo(() => hasCursor ? { updatedAt: updatedAt!, sourceId: sourceId!, threadId: threadId! } : undefined,
    [hasCursor, updatedAt, sourceId, threadId]);

  useEffect(() => {
    if (!actorCode || !snapshot || !first || pages < 2) { markReading(false); return; }
    const controller = new AbortController();
    markReading(true);
    const settle = () => { if (!controller.signal.aborted) markReading(false); };
    void readCursorPages<OwnedThreadPage, OwnedThreadIndexEntry, OwnedThreadCursor>({
      first, limit: pages, signal: controller.signal, cursorKey,
      read: next => readOwnedThreadPage(actorCode, next, controller.signal),
      items: page => page.threads,
      next: page => page.nextCursor,
      classify: page => page.snapshot === snapshot ? "keep" : "stale",
    }).then(async result => {
      if (result.status === "aborted") return;
      if (result.status === "stale") { await refresh({ fresh: true }); return; }
      if (controller.signal.aborted) return;
      setLoaded({ actorCode, snapshot, threads: dedupeThreads(result.items), next: result.next });
    }).catch(error => {
      if (controller.signal.aborted) return;
      setLoaded(previous => {
        const mine = previous?.actorCode === actorCode ? previous : undefined;
        return { actorCode, snapshot, threads: mine?.threads ?? [], next: mine?.next ?? first, error: friendError(error) };
      });
    }).finally(settle);
    return () => {
      controller.abort();
      markReading(false);
    };
  }, [actorCode, attempt, pages, snapshot, first, refresh, markReading]);

  const next = current && current.snapshot === snapshot ? current.next : initial?.nextCursor;
  const threads = dedupeThreads(actorCode ? [...(initial?.threads ?? []), ...(current?.threads ?? [])] : []);
  return {
    threads,
    hasMore: Boolean(next),
    error: current?.error,
    loading,
    loadMore: () => { if (next) request(Boolean(current?.error)); },
  };
}
