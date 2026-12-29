import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { isProcessingRunStatus } from "../server/run-phase.mjs";
import { api } from "./api";
import type { Run, Thread } from "./types";

type Attempt = Pick<Run, "id" | "startedAt">;
type Snapshot = { threadId: string; runs: (Attempt & { progress: NonNullable<Run["progress"]> })[] };
type Frame = { threadId: string; source?: Thread; runs: (Attempt & Pick<Run, "progress">)[] };

// Keep tentative replies outside the thread cache, unread counts, and contact
// list. A complete read owns lifecycle changes, including retries and stops.
export function useLiveReplies(thread: Thread | null, enabled: boolean) {
  const [snapshot, setSnapshot] = useState<Frame>();
  const refresh = useRef<((id: string) => void) | undefined>(undefined);
  const onProgress = useCallback((id: string) => refresh.current?.(id), []);
  useLayoutEffect(() => {
    // Every new thread read may reflect a different audience. Even the same
    // running attempt must revalidate before an in-memory draft can reappear.
    if (!enabled || !thread?.runs.some(run => isProcessingRunStatus(run.status))) {
      setSnapshot(undefined);
      return;
    }
    const id = thread.id;
    // Preserve only the identities of previously visible group replies. Until
    // the next authorized snapshot arrives, their rows show ordinary run status.
    setSnapshot(previous => {
      if (thread.kind !== "group" || previous?.threadId !== id) return undefined;
      if (!previous.source) return previous;
      const runs = previous.runs.flatMap(({ id, startedAt, progress }) => progress?.text ? [{ id, startedAt }] : []);
      return runs.length ? { threadId: id, runs } : undefined;
    });
    const controller = new AbortController();
    let reading = false, dirty = false, frame = 0;
    const read = async () => {
      frame = 0;
      reading = true;
      try {
        const next = await api<Snapshot>(`/threads/${id}/progress`, undefined, "GET", controller.signal);
        if (!controller.signal.aborted && next.threadId === id) setSnapshot({ ...next, source: thread });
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
    if (!enabled || !thread || !snapshot || snapshot.threadId !== thread.id) return thread;
    const active = new Map(snapshot.runs.map(entry => [entry.id, entry]));
    return { ...thread, runs: thread.runs.map(run => {
      const update = active.get(run.id);
      if (!update || !isProcessingRunStatus(run.status) || run.cancelPending || run.startedAt !== update.startedAt) return run;
      // Reject an old body even on the first render before the layout effect.
      if (snapshot.source !== thread) {
        return thread.kind === "group" && (!snapshot.source || update.progress?.text) && !run.progress?.text
          ? { ...run, recheckingReply: true } : run;
      }
      if (!update.progress || (run.progress && run.progress.updatedAt > update.progress.updatedAt)) return run;
      return { ...run, progress: update.progress };
    }) };
  }, [enabled, thread, snapshot]);
  return { liveThread, onProgress };
}
