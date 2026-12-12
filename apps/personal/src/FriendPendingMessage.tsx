import { useEffect, useState, type ReactNode } from "react";
import type { ChatSend } from "./chat-outbox";
import { FriendReplyQuote, type FriendReplyTarget } from "./FriendReply";
import { friendImagePreviewSource } from "./FriendImage";

export type PendingFailure = { message: string; retryAt?: number };

// A limited send counts down the wait the service stated, so the reader sees when a retry can work.
function useWaitSeconds(retryAt?: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    // A failure that arrives after the row mounted states a fresh wait, so the countdown starts from now rather
    // than from the moment the row first rendered.
    const started = Date.now();
    setNow(started);
    if (!retryAt || retryAt <= started) return;
    const timer = window.setInterval(() => {
      const current = Date.now();
      setNow(current);
      // The wait is over, so the row stops re-rendering twice a second while it stays on screen.
      if (current >= retryAt) window.clearInterval(timer);
    }, 500);
    return () => window.clearInterval(timer);
  }, [retryAt]);
  return retryAt ? Math.max(0, Math.ceil((retryAt - now) / 1000)) : 0;
}

export function FriendPendingMessage({ send, sending, reply, jump, retry, recoverMedia, discard, portrait, failure }: {
  send: ChatSend; sending: boolean; reply?: FriendReplyTarget; jump: (id: string) => void;
  retry?: () => void; recoverMedia?: () => void; discard: () => void;
  portrait?: ReactNode; failure?: PendingFailure;
}) {
  const waiting = useWaitSeconds(failure?.retryAt);
  const content = <>
    {send.replyTo && <FriendReplyQuote target={reply} onJump={jump} />}
    {send.text && <span dir="auto">{send.text}</span>}
    {send.media?.map(file => <small key={file.id}>{file.name}</small>)}
    {send.image && <img data-testid="friends-pending-image" className="friends-image-preview" src={friendImagePreviewSource(send.image)} alt="待发送图片" />}
    {!sending && (send.mediaExpired || failure || send.attempted) && <small role="status">
      {send.mediaExpired ? "请重新选择附件" : failure?.message ?? "发送尚未确认"}
    </small>}
    {!sending && <div className="friends-actions">
      {recoverMedia && <button className="friends-text" type="button" data-testid="friends-pending-recover-media" onClick={recoverMedia}>恢复草稿</button>}
      {retry && <button className="friends-text" type="button" data-testid="friends-pending-retry" disabled={waiting > 0} onClick={retry}>
        {waiting > 0 ? `请等待 ${waiting} 秒` : "重试发送"}
      </button>}
      <button className="friends-text" type="button" onClick={discard}>移除待发送消息</button>
    </div>}
  </>;
  return portrait
    ? <article className="im-peer-message mine" data-testid="friends-pending-message">{portrait}
        <div className="im-peer-message-body"><div className="im-peer-bubble">{content}</div></div>
      </article>
    : <div className="friends-message mine" data-testid="friends-pending-message">{content}</div>;
}
