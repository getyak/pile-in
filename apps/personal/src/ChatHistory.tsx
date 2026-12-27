import { agentPair, messageSender, pairTitle } from "./AgentDirect";
import { CalendarDays, Search, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { dateTimeFormat } from "@agentstudio/i18n";
import { Avatar, friendPersonPortrait, type AvatarContact } from "./ContactAvatar";
import type { Contact, Thread } from "./types";
import { useI18n } from "./use-i18n";
import "./chat-history.css";

type FilePart = { name: string; kind?: string; type?: string };
export type HistoryRow = {
  id: string; text: string; name: string; at?: number | string; portrait?: AvatarContact; files?: FilePart[];
};
type Paging = { hasMore: boolean; loading: boolean; error?: string; older(): void };
type Props = {
  title: string; rows(): HistoryRow[]; timeline: RefObject<HTMLElement | null>;
  jump?(id: string): void; paging?: Paging; limited?: boolean;
};

export function ThreadHistory({ thread, contacts, viewer = "self", ...props }: Omit<Props, "rows" | "title"> & {
  thread: Thread; contacts: Contact[]; viewer?: string;
}) {
  const { t } = useI18n();
  const pair = agentPair(thread);
  return <ChatHistory key={thread.id} {...props} title={pair ? pairTitle(pair, contacts) : thread.title} rows={() => {
    const people = new Map(contacts.map(person => [person.id, person]));
    const artifacts = new Map((thread.artifacts ?? []).map(item => [item.id, item.title]));
    return thread.messages.flatMap(message => {
      if (message.withdrawnAt || message.role === "system" || message.taskTeamReceipt || message.groupCard || (pair && message.chatActionReceipt?.threadId === thread.id)) return [];
      const mine = message.contactId ? message.contactId === viewer : message.role === "user";
      const portrait = mine ? people.get(viewer) : messageSender(message, people.get(message.contactId ?? ""));
      const files: FilePart[] = (message.attachments ?? []).map(file => ({ name: file.name, kind: file.media?.kind }));
      const artifact = viewer === "self" && message.artifactId && artifacts.get(message.artifactId);
      if (artifact) files.push({ name: artifact + ".md" });
      return [{ id: message.id, text: message.text, at: message.createdAt, files, portrait,
        name: mine ? t("timeline.sender.you") : portrait?.name || t("timeline.sender.friend") }];
    });
  }} />;
}

const filters = ["all", "files", "media", "links", "audio"] as const;
type Filter = typeof filters[number];
function category(file: FilePart) {
  const kind = file.kind ?? file.type;
  if (kind === "audio" || /\.(?:mp3|wav|aac|ogg|m4a|flac)$/i.test(file.name)) return "audio";
  if (kind === "image" || kind === "video" || /\.(?:jpe?g|png|heic|webp|gif|mp4|mov|webm)$/i.test(file.name)) return "media";
  return "files";
}

function excerpt(text: string, term: string) {
  const index = term ? text.toLowerCase().indexOf(term) : -1;
  if (index < 0) return text.slice(0, 175);
  const start = Math.max(0, index - 30);
  return <>{start > 0 && "…"}{text.slice(start, index)}<mark>{text.slice(index, index + term.length)}</mark>{text.slice(index + term.length, index + term.length + 145)}</>;
}

function localDate(date: Date) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}

export function ChatHistory(props: Props) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    function find(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || !(event.metaKey || event.ctrlKey) || event.altKey ||
          event.shiftKey || event.key.toLowerCase() !== "f") return;
      const button = trigger.current;
      if (!button?.getClientRects().length) return;
      const activeDialog = document.activeElement?.closest("dialog");
      if (activeDialog?.classList.contains("chat-history")) {
        event.preventDefault();
        activeDialog.querySelector("input")?.select();
        return;
      }
      if (button.closest("dialog") !== activeDialog) return;
      event.preventDefault();
      setOpen(true);
    }
    document.addEventListener("keydown", find);
    return () => document.removeEventListener("keydown", find);
  }, []);
  const label = t("webchat.chat.searchMessages");
  return <>
    <button type="button" className="im-icon chat-find" ref={trigger} data-testid="chat-history-open" aria-haspopup="dialog"
      title={label} aria-label={label} onClick={() => setOpen(true)}><Search size={19} /></button>
    {open && <HistoryPanel {...props} close={() => setOpen(false)} />}
  </>;
}

function HistoryPanel({ rows, title, timeline, jump, paging, limited, close }: Props & { close(): void }) {
  const { t, locale } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const calendar = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [date, setDate] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [count, setCount] = useState(60);
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    input.current?.focus();
    return () => node.close();
  }, []);
  useLayoutEffect(() => {
    results.current!.scrollTop = 0;
    setCount(60);
  }, [filter, query, date]);
  const term = query.trim().toLowerCase();
  const time = dateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" });
  const matches = rows().filter(row => {
    if (date && localDate(new Date(row.at ?? NaN)) !== date) return false;
    if (filter === "links" ? !/(?:https?:\/\/|www\.)\S+/i.test(row.text) :
      filter !== "all" && !row.files?.some(file => category(file) === filter)) return false;
    return !term || row.text.toLowerCase().includes(term) || row.name.toLowerCase().includes(term) ||
      row.files?.some(file => file.name.toLowerCase().includes(term));
  }).reverse();
  function select(id: string) {
    dialog.current?.close();
    close();
    if (jump) return jump(id);
    const key = CSS.escape(id);
    const target = timeline.current?.querySelector<HTMLElement>(`[data-message-id="${key}"], [data-friend-message-id="${key}"]`);
    if (!target) return;
    target.dataset.replyFocus = "";
    target.addEventListener("blur", () => delete target.dataset.replyFocus, { once: true });
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "center" });
  }
  const name = t("timeline.search.history");
  return <dialog className="chat-history" ref={dialog} data-testid="chat-history" aria-label={name}
    onCancel={event => { event.stopPropagation(); close(); }} onClick={e => { if (e.target === e.currentTarget) close(); }}>
    <div className="chat-history-inner">
      <div className="chat-history-title"><strong>{name} · <bdi>{title}</bdi></strong>
        <button type="button" aria-label={t("timeline.search.close")} data-testid="chat-history-close" onClick={close}><X size={18} /></button>
      </div>
      <label className="chat-history-field"><Search size={18} />
        <input type="search" ref={input} data-testid="chat-history-query" placeholder={t(limited || paging?.hasMore ? "timeline.search.loaded" : "timeline.search.query")}
          aria-label={t("webchat.search.label")} value={query} onChange={e => setQuery(e.target.value)}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
            if (e.key === "Enter" && matches[0]) { e.preventDefault(); select(matches[0].id); }
          }} />
      </label>
      <div className="chat-history-tabs">
        {filters.map(key => <button type="button" key={key} data-testid={`chat-history-${key}`} aria-pressed={filter === key}
          onClick={() => setFilter(key)}>{t(`timeline.search.${key}`)}</button>)}
        <div className="chat-history-date">
          <label className="chat-history-calendar"><CalendarDays size={15} />{date || t("timeline.search.date")}
            <input ref={calendar} type="date" value={date} aria-label={t("timeline.search.date")} data-testid="chat-history-date"
              onChange={e => setDate(e.target.value)} onClick={e => { try { e.currentTarget.showPicker?.(); } catch { /* Embedded views still allow keyboard entry. */ } }} />
          </label>
          {date && <button type="button" data-testid="chat-history-reset-date" aria-label={t("timeline.search.clearDate")}
            onClick={() => { setDate(""); calendar.current?.focus(); }}><X size={16} /></button>}
        </div>
      </div>
      <div className="chat-history-results" ref={results}>
        {!matches.length && <p role="status">{t("webchat.search.empty")}</p>}
        {matches.slice(0, count).map(row => {
          const stamp = new Date(row.at ?? NaN);
          const body = [row.text, ...(row.files ?? []).map(file => file.name).filter(file => file !== row.text)].filter(Boolean).join(" · ");
          return <button key={row.id} type="button" className="chat-hit" data-testid="chat-history-result" onClick={() => select(row.id)}>
            <Avatar contact={row.portrait ?? friendPersonPortrait(row.name, row.name)} size="small" />
            <span className="chat-hit-text"><span><bdi>{excerpt(row.name, term)}</bdi>
              {Number.isFinite(stamp.getTime()) && <time dateTime={stamp.toISOString()}>{time.format(stamp)}</time>}</span>
              <bdi>{excerpt(body, term)}</bdi></span>
          </button>;
        })}
        {count < matches.length ? <button type="button" className="chat-history-more" data-testid="chat-history-more"
          onClick={() => setCount(n => n + 60)}>{t("timeline.search.more")}</button> :
          paging?.hasMore && <button type="button" className="chat-history-more" data-testid="chat-history-older"
            disabled={paging.loading} onClick={() => paging.older()}>{t(paging.loading ? "friends.history.loading" : "friends.history.viewEarlier")}</button>}
        {paging?.error && <p role="alert">{paging.error}</p>}
      </div>
    </div>
  </dialog>;
}
