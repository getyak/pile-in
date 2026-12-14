import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { useConversationPages } from "./FriendsAccount";
import { ChevronUp } from "lucide-react";
import { useI18n } from "./use-i18n";
import { api, RequestError } from "./api";

type Target = { code: string } | { groupId: string };
type Message = { id: string; reactions?: { from: string; emoji: string }[] };
export type FriendHistoryPage<T extends Message> = { messages: T[]; historyCursor?: string };
type History<T extends Message> = FriendHistoryPage<T> & { hasOlder?: boolean; prependedBefore?: string };

export function useFriendHistory<T extends Message>(actorCode: string, target: Target,
  timeline: RefObject<HTMLDivElement | null>, onAccessChanged: (error: RequestError) => void,
  includeOutgoingReceipts = false) {
  const { t } = useI18n();
  const pages = useConversationPages(actorCode);
  const key = "code" in target ? "direct/" + target.code : "group/" + target.groupId;
  const readPage = useCallback(<Page extends FriendHistoryPage<T>>(request: () => Promise<Page>) =>
    pages ? pages.read(key, request) : request(), [key, pages]);
  const [history, setHistory] = useState<History<T>>(() => pages?.peek<History<T>>(key) ?? { messages: [] });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef<{ cursor: string; controller: AbortController } | null>(null);
  const scroll = useRef<{ before: string; row: HTMLElement; top: number; focus: boolean } | null>(null);
  const cancelOlder = useCallback(() => {
    pending.current?.controller.abort();
    pending.current = null;
    scroll.current = null;
    setLoading(false);
    setError("");
  }, []);
  const clear = useCallback(() => {
    cancelOlder();
    pages?.forget(key);
    setHistory({ messages: [] });
  }, [cancelOlder, pages, key]);
  useEffect(() => () => pending.current?.controller.abort(), []);

  const latest = useCallback((page: FriendHistoryPage<T>) => {
    const loadingBefore = pending.current?.cursor;
    const next = { messages: page.messages, historyCursor: page.historyCursor };
    setHistory(previous => {
      if (!page.historyCursor || !(previous.hasOlder || (loadingBefore && loadingBefore === previous.historyCursor))) return next;
      const overlap = previous.messages.findIndex(message => message.id === page.messages[0]?.id);
      if (overlap < 0 || previous.messages.length - overlap > page.messages.length ||
          previous.messages.slice(overlap).some((message, index) => message.id !== page.messages[index]?.id)) return next;
      return { ...previous, messages: [...previous.messages.slice(0, overlap), ...page.messages] };
    });
  }, []);

  function updateMessages(update: (previous: History<T>) => History<T>) {
    // Keep metadata (including the group roster) and never revive an evicted page.
    const cached = pages?.peek<History<T>>(key);
    if (cached) pages?.put(key, update(cached));
    else pages?.supersede(key);
    setHistory(update);
  }

  function append(message: T) {
    updateMessages(previous => previous.messages.some(item => item.id === message.id) ? previous :
      { ...previous, messages: [...previous.messages, message] });
  }

  function react(messageId: string, emoji: string | null) {
    updateMessages(previous => ({ ...previous, messages: previous.messages.map(message => message.id === messageId ? {
      ...message, reactions: [...(message.reactions ?? []).filter(reaction => reaction.from !== actorCode),
        ...(emoji ? [{ from: actorCode, emoji }] : [])],
    } : message) }));
  }

  useLayoutEffect(() => {
    const anchor = scroll.current;
    const node = timeline.current;
    if (!anchor || anchor.before !== history.prependedBefore || !node?.contains(anchor.row)) return;
    scroll.current = null;
    node.scrollTop += anchor.row.getBoundingClientRect().top - anchor.top;
    if (anchor.focus) anchor.row.focus({ preventScroll: true });
  }, [history, timeline]);

  async function older() {
    const cursor = history.historyCursor;
    if (!cursor || pending.current) return;
    const controller = new AbortController();
    pending.current = { cursor, controller };
    setLoading(true);
    setError("");
    try {
      const page = await api<FriendHistoryPage<T>>("/friends", {
        action: "message-history", actorCode, ...target, beforeMessageId: cursor,
        ...(includeOutgoingReceipts && { includeOutgoingReceipts }),
      }, "POST", controller.signal);
      if (controller.signal.aborted) return;
      const node = timeline.current;
      if (node) {
        const bounds = node.getBoundingClientRect();
        const row = Array.from(node.querySelectorAll<HTMLElement>("[data-friend-message-id]")).find(element => {
          const rect = element.getBoundingClientRect();
          return rect.bottom > bounds.top && rect.top < bounds.bottom;
        });
        if (row) scroll.current = { before: cursor, row, top: row.getBoundingClientRect().top,
          focus: !page.historyCursor && Boolean(document.activeElement?.closest("[data-friend-history]")) };
      }
      setHistory(previous => previous.historyCursor === cursor ? {
        messages: [...page.messages, ...previous.messages], historyCursor: page.historyCursor,
        hasOlder: true, prependedBefore: cursor,
      } : previous);
    } catch (problem) {
      if (controller.signal.aborted) return;
      if (problem instanceof RequestError && [401, 403, 409].includes(problem.status)) {
        clear();
        onAccessChanged(problem);
      } else setError(t("friends.history.error.readFailed"));
    } finally {
      if (pending.current?.controller === controller) {
        pending.current = null;
        setLoading(false);
      }
    }
  }

  return { readPage, messages: history.messages, hasMore: Boolean(history.historyCursor), loading, error, older, latest, clear, cancelOlder, append, react };
}

export function FriendHistoryControl({ hasMore, loading, error, older }: {
  hasMore: boolean; loading: boolean; error: string; older: () => Promise<void>;
}) {
  const { t } = useI18n();
  return hasMore && <div className="friends-history" data-friend-history>
    <button type="button" className="friends-button" aria-disabled={loading} onClick={() => void older()} data-testid="friends-older-messages">
      <ChevronUp size={15} aria-hidden="true" />{loading ? t("friends.history.loading") : t("friends.history.viewEarlier")}
    </button>
    {error && <p className="friends-error" role="alert">{error}</p>}
  </div>;
}
