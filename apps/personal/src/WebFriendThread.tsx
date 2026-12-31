import "./web-friend-thread.css";
import { MessageTools } from "./MessageTools";
import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { ArrowDown, ArrowLeft } from "lucide-react";
import { t } from "@agentstudio/i18n";
import { peerMessageDay, peerMessageTime } from "./peer-message-time";
import { useI18n } from "./use-i18n";

export function WebFriendHeader({ name, detail, avatar, onBack, backId, headerAction, onOpenContact, onOpenGroup, contactRef, busy }: {
  name?: string; detail?: string; avatar?: ReactNode; onBack(): void; backId: string; headerAction?: ReactNode;
  onOpenGroup?: () => void;
  onOpenContact?: (trigger: HTMLButtonElement) => void; contactRef?: RefObject<HTMLButtonElement | null>; busy?: boolean;
}) {
  useI18n();
  const identity = <>{avatar}<span><strong dir="auto">{name}</strong>{detail && <small>{detail}</small>}</span></>;
  return <header className="web-peer-header" data-group-header={onOpenGroup ? true : undefined} data-testid="web-peer-header">
    <button type="button" className="web-icon-button" disabled={busy} aria-label={t("webchat.chat.back")} title={t("webchat.chat.back")} data-testid={backId} onClick={onBack}>
      <ArrowLeft size={20} aria-hidden="true" />
    </button>
    {onOpenGroup
      ? <button type="button" className="web-peer-identity" onClick={onOpenGroup} data-testid="friends-group-title">{identity}</button>
      : onOpenContact ? <button type="button" className="web-peer-identity" ref={contactRef} aria-label={t("friends.chat.viewFriendCardOf", { name: name ?? "" })}
          data-testid="friends-chat-contact" onClick={event => onOpenContact(event.currentTarget)}>{identity}</button>
      : <div className="web-peer-identity">{identity}</div>}
    {headerAction}
  </header>;
}

export function WebFriendTimeline({ label, list, follow, children, onLatest }: {
  label: string; list: RefObject<HTMLDivElement | null>; follow: RefObject<boolean>; children: ReactNode; onLatest?: () => void;
}) {
  useI18n();
  const [away, setAway] = useState(false);
  const stream = useRef<HTMLDivElement>(null);
  const measuredHeight = useRef(0);
  useLayoutEffect(() => {
    const viewport = list.current, content = stream.current;
    if (!viewport || !content) return;
    const resize = new ResizeObserver(() => {
      measuredHeight.current = viewport.clientHeight;
      if (follow.current) viewport.scrollTop = viewport.scrollHeight;
    });
    resize.observe(viewport);
    resize.observe(content);
    return () => resize.disconnect();
  }, [follow, list]);
  return <div className="web-peer-reading">
    <div className="web-peer-timeline" role="log" aria-label={label} ref={list} tabIndex={0} data-testid="web-peer-timeline"
      onScroll={event => {
        const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
        // A composer resize can deliver a clamped scroll before ResizeObserver.
        // While pinned, discount the space lost to the composer for that event.
        const height = follow.current ? Math.max(clientHeight, measuredHeight.current) : clientHeight;
        follow.current = scrollHeight - scrollTop - height < 60;
        setAway(!follow.current);
      }}>
      <div className="web-peer-stream" ref={stream}>{children}</div>
    </div>
    {(away || onLatest) && <button type="button" className="web-peer-latest" aria-label={t("friends.chat.backToLatest")} title={t("friends.chat.backToLatest")}
      data-testid="web-peer-latest" onClick={() => {
        const node = list.current;
        if (!node) return;
        follow.current = true;
        node.scrollTop = node.scrollHeight;
        node.focus({ preventScroll: true });
        setAway(false);
        onLatest?.();
      }}><ArrowDown size={18} aria-hidden="true" /></button>}
  </div>;
}

export function WebFriendDate({ value }: { value: Date }) {
  useI18n();
  return <div className="web-peer-date" data-testid="friends-message-date"><span>{peerMessageDay.format(value)}</span></div>;
}

export function WebFriendMessage({ group, body, quote, author, authorAction, avatar, sentAt, mine, connected, continues, controls, details, testId, messageId, agentId, pending }: {
  group?: boolean; body: ReactNode; quote?: ReactNode; author?: string; authorAction?: () => void; avatar?: ReactNode; sentAt: string; mine: boolean; connected: boolean; continues: boolean;
  controls?: ReactNode; details?: ReactNode; testId: string; messageId?: string; agentId?: string; pending?: ReactNode;
}) {
  useI18n();
  const timestamp = new Date(sentAt);
  return <article className={`web-peer-message${mine ? " mine" : ""}`} data-group-message={group ? (mine ? "out" : "in") : undefined} data-group={group || undefined} title={group && Number.isFinite(timestamp.getTime()) ? peerMessageTime.format(timestamp) : undefined} data-connected={connected || undefined} data-continues={continues || undefined}
    data-testid={testId} data-friend-message-id={messageId} data-agent-id={agentId} tabIndex={-1}>
    {avatar && !connected && <div className="web-peer-message-avatar" data-testid={group ? "friends-group-avatar" : undefined}>{avatar}</div>}
    <div className="web-peer-stack">
      {group && author && (authorAction ? <button type="button" className="web-peer-author web-peer-author-contact" data-testid="friends-group-author"
        dir="auto" aria-haspopup="dialog" onClick={authorAction}>{author}</button> : <strong className="web-peer-author" dir="auto">{author}</strong>)}
      <div className="web-peer-bubble" data-testid="web-peer-bubble">
        {!group && author && <strong className="web-peer-author" dir="auto">{author}</strong>}
        {quote}
        {/* The time ends the text flow, so it shares the last line the way Telegram writes it. */}
        <div className="web-peer-copy" dir="auto">{body}
          {!group && Number.isFinite(timestamp.getTime()) && <time className="web-peer-time" data-testid="web-peer-time" dateTime={sentAt}
            title={`${peerMessageDay.format(timestamp)} ${peerMessageTime.format(timestamp)}`}>{peerMessageTime.format(timestamp)}</time>}
        </div>
        {details}
      </div>
      {pending}
      {controls && <MessageTools>{controls}</MessageTools>}
    </div>
  </article>;
}

export function WebFriendFooter({ feedback, children }: { feedback: ReactNode; children: ReactNode }) {
  return <footer className="web-peer-footer">
    <div className="web-peer-feedback">{feedback}</div>
    {children}
  </footer>;
}
