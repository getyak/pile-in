import { useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "./use-i18n";
import { friendError } from "./friend-api";
import { receivedAgents, type ReceivedAgentCursor, type ReceivedAgentInvitation, type ReceivedAgentPage } from "./received-agent-api";

type Conversation = ReceivedAgentInvitation & { conversationId: string; url: string };
type Index = { actor: string; revision: number; chats: ReceivedAgentInvitation[]; next?: ReceivedAgentCursor; error?: string };

export function useReceivedConversations(actorCode: string | undefined, initial?: ReceivedAgentPage) {
  const { t } = useI18n();
  const [index, setIndex] = useState<Index>();
  const [loading, setLoading] = useState(false);
  const reading = useRef(false);
  const [window, setWindow] = useState({ actor: "", pages: 1 });
  const limit = window.actor === actorCode ? window.pages : 1;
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
    if (!actorCode || revision === undefined || !cursor || limit < 2) { reading.current = false; setLoading(false); return; }
    const controller = new AbortController();
    // Progress belongs to the read itself: it starts when the reader asks for a page and ends when that read settles.
    reading.current = true;
    setLoading(true);
    const settle = () => { if (controller.signal.aborted) return; reading.current = false; setLoading(false); };
    // A read that cannot be used keeps the pages the reader already has and says why, instead of emptying the list.
    const keep = (error: string) => {
      if (controller.signal.aborted) return;
      // The pages the reader already has stay, and so does the cursor after them, so the list does not offer a page it has.
      setIndex(previous => {
        const mine = previous?.actor === actorCode ? previous : undefined;
        return { actor: actorCode, revision, next: mine ? mine.next : cursor, error, chats: mine?.chats ?? [] };
      });
    };
    const load = async () => {
      const chats: ReceivedAgentInvitation[] = [];
      let next: ReceivedAgentCursor | undefined = cursor;
      for (let offset = 1; offset < limit && next; offset++) {
        const page = await receivedAgents(actorCode, next, controller.signal, "conversations");
        // The account moved on while this page was read, so these rows no longer belong to the first page the reader has.
        if (page.revision !== revision) return keep(t("requests.error.listUpdated"));
        chats.push(...page.invitations);
        next = page.nextCursor;
      }
      if (!controller.signal.aborted) setIndex({ actor: actorCode, revision, chats, next });
    };
    const timer = globalThis.setTimeout(() => void load().catch(error => keep(friendError(error))).finally(settle), 250);
    return () => { globalThis.clearTimeout(timer); controller.abort(); };
  }, [actorCode, cursor, limit, revision]);
  const next = fresh ? fresh.next : cursor;
  const loadMore = () => {
    // A second activation while a page read is open must not restart it.
    if (!actorCode || !next || reading.current) return;
    reading.current = true;
    setWindow({ actor: actorCode, pages: limit + 1 });
  };
  const chats = actorCode ? [...(initial?.invitations ?? []), ...(current?.chats ?? [])] : [];
  const byId = new Map<string, Conversation>();
  for (const row of chats) {
    if (!row.conversationId || !row.url) continue;
    // The first page the account read just returned wins over a page that was read earlier.
    if (!byId.has(row.conversationId)) byId.set(row.conversationId, { ...row, conversationId: row.conversationId, url: row.url });
  }
  return { chats: [...byId.values()], hasMore: Boolean(actorCode && next), loadMore, loading, error: fresh?.error };
}
