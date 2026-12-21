import { useEffect, useRef, useState } from "react";
import { useI18n } from "./use-i18n";
import { api } from "./api";

const storageKey = "agentstudio.messenger.manual-unread";

function savedMarks(): Set<string> {
  try {
    const values: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "null");
    return new Set(Array.isArray(values) ? values.filter((id): id is string => typeof id === "string") : []);
  } catch { return new Set(); }
}

export function useLocalConversationUnread(onRead: (id: string, unreadCount: number) => void) {
  const { t } = useI18n();
  const [marks, setMarks] = useState(savedMarks);
  const pending = useRef(new Set<string>());
  const last = useRef(new Map<string, { unread: boolean; messageId?: string }>());
  const [error, setError] = useState("");
  useEffect(() => {
    const sync = (event: StorageEvent) => { if (event.key === storageKey || event.key === null) setMarks(savedMarks()); };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  const save = (id: string, unread: boolean) => {
    const next = savedMarks();
    if (unread) next.add(id);
    else next.delete(id);
    localStorage.setItem(storageKey, JSON.stringify([...next]));
    setMarks(next);
  };
  const mark = async (id: string, unread: boolean, messageId?: string) => {
    if (pending.current.has(id)) return;
    last.current.set(id, { unread, messageId });
    pending.current.add(id);
    setError("");
    try {
      if (!unread && messageId) {
        const result = await api<{ unreadCount: number }>(`/threads/${id}/read`, { messageId });
        onRead(id, result.unreadCount);
      }
      save(id, unread);
    } catch {
      setError(t("chatlist.error.unreadNotSaved"));
    } finally {
      pending.current.delete(id);
    }
  };
  const retry = async () => {
    const entries = [...last.current.entries()];
    if (!entries.length) return false;
    setError("");
    for (const [id, value] of entries) {
      pending.current.delete(id);
      await mark(id, value.unread, value.messageId);
    }
    return true;
  };
  return { marks, mark, error, retry };
}

export type LocalConversationUnread = ReturnType<typeof useLocalConversationUnread>;
