import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { isProcessingRunStatus } from "../server/run-phase.mjs";
import { api } from "./api";
import type { Run, Thread } from "./types";

type Progress = { id: string; startedAt?: string; progress: NonNullable<Run["progress"]> };
type Snapshot = { threadId: string; runs: Progress[] };

// Keep tentative replies outside the thread cache, unread counts, and contact
// list. A complete read owns lifecycle changes, including retries and stops.
export function useLiveReplies(thread: Thread | null, enabled: boolean) {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const refresh = useRef<((id: string) => void) | undefined>(undefined);
  const onProgress = useCallback((id: string) => refresh.current?.(id), []);
  useLayoutEffect(() => {
    // Every new thread read may reflect a different audience. Even the same
    // running attempt must revalidate before an in-memory draft can reappear.
    setSnapshot(undefined);
    if (!enabled || !thread?.runs.some(run => isProcessingRunStatus(run.status))) return;
    const id = thread.id;
    const controller = new AbortController();
    let reading = false, dirty = false, frame = 0;
    const read = async () => {
      frame = 0;
      reading = true;
      try {
        const next = await api<Snapshot>(`/threads/${id}/progress`, undefined, "GET", controller.signal);
        if (!controller.signal.aborted && next.threadId === id) setSnapshot(next);
      } catch {
        if (!controller.signal.aborted) setSnapshot(undefined);
      } finally {
        reading = false;
        if (dirty) { dirty = false; schedule(id); }
      }
    };
    const schedule = (key: string) => {
      if (id !== key || controller.signal.aborted) return;
      if (reading) { dirty = true; return; }
      if (!frame) frame = requestAnimationFrame(read);
    };
    refresh.current = schedule;
    // Also covers a delta arriving before the initial running state.
    void read();
    return () => {
      refresh.current = undefined;
      controller.abort();
      cancelAnimationFrame(frame);
    };
  }, [thread, enabled]);

  const liveThread = useMemo(() => {
    if (!thread || !snapshot || snapshot.threadId !== thread.id) return thread;
    const active = new Map(snapshot.runs.map(entry => [entry.id, entry]));
    return { ...thread, runs: thread.runs.map(run => {
      const update = active.get(run.id);
      if (!update || !isProcessingRunStatus(run.status) || run.cancelPending ||
          run.startedAt !== update.startedAt || (run.progress && run.progress.updatedAt > update.progress.updatedAt)) return run;
      return { ...run, progress: update.progress };
    }) };
  }, [thread, snapshot]);
  return { liveThread, onProgress };
}
