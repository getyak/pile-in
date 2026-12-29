import { withSeen, type AgentWorkTask } from "./agent-work";

export type WorkSnapshot = { tasks: AgentWorkTask[]; seen: string[] };

// One in-flight read and at most one trailing read. A user action must observe a
// request started after the click, even when a background poll was in progress.
export function createAgentWorkSource(
  fetchList: () => Promise<WorkSnapshot>,
  saveSeen: (artifactId: string) => Promise<unknown>,
  publish: (snapshot: WorkSnapshot) => void,
  fail: (error: unknown) => void,
) {
  let active: Promise<WorkSnapshot | null> | undefined;
  let queued: Promise<WorkSnapshot | null> | undefined;
  let snapshot: WorkSnapshot = { tasks: [], seen: [] };
  // Only acknowledgements received during the current GET need merging.
  const acknowledged = new Set<string>();
  function read() {
    active = fetchList().then(next => {
      const received = acknowledged.size ? { ...next, seen: [...new Set([...next.seen, ...acknowledged])] } : next;
      // Compare the whole JSON projection, including withdrawals, usage and
      // seen markers. An unchanged poll need not rebuild every task card.
      // Always publish to clear a preceding read error, even on a match.
      if (received.tasks.length !== snapshot.tasks.length || received.seen.length !== snapshot.seen.length ||
          JSON.stringify(received) !== JSON.stringify(snapshot)) snapshot = received;
      publish(snapshot);
      return snapshot;
    }).catch(error => {
      fail(error);
      return null;
    }).finally(() => {
      acknowledged.clear();
      active = undefined;
    });
    return active;
  }
  function reload() {
    if (queued) return queued;
    if (!active) return read();
    queued = active.then(() => {
      queued = undefined;
      return read();
    });
    return queued;
  }
  async function markSeen(artifactId: string) {
    try {
      await saveSeen(artifactId);
      if (active) acknowledged.add(artifactId);
      snapshot = { ...snapshot, seen: withSeen(snapshot.seen, artifactId) };
      publish(snapshot);
    } catch {
      // Keep the unread marker until the workspace confirms the write.
      void reload();
    }
  }
  return { reload, poll: () => queued ?? active ?? read(), markSeen };
}
