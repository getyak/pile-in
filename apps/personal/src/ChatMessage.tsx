import { SelectMessage } from "./MessageActions";
import type { ReactNode } from "react";
import { ArrowUp, Copy } from "lucide-react";
import { t } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";

export function ChatBubble({ className = "", author, incoming, label, testId, contactId, messageId, group, streaming, avatar, byline, children, actions, reactions }: {
  className?: string; author?: "agent" | "user" | "human" | "tool"; incoming: boolean; label: string; testId?: string; contactId?: string; messageId?: string; group?: boolean; streaming?: boolean;
  avatar?: ReactNode; byline?: ReactNode; children: ReactNode; actions?: ReactNode; reactions?: ReactNode;
}) {
  const bubble = <div className="im-bubble" data-testid="im-message-content">{children}</div>;
  return <article className={`im-message ${className} ${incoming ? "incoming" : "outgoing"} ${group ? "im-group-message" : ""} ${streaming ? "im-streaming" : ""}`}
    data-group-message={group ? (incoming ? "in" : "out") : undefined}
    aria-label={label} data-author={author ?? (incoming ? undefined : "user")} data-testid={testId} data-contact-id={contactId} data-message-id={messageId} tabIndex={-1}>
    {avatar}
    {reactions || byline ? <div className="im-bubble-stack">
      {byline}
      <div className="im-bubble-line">{bubble}{actions}</div>
      {reactions}
    </div> : <>{bubble}{actions}</>}
  </article>;
}

export function CopyMessageButton({ text, messageId, onError, onCopied }: { text: string; messageId?: string; onError(message: string): void; onCopied?(): void }) {
  useI18n();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      onCopied?.();
    } catch { onError(t("message.copy.failed")); }
  };
  return <>{messageId && <SelectMessage id={messageId} />}<button className="im-icon" type="button" data-copy data-testid="im-message-copy" aria-label={t("message.copy.label")} title={t("message.copy.label")} onClick={() => void copy()}><Copy size={14} aria-hidden="true" /></button></>;
}

export function ChatSendButton({ disabled, sending, label, testId = "im-send" }: {
  disabled?: boolean; sending?: boolean; label?: string; testId?: string;
}) {
  useI18n();
  // WebKit can skip native buttons on Tab unless they explicitly join the tab order.
  return <button className="im-send" tabIndex={0} type="submit" aria-label={label ?? t("message.send.label")} data-testid={testId} disabled={disabled} aria-busy={sending}>
    <ArrowUp size={23} aria-hidden="true" />
  </button>;
}
