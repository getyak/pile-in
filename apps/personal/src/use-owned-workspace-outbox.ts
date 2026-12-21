import { useEffect, useState } from "react";
import { flushOwnedWorkspaceSends, listOwnedWorkspaceSends, ownedOutboxChanged } from "./owned-workspace-outbox";
import { ownedWorkspaceSendTransport } from "./web-agent-api";

export function useOwnedWorkspaceSendWorker(actorCode?: string, origin?: string) {
  useEffect(() => {
    if (!actorCode) return;
    const controller = new AbortController();
    let task: Promise<void> | undefined;
    let timer: number | undefined;
    const wake = () => {
      if (controller.signal.aborted || !navigator.onLine || task) return;
      task = Promise.resolve().then(() => flushOwnedWorkspaceSends(actorCode, ownedWorkspaceSendTransport, controller.signal, undefined, origin));
      void task.finally(() => { task = undefined; });
    };
    const poll = () => {
      wake();
      const unsettled = listOwnedWorkspaceSends(actorCode, undefined, origin).filter(row =>
        row.state === "queued" || row.state === "delivering" || row.state === "unknown").length;
      timer = window.setTimeout(poll, Math.max(4000, unsettled * 350));
    };
    window.addEventListener(ownedOutboxChanged, wake);
    window.addEventListener("storage", wake);
    window.addEventListener("online", wake);
    poll();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      window.removeEventListener(ownedOutboxChanged, wake);
      window.removeEventListener("storage", wake);
      window.removeEventListener("online", wake);
    };
  }, [actorCode, origin]);
}

export function useOwnedWorkspaceOutbox(actorCode: string | undefined, origin?: string) {
  const [snapshot, setSnapshot] = useState(() => ({ actorCode, origin, rows: actorCode ? listOwnedWorkspaceSends(actorCode, undefined, origin) : [] }));
  useEffect(() => {
    const refresh = () => setSnapshot({ actorCode, origin, rows: actorCode ? listOwnedWorkspaceSends(actorCode, undefined, origin) : [] });
    window.addEventListener(ownedOutboxChanged, refresh);
    window.addEventListener("storage", refresh);
    refresh();
    return () => {
      window.removeEventListener(ownedOutboxChanged, refresh);
      window.removeEventListener("storage", refresh);
    };
  }, [actorCode, origin]);
  return snapshot.actorCode === actorCode && snapshot.origin === origin ? snapshot.rows : [];
}
