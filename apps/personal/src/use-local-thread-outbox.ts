import { useEffect, useState } from "react";
import { api } from "./api";
import { flushLocalThreadSends, listLocalThreadSends, localThreadOutboxEvent } from "./local-thread-outbox";

export function useLocalThreadSendWorker() {
  useEffect(() => {
    const controller = new AbortController();
    let task: Promise<void> | undefined;
    const wake = () => {
      if (controller.signal.aborted || task || (typeof navigator !== "undefined" && navigator.onLine === false)) return;
      task = flushLocalThreadSends(
        (threadId, body) => api(`/threads/${threadId}/messages`, body, "POST", controller.signal),
        controller.signal,
      ).then(() => undefined).catch(() => {}).finally(() => { task = undefined; });
    };
    wake();
    const timer = window.setInterval(wake, 4000);
    window.addEventListener(localThreadOutboxEvent, wake);
    window.addEventListener("storage", wake);
    window.addEventListener("online", wake);
    window.addEventListener("focus", wake);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener(localThreadOutboxEvent, wake);
      window.removeEventListener("storage", wake);
      window.removeEventListener("online", wake);
      window.removeEventListener("focus", wake);
    };
  }, []);
}

export function useLocalThreadPendingPreviews() {
  const read = () => {
    const map = new Map<string, string>();
    for (const item of listLocalThreadSends()) {
      const text = typeof item.body.text === "string" ? item.body.text.trim() : "";
      if (text) map.set(item.threadId, text);
    }
    return map;
  };
  const [previews, setPreviews] = useState(read);
  useEffect(() => {
    const refresh = () => setPreviews(read());
    window.addEventListener(localThreadOutboxEvent, refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener(localThreadOutboxEvent, refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);
  return previews;
}
