import { Reply, X } from "lucide-react";
import type { RefObject } from "react";
import { useI18n } from "./use-i18n";
import "./reply-preview.css";

export type ReplyTarget = { id: string; name: string; text: string };

export function ReplyAction({ onReply }: { onReply(): void }) {
  const { t } = useI18n();
  return <button type="button" className="im-icon" aria-label={t("timeline.action.reply")}
    title={t("timeline.action.reply")} data-reply data-testid="im-reply-message" onClick={onReply}><Reply size={15} /></button>;
}

export function ReplyPreview({ name, text, editor, matrixEventId, cancel }: {
  name: string; text: string; editor: RefObject<HTMLTextAreaElement | null>; matrixEventId?: string; cancel(): void;
}) {
  const { t } = useI18n();
  const label = t("matrixchat.reply.cancel");
  return <div className="im-composer-reply is-quote" data-testid={matrixEventId ? "matrix-composer-quote" : "im-reply-preview"}
    data-reply-to={matrixEventId}>
    <span><strong>{t("matrixchat.reply.label", { name })}</strong><small dir="auto">{text.slice(0, matrixEventId ? 120 : 90)}</small></span>
    <button type="button" className="im-icon" data-testid={matrixEventId ? "matrix-cancel-reply" : "im-cancel-reply"}
      aria-label={label} title={label} onClick={() => {
        cancel();
        editor.current?.focus();
      }}><X size={16} aria-hidden="true" /></button>
  </div>;
}

export function jumpToQuote(root: HTMLElement | null, id: string) {
  const original = root?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(id)}"]`);
  original?.scrollIntoView({ block: "center" });
  original?.focus({ preventScroll: true });
}

export function ReplyQuote({ target, jump }: { target: ReplyTarget; jump(root: HTMLElement | null, id: string): void }) {
  return <button type="button" className="im-reply-quote im-reply-jump" data-testid="im-reply-quote"
    data-reply-to={target.id} onClick={event => jump(event.currentTarget.closest<HTMLElement>(".im-timeline, .web-chat-scroll, .runner-timeline"), target.id)}>
    <span className="im-quote-text"><bdi className="im-quote-author">{target.name}</bdi>{" "}{target.text.trim()}</span>
  </button>;
}
