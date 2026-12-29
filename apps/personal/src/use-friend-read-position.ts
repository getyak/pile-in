import { useEffect, useRef, type RefObject } from "react";
import { RequestError } from "./api";
import { friendAction } from "./friend-api";
import { useLocalFirst } from "./local-first-context";
import { restoredReadsHeld, restoredViewTouched } from "./restored-view";

type Conversation = { code: string } | { groupId: string };

export function useFriendReadPosition(
  actorCode: string | undefined, target: Conversation, messageId: string | undefined,
  timeline: RefObject<HTMLDivElement | null>, renderVersion: number,
) {
  const code = "code" in target ? target.code : undefined;
  const groupId = "groupId" in target ? target.groupId : undefined;
  const acknowledged = useRef<string | undefined>(undefined);
  const pending = useRef(new Set<string>());
  const retryAt = useRef(0);
  const localFirst = useLocalFirst();
  const localRef = useRef(localFirst);
  localRef.current = localFirst;

  useEffect(() => {
    const node = timeline.current;
    if (!node || !actorCode || !messageId) return;
    const key = JSON.stringify([actorCode, code, groupId, messageId]);
    const targetKey = code ? `direct/${code}` : groupId ? `group/${groupId}` : "";
    let frame = 0, retry = 0;
    let active = true;
    const check = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (restoredReadsHeld() || document.hidden || !document.hasFocus() || !node.isConnected ||
            pending.current.has(key) || acknowledged.current === key) return;
        if (retryAt.current > Date.now()) {
          window.clearTimeout(retry);
          retry = window.setTimeout(check, retryAt.current - Date.now());
          return;
        }
        const dialog = Array.from(document.querySelectorAll("dialog[open]")).at(-1);
        if (dialog && !dialog.contains(node)) return;
        const body = node.querySelector<HTMLElement>(`[data-friend-message-id="${CSS.escape(messageId)}"] [data-friend-message-body]`);
        if (!body) return;
        const bounds = Array.from(body.getClientRects()).filter(rect => rect.width > 0 && rect.height > 0).at(-1);
        if (!bounds) return;
        const viewport = node.getBoundingClientRect();
        const x = (bounds.left + bounds.right) / 2;
        const y = bounds.bottom - Math.min(bounds.height / 2, 4);
        if (y < viewport.top || y >= viewport.bottom || !body.contains(document.elementFromPoint(x, y))) return;
        // Recheck the latest visible tail instead of acknowledging every
        // intermediate receipt in a burst.
        retryAt.current = Date.now() + 250;
        pending.current.add(key);
        const context = localRef.current;
        const send = async () => {
          if (context?.available && context.identity?.actorCode === actorCode && targetKey) {
            const existing = context.intents.find(intent => intent.kind === "read-position" &&
              intent.targetKey === targetKey && intent.payload.messageId === messageId);
            if (existing?.state === "pending") return true;
            if (existing?.state === "error") {
              const response = await context.requeue(existing.id);
              return Boolean(response?.intents?.some(intent => intent.id === existing.id && intent.state === "pending"));
            }
            const queued = await context.enqueue("read-position", targetKey, {
              messageId, ...(code ? { code } : { groupId }),
            });
            return Boolean(queued?.intent);
          }
          await friendAction("read-position", { actorCode, messageId, ...(code ? { code } : { groupId }) });
          return true;
        };
        void send().then(done => { if (done) acknowledged.current = key; })
          .catch(error => {
            if (error instanceof RequestError && error.retryAfter) {
              retryAt.current = Date.now() + error.retryAfter * 1000;
              if (active) check();
            }
          })
          .finally(() => pending.current.delete(key));
      });
    };
    check();
    const resize = new ResizeObserver(check);
    resize.observe(node);
    node.addEventListener("scroll", check, { passive: true });
    window.addEventListener("scroll", check, { passive: true, capture: true });
    window.addEventListener("focus", check);
    window.addEventListener(restoredViewTouched, check);
    window.addEventListener("resize", check);
    document.addEventListener("focusin", check);
    document.addEventListener("close", check, true);
    document.addEventListener("visibilitychange", check);
    return () => {
      active = false;
      window.clearTimeout(retry);
      cancelAnimationFrame(frame);
      resize.disconnect();
      node.removeEventListener("scroll", check);
      window.removeEventListener("scroll", check, true);
      window.removeEventListener("focus", check);
      window.removeEventListener(restoredViewTouched, check);
      window.removeEventListener("resize", check);
      document.removeEventListener("focusin", check);
      document.removeEventListener("close", check, true);
      document.removeEventListener("visibilitychange", check);
    };
  }, [actorCode, code, groupId, messageId, renderVersion, timeline]);
}
