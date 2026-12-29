import { friendMediaFile } from "./friend-media";
import { friendMessageDisplay, type FriendMessageBody } from "./friend-message-content";
import { Reply, X } from "lucide-react";
import { t } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";

export type FriendReplyTarget = Pick<FriendMessageBody, "id" | "text" | "content"> & { image?: unknown };

function preview(target: FriendReplyTarget) {
  const text = friendMessageDisplay({ ...target, from: "" }, !!target.image);
  const file = target.content?.parts.find(friendMediaFile);
  return text.trim().replace(/\s+/g, " ") || (friendMediaFile(file) ? file.name : t("webworkspace.preview.image"));
}

export function FriendReplyButton({ disabled, onReply }: { disabled: boolean; onReply: () => void }) {
  useI18n();
  return <button type="button" className="friends-reply-action" disabled={disabled} aria-label={t("timeline.action.reply")}
    title={t("timeline.action.reply")} data-reply data-testid="friends-reply-message" onClick={onReply}><Reply size={15} /></button>;
}

export function FriendReplyQuote({ target, author, onJump, targetId }: { targetId?: string; target?: FriendReplyTarget; author?: string; onJump: (id: string) => void }) {
  useI18n();
  if (!target && targetId) return <button type="button" className="friends-reply-context friends-reply-jump"
    data-testid="friends-reply-quote" onClick={() => onJump(targetId)}>{t("friendmedia.reply.viewOlder")}</button>;
  if (!target) return <small className="friends-reply-context" data-testid="friends-reply-quote">{t("friendmedia.reply.older")}</small>;
  return <button type="button" className="friends-reply-context friends-reply-jump" data-testid="friends-reply-quote"
    title={t("friendmedia.reply.viewQuoted")} onClick={() => onJump(target.id)}>
    <span className="friends-quote-copy">{author && <bdi>{author} </bdi>}{preview(target)}</span>
  </button>;
}

export function FriendReplyPreview({ target, disabled, onCancel }: {
  target: FriendReplyTarget; disabled: boolean; onCancel: () => void;
}) {
  useI18n();
  return <div className="friends-reply-preview" data-testid="friends-reply-preview">
    <div className="friends-reply-context"><small>{t("timeline.run.replying")}</small><span>{preview(target)}</span></div>
    <button type="button" className="friends-reply-action" disabled={disabled} aria-label={t("matrixchat.reply.cancel")}
      data-testid="friends-cancel-reply" onClick={onCancel}><X size={16} /></button>
  </div>;
}

export function jumpToFriendMessage(list: HTMLDivElement | null, id: string) {
  const target = list?.querySelector<HTMLElement>(`[data-friend-message-id="${CSS.escape(id)}"]`);
  if (!target) return false;
  target.scrollIntoView({ block: "nearest" });
  target.focus({ preventScroll: true });
  // Pointer-initiated jumps don't necessarily match :focus-visible. Mark only
  // the jump destination, never a regular click on a message.
  if (document.activeElement !== target || target.hasAttribute("data-friend-jump")) return true;
  target.dataset.friendJump = "";
  target.addEventListener("blur", () => { delete target.dataset.friendJump; }, { once: true });
  return true;
}
