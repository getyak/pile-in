import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Progress belongs to the work itself. A control that starts an action reports
 * busy for exactly as long as that action runs, a second activation while the
 * work is still in flight never starts a second request, and a keyboard user
 * keeps the focus they had when they activated it. A fixed timer would clear
 * the busy state while the request is still open, and `disabled` would drop
 * the focus of the control the user just activated.
 */
export function usePendingAction() {
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    // StrictMode mounts twice in development, so the flag is set here too.
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const start = useCallback((work: () => void | Promise<void>) => {
    // The guard must be synchronous: state alone lets two activations in one
    // tick through, and both would start a request.
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    void (async () => {
      try { await work(); }
      // Every caller reports its own failure. This owns the busy state only,
      // and must not turn a handled rejection into an unhandled one.
      catch { /* Reported by the caller. */ }
      finally {
        inFlight.current = false;
        if (mounted.current) setPending(false);
      }
    })();
  }, []);
  return [pending, start] as const;
}
