import { Clock3, X } from "lucide-react";
import { peerMessageDay } from "./peer-message-time";
import { WebFriendDate, WebFriendMessage } from "./WebFriendThread";
import { LocalMedia } from "./FriendMedia";
import { standaloneEmoji } from "./MessageMedia";
import { useEffect, useState, type ReactNode } from "react";
import { t } from "@agentstudio/i18n";
import type { ChatSend } from "./chat-outbox";
import { FriendReplyQuote, type FriendReplyTarget } from "./FriendReply";
import { friendImagePreviewSource } from "./FriendImage";
import { useI18n } from "./use-i18n";

type PendingFailure = { message: string };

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

export function FriendPendingMessage({ send, sending, progress, reply, jump, retry, recoverMedia, discard, portrait, failure, timeline, startsDay, replyAuthor }: {
  send: ChatSend; sending: boolean; progress?: number; reply?: FriendReplyTarget; jump: (id: string) => void;
  retry?: () => void; recoverMedia?: () => void; discard: () => void;
  portrait?: ReactNode; failure?: PendingFailure; startsDay: boolean; replyAuthor?: string;
  timeline?: { group?: boolean; avatar?: ReactNode; connected: boolean; continues: boolean };
}) {
  const waiting = useWaitSeconds(send.retryAt);
  useI18n();
  const quote = send.replyTo && <FriendReplyQuote target={reply} author={replyAuthor} onJump={jump} />;
  const body = <>
    {send.localFiles ? <LocalMedia files={send.localFiles} /> : send.media?.map(file => <small key={file.id}>{file.name}</small>)}
    {send.image && <img data-testid="friends-pending-image" className="friends-image-preview" src={friendImagePreviewSource(send.image)} alt={t("friendmedia.pending.altImage")} />}
    {send.text && <span dir="auto" data-friend-message-body className={!send.media && !send.image && !send.replyTo && standaloneEmoji(send.text) ? "chat-emoji" : undefined}>{send.text}</span>}
    {sending && send.media && <progress className="friends-upload-progress" data-testid="friends-upload-progress"
      aria-label={t("friendmedia.media.uploading")} value={progress} max={1} />}
  </>;
  const needsReview = !sending && (send.mediaExpired || failure || send.attempted);
  const actions = !sending && <>
    {needsReview && <small role="status">
      {send.mediaExpired ? t("friendmedia.pending.reselectAttachment") : failure?.message ?? t("card.pending.unconfirmed")}
    </small>}
    <div className="friends-actions">
      {recoverMedia && <button className="friends-text" type="button" data-testid="friends-pending-recover-media" onClick={recoverMedia}>{t("friendmedia.pending.restoreDraft")}</button>}
      {retry && <button className="friends-text" type="button" data-testid="friends-pending-retry" disabled={waiting > 0} onClick={retry}>
        {waiting > 0 ? t("friendmedia.pending.waitSeconds", { count: waiting }) : t("card.pending.retry")}
      </button>}
      <button className="friends-text" type="button" onClick={discard}>{t("matrixagents.chat.removePending")}</button>
    </div>
  </>;
  const label = t("card.pending.label");
  const remove = t("matrixagents.chat.removePending");
  const pending = !needsReview && (sending
    ? <span className="web-peer-pending" role="status" aria-label={label} title={label}><Clock3 size={15} aria-hidden="true" /></span>
    : <button className="web-peer-pending" type="button" data-testid="friends-pending-discard" title={remove}
        aria-label={remove} onClick={discard}><X size={16} aria-hidden="true" /></button>);
  const recovery = needsReview && <div className="web-peer-recovery">{actions}</div>;
  const day = new Date(send.createdAt);
  if (timeline) return <>
    {startsDay && <WebFriendDate value={day} />}
    <WebFriendMessage {...timeline} mine testId="friends-pending-message" sentAt={send.createdAt}
      body={body} quote={quote} details={recovery} pending={pending} />
  </>;
  if (portrait) return <>
    {startsDay && <div className="im-date im-peer-message-date" data-testid="friends-message-date"><span>{peerMessageDay.format(day)}</span></div>}
    <article className="im-peer-message mine" data-testid="friends-pending-message">{portrait}
      <div className="im-peer-message-body">
        {quote}
        <div className="im-peer-message-line">
          <div className="im-peer-bubble">{body}</div>
          {pending}
        </div>
        {recovery}
      </div>
    </article>
  </>;
  return <div className="friends-message mine" data-testid="friends-pending-message">{quote}{body}{pending}{recovery}</div>;
}
