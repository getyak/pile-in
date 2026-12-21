import { useEffect, useMemo, useState } from "react";
import { t } from "@agentstudio/i18n";
import { api } from "./api";
import { messageSender } from "./AgentDirect";
import { Avatar, type AvatarContact } from "./ContactAvatar";
import type { Contact, Thread, ThreadSummary } from "./types";
import type { OwnedWorkspaceThread } from "./web-agent-api";

// Only the publishing Mac has an authoritative roster and sender snapshots.
// Never join a remote conversation to this Mac by title, display name or ID alone.
export function useOwnedGroup(account: string | undefined, summary: ThreadSummary | undefined, version?: string) {
  const [loaded, setLoaded] = useState<{ account: string; group: Thread }>();
  const id = summary?.id;
  useEffect(() => {
    if (!account || !id) return;
    let current = true;
    void api<Thread>(`/threads/${id}`).then(group => {
      if (current && group.id === id && group.kind === "group" && !group.taskTeam && !group.agentDirect) {
        setLoaded({ account, group });
      }
    }).catch(() => { /* The synced history remains readable without local detail. */ });
    return () => { current = false; };
  }, [account, id, summary?.version, version]);
  return loaded && loaded.account === account && loaded.group.id === id ? loaded.group : undefined;
}

export type LocalGroup = {
  thread?: Thread;
  contacts: Contact[];
  openContact(id: string): void;
  manage(): void;
};

type Row = OwnedWorkspaceThread["messages"][number];
export function useGroupAuthors(group?: LocalGroup) {
  const messages = group?.thread?.messages;
  const contacts = group?.contacts;
  return useMemo(() => {
    const byId = new Map(contacts?.map(contact => [contact.id, contact]));
    const replies = new Map(messages?.filter(row => row.role === "assistant").map(row => [row.id, row]));
    const self: AvatarContact = byId.get("self") ?? { id: "self", kind: "human", name: t("nav.me"), color: "teal" };
    function author(row: Row) {
      const local = replies.get(row.id);
      if (!local?.contactId || local.contactId === "self" || local.createdAt !== row.createdAt) return;
      const current = byId.get(local.contactId);
      const sender = messageSender(local, current);
      if (!sender) return;
      // Old account histories store a display prefix. Strip it only when the
      // entire body matches this exact local message (names can contain " · ").
      if (row.text !== local.text && !row.text.endsWith(" · " + local.text)) return;
      return { contact: { ...sender, id: local.contactId }, body: local.text, profile: current?.id };
    }
    return { self, author };
  }, [contacts, messages]);
}

export function GroupSender({ sender, open }: { sender?: AvatarContact; open?: () => void }) {
  return <button type="button" className="im-message-avatar" data-testid="im-message-avatar"
    aria-label={t("timeline.bubble.viewSender", { name: sender?.name || t("timeline.run.assistant") })}
    disabled={!open} onClick={open}>
    <Avatar group={!sender} contact={sender} size="small" />
  </button>;
}
