import { usePageWindow } from "./ConversationMore";
import { useEffect, useState } from "react";
import { friendError } from "./friend-api";
import { useFriendsAccount } from "./FriendsAccount";
import { readOwnedThreadPage, type OwnedThreadCursor, type OwnedThreadIndexEntry, type OwnedThreadPage } from "./web-agent-api";

type Loaded = { actorCode: string; snapshot: string; threads: OwnedThreadIndexEntry[]; next?: OwnedThreadCursor; error?: string };

export function useOwnedWorkspaceThreads(actorCode: string | undefined, initial?: OwnedThreadPage) {
  const [loaded, setLoaded] = useState<Loaded>();
  const { pages, attempt, loading, markReading, request } = usePageWindow(actorCode);
  const { refresh } = useFriendsAccount();
  const snapshot = actorCode && initial?.snapshot;
  const current = loaded?.actorCode === actorCode && loaded?.snapshot === snapshot ? loaded : undefined;
  const { updatedAt, sourceId, threadId } = initial?.nextCursor ?? {};

  useEffect(() => {
    if (!actorCode || !snapshot || updatedAt === undefined || !sourceId || !threadId || pages < 2) { markReading(false); return; }
    const first = { updatedAt, sourceId, threadId };
    const controller = new AbortController();
    markReading(true);
    const settle = () => { if (controller.signal.aborted) return; markReading(false); };
    const read = async () => {
      const threads: OwnedThreadIndexEntry[] = [];
      let next: OwnedThreadCursor | undefined = first;
      for (let pageNumber = 1; pageNumber < pages && next; pageNumber++) {
        const page = await readOwnedThreadPage(actorCode, next, controller.signal);
        if (page.snapshot !== snapshot) {
          if (!controller.signal.aborted) await refresh({ fresh: true });
          return;
        }
        threads.push(...page.threads);
        next = page.nextCursor;
      }
      if (!controller.signal.aborted) setLoaded({ actorCode, snapshot, threads, next });
    };
    void read().catch(error => {
      if (controller.signal.aborted) return;
      setLoaded(previous => {
        const current = previous?.actorCode === actorCode && previous.snapshot === snapshot ? previous : undefined;
        return { actorCode, snapshot, threads: current?.threads ?? [], next: current?.next ?? first, error: friendError(error) };
      });
    }).finally(settle);
    return () => controller.abort();
  }, [actorCode, attempt, pages, snapshot, updatedAt, sourceId, threadId, refresh, markReading]);

  const next = current ? current.next : actorCode ? initial?.nextCursor : undefined;
  return {
    threads: actorCode ? [...(initial?.threads ?? []), ...(current?.threads ?? [])] : [],
    hasMore: Boolean(next),
    error: current?.error,
    loading,
    loadMore: () => { if (next) request(Boolean(current?.error)); },
  };
}
