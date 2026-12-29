import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from "react";
import { dateTimeFormat } from "@agentstudio/i18n";
import { createPortal } from "react-dom";
import { Archive, ArchiveRestore, ArrowDown, ArrowUp, Bell, BellOff, Bot, CalendarClock, Check, CloudSync, Compass, Ellipsis, FolderOpen, ListChecks, LockKeyhole, Mail, MailOpen, MessageCircle, Pin, PinOff, Plus, RefreshCw, Search, Settings2, ShieldCheck, SlidersHorizontal, Users, X } from "lucide-react";
import "./pinned-conversations.css";
import { InboxEmpty, type InboxRecovery } from "./InboxEmpty";
import { navigateFilters, useInboxMenu, usePinPress } from "./inbox-menu";
import { contactPresenceBadge } from "./contact-presence";
import { AgentPairAvatar, agentPair, pairTitle } from "./AgentDirect";
import { Avatar, groupAvatarMembers, type AvatarContact } from "./ContactAvatar";
import { movePin, normalizePins, togglePin } from "./conversation-pins";
import { conversationTime } from "./conversation-time";
import { noticeText } from "./workspace-feedback";
import { useI18n } from "./use-i18n";
import { conversationNotificationModes } from "./NotificationSettings";
import type { ConversationNotificationMode } from "./desktop-contract";
import { previewLabel } from "./inbox-preview";
import { InboxSourceFilter, type SourceFilter } from "./InboxSourceFilter";
import { MarkdownPreview } from "./Markdown";
import { approvalCategories } from "./approval-inbox";
import type { Contact, ThreadSummary } from "./types";
import type { ConversationOrganization } from "./conversation-preferences";
import type { ConversationReading } from "./conversation-reading";
import type { LocalConversationUnread } from "./use-local-conversation-unread";

export type MessengerScreen = "chats" | "contacts" | "agents" | "discover" | "approvals" | "library" | "plugins";

function PluginsIcon({ size, strokeWidth }: { size: number; strokeWidth: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinejoin="round">
    <rect x="2.75" y="3.5" width="7" height="7" rx="2" />
    <rect x="2.75" y="14" width="7" height="7" rx="2" />
    <rect x="13.25" y="14" width="7" height="7" rx="2" />
    <rect x="13.75" y="3" width="7" height="7" rx="2" transform="rotate(45 17.25 6.5)" />
  </svg>;
}

const railPages = [
  ["chats", MessageCircle, "nav.chats"],
  ["contacts", Users, "nav.contacts"],
  ["agents", Bot, "nav.agents"],
  ["discover", Compass, "nav.discover"],
  ["approvals", ShieldCheck, "nav.approvals"],
  ["library", FolderOpen, "nav.library"],
  ["plugins", PluginsIcon, "nav.plugins"],
] as const;

const railKey = "pile-in.rail.v1";
const defaultPages = ["contacts", "agents", "work", "approvals", "library"];
function savedPages(): string[] {
  try {
    const saved = JSON.parse(localStorage.getItem(railKey) || "null");
    if (Array.isArray(saved) && saved.every(item => typeof item === "string")) return saved;
  } catch { /* Storage is optional. */ }
  return defaultPages;
}

function UnreadBadge({ count = 0, testId }: { count?: number; testId: string }) {
  const { t } = useI18n();
  return count > 0 ? <span className="im-unread-badge" data-testid={testId} aria-label={t("nav.unread", { count })}>{count > 99 ? "99+" : count}</span> : null;
}

export function NavigationRail({ work, onPlans, page, owner, ownerContact, pending, unread = 0, friendsUnread = false, onScreen, onProfile, onSettings, onRefresh, refreshing = false, updateControl }: {
  work?: { selected: boolean; count: number; open(): void };
  onPlans?: () => void; page: MessengerScreen; owner: string; ownerContact?: Contact; pending: number; unread?: number; friendsUnread?: boolean;
  onScreen: (screen: MessengerScreen) => void; onProfile: () => void; onSettings: () => void; onRefresh: () => void; refreshing?: boolean; updateControl?: ReactNode;
}) {
  const { t } = useI18n();
  const separator = t("common.separator");
  const [pinned, setPinned] = useState(savedPages);
  const menuId = useId();
  const menu = useRef<HTMLDivElement>(null);
  const current = work?.selected ? "work" : page;
  const workTitle = work?.count ? [t("approvals.mode.work"), t("approvals.mode.workCount", { count: work.count })].join(separator) : t("approvals.mode.work");
  const options = [...railPages.slice(1), ...(work ? [["work", ListChecks, "approvals.mode.work"] as const] : []), ...(onPlans ? [["plans", CalendarClock, "agentprofile.plan.center"] as const] : [])];
  const toggle = (id: string) => {
    const next = pinned.includes(id) ? pinned.filter(value => value !== id) : [...pinned, id];
    setPinned(next);
    try { localStorage.setItem(railKey, JSON.stringify(next)); } catch { /* Keep the session preference. */ }
  };
  const chatsLabel = [t("nav.chats"), unread > 0 && t("nav.unread", { count: unread }), friendsUnread && t("nav.unreadConversations")].filter(Boolean).join(separator);
  return <nav className="im-rail" aria-label={t("nav.main")} data-testid="im-rail">
    <div className="im-rail-drag" />
    <button type="button" className="im-owner" aria-label={[t("profile.home.identity"), owner].filter(Boolean).join(separator)} title={owner || t("nav.me")} data-testid="im-profile" onClick={onProfile}><Avatar contact={ownerContact || { id: "self", name: owner || t("nav.me"), kind: "human", color: "blue" }} /><span className="im-owner-dot" /></button>
    <div className="im-rail-pages">{railPages.map(([id, Icon, messageId]) => {
      if (id !== "chats" && !pinned.includes(id)) return null;
      const label = t(messageId);
      const displayLabel = id === "chats" ? chatsLabel : id === "approvals" && pending > 0 ? [label, t("nav.pending", { count: pending })].join(separator) : label;
      return <button key={id} type="button" className={`im-nav-item ${current === id ? "selected" : ""}`}
        aria-label={displayLabel} title={displayLabel} aria-current={current === id ? "page" : undefined}
        data-testid={`im-nav-${id}`} onClick={() => onScreen(id)}>
        <span aria-hidden="true"><Icon size={21} strokeWidth={1.7} />
          {id === "chats" && <UnreadBadge count={unread} testId="im-unread-total" />}
          {id === "chats" && friendsUnread && unread === 0 && <i className="friends-unread-dot" data-testid="im-friends-unread-total" />}
          {id === "approvals" && pending > 0 && <b data-testid="im-approval-count">{pending > 99 ? "99+" : pending}</b>}
        </span>
      </button>;
    })}
      {work && pinned.includes("work") && <button type="button" className={`im-nav-item ${work.selected ? "selected" : ""}`}
        title={workTitle} aria-label={workTitle} aria-current={work.selected ? "page" : undefined} data-testid="im-nav-work" onClick={work.open}>
        <span><ListChecks size={21} strokeWidth={1.7} />{work.count > 0 && <b data-testid="im-work-count">{work.count > 99 ? "99+" : work.count}</b>}</span>
      </button>}
      {onPlans && pinned.includes("plans") && <button type="button" className="im-nav-item" title={t("agentprofile.plan.center")} aria-label={t("agentprofile.plan.center")}
        data-testid="im-nav-plans" onClick={onPlans}><span><CalendarClock size={21} strokeWidth={1.7} /></span></button>}
      <button type="button" className={`im-nav-item ${current !== "chats" && !pinned.includes(current) ? "selected" : ""}`}
        data-testid="im-nav-more" popoverTarget={menuId} title={t("nav.more")} aria-label={!pinned.includes("approvals") && pending > 0
          ? [t("nav.more"), t("nav.pending", { count: pending })].join(separator) : t("nav.more")}
        onClick={event => {
          const rect = event.currentTarget.getBoundingClientRect();
          if (menu.current) menu.current.style.top = `${Math.max(8, Math.min(rect.top, window.innerHeight - 350))}px`;
        }}>
        <span><Ellipsis size={21} />{!pinned.includes("approvals") && pending > 0 && <b>{pending > 99 ? "99+" : pending}</b>}</span>
      </button>
      <div popover="auto" id={menuId} ref={menu} className="rail-options" data-testid="im-rail-options">
        <strong>{t("nav.pin")}</strong>
        {options.map(([id, Icon, label]) => <div key={id}>
          <button type="button" data-testid={`im-more-${id}`} onClick={() => {
            menu.current?.hidePopover();
            if (id === "plans") onPlans?.(); else if (id === "work") work?.open(); else onScreen(id);
          }}><Icon size={18} strokeWidth={1.7} />{t(label)}{id === "approvals" && pending > 0 && ` (${pending})`}</button>
          <label title={t("nav.pin")}><input type="checkbox" checked={pinned.includes(id)} onChange={() => toggle(id)}
            data-testid={`im-pin-nav-${id}`} aria-label={`${t("nav.pin")} · ${t(label)}`} /></label>
        </div>)}
      </div>
    </div>
    <div className="im-rail-bottom">{updateControl}
      <button type="button" className="im-icon" aria-label={t("nav.refresh")} title={t("nav.refresh")} data-testid="im-refresh"
        aria-disabled={refreshing || undefined} aria-busy={refreshing || undefined} onClick={onRefresh}>
        <RefreshCw size={18} className={refreshing ? "working" : undefined} />
      </button>
      <button type="button" className="im-icon" aria-label={t("nav.settings")} title={t("nav.settings")} data-testid="im-settings" onClick={onSettings}><Settings2 size={21} strokeWidth={1.7} /></button></div>
  </nav>;
}

// Move focus in rendered order without opening a conversation, marking it read,
// or firing the action alongside a task. Keep modified keys for pinning and text editing.
export function navigateList(event: ReactKeyboardEvent<HTMLElement>) {
  if (event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 ||
      event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const { currentTarget: panel, key, target } = event;
  if (!["ArrowDown", "ArrowUp", "Home", "End", "Escape"].includes(key)) return;
  const search = panel.querySelector<HTMLInputElement>(".im-search input");
  const rowSelector = ".im-list-scroll button:is(.im-chat-row, .im-agent-work-main, .material-row-open):enabled";
  const fromSearch = target === search;
  if (fromSearch ? key !== "ArrowDown" : !(target instanceof HTMLButtonElement && target.matches(rowSelector))) return;
  const rows = [...panel.querySelectorAll<HTMLButtonElement>(rowSelector)]
    .filter(row => !row.closest("details:not([open])"));
  const index = rows.indexOf(target as HTMLButtonElement);
  const next = key === "Escape" || (index === 0 && key === "ArrowUp") ? search
    : key === "Home" ? rows[0] : key === "End" ? rows.at(-1)
    : rows[index + (key === "ArrowDown" ? 1 : -1)];
  if (next || !fromSearch) event.preventDefault();
  next?.focus();
}

function AccountSyncStatus() {
  const { t } = useI18n();
  const description = useId();
  return <span className="im-account-sync" role="status" tabIndex={0}
    aria-label={t("webworkspace.owned.syncIncomplete")} aria-describedby={description}
    data-testid="im-account-history-error">
    <CloudSync size={15} aria-hidden="true" />
    <span className="im-account-sync-tooltip" id={description} role="tooltip" data-testid="im-account-history-tooltip">{t("webworkspace.owned.syncFailed")}</span>
  </span>;
}

export function ListToolbar({ sourceFilter, screen, archived, onArchive, work, search, filter, attention = 0, inputRef, onSearch, onFilter, onNew, syncFailed = false }: {
  sourceFilter?: SourceFilter;
  work?: boolean; archived: boolean; onArchive: (value: boolean) => void;
  screen: MessengerScreen; search: string; filter: string; attention?: number; inputRef: RefObject<HTMLInputElement | null>;
  onSearch: (value: string) => void; onFilter: (value: string) => void; onNew: () => void; syncFailed?: boolean;
}) {
  const { t } = useI18n();
  const disclosure = useRef<HTMLDetailsElement>(null);
  const toggleOptions = useInboxMenu();
  const options: ReadonlyArray<readonly [string, string]> = screen === "chats"
    ? [["all", t("chatlist.filter.all")], ["unread", t("chatlist.filter.unread")], ["agent", t("chatlist.filter.agent")], ["human", t("chatlist.filter.human")], ["group", t("chatlist.filter.group")], ["pinned", t("chatlist.filter.pinned")], ["attention", attention ? t("chatlist.filter.attentionCount", { count: attention }) : t("chatlist.filter.attention")]]
    : approvalCategories();
  const activeLabel = options.find(([id]) => id === filter)?.[1] ?? "";
  const viewingArchive = screen === "chats" && archived;
  const closeOptions = () => {
    if (disclosure.current) {
      disclosure.current.open = false;
      disclosure.current.querySelector("summary")?.focus();
    }
  };
  const canFilter = (screen === "chats" || screen === "approvals") && !work;
  const addLabel = screen === "agents" ? t("profile.agents.add") : screen === "contacts" ? t("chatlist.newContact") : t("chatlist.newChat");
  const placeholder = work ? t("chatlist.search.agentWork") : viewingArchive ? t("webworkspace.inbox.searchArchived") : screen === "chats" ? t("chatlist.search.chats") : screen === "agents" ? t("messenger.list.searchAgents") : screen === "contacts" ? t("chatlist.search.contacts") : screen === "library" ? t("chatlist.search.library") : t("chatlist.search.approvals");
  useEffect(() => { if (disclosure.current) disclosure.current.open = false; }, [screen, work]);
  return <div className="im-list-toolbar" data-testid="im-list-toolbar">
    <div className="im-search-group" data-testid="im-search-group">
      <label className="im-search"><Search size={16} aria-hidden="true" /><input type="search" ref={inputRef} value={search} onChange={e => onSearch(e.target.value)} placeholder={placeholder} aria-label={screen === "library" ? t("chatlist.search.libraryLabel") : placeholder} aria-keyshortcuts="Meta+k Control+k" data-testid="im-search" /></label>
      {canFilter && <details className="im-filter" ref={disclosure} onToggle={toggleOptions} onKeyDown={navigateFilters}>
        <summary aria-label={t("chatlist.filterToggle", { label: activeLabel })} title={t("chatlist.filterToggle", { label: activeLabel })} data-testid="im-filter-toggle">
          {screen === "chats" ? <Ellipsis size={19} /> : <SlidersHorizontal size={16} />}
        </summary>
        <div className="im-filter-options" aria-label={t("chatlist.filterOptions")} data-testid="im-filter-options">
          {options.map(([id, label]) => <button type="button" key={id} aria-pressed={filter === id} data-testid={`im-filter-${id}`}
            onClick={() => { onFilter(id); closeOptions(); }}><span>{label}</span>{filter === id && <Check size={15} />}</button>)}
          {screen === "chats" && sourceFilter && <InboxSourceFilter filter={sourceFilter} prefix="im" close={closeOptions} />}
          {screen === "chats" && <button type="button" className="im-archive-option" data-testid="im-chat-archive"
            onClick={() => { onArchive(!archived); closeOptions(); }}>
            {archived ? t("chatlist.archive.showAll") : t("chatlist.archive.showArchived")}<Archive size={15} aria-hidden="true" />
          </button>}
        </div>
      </details>}
    </div>
    {syncFailed && <AccountSyncStatus />}
    {(screen === "chats" || screen === "contacts" || screen === "agents") && <button type="button" className="im-new-button" aria-label={addLabel} title={screen === "chats" ? t("chatlist.newChatShortcut") : addLabel} data-testid="im-new" onClick={onNew}><Plus size={21} strokeWidth={1.7} /></button>}
    {canFilter && (viewingArchive || screen === "chats" && sourceFilter?.id || filter !== "all" && activeLabel) && <div className="im-filter-applied">
      {screen === "chats" && sourceFilter?.id && <button type="button" data-testid="im-filter-device-clear"
        aria-label={t("chatlist.filterClear", { label: sourceFilter.name })}
        onClick={() => { sourceFilter.select(); inputRef.current?.focus(); }}><span dir="auto">{sourceFilter.name}</span><X size={13} /></button>}
      {viewingArchive && <button type="button" data-testid="im-archive-clear" aria-label={t("chatlist.archive.showAll")}
        onClick={() => { onArchive(false); inputRef.current?.focus(); }}>{t("chatlist.archive.showArchived")}<X size={13} /></button>}
      {filter !== "all" && <button type="button" aria-label={t("chatlist.filterClear", { label: activeLabel })} data-testid="im-filter-clear"
        onClick={() => { onFilter("all"); inputRef.current?.focus(); }}>
        {activeLabel}<X size={13} aria-hidden="true" />
      </button>}
    </div>}
  </div>;
}

const pinsKey = "agentstudio.messenger.pins";
const defaultPinsKey = "agentstudio.messenger.pin-defaults";
function readPinnedIds(key: string) {
  try { return normalizePins(JSON.parse(localStorage.getItem(key) || "null")); }
  catch { return []; }
}
const readPins = () => ({ ids: readPinnedIds(pinsKey), defaults: readPinnedIds(defaultPinsKey) });

export type ConversationEntry = {
  id: string; testId: string; title: string; searchTerms?: string; sourceId?: string; messageAt?: number;
  preferenceKey?: string;
  preferenceReady?: boolean;
  readSequence?: number;
  readHeadMessageId?: string;
  localRead?: boolean;
  manualUnread?: boolean;
  pairKey?: string; deviceOnly?: boolean;
  kind?: "group" | "agent" | "human"; participantKinds?: Contact["kind"][]; updatedAt: number;
  contact?: AvatarContact; members?: AvatarContact[]; portrait?: ReactNode; online?: boolean; preview?: string; fallback?: string;
  status?: ThreadSummary["status"]; attentionKind?: ThreadSummary["attentionKind"]; unreadCount?: number; unread?: boolean; pendingApprovals?: number; encrypted?: boolean;
  selected: boolean; onOpen(onReady?: () => void): void;
};

type ConversationNotifications = { modes: Record<string, ConversationNotificationMode>; setMode(id: string, mode: ConversationNotificationMode): Promise<void> };
const chatHasUnread = (chat: ConversationEntry) => Boolean(chat.unread || chat.unreadCount || chat.manualUnread);
// Bootstrap already clips local summaries to 160 units. Loaded threads and
// external conversations can supply more text than the single-line row needs.
const conversationPreviewLength = 160;
function conversationPreviewSource(text: string) {
  if (text.length < conversationPreviewLength) return text;
  const prefix = text.slice(0, conversationPreviewLength).replace(/[\uD800-\uDBFF]$/, "");
  // If the limit cuts through a URL, show the link label or image alt text.
  return prefix.replace(/!?\[([^\]\r\n]*)\]\(<?https?:\/\/[^\s)`]*$/i, "$1");
}
export function ConversationList({ hasMore, onRecover, sourceId, localSourceId, directTitles, showArchive = false, threads, contacts, otherConversations = [], pendingPreviews, search, filter, selected, loading, onOpen, onNew, notifications, organization, reading, localReading, detailOpen = true, defaultPinnedId, accountDirectory, devices }: {
  hasMore: boolean; onRecover: (action: InboxRecovery) => void;
  sourceId?: string; localSourceId?: string;
  directTitles?: ReadonlyMap<string, string>; showArchive?: boolean; threads: ThreadSummary[]; contacts: Contact[]; otherConversations?: ConversationEntry[];
  pendingPreviews?: ReadonlyMap<string, string>;
  search: string; filter: string; selected: string | null; loading: boolean;
  onOpen: (id: string) => Promise<boolean> | void; onNew: () => void; notifications?: ConversationNotifications;
  organization?: ConversationOrganization;
  reading?: ConversationReading;
  localReading?: LocalConversationUnread;
  detailOpen?: boolean;
  defaultPinnedId?: string;
  accountDirectory?: boolean;
  devices?: (history: ReactNode) => ReactNode;
}) {
  const { locale, t } = useI18n();
  const attentionLabel = (chat: ConversationEntry) => {
    if (chat.attentionKind === "approval") return t("chatlist.attention.approval");
    if (chat.attentionKind === "input" || chat.attentionKind === "message-input") return t("chatlist.attention.input");
    if (chat.attentionKind === "decision") return t("chatlist.attention.decision");
    if (chat.attentionKind === "recovery" || chat.attentionKind === "decision-recovery" || chat.attentionKind === "work-recovery") return t("chatlist.attention.recovery");
    return chat.attentionKind === undefined && (chat.pendingApprovals || chat.status === "needs_input") ? t("chatlist.attention.approval") : "";
  };
  const [storedPins, setPins] = useState(readPins);
  const defaultPin = defaultPinnedId && !storedPins.defaults.includes(defaultPinnedId) ? defaultPinnedId : undefined;
  const pins = defaultPin ? [defaultPin, ...storedPins.ids.filter(id => id !== defaultPin)] : storedPins.ids;
  const [saveError, setSaveError] = useState(false);
  const [notificationError, setNotificationError] = useState(false);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number; trigger: HTMLElement; anchor: DOMRectReadOnly } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const rows = useRef(new Map<string, HTMLButtonElement>());
  const contactById = new Map(contacts.map(contact => [contact.id, contact]));
  const local: ConversationEntry[] = threads.map(chat => {
    const participants = (chat.memberIds ?? []).flatMap(id => {
      const person = id !== "self" ? contactById.get(id) : undefined;
      return person ? [person] : [];
    });
    const contact = chat.kind === "direct" ? participants[0] : undefined;
    const pair = agentPair(chat);
    const savedTo = chat.lastMessage?.actionTargetId && directTitles?.get(chat.lastMessage.actionTargetId);
    const sender = (pair || chat.kind === "group") && chat.lastMessage?.contactId ? contactById.get(chat.lastMessage.contactId) : undefined;
    return {
      id: chat.id, sourceId: localSourceId, deviceOnly: !chat.kind, testId: `im-chat-${chat.id}`, title: pair ? pairTitle(pair, contacts) : contact?.name || chat.title,
      ...(pair && { pairKey: JSON.stringify(pair), portrait: <AgentPairAvatar ids={pair} contacts={contacts} /> }),
      preferenceKey: chat.conversationPreferenceKey,
      preferenceReady: chat.conversationPreferenceReady,
      searchTerms: `${contact?.sourceName || ""} ${chat.title} ${chat.lastMessage?.text || chat.summary}`,
      kind: pair ? "agent" : chat.kind === "group" ? "group" : contact?.kind, updatedAt: Date.parse(chat.updatedAt),
      contact, participantKinds: participants.map(person => person.kind),
      members: chat.kind === "group" ? groupAvatarMembers(chat.memberIds, contacts) : undefined,
      messageAt: chat.lastMessage ? Date.parse(chat.lastMessage.createdAt ?? chat.updatedAt) : 0,
      preview: pendingPreviews?.has(chat.id)
        ? previewLabel({ kind: "text", text: pendingPreviews.get(chat.id)!, mine: true })
        : savedTo ? t("timeline.agentDM.saved", { title: savedTo }) : chat.lastMessage ? previewLabel({
        kind: "text", text: chat.lastMessage.text, mine: chat.lastMessage.contactId ? chat.lastMessage.contactId === "self" : Boolean(chat.lastMessage.mine), name: sender?.name,
      }) : undefined, status: chat.status,
      unreadCount: reading?.unreadCount(chat.conversationPreferenceKey, chat.readSequence, chat.readBaseline, chat.unreadCount) ?? chat.unreadCount,
      readSequence: chat.readSequence, readHeadMessageId: chat.readHeadMessageId, localRead: true,
      pendingApprovals: chat.pendingApprovals, attentionKind: chat.attentionKind,
      selected: selected === chat.id,
      onOpen: onReady => { void Promise.resolve(onOpen(chat.id)).then(opened => { if (opened !== false) onReady?.(); }); },
    };
  });
  const readKey = (chat: ConversationEntry) =>
    chat.preferenceReady !== false && reading?.available(chat.preferenceKey) ? chat.preferenceKey : undefined;
  const allConversations = [...local, ...otherConversations].map(chat => {
    const key = readKey(chat);
    return { ...chat, manualUnread: Boolean(key ? reading?.read(key)?.manualUnread : chat.localRead && localReading?.marks.has(chat.id)) };
  });
  const syncedKey = (chat: ConversationEntry) => organization?.available(chat.preferenceKey) ? chat.preferenceKey : undefined;
  const preference = (chat: ConversationEntry) => {
    const key = syncedKey(chat);
    return key && organization?.preferences?.get(key) || undefined;
  };
  const awaitingRegistration = (chat: ConversationEntry) =>
    Boolean(syncedKey(chat) && chat.preferenceReady === false && !preference(chat));
  const pinnedOnDevice = new Set(pins);
  const pinnedIds = new Set(allConversations.filter(chat => preference(chat)?.pinned ?? pinnedOnDevice.has(chat.id)).map(chat => chat.id));
  const compare = (a: ConversationEntry, b: ConversationEntry) => organization?.ordered
    ? organization.compare(a.preferenceKey, b.preferenceKey, a.updatedAt || 0, b.updatedAt || 0)
    : (b.updatedAt || 0) - (a.updatedAt || 0);
  const query = search.trim().toLowerCase();
  const grid = !sourceId && !query && !showArchive && filter === "all";
  const matchesSearch = (chat: ConversationEntry) => showArchive === Boolean(preference(chat)?.archived) &&
    (!query || `${chat.title} ${chat.searchTerms || ""}`.toLowerCase().includes(query));
  const filtered = allConversations.filter(chat => {
    if (sourceId && chat.sourceId !== sourceId) return false;
    if (!matchesSearch(chat)) return false;
    switch (filter) {
      case "unread": return chatHasUnread(chat);
      case "pinned": return pinnedIds.has(chat.id);
      case "attention": return Boolean(attentionLabel(chat) || chatHasUnread(chat));
      case "group": return chat.kind === filter;
      case "agent":
      case "human": return chat.kind === filter || chat.participantKinds?.includes(filter);
      default: return true;
    }
  });
  // Old clients created one room per direction. Keep preference keys and
  // read cursors per record. Combine counts only for the visible preview.
  const pairs = new Map<string, ConversationEntry[]>();
  const chats: ConversationEntry[] = [];
  for (const chat of filtered) {
    if (!chat.pairKey) chats.push(chat);
    else {
      const entries = pairs.get(chat.pairKey) || [];
      entries.push(chat);
      pairs.set(chat.pairKey, entries);
    }
  }
  for (const entries of pairs.values()) {
    const primary = entries.find(chat => attentionLabel(chat)) || entries.find(chat => pinnedIds.has(chat.id)) ||
      entries.find(chat => chat.selected) || entries.find(chatHasUnread) || entries[0]!;
    chats.push({ ...primary, selected: entries.some(chat => chat.selected),
      unreadCount: entries.reduce((n, chat) => n + (chat.unreadCount || 0), 0),
      manualUnread: entries.some(chat => chat.manualUnread) });
  }
  const byId = new Map(chats.map(chat => [chat.id, chat]));
  const accountPins = chats.filter(chat => preference(chat)?.pinned).sort(compare);
  const localPins = pins.flatMap(id => {
    const chat = byId.get(id);
    return chat && !preference(chat) ? [chat] : [];
  });
  const pinned = [...accountPins, ...localPins];
  const recent = chats.filter(chat => filter === "attention" || !pinnedIds.has(chat.id)).sort(compare);
  // Device DMs are specific to two logins. Old untyped local tasks may contain
  // prompts in their titles. Keep both accessible without changing account order.
  const inDevices = (chat: ConversationEntry) => Boolean(devices && grid && accountDirectory && chat.deviceOnly);
  const mainPins = pinned.filter(chat => !inDevices(chat));
  const deviceHistory = [...pinned, ...recent].filter(inDevices);
  const neighbor = (id: string, direction: -1 | 1) => {
    const chat = byId.get(id);
    if (!chat) return;
    const list = (syncedKey(chat) ? accountPins : localPins.filter(item => !syncedKey(item)))
      .filter(item => inDevices(item) === inDevices(chat));
    const index = list.indexOf(chat);
    return index < 0 ? undefined : list[index + direction];
  };
  const move = (id: string, direction: -1 | 1) => {
    const chat = byId.get(id), target = neighbor(id, direction);
    if (!chat || !target) return;
    const key = syncedKey(chat), other = syncedKey(target);
    if (key && other && organization?.ordered) {
      void organization.swap(key, other);
      return;
    }
    const visible = pinned.filter(chat => !syncedKey(chat)).map(chat => chat.id);
    const reordered = movePin(visible, id, direction);
    if (reordered === visible) return;
    const positions = new Map(visible.map((pin, index) => [pin, reordered[index]!]));
    save(pins.map(pin => positions.get(pin) ?? pin));
  };
  const save = (ids: string[], defaults = storedPins.defaults) => {
    const next = { ids, defaults: defaultPinnedId && !defaults.includes(defaultPinnedId) ? [...defaults, defaultPinnedId] : defaults };
    setPins(next);
    try {
      localStorage.setItem(pinsKey, JSON.stringify(next.ids));
      if (next.defaults !== defaults) localStorage.setItem(defaultPinsKey, JSON.stringify(next.defaults));
      setSaveError(false);
    } catch { setSaveError(true); }
  };
  const removeDevicePin = (id: string) => {
    const latest = readPins();
    const ids = defaultPin && defaultPin !== id && !latest.defaults.includes(defaultPin)
      ? [defaultPin, ...latest.ids.filter(item => item !== defaultPin)] : latest.ids;
    save(ids.filter(item => item !== id), latest.defaults);
  };
  // Older builds could pin locally before the signed-in snapshot or source
  // registration arrived. Import only a row that resolves in this account.
  // A persisted false (including an unpin on another device) always wins.
  // A failed write already triggered a fresh read. Wait for the next successful
  // snapshot before trying again, keeping the old pin visible in the meantime.
  const failedSnapshot = useRef<unknown>(null);
  const importing = useRef(false);
  useEffect(() => {
    if (!organization?.ordered || !organization.actorCode || importing.current || organization.pending.size) return;
    if (failedSnapshot.current === organization.latestPreferences()) return;
    const eligible = new Map(allConversations.map(chat => [chat.id, chat]));
    for (const id of [...(accountDirectory ? pins : storedPins.ids)].reverse()) {
      const chat = eligible.get(id);
      if (!chat || chat.preferenceReady === false || !organization.available(chat.preferenceKey)) continue;
      const key = chat.preferenceKey;
      if (organization.preferences?.has(key)) continue;
      importing.current = true;
      void organization.update(key, "pinned", true).then(() => {
        const latest = organization.latestPreferences();
        if (latest?.some(item => item.key === key)) removeDevicePin(id);
        else failedSnapshot.current = latest;
      }).finally(() => { importing.current = false; });
      break;
    }
  });
  const changePin = async (chat: ConversationEntry) => {
    if (awaitingRegistration(chat)) return;
    const key = syncedKey(chat);
    if (!key || !organization) {
      save(togglePin(pins, chat.id));
      return;
    }
    if (await organization.update(key, "pinned", !pinnedIds.has(chat.id)) && pinnedOnDevice.has(chat.id)) {
      removeDevicePin(chat.id);
    }
  };
  const restoreFocus = (id: string, trigger: HTMLElement) => requestAnimationFrame(() => {
    const row = rows.current.get(id);
    const target = trigger.isConnected ? trigger
      : (trigger.classList.contains("im-row-pin") ? row?.nextElementSibling as HTMLElement | undefined : row)
        || document.querySelector<HTMLElement>('[data-testid="im-filter-toggle"]');
    target?.focus();
  });
  const closeMenu = (focus = false) => { if (focus && menu) restoreFocus(menu.id, menu.trigger); setMenu(null); };
  useEffect(() => {
    const sync = (event: StorageEvent) => { if (event.key === pinsKey || event.key === defaultPinsKey || event.key === null) setPins(readPins()); };
    window.addEventListener("storage", sync); return () => window.removeEventListener("storage", sync);
  }, []);
  useLayoutEffect(() => {
    if (!menu) return;
    const panel = menuRef.current;
    if (!panel) return;
    // Read status, pin order and notification actions vary by source and may
    // arrive after opening. Keep the actual menu inside the window.
    const place = () => {
      const { width, height } = panel.getBoundingClientRect();
      panel.style.left = Math.max(8, Math.min(menu.x, innerWidth - width - 8)) + "px";
      panel.style.top = Math.max(8, Math.min(menu.y, innerHeight - height - 8)) + "px";
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(panel);
    (panel.querySelector<HTMLButtonElement>("button:not(:disabled)") ?? panel).focus({ preventScroll: true });
    return () => observer.disconnect();
  }, [menu]);
  useEffect(() => {
    if (!menu) return;
    const outside = (e: PointerEvent) => { if (!menuRef.current?.contains(e.target as Node)) setMenu(null); };
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); restoreFocus(menu.id, menu.trigger); setMenu(null); } };
    const dismiss = () => setMenu(null);
    const scroll = () => {
      if (!menu.trigger.isConnected) { dismiss(); return; }
      const next = menu.trigger.getBoundingClientRect();
      if (next.left !== menu.anchor.left || next.top !== menu.anchor.top ||
          next.right !== menu.anchor.right || next.bottom !== menu.anchor.bottom) dismiss();
    };
    document.addEventListener("pointerdown", outside); document.addEventListener("keydown", escape);
    window.addEventListener("resize", dismiss); window.addEventListener("scroll", scroll, true);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape); window.removeEventListener("resize", dismiss); window.removeEventListener("scroll", scroll, true); };
  }, [menu]);
  const showMenu = (id: string, trigger: HTMLElement, x: number, y: number, anchor = trigger.getBoundingClientRect()) => {
    setMenu({ id, trigger, anchor, x, y });
  };
  const pinPress = usePinPress();
  const renderRow = (chat: ConversationEntry, pinnedRow: boolean) => {
    const compact = grid && pinnedRow && !inDevices(chat);
    const presence = chat.online === undefined ? contactPresenceBadge(chat.contact?.presence?.state)?.label
      : t(chat.online ? "contacts.presence.online" : "contacts.presence.offline");
    const label = compact && presence ? [chat.title, presence].join(t("common.separator")) : chat.title;
    const attention = attentionLabel(chat);
    const running = !attention && chat.status === "running" ? t("chatlist.row.running") : "";
    const muted = preference(chat)?.muted === true;
    const messageAt = chat.preview ? chat.messageAt ?? chat.updatedAt : 0;
    const date = new Date(messageAt);
    const timestamp = messageAt > 0 && Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
    return <div className="im-chat-item" key={chat.id} onContextMenu={e => {
      e.preventDefault();
      const row = rows.current.get(chat.id);
      if (row) showMenu(chat.id, row, e.clientX, e.clientY);
    }}>
      <button type="button" ref={node => { if (node) rows.current.set(chat.id, node); else rows.current.delete(chat.id); }}
        className={`im-chat-row ${chat.selected ? "selected" : ""}`} data-testid={chat.testId} title={compact ? label : undefined}
        {...(compact && pinPress(button => {
          const rect = button.getBoundingClientRect();
          showMenu(chat.id, button, rect.left, rect.bottom, rect);
        }))}
        aria-label={[label, chat.encrypted && t("chatlist.row.encrypted"),
          chat.unreadCount ? t("nav.unread", { count: chat.unreadCount }) : chat.unread ? t("chatlist.row.unread") : "",
          chat.manualUnread && t("chatlist.row.markedUnread"), muted && t("chatlist.row.muted"), attention, running].filter(Boolean).join(t("common.separator"))}
        aria-current={chat.selected || undefined} onClick={() => {
          const key = readKey(chat);
          const entering = !chat.selected || !detailOpen;
          const prepared = entering && !key?.startsWith("shared/") ? reading?.prepareOpen(key) : undefined;
          const localMarked = entering && chat.localRead && localReading?.marks.has(chat.id);
          chat.onOpen(prepared || localMarked ? () => {
            void prepared?.();
            if (localMarked) void localReading?.mark(chat.id, false);
          } : undefined);
        }} onKeyDown={e => {
          if (pinnedRow && (!syncedKey(chat) || organization?.ordered) && e.altKey && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) {
            e.preventDefault();
            move(chat.id, ["ArrowLeft", "ArrowUp"].includes(e.key) ? -1 : 1);
            restoreFocus(chat.id, e.currentTarget);
          }
          if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
            e.preventDefault();
            const rect = e.currentTarget.getBoundingClientRect();
            showMenu(chat.id, e.currentTarget, rect.left, rect.bottom, rect);
          }
        }}>
        <span className="im-chat-portrait">{chat.portrait ?? <Avatar group={chat.kind === "group"} members={chat.members} contact={chat.contact} />}
          {compact && chat.online !== undefined && <span aria-hidden="true" className="pin-presence" data-online={chat.online} />}
          {compact && !chat.unreadCount && (chat.unread || chat.manualUnread) &&
            <span className="friends-unread-dot" data-testid={chat.unread ? "im-friends-unread" : "im-manual-unread"} aria-hidden="true" />}
          <UnreadBadge count={chat.unreadCount} testId={`im-unread-${chat.id}`} /></span>
        <span className="im-row-copy">
          <span className="im-row-title"><strong>{chat.title}</strong>
            {muted && <span className="im-muted" data-testid="im-chat-muted"><BellOff size={12} aria-hidden="true" /></span>}
            {!compact && chat.unread && <span className="friends-unread-dot" data-testid="im-friends-unread" aria-hidden="true" />}
            {!compact && chat.manualUnread && !chat.unread && !chat.unreadCount && <span className="friends-unread-dot" data-testid="im-manual-unread" aria-hidden="true" />}
            {chat.encrypted && <span title={t("chatlist.row.encrypted")} className="im-muted"><LockKeyhole size={12} aria-hidden="true" /></span>}
            {!compact && (attention ? <span className="im-attention" title={attention} data-testid="im-chat-attention">
              <MessageCircle size={13} aria-hidden="true" />{chat.pendingApprovals || null}</span>
              : running && <span className="im-blue" title={running} aria-hidden="true"><RefreshCw size={13} /></span>)}
            {timestamp && <time dateTime={timestamp} title={dateTimeFormat(locale, { dateStyle: "short", timeStyle: "medium" }).format(date)}>{conversationTime(timestamp)}</time>}
          </span>
          {!compact && <span className="im-row-preview">
            {chat.preview ? <MarkdownPreview text={conversationPreviewSource(chat.preview)} /> : <span data-testid="im-chat-preview">{chat.fallback || t(chat.messageAt !== 0 && chat.updatedAt > 0 ? "chatlist.preview.unavailable" : "chatlist.preview.empty")}</span>}
          </span>}
        </span>
      </button>
      <button type="button" className={`im-row-pin ${pinnedRow ? "is-pinned" : ""}`}
        aria-label={t(pinnedRow ? "chatlist.pin.unpinRow" : "chatlist.pin.pinRow", { title: chat.title })} title={t(pinnedRow ? "chatlist.pin.unpin" : "chatlist.pin.pin")}
        aria-pressed={pinnedRow} data-testid={`im-pin-${chat.id}`}
        disabled={awaitingRegistration(chat) || organization?.pending.has(chat.preferenceKey ?? "")}
        onClick={e => {
          const trigger = e.currentTarget;
          void changePin(chat);
          restoreFocus(chat.id, trigger);
        }}><Pin size={14} /></button>
    </div>;
  };
  const menuChat = menu && byId.get(menu.id);
  const menuKey = menuChat ? syncedKey(menuChat) : undefined;
  const menuReadKey = menuChat ? readKey(menuChat) : undefined;
  const readTargets = menuChat && (chatHasUnread(menuChat) && menuChat.pairKey
    ? pairs.get(menuChat.pairKey)?.filter(chatHasUnread) : undefined) || (menuChat ? [menuChat] : []);
  const readError = reading?.error || localReading?.error;
  return <>
    {saveError && <p className="im-list-note" role="status">{t("chatlist.note.pinSaveFailed")}</p>}
    {notificationError && <p className="im-list-note" role="status">{t("chatlist.note.notificationSaveFailed")}</p>}
    {organization?.error && <p className="im-list-note" role="alert" data-testid="im-preference-error"><span>{noticeText(organization.error)}</span>
      {organization.retry && <button type="button" className="im-text-button" data-testid="im-preference-retry" onClick={() => void organization.retry?.()}>{t("common.retry")}</button>}</p>}
    {readError && <p className="im-list-note" role="alert" data-testid="im-read-error"><span>{noticeText(readError)}</span>
      {(reading?.retry || localReading?.retry) && <button type="button" className="im-text-button" data-testid="im-read-retry"
        onClick={() => { void reading?.retry?.(); void localReading?.retry?.(); }}>{t("common.retry")}</button>}</p>}
    {grid && devices?.(deviceHistory.length ? <section data-testid="im-device-history" aria-label={t("devices.chats.title")}>
      {deviceHistory.map(chat => renderRow(chat, pinnedIds.has(chat.id)))}
    </section> : null)}
    {filter !== "attention" && mainPins.length > 0 && <div className={grid ? "im-pinned pin-grid" : "im-pinned"} role="group" aria-label={t("chatlist.pinned.group")} data-testid="im-pinned">{mainPins.map(chat => renderRow(chat, true))}</div>}
    {filter === "attention" ? ([
      [t("chatlist.section.attention"), recent.filter(chat => attentionLabel(chat))],
      [t("chatlist.section.recent"), recent.filter(chat => !attentionLabel(chat) && chatHasUnread(chat))],
    ] as const).map(([label, items]) => items.length > 0 && <section key={label} aria-label={label}>
      <h3 className="im-attention-heading">{label}</h3>
      {items.map(chat => renderRow(chat, pinnedIds.has(chat.id)))}
    </section>) : recent.filter(chat => !inDevices(chat)).map(chat => renderRow(chat, false))}
    {!loading && chats.length === 0 && <InboxEmpty prefix="im" query={query} archived={showArchive}
      filter={filter} device={sourceId} hasMore={hasMore} hasWiderMatch={() => allConversations.some(matchesSearch)}
      onRecover={onRecover} onNew={onNew} />}
    {menu && menuChat && createPortal(<div ref={menuRef} className="im-conversation-menu" role="menu" tabIndex={-1} aria-label={t("chatlist.menu.label")} data-testid="im-conversation-menu" onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setMenu(null); }} onKeyDown={e => {
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
      e.preventDefault(); const buttons = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")]; const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      buttons[e.key === "Home" ? 0 : e.key === "End" ? buttons.length - 1 : (index + (e.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length]?.focus();
    }}><button type="button" role="menuitem" data-testid="im-menu-pin" disabled={awaitingRegistration(menuChat) || organization?.pending.has(menuKey ?? "")}
      onClick={() => { void changePin(menuChat); closeMenu(true); }}>{pinnedIds.has(menu.id) ? <PinOff size={16} /> : <Pin size={16} />}{pinnedIds.has(menu.id) ? t("chatlist.menu.unpin") : t("chatlist.menu.pin")}</button>
    {(menuReadKey || menuChat.localRead && localReading) && <button type="button" role="menuitem" data-testid={chatHasUnread(menuChat) ? "im-menu-mark-read" : "im-menu-mark-unread"}
      disabled={readTargets.some(chat => reading?.pending.has(readKey(chat) ?? ""))} onClick={() => {
        const unread = !chatHasUnread(menuChat);
        for (const chat of readTargets) {
          const key = readKey(chat);
          if (key && reading) {
            void reading.mark(key, unread, chat.readSequence).then(saved => {
              if (saved && !unread && chat.localRead) void localReading?.mark(chat.id, false, chat.readHeadMessageId);
            });
          } else void localReading?.mark(chat.id, unread, chat.readHeadMessageId);
        }
        closeMenu(true);
      }}>{chatHasUnread(menuChat) ? <><MailOpen size={16} aria-hidden="true" />{t("chatlist.menu.markRead")}</> : <><Mail size={16} aria-hidden="true" />{t("chatlist.menu.markUnread")}</>}</button>}
    {menuKey && organization && <button type="button" role="menuitem" data-testid="im-menu-archive" disabled={awaitingRegistration(menuChat) || organization.pending.has(menuKey)}
      onClick={() => { void organization.update(menuKey, "archived", !preference(menuChat)?.archived); closeMenu(true); }}>
      {preference(menuChat)?.archived ? <><ArchiveRestore size={16} />{t("chatlist.menu.restore")}</> : <><Archive size={16} />{t("chatlist.menu.archive")}</>}
    </button>}
    {menuKey && organization?.canMute(menuKey) && <button type="button" role="menuitem" data-testid="im-menu-mute" disabled={organization.pending.has(menuKey)}
      onClick={() => { void organization.update(menuKey, "muted", !preference(menuChat)?.muted); closeMenu(true); }}>
      {preference(menuChat)?.muted ? <><Bell size={16} />{t("chatlist.menu.unmute")}</> : <><BellOff size={16} />{t("chatlist.menu.mute")}</>}
    </button>}
    {pinnedIds.has(menu.id) && (!menuKey || organization?.ordered) && <><button type="button" role="menuitem" data-testid="im-pin-earlier" disabled={!neighbor(menu.id, -1)} onClick={() => { move(menu.id, -1); closeMenu(true); }}><ArrowUp size={16} />{t("chatlist.menu.moveUp")}</button><button type="button" role="menuitem" data-testid="im-pin-later" disabled={!neighbor(menu.id, 1)} onClick={() => { move(menu.id, 1); closeMenu(true); }}><ArrowDown size={16} />{t("chatlist.menu.moveDown")}</button></>}{notifications && local.some(chat => chat.id === menu.id) && <div role="group" aria-label={t("preferences.tabs.notifications")} className="im-notification-menu">
      {conversationNotificationModes.map(([mode, messageId]) => <button key={mode} type="button" role="menuitemradio"
        aria-checked={(notifications.modes[menu.id] || "default") === mode} data-testid={`im-notify-${mode}`}
        onClick={() => {
          setNotificationError(false);
          void notifications.setMode(menu.id, mode).catch(() => setNotificationError(true));
          closeMenu(true);
        }}><Check size={15} className={(notifications.modes[menu.id] || "default") === mode ? "" : "im-notification-unchecked"} />{t(messageId)}</button>)}
    </div>}</div>, menu.trigger.closest(".im-app") || document.body)}
  </>;
}
