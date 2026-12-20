import { useEffect, useRef, useState } from "react";
import { friendError } from "./friend-api";
import { useFriendsAccount } from "./FriendsAccount";
import { readOwnedThreadPage, type OwnedThreadCursor, type OwnedThreadIndexEntry, type OwnedThreadPage } from "./web-agent-api";

type Loaded = { actorCode: string; snapshot: string; threads: OwnedThreadIndexEntry[]; next?: OwnedThreadCursor; error?: string };

export function useOwnedWorkspaceThreads(actorCode: string | undefined, initial?: OwnedThreadPage) {
  const [loaded, setLoaded] = useState<Loaded>();
  const [pages, setPages] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(false);
  const reading = useRef(false);
  const { refresh } = useFriendsAccount();
  const snapshot = actorCode && initial?.snapshot;
  const current = loaded?.actorCode === actorCode && loaded?.snapshot === snapshot ? loaded : undefined;
  const { updatedAt, sourceId, threadId } = initial?.nextCursor ?? {};

  useEffect(() => {
    if (!actorCode || !snapshot || updatedAt === undefined || !sourceId || !threadId || pages < 2) { reading.current = false; setLoading(false); return; }
    const first = { updatedAt, sourceId, threadId };
    const controller = new AbortController();
    // Progress belongs to the read itself: it starts when the reader asks for a page and ends when that read settles.
    reading.current = true;
    setLoading(true);
    const settle = () => { if (controller.signal.aborted) return; reading.current = false; setLoading(false); };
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
      if (!controller.signal.aborted) setLoaded({ actorCode, snapshot, threads: [], next: first, error: friendError(error) });
    }).finally(settle);
    return () => controller.abort();
  }, [actorCode, attempt, pages, snapshot, updatedAt, sourceId, threadId, refresh]);

  const next = current ? current.next : actorCode ? initial?.nextCursor : undefined;
  return {
    threads: actorCode ? [...(initial?.threads ?? []), ...(current?.threads ?? [])] : [],
    hasMore: Boolean(next),
    error: current?.error,
    loading,
    loadMore: () => {
      // A second activation while a page read is open must not restart it.
      if (reading.current) return;
      reading.current = true;
      if (current?.error) setAttempt(currentAttempt => currentAttempt + 1);
      else setPages(count => count + 1);
    },
  };
}
