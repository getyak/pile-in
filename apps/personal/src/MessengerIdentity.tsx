import type { MouseEventHandler, ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { Avatar, type AvatarContact } from "./ContactAvatar";

export function ConversationIdentity({ name, portrait, status, testId, onOpen, expanded, controls }: {
  name: string; portrait: ReactNode; status?: string; testId: string; onOpen: MouseEventHandler<HTMLButtonElement>; expanded?: boolean; controls?: string;
}) {
  return <button type="button" className="im-chat-identity" data-testid={testId} onClick={onOpen} aria-expanded={expanded} aria-controls={controls}>
    {portrait}
    <span><strong><span>{name}</span><ChevronRight size={12} aria-hidden="true" /></strong>
      {status !== undefined && <small className="im-header-presence" data-testid="im-header-status">{status}</small>}
    </span>
  </button>;
}

export function ContactSummary({ contact, children }: { contact: AvatarContact; children?: ReactNode }) {
  return <div className="im-contact-summary">
    <Avatar contact={contact} size="hero" />
    <div><h2>{contact.name}</h2>{children}</div>
  </div>;
}
