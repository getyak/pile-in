import { useId, useRef, useState, type ReactNode } from "react";
import { ChevronDown, Pin, PinOff, X } from "lucide-react";
import type { Contact, Thread } from "./types";
import { t } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import "./chat-pins.css";

export type ChatPinEntry = { id: string; label: string; detail?: string };

export function threadPinEntries(thread: Thread, contacts: Contact[]): ChatPinEntry[] {
  return (thread.pinnedMessageIds ?? []).flatMap(id => {
    const message = thread.messages.find(item => item.id === id && item.role !== "system");
    if (!message) return [];
    const name = contacts.find(contact => contact.id === message.contactId)?.name;
    return [{ id, label: message.text.trim() || message.attachments?.map(item => item.name).join(t("approvals.decision.listSeparator")) || t("friends.chat.pinFallback"), detail: name }];
  });
}

type ChatPinsProps = {
  scope: string;
  entries: ChatPinEntry[];
  label?: string;
  testId?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onOpen?: (id: string) => void | false;
  onRemove?: (id: string) => void;
  children?: ReactNode;
};

export function ChatPins({ scope, ...props }: ChatPinsProps) {
  if (!props.entries.length && !props.children) return null;
  return <ChatPinsDisclosure key={scope} {...props} />;
}

function ChatPinsDisclosure({ entries, label = t("chatmedia.pins.label"), testId = "im-chat-pins", open, onOpenChange, onOpen, onRemove, children }: Omit<ChatPinsProps, "scope">) {
  useI18n();
  const [expanded, setExpanded] = useState(false);
  const visible = open ?? expanded;
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useId();
  const toggle = (value: boolean) => {
    setExpanded(value);
    onOpenChange?.(value);
  };
  const close = () => { trigger.current?.focus(); toggle(false); };
  return <div className="chat-pins" onKeyDown={event => {
    if (visible && event.key === "Escape" && !event.defaultPrevented) {
      event.stopPropagation();
      close();
    }
  }}>
    <button ref={trigger} type="button" className="chat-pins-trigger" data-testid={testId}
      aria-expanded={visible} aria-controls={panel} onClick={() => toggle(!visible)}>
      <Pin size={14} aria-hidden="true" /><span>{label}{entries.length > 0 && ` · ${entries.length}`}</span>
      <ChevronDown size={14} aria-hidden="true" />
    </button>
    <section id={panel} hidden={!visible} className="chat-pins-panel" aria-label={label} data-testid={testId + "-panel"}>
      {visible && <>
        <header><strong>{label}</strong><button type="button" className="im-icon" aria-label={t("chatmedia.pins.close")} title={t("chatmedia.pins.close")}
          data-testid={testId + "-close"} onClick={close}><X size={17} aria-hidden="true" /></button></header>
        {entries.length > 0 && <ul>{entries.map(entry => <li key={entry.id}>
          {onOpen ? <button type="button" className="chat-pin-item" data-testid={testId + "-item"}
            data-pin-id={entry.id} onClick={() => { if (onOpen(entry.id) !== false) toggle(false); }}>
            <span dir="auto">{entry.label}</span>{entry.detail && <small dir="auto">{entry.detail}</small>}
          </button> : <div className="chat-pin-item"><span dir="auto">{entry.label}</span>{entry.detail && <small dir="auto">{entry.detail}</small>}</div>}
          {onRemove && <ChatPinButton pinned onClick={() => onRemove(entry.id)} />}
        </li>)}</ul>}
      </>}
      {children}
    </section>
  </div>;
}

export function ChatPinButton({ pinned, onClick, disabled }: { pinned: boolean; onClick: () => void; disabled?: boolean }) {
  useI18n();
  const label = pinned ? t("chatlist.pin.unpin") : t("chatmedia.pins.action.pin");
  const Icon = pinned ? PinOff : Pin;
  return <button type="button" className="im-icon chat-pin-button" data-testid="im-message-pin" aria-label={label} title={label}
    aria-pressed={pinned} disabled={disabled} onClick={onClick}><Icon size={15} aria-hidden="true" /></button>;
}
