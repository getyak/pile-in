import { Avatar, groupAvatarMembers } from "./ContactAvatar";
import type { PersonalServiceId } from "./desktop-contract";
import type { Contact, Message, ThreadSummary } from "./types";
import "./agent-direct.css";

export function agentPair(thread?: ThreadSummary | null) {
  const pair = thread?.agentDirect;
  if (!pair || thread.kind !== "group" || thread.version !== 1 || thread.taskTeam || thread.memberIds?.length !== 3) return;
  const { fromContactId: a, toContactId: b } = pair;
  if (a && b && a !== b && a !== "self" && b !== "self" && [a, b, "self"].every(id => thread.memberIds?.includes(id))) {
    return [a, b].sort();
  }
}

export function pairTitle(ids: string[], contacts: Contact[]) {
  return groupAvatarMembers(ids, contacts).map(person => person.name).join(" ↔ ");
}

export function AgentPairAvatar({ ids, contacts }: { ids: string[]; contacts: Contact[] }) {
  return <span className="im-agent-pair" data-testid="im-agent-pair" aria-hidden="true">
    {groupAvatarMembers(ids, contacts).map(person => <Avatar key={person.id} contact={person} embedded />)}
  </span>;
}

// Action messages historically stored just {id, name}. Resolve their portrait
// by stable ID and keep the sender's name as it was when the message was sent.
export function messageSender(message: Message, current?: Contact) {
  const snapshot = message.contactSnapshot;
  if (!snapshot) return current;
  if (current && current.id === snapshot.id && (message.chatActionId || message.chatActionReceipt || !snapshot.kind)) {
    return { ...current, name: snapshot.name };
  }
  return { ...snapshot, avatar: snapshot.avatar ?? null };
}

// Bind historical messages to the connection that ran the turn, even if the
// contact now points to a different service.
export function connectionAvatar(connectionId: string | undefined, contacts: Contact[],
  serviceAvatars: Record<string, PersonalServiceId>, serviceImages: Record<string, string>) {
  const original = contacts.find(contact => contact.binding?.type === "connection" && contact.binding.connectionId === connectionId);
  return { avatarService: (connectionId && serviceAvatars[connectionId]) || original?.avatarService,
    avatarDataUrl: (connectionId && serviceImages[connectionId]) || original?.avatarDataUrl };
}
