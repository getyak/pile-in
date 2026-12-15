import type { ConversationOrganization } from "./conversation-preferences";
import { ChevronRight, Pin } from "lucide-react";
import type { ReactNode } from "react";
import { useI18n } from "./use-i18n";
import { contactPresenceBadge } from "./contact-presence";
import { agentDirectoryGroup } from "./contact-directory.mjs";
import { Avatar, friendPersonPortrait } from "./ContactAvatar";
import type { Contact } from "./types";

export function ContactDirectoryRow({ contact, selected, distinguish, onOpen, onChat, pin, organization }: {
  pin?: { key: string; pinned: boolean }; organization?: ConversationOrganization;
  contact: Contact; selected: boolean; distinguish?: boolean; onOpen(): void; onChat(): void;
}) {
  const { t } = useI18n();
  const badge = contactPresenceBadge(contact.presence?.state);
  const source = distinguish && (contact.presence?.deviceName || contact.providerName || `@${contact.handle}`);
  const description = [badge?.label, source].filter(Boolean).join(" · ");
  const row = <button type="button" className={`im-chat-row ${selected ? "selected" : ""}`} aria-current={selected || undefined}
    title={contact.sourceName || contact.name} data-testid={`im-contact-${contact.id}`} onClick={onOpen} onDoubleClick={onChat}>
    <Avatar contact={contact} />
    <span className="im-row-copy"><strong dir="auto">{contact.name}</strong>
      {description && <small data-status={badge?.state}>{description}</small>}
    </span>
    {!pin && <ChevronRight size={13} className="im-muted" aria-hidden="true" />}
  </button>;
  if (!pin || !organization) return row;
  return <div className="im-chat-item">{row}
    <button type="button" className={`im-row-pin ${pin.pinned ? "is-pinned" : ""}`} data-testid={`im-agent-pin-${contact.id}`}
      aria-label={t(pin.pinned ? "chatlist.pin.unpinRow" : "chatlist.pin.pinRow", { title: contact.name })}
      aria-pressed={pin.pinned} disabled={organization.pending.has(pin.key)}
      onClick={() => void organization.update(pin.key, "pinned", !pin.pinned)}><Pin size={14} /></button>
  </div>;
}

export function AgentDirectoryDisclosure({ title, count, open, testId, children }: {
  title: string; count: number; open?: boolean; testId: string; children: ReactNode;
}) {
  if (!count) return null;
  return <details className="im-agent-directory-group" data-testid={testId} open={open || undefined}>
    <summary data-testid={`${testId}-toggle`}><ChevronRight size={13} aria-hidden="true" />{title}<small>{count}</small></summary>
    {children}
  </details>;
}

export function StartChatContacts({ contacts, busy, onStart, friends, onFriend, encrypted, onEncrypted }: {
  friends: { name: string; code: string }[]; onFriend(person: { code: string }): void;
  encrypted: { id: string; name: string }[]; onEncrypted(id: string): void;
  contacts: Contact[]; busy: string; onStart(contact: Contact): void;
}) {
  const { t } = useI18n();
  const people = contacts.filter(contact => contact.kind === "human" && contact.id !== "self");
  const agents = contacts.filter(contact => contact.kind === "agent");
  const ready = agents.filter(contact => agentDirectoryGroup(contact) === "ready");
  const offline = agents.filter(contact => agentDirectoryGroup(contact) === "offline");
  const setup = agents.filter(contact => agentDirectoryGroup(contact) === "setup");
  const row = (contact: Contact) => <button type="button" key={contact.id} className="im-chat-row"
    data-testid={`im-start-${contact.id}`} onClick={() => onStart(contact)} disabled={busy === contact.id}>
    <Avatar contact={contact} />
    <span className="im-row-copy"><strong dir="auto">{contact.name}</strong>{contact.kind === "human" && <small>{t("contacts.presence.localOnly")}</small>}</span>
  </button>;
  return <div className="im-new-contact-list">
    {friends.length + encrypted.length + people.length > 0 && <h3>{t("nav.contacts")}</h3>}
    {friends.map(person => <button type="button" className="im-chat-row" key={person.code}
      data-testid={`im-start-friend-${person.code}`} onClick={() => onFriend(person)}>
      <Avatar contact={friendPersonPortrait(person.code, person.name)} />
      <span className="im-row-copy"><strong dir="auto">{person.name}</strong><small>{person.code}</small></span>
    </button>)}
    {encrypted.map(room => <button type="button" className="im-chat-row" key={room.id}
      data-testid={`im-start-matrix-${room.id}`} onClick={() => onEncrypted(room.id)}>
      <Avatar contact={friendPersonPortrait(room.id, room.name)} />
      <span className="im-row-copy"><strong dir="auto">{room.name}</strong><small>{t("chatlist.row.encrypted")}</small></span>
    </button>)}
    {people.map(row)}
    {agents.length > 0 && <h3>{t("nav.agents")}</h3>}
    {ready.map(row)}
    <AgentDirectoryDisclosure title={t("contacts.directory.offline")} count={offline.length} testId="im-start-group-offline" open={!ready.length}>
      {offline.map(row)}
    </AgentDirectoryDisclosure>
    <AgentDirectoryDisclosure title={t("contacts.directory.setup")} count={setup.length} testId="im-start-group-setup" open={!ready.length}>
      {setup.map(row)}
    </AgentDirectoryDisclosure>
  </div>;
}
