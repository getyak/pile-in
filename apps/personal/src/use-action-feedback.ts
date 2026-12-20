import { useCallback, useLayoutEffect, useRef, useState } from "react";

export type ActionFeedback = "idle" | "busy" | "done" | "failed";

/** Share a pending action. Superseded requests return idle without announcing a result. */
export function useActionFeedback(resetAfter = 2400, { scope, keepFailure }: { scope?: string; keepFailure?: boolean } = {}) {
  const [state, setState] = useState<ActionFeedback>("idle");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const pending = useRef<Promise<void>>(undefined);
  useLayoutEffect(() => {
    // A response or timer belonging to the old identity cannot settle the new one.
    setState("idle");
    return () => {
      pending.current = undefined;
      clearTimeout(timer.current);
    };
  }, [scope]);
  const run = useCallback((action: () => Promise<Exclude<ActionFeedback, "busy">>) => {
    if (pending.current) return pending.current;
    clearTimeout(timer.current);
    setState("busy");
    const settle = (result: ActionFeedback) => {
      if (pending.current !== request) return;
      pending.current = undefined;
      setState(result);
      if (result !== "idle" && !(keepFailure && result === "failed")) timer.current = setTimeout(() => setState("idle"), resetAfter);
    };
    const request: Promise<void> = Promise.resolve().then(action).then(settle, error => {
      settle("failed");
      throw error;
    });
    pending.current = request;
    return request;
  }, [resetAfter, keepFailure]);
  return { state, run };
}
