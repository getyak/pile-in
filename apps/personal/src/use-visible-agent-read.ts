import { useEffect, useRef, type RefObject } from "react";
import { restoredReadsHeld, restoredViewTouched } from "./restored-view";

type Target = { id: string; key: string; sequence: number };

/** Only a rendered incoming reply in the active viewport can advance a read position. */
export function useVisibleAgentRead(target: Target | undefined, timeline: RefObject<HTMLDivElement | null>,
  observe: (key: string, sequence: number) => Promise<boolean>, renderVersion = 0, accountRevision?: number) {
  const pending = useRef(new Map<string, Promise<boolean>>());
  const confirmed = useRef<string | undefined>(undefined);
  const id = target?.id;
  const key = target?.key;
  const sequence = target?.sequence;
  useEffect(() => {
    const node = timeline.current;
    if (!node || !id || !key || sequence === undefined) return;
    const request = JSON.stringify([key, sequence, id]);
    let frame = 0, retry = 0, delay = 1000;
    let disposed = false, waiting = false;
    const check = () => {
      if (disposed || waiting || retry) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (disposed || restoredReadsHeld() || confirmed.current === request || document.hidden || !document.hasFocus() || !node.isConnected) return;
        const dialog = [...document.querySelectorAll("dialog[open]")].at(-1);
        if (dialog && !dialog.contains(node)) return;
        const reply = node.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(id)}"]`);
        if (!reply) return;
        const viewport = node.getBoundingClientRect(), bounds = reply.getBoundingClientRect();
        const left = Math.max(bounds.left, viewport.left), right = Math.min(bounds.right, viewport.right);
        const top = Math.max(bounds.top, viewport.top), bottom = Math.min(bounds.bottom, viewport.bottom);
        if (left >= right || top >= bottom || !reply.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2))) return;
        // A refreshed account snapshot may replace this effect during the request.
        // The new observer must also hear about a failure to schedule recovery.
        let receipt = pending.current.get(request);
        if (!receipt) {
          receipt = observe(key, sequence).catch(() => false).finally(() => pending.current.delete(request));
          pending.current.set(request, receipt);
        }
        waiting = true;
        void receipt.then(saved => {
          waiting = false;
          if (disposed) return;
          if (saved) confirmed.current = request;
          else {
            retry = window.setTimeout(wake, delay);
            delay = Math.min(delay * 2, 30000);
          }
        });
      });
    };
    const wake = () => {
      window.clearTimeout(retry);
      retry = 0;
      check();
    };
    check();
    const resize = new ResizeObserver(check);
    resize.observe(node);
    node.addEventListener("scroll", check, { passive: true });
    window.addEventListener("focus", wake);
    window.addEventListener("online", wake);
    window.addEventListener("resize", check);
    window.addEventListener(restoredViewTouched, wake);
    document.addEventListener("close", check, true);
    document.addEventListener("visibilitychange", wake);
    return () => {
      disposed = true;
      window.clearTimeout(retry);
      cancelAnimationFrame(frame);
      resize.disconnect();
      node.removeEventListener("scroll", check);
      window.removeEventListener("focus", wake);
      window.removeEventListener("online", wake);
      window.removeEventListener("resize", check);
      window.removeEventListener(restoredViewTouched, wake);
      document.removeEventListener("close", check, true);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [id, key, sequence, timeline, observe, renderVersion, accountRevision]);
}
