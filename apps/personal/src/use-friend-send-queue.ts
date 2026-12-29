import { useCallback, useEffect, useEffectEvent, useSyncExternalStore } from "react";
import { chatQueueKey, readChatQueue, saveChatQueue, type ChatSend } from "./chat-outbox";

type Transfer = { id: string; progress?: number };
const queues = new Map<string, { current: ChatSend[]; transfer?: Transfer; listeners: Set<() => void> }>();
export const friendOutboxChanged = "agentroom:friend-outbox-changed";

export function isFriendQueueMounted(scope: string) {
  return (queues.get(scope)?.listeners.size ?? 0) > 0;
}

export function useFriendSendQueue(scope: string) {
  let current = queues.get(scope);
  if (!current) {
    current = { current: readChatQueue(scope), listeners: new Set() };
    queues.set(scope, current);
  }
  const queue = current;
  const subscribe = useCallback((listener: () => void) => {
    queue.listeners.add(listener);
    return () => { queue.listeners.delete(listener); };
  }, [queue]);
  const queued = useSyncExternalStore(subscribe, () => queue.current);
  const transfer = useSyncExternalStore(subscribe, () => queue.transfer);
  const setTransfer = (next?: Transfer) => {
    queue.transfer = next;
    for (const listener of queue.listeners) listener();
  };
  const update = useCallback((next: ChatSend[]) => {
    if (!saveChatQueue(scope, next)) return false;
    queue.current = next;
    for (const listener of queue.listeners) listener();
    // The inbox list shows queued text before confirmation, so it refreshes after queue changes.
    queueMicrotask(() => window.dispatchEvent(new CustomEvent(friendOutboxChanged, { detail: { scope, localQueue: true } })));
    return true;
  }, [queue, scope]);
  // Another tab or the background recovery worker can commit this queue.
  useEffect(() => {
    const reload = () => {
      if (queue.transfer) return;
      const saved = readChatQueue(scope, undefined, queue.current);
      if (JSON.stringify(saved) === JSON.stringify(queue.current)) return;
      queue.current = saved;
      for (const listener of queue.listeners) listener();
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === chatQueueKey(scope)) reload();
    };
    const onChanged = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail?.scope === scope && !detail.localQueue) reload();
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener(friendOutboxChanged, onChanged);
    reload();
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(friendOutboxChanged, onChanged);
    };
  }, [queue, scope]);
  const enqueue = (send: ChatSend) => update([...queue.current, send]);
  const remove = useCallback((id: string) => update(queue.current.filter(send => send.clientId !== id)), [queue, update]);
  const markAttempted = (send: ChatSend) => {
    const next = { ...send, attempted: true as const, attemptedAt: Date.now(), retryAt: undefined, lastError: undefined };
    return update(queue.current.map(item => item.clientId === send.clientId ? next : item));
  };
  const defer = (clientId: string, retryAt: number) => {
    const next = queue.current.map(item => item.clientId === clientId ? { ...item, retryAt } : item);
    if (update(next)) return;
    queue.current = next;
    for (const listener of queue.listeners) listener();
  };
  const markError = (clientId: string, message: string) =>
    update(queue.current.map(item => item.clientId === clientId
      ? { ...item, attempted: true as const, attemptedAt: Date.now(), lastError: message.slice(0, 300) } : item));
  const markStaged = (clientId: string) =>
    update(queue.current.map(item => item.clientId === clientId ? { ...item, uploading: undefined } : item));
  const markMediaExpired = (clientId: string) =>
    update(queue.current.map(item => item.clientId === clientId ? { ...item, mediaExpired: true } : item));
  // A completed send owns the next queued row when its chat is no longer mounted.
  // Mounted subscribers still reconcile history against receipts before advancing.
  const continueIfAway = (transmit: (next: ChatSend) => Promise<void>) => {
    const next = queue.current[0];
    if (!queue.listeners.size && next && !next.attempted && !queue.transfer) void transmit(next);
  };
  return { queued, continueIfAway, transfer, setTransfer, current: queue, enqueue, remove, defer, markAttempted, markError, markStaged, markMediaExpired };
}

// Both timelines reconcile receipts before handing over the queue head.
// A history refresh must not restart the delay or release a throttled send early.
export function useFriendDelivery(head: ChatSend | undefined, ready: boolean, transmit: (item: ChatSend) => Promise<void>) {
  const deliver = useEffectEvent((item: ChatSend) => { void transmit(item); });
  useEffect(() => {
    if (!ready || !head || head.mediaExpired || head.lastError) return;
    const now = Date.now();
    const earliest = head.attempted
      ? Math.max(now + 1000, Math.min(now, head.attemptedAt ?? 0) + 4000, head.retryAt ?? 0)
      : now;
    let timer: number | undefined;
    const attempt = () => {
      window.clearTimeout(timer);
      if (navigator.onLine === false) return;
      const delay = earliest - Date.now();
      if (delay > 0) timer = window.setTimeout(attempt, delay);
      else {
        window.removeEventListener("online", attempt);
        deliver(head);
      }
    };
    window.addEventListener("online", attempt);
    attempt();
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("online", attempt);
    };
  }, [head, ready]);
}
