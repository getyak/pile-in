import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { ArrowDown, ArrowLeft } from "lucide-react";
import { peerMessageDay, peerMessageTime, startsPeerMessageDay } from "./peer-message-time";

export function WebFriendHeader({ name, detail, avatar, onBack, backId, headerAction, onOpenContact, contactRef, busy }: {
  name?: string; detail?: string; avatar?: ReactNode; onBack(): void; backId: string; headerAction?: ReactNode;
  onOpenContact?: (trigger: HTMLButtonElement) => void; contactRef?: RefObject<HTMLButtonElement | null>; busy?: boolean;
}) {
  const identity = <>{avatar}<span><strong dir="auto">{name}</strong>{detail && <small>{detail}</small>}</span></>;
  return <header className="web-peer-header" data-testid="web-peer-header">
    <button type="button" className="web-icon-button" disabled={busy} aria-label="返回会话列表" data-testid={backId} onClick={onBack}>
      <ArrowLeft size={20} aria-hidden="true" />
    </button>
    {onOpenContact
      ? <button type="button" className="web-peer-identity" ref={contactRef} aria-label={`查看${name}的好友名片`}
          data-testid="friends-chat-contact" onClick={event => onOpenContact(event.currentTarget)}>{identity}</button>
      : <div className="web-peer-identity">{identity}</div>}
    {headerAction}
  </header>;
}

export function WebFriendTimeline({ label, list, follow, children, onLatest }: {
  label: string; list: RefObject<HTMLDivElement | null>; follow: RefObject<boolean>; children: ReactNode; onLatest?: () => void;
}) {
  const [away, setAway] = useState(false);
  const stream = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const viewport = list.current, content = stream.current;
    if (!viewport || !content) return;
    const resize = new ResizeObserver(() => {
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
        follow.current = scrollHeight - scrollTop - clientHeight < 60;
        setAway(!follow.current);
      }}>
      <div className="web-peer-stream" ref={stream}>{children}</div>
    </div>
    {(away || onLatest) && <button type="button" className="web-peer-latest" aria-label="返回最新消息" title="返回最新消息"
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

type TimedSender = { from: string; createdAt: string; agentId?: string };

// A sender's own run stays one block for a quarter of an hour, the way Telegram keeps a burst together;
// a shorter window reads a calm back-and-forth as separate bursts and repeats the avatar every few messages.
const sequenceWindowMs = 15 * 60_000;

export function webMessagesInSequence(current: TimedSender, previous: TimedSender | undefined) {
  if (!previous || current.from !== previous.from || current.agentId !== previous.agentId) return false;
  const time = new Date(current.createdAt), last = new Date(previous.createdAt);
  const gap = time.getTime() - last.getTime();
  return gap >= 0 && gap <= sequenceWindowMs && !startsPeerMessageDay(time, last);
}

export function WebFriendDate({ value }: { value: Date }) {
  return <div className="web-peer-date" data-testid="friends-message-date"><span>{peerMessageDay.format(value)}</span></div>;
}

export function WebFriendMessage({ body, quote, author, avatar, sentAt, mine, connected, continues, controls, details, testId, messageId, agentId }: {
  body: ReactNode; quote?: ReactNode; author?: string; avatar?: ReactNode; sentAt: string; mine: boolean; connected: boolean; continues: boolean;
  controls?: ReactNode; details?: ReactNode; testId: string; messageId: string; agentId?: string;
}) {
  const timestamp = new Date(sentAt);
  return <article className={`web-peer-message${mine ? " mine" : ""}`} data-connected={connected || undefined} data-continues={continues || undefined}
    data-testid={testId} data-friend-message-id={messageId} data-agent-id={agentId} tabIndex={-1}>
    {avatar && <div className="web-peer-message-avatar">{avatar}</div>}
    <div className="web-peer-stack">
      <div className="web-peer-bubble" data-testid="web-peer-bubble">
        {author && <strong className="web-peer-author" dir="auto">{author}</strong>}
        {quote}
        {/* The time ends the text flow, so it shares the last line the way Telegram writes it. */}
        <div className="web-peer-copy" dir="auto">{body}
          {Number.isFinite(timestamp.getTime()) && <time className="web-peer-time" data-testid="web-peer-time" dateTime={sentAt}
            title={`${peerMessageDay.format(timestamp)} ${peerMessageTime.format(timestamp)}`}>{peerMessageTime.format(timestamp)}</time>}
        </div>
        {details}
      </div>
      {controls && <div className="web-peer-actions">{controls}</div>}
    </div>
  </article>;
}

export function WebFriendFooter({ feedback, children }: { feedback: ReactNode; children: ReactNode }) {
  return <footer className="web-peer-footer">
    <div className="web-peer-feedback">{feedback}</div>
    {children}
  </footer>;
}
