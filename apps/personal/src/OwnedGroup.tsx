import { useEffect, useMemo, useState } from "react";
import { t } from "@agentstudio/i18n";
import { api } from "./api";
import type { PersonalServiceId } from "./desktop-contract";
import { connectionAvatar, messageSender } from "./AgentDirect";
import { Avatar, friendPersonPortrait, type AvatarContact } from "./ContactAvatar";
import type { Contact, Thread, ThreadSummary } from "./types";
import type { OwnedWorkspaceThread } from "./web-agent-api";

// Only the publishing Mac can edit its contacts and inspect execution details.
// Never join a remote conversation to this Mac by title, display name or ID alone.
export function useOwnedDetail(account: string | undefined, summary: ThreadSummary | undefined, version?: string) {
  const [loaded, setLoaded] = useState<{ account: string; thread: Thread }>();
  const id = summary?.id;
  useEffect(() => {
    if (!account || !id) return;
    let current = true;
    void api<Thread>(`/threads/${id}`).then(thread => {
      if (current && thread.id === id && thread.kind === summary?.kind && !thread.taskTeam && !thread.agentDirect) {
        setLoaded({ account, thread });
      }
    }).catch(() => { /* The synced history remains readable without local detail. */ });
    return () => { current = false; };
  }, [account, id, summary?.kind, summary?.version, summary?.updatedAt, version]);
  return loaded && loaded.account === account && loaded.thread.id === id ? loaded.thread : undefined;
}

export type LocalGroup = {
  thread?: Thread;
  contacts: Contact[];
  serviceAvatars: Record<string, PersonalServiceId>;
  serviceImages: Record<string, string>;
  openContact(id: string): void;
  manage(): void;
  privateChat?: import("./GroupAudience").PrivateChat;
  actions?: import("./WebConversationOptions").GroupAction[];
};

type Row = OwnedWorkspaceThread["messages"][number];
export function useGroupAuthors(group?: LocalGroup, rows?: Row[]) {
  const messages = group?.thread?.messages;
  const runs = group?.thread?.runs;
  const contacts = group?.contacts;
  const services = group?.serviceAvatars;
  const images = group?.serviceImages;
  return useMemo(() => {
    const byId = new Map(contacts?.map(contact => [contact.id, contact]));
    const connections = new Map(runs?.map(run => [run.id, run.connectionId]));
    const replies = new Map(messages?.filter(row => row.role === "assistant").map(row => [row.id, row]));
    const self: AvatarContact = byId.get("self") ?? { id: "self", kind: "human", name: t("nav.me"), color: "teal" };
    function author(row: Row) {
      const remote = row.groupAuthor;
      if (!group && remote && row.text.startsWith(remote.name + " · ")) {
        return { contact: { ...friendPersonPortrait(remote.id, remote.name), id: remote.id, kind: remote.kind },
          body: row.text.slice(remote.name.length + 3), profile: undefined };
      }
      const local = replies.get(row.id);
      if (!local?.contactId || local.contactId === "self" || local.createdAt !== row.createdAt) return;
      const current = byId.get(local.contactId);
      const sender = messageSender(local, current);
      if (!sender) return;
      // Old account histories store a display prefix. Strip it only when the
      // entire body matches this exact local message (names can contain " · ").
      if (row.text !== local.text && !row.text.endsWith(" · " + local.text)) return;
      const connection = local.runId && connections.get(local.runId);
      const avatar = connection && contacts && services && images ? connectionAvatar(connection, contacts, services, images) : undefined;
      return { contact: { ...sender, ...avatar, id: local.contactId }, body: local.text, profile: current?.id };
    }
    const authors = new Map(rows?.filter(row => row.role === "assistant").map(row => [row.id, author(row)]));
    return { self, authors };
  }, [group, contacts, messages, runs, services, images, rows]);
}

export function GroupSender({ sender, open }: { sender?: AvatarContact; open?: () => void }) {
  return <button type="button" className="im-message-avatar" data-testid="im-message-avatar"
    aria-label={t("timeline.bubble.viewSender", { name: sender?.name || t("timeline.run.assistant") })}
    disabled={!open} onClick={open}>
    <Avatar group={!sender} contact={sender} size="small" />
  </button>;
}
