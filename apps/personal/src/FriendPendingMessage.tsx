import { LocalMedia } from "./FriendMedia";
import { standaloneEmoji } from "./MessageMedia";
import { useEffect, useState, type ReactNode } from "react";
import { t } from "@agentstudio/i18n";
import type { ChatSend } from "./chat-outbox";
import { FriendReplyQuote, type FriendReplyTarget } from "./FriendReply";
import { friendImagePreviewSource } from "./FriendImage";
import { useI18n } from "./use-i18n";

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

export function FriendPendingMessage({ send, sending, progress, reply, jump, retry, recoverMedia, discard, portrait, failure }: {
  send: ChatSend; sending: boolean; progress?: number; reply?: FriendReplyTarget; jump: (id: string) => void;
  retry?: () => void; recoverMedia?: () => void; discard: () => void;
  portrait?: ReactNode; failure?: PendingFailure;
}) {
  const waiting = useWaitSeconds(failure?.retryAt);
  useI18n();
  const content = <>
    {send.replyTo && <FriendReplyQuote target={reply} onJump={jump} />}
    {send.localFiles ? <LocalMedia files={send.localFiles} /> : send.media?.map(file => <small key={file.id}>{file.name}</small>)}
    {send.image && <img data-testid="friends-pending-image" className="friends-image-preview" src={friendImagePreviewSource(send.image)} alt={t("friendmedia.pending.altImage")} />}
    {send.text && <span dir="auto" data-friend-message-body className={!send.media && !send.image && standaloneEmoji(send.text) ? "chat-emoji" : undefined}>{send.text}</span>}
    {sending && send.media && <progress className="friends-upload-progress" data-testid="friends-upload-progress"
      aria-label={t("friendmedia.media.uploading")} value={progress} max={1} />}
    {!sending && (send.mediaExpired || failure || send.attempted) && <small role="status">
      {send.mediaExpired ? t("friendmedia.pending.reselectAttachment") : failure?.message ?? t("card.pending.unconfirmed")}
    </small>}
    {!sending && <div className="friends-actions">
      {recoverMedia && <button className="friends-text" type="button" data-testid="friends-pending-recover-media" onClick={recoverMedia}>{t("friendmedia.pending.restoreDraft")}</button>}
      {retry && <button className="friends-text" type="button" data-testid="friends-pending-retry" disabled={waiting > 0} onClick={retry}>
        {waiting > 0 ? t("friendmedia.pending.waitSeconds", { count: waiting }) : t("card.pending.retry")}
      </button>}
      <button className="friends-text" type="button" onClick={discard}>{t("matrixagents.chat.removePending")}</button>
    </div>}
  </>;
  return portrait
    ? <article className="im-peer-message mine" data-testid="friends-pending-message">{portrait}
        <div className="im-peer-message-body"><div className="im-peer-bubble">{content}</div></div>
      </article>
    : <div className="friends-message mine" data-testid="friends-pending-message">{content}</div>;
}
