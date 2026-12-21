import { usePageWindow } from "./ConversationMore";
import { useEffect, useMemo, useState } from "react";
import { readCursorPages } from "./conversation-pages";
import { useI18n } from "./use-i18n";
import { friendError } from "./friend-api";
import { receivedAgents, type ReceivedAgentCursor, type ReceivedAgentInvitation, type ReceivedAgentPage } from "./received-agent-api";

type Conversation = ReceivedAgentInvitation & { conversationId: string; url: string };
type Index = { actor: string; revision: number; chats: ReceivedAgentInvitation[]; next?: ReceivedAgentCursor; error?: string };
const cursorKey = (cursor?: ReceivedAgentCursor) => cursor ? JSON.stringify([cursor.createdAt, cursor.id]) : "";

export function useReceivedConversations(actorCode: string | undefined, initial?: ReceivedAgentPage) {
  const { t } = useI18n();
  const [index, setIndex] = useState<Index>();
  const { pages: limit, attempt, loading, markReading, request } = usePageWindow(actorCode);
  const revision = initial?.revision;
  // Every account read rebuilds this object, so keep one identity per cursor position: otherwise each read
  // restarts the effect and re-fetches every page the reader already loaded.
  const cursor = useMemo(() => initial?.nextCursor, [initial?.nextCursor?.createdAt, initial?.nextCursor?.id]);
  const loaded = index?.actor === actorCode ? index : undefined;
  // Any friend write moves the account revision, so a page read under the old one stays on screen while it is read
  // again; it is dropped only when the new first page has no cursor left to read it from.
  const current = loaded && (loaded.revision === revision || cursor !== undefined) ? loaded : undefined;
  const fresh = current?.revision === revision ? current : undefined;
  useEffect(() => {
    if (!actorCode || revision === undefined || !cursor || limit < 2) { markReading(false); return; }
    const controller = new AbortController();
    markReading(true);
    const settle = () => { if (!controller.signal.aborted) markReading(false); };
    // A read that cannot be used keeps the pages the reader already has and says why, instead of emptying the list.
    const keep = (error: string) => {
      if (controller.signal.aborted) return;
      // The pages the reader already has stay, and so does the cursor after them, so the list does not offer a page it has.
      setIndex(previous => {
        const mine = previous?.actor === actorCode ? previous : undefined;
        return { actor: actorCode, revision, next: mine?.next ?? cursor, error, chats: mine?.chats ?? [] };
      });
    };
    const timer = globalThis.setTimeout(() => void readCursorPages<ReceivedAgentPage, ReceivedAgentInvitation, ReceivedAgentCursor>({
      first: cursor, limit, signal: controller.signal, cursorKey,
      read: next => receivedAgents(actorCode, next, controller.signal, "conversations"),
      items: page => page.invitations,
      next: page => page.nextCursor,
      classify: page => page.revision === revision ? "keep" : "stale",
    }).then(result => {
      if (result.status === "aborted") return;
      if (result.status === "stale") { keep(t("requests.error.listUpdated")); return; }
      if (controller.signal.aborted) return;
      setIndex({ actor: actorCode, revision, chats: result.items, next: result.next });
    }).catch(error => keep(friendError(error))).finally(settle), 250);
    return () => { globalThis.clearTimeout(timer); controller.abort(); markReading(false); };
  }, [actorCode, attempt, cursor, limit, revision, markReading, t]);
  const next = fresh ? fresh.next : cursor;
  const loadMore = () => { if (next) request(Boolean(fresh?.error)); };
  const chats = actorCode ? [...(initial?.invitations ?? []), ...(current?.chats ?? [])] : [];
  const byId = new Map<string, Conversation>();
  for (const row of chats) {
    if (!row.conversationId || !row.url) continue;
    // The first page the account read just returned wins over a page that was read earlier.
    if (!byId.has(row.conversationId)) byId.set(row.conversationId, { ...row, conversationId: row.conversationId, url: row.url });
  }
  return { chats: [...byId.values()], hasMore: Boolean(actorCode && next), loadMore, loading, error: fresh?.error };
}
