import type { ReactNode } from "react";
import { Archive, Filter, Inbox, Mail, Search } from "lucide-react";
import { useI18n } from "./use-i18n";
import "./inbox-empty.css";

export type InboxRecovery = "expand" | "reset";

// Only the list owner knows which rows are readable and how to match them.
// Ask it about a wider search only when the current results are actually empty.
export function InboxEmpty({ prefix, query, archived, filter, device, unreadOnly = false, hasMore,
  hasWiderMatch, onRecover, onNew }: {
  prefix: "im" | "web"; query: string; archived: boolean; filter: string; device?: string;
  unreadOnly?: boolean; hasMore: boolean; hasWiderMatch: () => boolean;
  onRecover: (action: InboxRecovery) => void; onNew?: () => void;
}) {
  const { t } = useI18n();
  const unread = unreadOnly || filter === "unread";
  const scoped = Boolean(device || filter !== "all" || unread);
  const filtered = Boolean(query || scoped || archived);
  const expand = query && scoped && hasWiderMatch();
  const Icon = query ? Search : unread ? Mail : scoped ? Filter : archived ? Archive : Inbox;
  const message = () => {
    if (hasMore) return t("webworkspace.empty.loaded");
    if (query) return scoped ? t("chatlist.empty.filtered") : t("webworkspace.empty.search");
    if (device || (archived && scoped) || (unreadOnly && filter !== "all")) return t("chatlist.empty.filtered");
    if (unread) return t("chatlist.empty.unread");
    if (archived) return t("chatlist.empty.archive");
    if (filter === "pinned") return t("chatlist.empty.pinned");
    if (filter === "attention") return t("chatlist.empty.attention");
    if (filter === "group") return t("chatlist.empty.group");
    if (scoped) return t("chatlist.empty.filtered");
    return onNew ? t("chatlist.empty.chats") : t("webworkspace.empty.active");
  };
  return <div className="inbox-empty" data-testid={`${prefix}-inbox-empty`}>
    <Icon size={22} strokeWidth={1.65} aria-hidden="true" />
    <p role="status">{message()}</p>
    {!hasMore && !device && filter === "pinned" && !query && !archived && <small>{t("chatlist.empty.pinnedHint")}</small>}
    {expand && <button type="button" className="inbox-expand" data-testid={`${prefix}-chat-expand-search`}
      onClick={() => onRecover("expand")}>{t("chatlist.empty.expand")}</button>}
    {filtered && <button type="button" data-testid={`${prefix}-chat-reset-filters`} onClick={() => onRecover("reset")}>
      {query && !scoped && !archived ? t("library.action.clearSearch") : query ? t("chatlist.empty.reset") : t("webworkspace.empty.showAll")}
    </button>}
    {!filtered && !hasMore && onNew && <button type="button" data-testid="im-chat-start-first" onClick={onNew}>{t("chatlist.empty.startFirst")}</button>}
  </div>;
}

export function EmptyList({ testId, children, onClear, action }: {
  testId: string; children: ReactNode; onClear?: () => void; action?: ReactNode;
}) {
  const { t } = useI18n();
  return <div className="inbox-empty">
    <p role="status" data-testid={testId}>{children}</p>
    {onClear ? <button type="button" data-testid="im-empty-clear-search" onClick={onClear}>{t("library.action.clearSearch")}</button> : action}
  </div>;
}
