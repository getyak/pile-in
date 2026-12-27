import { useEffect, useRef, useState } from "react";
import { t } from "@agentstudio/i18n";
import type { PersonalDesktopBridge } from "./desktop-contract";

type Change<View> = () => Promise<{ view?: View; cancelled?: boolean } | void>;

/** The source decides which Agents are currently visible. Never fall back to a previous directory on read failure. */
export function useAgentView<View>(read: () => Promise<View | undefined>, bridge?: PersonalDesktopBridge, open = true) {
  const [view, setView] = useState<View>();
  const [readState, setReadState] = useState<"checking" | "loaded" | "failed" | "retrying">("checking");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const session = useRef<{ refresh(): void; change(operation: Change<View>): Promise<boolean> } | null>(null);

  useEffect(() => {
    setView(undefined);
    setReadState("checking");
    setPending(false);
    setError("");
    if (!open) return;
    let active = true;
    let reading: Promise<void> | undefined;
    let writing = false;
    let changing = false;
    let queued = false;
    let revision = 0;

    function publish(next: View | undefined) {
      setView(next);
      setReadState(next === undefined ? "failed" : "loaded");
    }

    // Pushes may arrive in bursts, including while the host is processing a command.
    // All callers await the same chain, including reads queued while a request is in flight.
    async function drain() {
      try {
        while (active && queued && !writing) {
          queued = false;
          const ticket = revision;
          setReadState(state => state === "failed" ? "retrying" : state);
          const next = await read().catch(() => undefined);
          // A push asks us to read again. Only a write supersedes a completed read.
          if (active && ticket === revision) publish(next);
        }
      } finally { reading = undefined; }
    }

    function refresh() {
      if (!active) return;
      queued = true;
      if (!writing) return reading ??= drain();
    }

    async function change(operation: Change<View>) {
      if (changing || !active) return false;
      changing = true;
      writing = true;
      revision++;
      setPending(true);
      setError("");
      try {
        const result = await operation();
        if (!active) return false;
        if (result?.view !== undefined) publish(result.view);
        else queued = true;
        return !result?.cancelled;
      } catch (failure) {
        if (active) {
          setError(failure instanceof Error ? failure.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : t("matrixconversations.error.actionFailed"));
          queued = true;
        }
        return false;
      } finally {
        writing = false;
        if (active) {
          if (queued) await refresh();
          changing = false;
          if (active) setPending(false);
        }
      }
    }

    const update = () => void refresh();
    session.current = { refresh: update, change };
    update();
    const unsubscribe = bridge?.onMatrixChanged?.(update);
    const timer = window.setInterval(() => { if (!reading && !writing) update(); }, 8000);
    return () => {
      active = false;
      session.current = null;
      unsubscribe?.();
      window.clearInterval(timer);
    };
  }, [bridge, open, read]);

  return {
    view, pending, error,
    change: (operation: Change<View>) => session.current?.change(operation) ?? Promise.resolve(false),
    recovery: readState === "failed" || readState === "retrying"
      ? { retry: () => session.current?.refresh(), busy: pending || readState === "retrying" } : undefined,
  };
}
