import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { useConversationPages, useFriendsAccount } from "./FriendsAccount";
import { jumpToFriendMessage } from "./FriendReply";
import { ChevronUp } from "lucide-react";
import { useI18n } from "./use-i18n";
import { api, RequestError } from "./api";
import { accountIdentity, clearLocalConversation, readLocalConversation, saveLocalConversation } from "./local-first";

type Target = { code: string } | { groupId: string };
type Message = { id: string; reactions?: { from: string; emoji: string }[] };
export type FriendHistoryPage<T extends Message> = { messages: T[]; historyCursor?: string };
type History<T extends Message> = FriendHistoryPage<T> & { hasOlder?: boolean; prependedBefore?: string };

export function useFriendHistory<T extends Message>(actorCode: string, target: Target,
  timeline: RefObject<HTMLDivElement | null>, onAccessChanged: (error: RequestError) => void,
  includeOutgoingReceipts = false, follow?: RefObject<boolean>) {
  const { t } = useI18n();
  const pages = useConversationPages(actorCode);
  const { state: accountState } = useFriendsAccount();
  const key = "code" in target ? "direct/" + target.code : "group/" + target.groupId;
  const cacheIdentity = accountIdentity(accountState?.profile?.code === actorCode ? accountState : null);
  const cacheRef = useRef<{ identity?: { origin: string; actorCode: string }; key: string }>({ identity: cacheIdentity, key });
  cacheRef.current = { identity: cacheIdentity, key };
  const persist = useCallback((value: History<T>) => {
    const cache = cacheRef.current;
    if (!cache.identity) return;
    void saveLocalConversation(cache.identity, cache.key, {
      messages: value.messages.slice(-100),
      ...(value.historyCursor ? { historyCursor: value.historyCursor } : {}),
    });
  }, []);
  const forget = useCallback(() => {
    const cache = cacheRef.current;
    if (cache.identity) void clearLocalConversation(cache.identity, cache.key);
  }, []);
  const readPage = useCallback(<Page extends FriendHistoryPage<T>>(request: () => Promise<Page>) =>
    pages ? pages.read(key, request) : request(), [key, pages]);
  const [history, setHistory] = useState<History<T>>(() => pages?.peek<History<T>>(key) ?? { messages: [] });
  const historyRef = useRef(history);
  historyRef.current = history;
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef<{ cursor: string; controller: AbortController } | null>(null);
  const scroll = useRef<{ before: string; row: HTMLElement; top: number; focus: boolean } | null>(null);
  const [quote, setQuote] = useState<QuoteLocation>();
  const cancelOlder = useCallback(() => {
    setQuote(undefined);
    pending.current?.controller.abort();
    pending.current = null;
    scroll.current = null;
    setLoading(false);
    setError("");
  }, []);
  const clear = useCallback(() => {
    cancelOlder();
    pages?.forget(key);
    historyRef.current = { messages: [] };
    setHistory({ messages: [] });
    forget();
  }, [cancelOlder, pages, key, forget]);
  useEffect(() => () => pending.current?.controller.abort(), []);
  // Reopen the last known recent messages immediately when the service is unreachable.
  useEffect(() => {
    const identity = cacheIdentity;
    if (!identity) return;
    let alive = true;
    void readLocalConversation<History<T>>(identity, key).then(cached => {
      if (!alive || !cached || !Array.isArray(cached.messages) || historyRef.current.messages.length) return;
      const next: History<T> = { messages: cached.messages, ...(typeof cached.historyCursor === "string" && cached.historyCursor ? { historyCursor: cached.historyCursor } : {}) };
      historyRef.current = next;
      setHistory(next);
    });
    return () => { alive = false; };
  }, [cacheIdentity?.origin, cacheIdentity?.actorCode, key]);

  const latest = useCallback((page: FriendHistoryPage<T>) => {
    const loadingBefore = pending.current?.cursor;
    const previous = historyRef.current;
    let next: History<T> = { messages: page.messages, historyCursor: page.historyCursor };
    if (page.historyCursor && (previous.hasOlder || (loadingBefore && loadingBefore === previous.historyCursor))) {
      const overlap = previous.messages.findIndex(message => message.id === page.messages[0]?.id);
      if (overlap >= 0 && previous.messages.length - overlap <= page.messages.length &&
          previous.messages.slice(overlap).every((message, index) => message.id === page.messages[index]?.id)) {
        next = { ...previous, messages: [...previous.messages.slice(0, overlap), ...page.messages] };
      }
    }
    historyRef.current = next;
    setHistory(next);
    persist(next);
  }, [persist]);

  function updateMessages(update: (previous: History<T>) => History<T>) {
    // Keep metadata (including the group roster) and never revive an evicted page.
    const cached = pages?.peek<History<T>>(key);
    const next = update(cached ?? historyRef.current);
    if (cached) pages?.put(key, next);
    else pages?.supersede(key);
    historyRef.current = next;
    setHistory(next);
    persist(next);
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
    const cursor = historyRef.current.historyCursor;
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
      const previous = historyRef.current;
      if (previous.historyCursor === cursor) {
        const next: History<T> = {
          messages: [...page.messages, ...previous.messages], historyCursor: page.historyCursor,
          hasOlder: true, prependedBefore: cursor,
        };
        historyRef.current = next;
        setHistory(next);
        persist(next);
      }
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

  function locateQuote(id: string, from?: string) {
    cancelOlder();
    setQuote({ id, from, phase: "finding", remaining: 5 });
  }

  // Page through the same authorized history as “View earlier”. Stop after a
  // bounded batch and give the reader control before fetching another one.
  useLayoutEffect(() => {
    if (!quote || quote.phase !== "finding" || loading || pending.current) return;
    if (history.messages.some(message => message.id === quote.id)) {
      if (follow) follow.current = false;
      const found = jumpToFriendMessage(timeline.current, quote.id);
      setQuote(found ? (quote.from ? { ...quote, phase: "located" } : undefined) : { ...quote, phase: "missing" });
    } else if (error || !history.historyCursor || !quote.remaining) {
      setQuote({ ...quote, phase: error ? "retry" : history.historyCursor ? "more" : "missing" });
    } else {
      setQuote({ ...quote, remaining: quote.remaining - 1 });
      void older();
    }
  }, [quote, history, loading, error, follow, timeline]);

  // A reader may scroll back instead of using the return action. Only
  // release the read hold after leaving the bottom and coming back to it.
  useEffect(() => {
    const node = timeline.current;
    // Layout changes and follow-to-bottom during a failed request must
    // never dismiss the reader's retry or next-page action.
    if (!node || quote?.phase !== "located") return;
    const atBottom = () => node.scrollHeight - node.scrollTop - node.clientHeight < 2;
    let away = !atBottom();
    const observe = () => {
      if (!atBottom()) away = true;
      else if (away) setQuote(undefined);
    };
    node.addEventListener("scroll", observe);
    return () => node.removeEventListener("scroll", observe);
  }, [timeline, quote]);

  return { readPage, quote, locateQuote, messages: history.messages, hasMore: Boolean(history.historyCursor), loading, error, older, latest, clear, cancelOlder, append, react };
}

type QuoteLocation = { id: string; from?: string; phase: "finding" | "located" | "retry" | "more" | "missing"; remaining: number };

export function QuoteNavigation({ quote, locateQuote, cancelOlder }: {
  quote?: QuoteLocation; locateQuote: (id: string, from?: string) => void; cancelOlder: () => void;
}) {
  const { t } = useI18n();
  if (!quote) return null;
  const { id, from, phase } = quote;
  return <div className="friends-quote-nav" data-testid="friends-quote-navigation">
    <span role="status">{phase === "finding" ? t("friends.history.loading") : phase === "missing" ? t("timeline.locate.failed")
      : phase === "retry" ? t("friends.history.error.readFailed") : null}</span>
    {phase === "located" && from && <button type="button" className="friends-button" data-testid="friends-quote-return"
      onClick={() => locateQuote(from)}>{t("friendmedia.reply.return")}</button>}
    {(phase === "more" || phase === "retry") && <button type="button" className="friends-button" data-testid="friends-quote-continue"
      onClick={() => locateQuote(id, from)}>{t(phase === "more" ? "friendmedia.reply.continue" : "common.retry")}</button>}
    <button type="button" className="friends-button" data-testid="friends-quote-close" onClick={cancelOlder}>
      {t(phase === "finding" ? "common.cancel" : "common.close")}
    </button>
  </div>;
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
