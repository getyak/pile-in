import { Pin } from "lucide-react";
import { Avatar } from "./ContactAvatar";
import { useConversationPreferences, type ConversationOrganization } from "./conversation-preferences";
import type { ThreadSummary } from "./types";
import { useI18n } from "./use-i18n";

type Person = { id: string; name: string; kind: "human" | "agent" };
type Chat = { id: string; name: string; kind: "direct" | "group"; peerKind?: "human" | "agent"; updatedAt: number; readSequence: number; readBaseline: number };
export type DesktopSource = {
  id: string; name: string; online: boolean; agents: string[]; contacts: Person[]; chats: Chat[];
  connections: { id: string; name: string; kind: "mcp" | "a2a" }[];
};

export function localInbox(threads: ThreadSummary[], source?: DesktopSource) {
  if (!source) return threads;
  const index = new Map(source.chats.map(row => [row.id, row]));
  return threads.map(thread => {
    const row = index.get(thread.id);
    if (!row || thread.kind !== row.kind) return thread;
    return { ...thread, conversationPreferenceKey: `workspace/${source.id}/${thread.id}`,
      conversationPreferenceReady: true, readBaseline: row.readBaseline };
  });
}

export function DirectoryRow({ source, person, organization, open }: {
  source: DesktopSource; person: Person; organization: ConversationOrganization; open(): void;
}) {
  const { t } = useI18n();
  const pin = organization.directory.get(`${person.kind === "agent" ? "directory" : "directory-person"}/${source.id}/${person.id}`);
  const canChat = person.kind === "agent" && source.agents.includes(person.id);
  return <div className="im-chat-item">
    <button className="im-chat-row" type="button" data-testid={`im-desktop-contact-${source.id}-${person.id}`} onClick={open}>
      <Avatar contact={{ name: person.name, kind: person.kind, color: "teal" }} />
      <span className="im-row-copy"><strong dir="auto">{person.name}</strong>
        <small>{canChat ? source.name + (source.online ? "" : " · " + t("contacts.presence.offline")) :
          t("contacts.desktop.sourceOnly", { source: source.name })}</small></span>
    </button>
    {pin && <button type="button" className={`im-row-pin ${pin.pinned ? "is-pinned" : ""}`}
      aria-label={t(pin.pinned ? "chatlist.pin.unpinRow" : "chatlist.pin.pinRow", { title: person.name })}
      data-testid={`im-desktop-pin-${source.id}-${person.id}`} aria-pressed={pin.pinned}
      disabled={organization.pending.has(pin.key)} onClick={() => void organization.update(pin.key, "pinned", !pin.pinned)}>
      <Pin size={14} />
    </button>}
  </div>;
}

export function AccountConnections({ sources, actor }: { sources: DesktopSource[]; actor?: string }) {
  const { t } = useI18n();
  const organization = useConversationPreferences(actor);
  if (!sources.some(source => source.connections.length)) return null;
  const rows = sources.flatMap(source => source.connections.map(item => {
    const key = `directory-connection/${source.id}/${item.id}`;
    const pin = organization.directory.get(key);
    const row = <div key={key} className="integration-row" data-testid={`im-account-connection-${source.id}-${item.id}`}>
      <span className="im-row-copy"><strong dir="auto">{item.name}</strong>
        <small>{item.kind.toUpperCase()} · {source.name}</small></span>
      {pin && <button type="button" className="icon-button" aria-pressed={pin.pinned}
        data-testid={`im-connection-pin-${source.id}-${item.id}`} disabled={organization.pending.has(key)}
        aria-label={t(pin.pinned ? "chatlist.pin.unpinRow" : "chatlist.pin.pinRow", { title: item.name })} title={t(pin.pinned ? "chatlist.pin.unpinRow" : "chatlist.pin.pinRow", { title: item.name })}
        onClick={() => void organization.update(key, "pinned", !pin.pinned)}>
        <Pin size={16} fill={pin.pinned ? "currentColor" : "none"} />
      </button>}
    </div>;
    return { source, row, order: pin?.pinned ? pin.order : undefined };
  }));
  return <section className="integration-section" data-testid="im-account-connections">
    <h3>{t("contacts.desktop.connections")}</h3>
    {organization.error && <p role="alert">{organization.error}</p>}
    {rows.filter(item => item.order !== undefined).sort((a, b) => a.order! - b.order!).map(item => item.row)}
    {sources.map(source => {
      const rest = rows.filter(item => item.source === source && item.order === undefined);
      return rest.length > 0 && <details key={source.id} className="integration-details">
        <summary data-testid={`im-account-source-${source.id}`}>{source.name} · {rest.length}</summary>
        <p>{t("contacts.desktop.manage", { source: source.name })}</p>
        {rest.map(item => item.row)}
      </details>;
    })}
  </section>;
}
