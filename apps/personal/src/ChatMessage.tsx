import type { MouseEventHandler, ReactNode } from "react";
import { ArrowUp, Copy, Loader2 } from "lucide-react";
import { Avatar, type AvatarContact } from "./ContactAvatar";

export const ownMessagePortrait = { id: "self", name: "我", kind: "human", color: "teal" } satisfies AvatarContact;

export function continuesMessage(previousSender: string | undefined, sender: string | undefined, previousAt: number, at: number) {
  const gap = at - previousAt;
  return !!sender && sender === previousSender && gap >= 0 && gap < 5 * 60_000;
}

export function MessageAvatar({ contact, onOpen, testId = "im-message-avatar", expanded, controls }: {
  contact: AvatarContact; onOpen?: MouseEventHandler<HTMLButtonElement>; testId?: string; expanded?: boolean; controls?: string;
}) {
  const portrait = <Avatar contact={{ ...contact, presence: undefined, avatarActivity: undefined }} size="small" />;
  return onOpen
    ? <button className="im-message-avatar" type="button" data-testid={testId} aria-label={`查看 ${contact.name} 的资料`}
      aria-expanded={expanded} aria-controls={controls} onClick={onOpen}>{portrait}</button>
    : <span className="im-message-avatar" data-testid={testId}>{portrait}</span>;
}

export function ChatBubble({ incoming, label, testId, contactId, messageId, group, streaming, continuation, avatar, children, actions }: {
  incoming: boolean; label: string; testId: string; contactId?: string; messageId: string; group?: boolean; streaming?: boolean; continuation?: boolean;
  avatar?: ReactNode; children: ReactNode; actions?: ReactNode;
}) {
  return <article className={`im-message ${incoming ? "incoming" : "outgoing"} ${group ? "im-group-message" : ""} ${streaming ? "im-streaming" : ""} ${continuation ? "im-message-continuation" : ""}`}
    aria-label={label} data-testid={testId} data-contact-id={contactId} data-message-id={messageId}>
    {avatar}
    <div className="im-bubble" data-testid="im-message-content">{children}</div>
    {actions}
  </article>;
}

export function CopyMessageButton({ text, onError, onCopied }: { text: string; onError(message: string): void; onCopied?(): void }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      onCopied?.();
    } catch { onError("暂时无法复制，请选中文字复制"); }
  };
  return <button className="im-icon" type="button" aria-label="复制消息" title="复制消息" onClick={() => void copy()}><Copy size={14} aria-hidden="true" /></button>;
}

export function ChatSendButton({ disabled, sending, label = "发送消息", testId = "im-send" }: {
  disabled?: boolean; sending?: boolean; label?: string; testId?: string;
}) {
  return <button className="im-send" type="submit" aria-label={label} data-testid={testId} disabled={disabled}>
    {sending ? <Loader2 size={21} className="working" aria-hidden="true" /> : <ArrowUp size={23} aria-hidden="true" />}
  </button>;
}
