import { useCallback, useEffect, useRef, useState } from "react";

export type ActionFeedback = "idle" | "busy" | "done";

/**
 * Runs an async action and exposes a short, visible busy/done state for it.
 * Buttons that only start a request look dead without this; the state settles
 * back to idle on its own so callers never have to reset it.
 */
export function useActionFeedback(resetAfter = 2400) {
  const [state, setState] = useState<ActionFeedback>("idle");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const run = useCallback(async (action: () => Promise<unknown>) => {
    clearTimeout(timer.current);
    setState("busy");
    try {
      await action();
      setState("done");
    } catch (error) {
      setState("idle");
      throw error;
    }
    timer.current = setTimeout(() => setState("idle"), resetAfter);
  }, [resetAfter]);
  return { state, run };
}
