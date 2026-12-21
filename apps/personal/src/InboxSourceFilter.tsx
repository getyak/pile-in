import { useState } from "react";
import { Check } from "lucide-react";
import { useI18n } from "./use-i18n";
import type { DevicePeer } from "./DeviceChats";
import "./inbox-source-filter.css";
import type { OwnedThreadIndexEntry } from "./web-agent-api";

export function useInboxSourceFilter(account: string | undefined, threads: OwnedThreadIndexEntry[],
  peers?: DevicePeer[], desktops?: { id: string; name: string }[], localId?: string, preferredId?: string) {
  const { t } = useI18n();
  const [choice, setChoice] = useState<{ account?: string; id?: string }>();
  const sources = new Map<string, string>();
  for (const thread of threads) {
    // Scout follows the account across execution devices.
    if (thread.accountKind !== "scout") sources.set(thread.sourceId, thread.sourceName);
  }
  for (const desktop of desktops ?? []) sources.set(desktop.id, desktop.name);
  const peerIds = new Map<string, string>();
  for (const peer of peers ?? []) {
    if (peer.lastMessageAt === undefined && !peer.unread) continue;
    const matching = peer.sourceIds?.find(id => sources.has(id));
    const key = matching ?? "peer/" + peer.code;
    if (!matching) sources.set(key, peer.name);
    peerIds.set(peer.code, key);
  }
  const names = new Map<string, string[]>();
  for (const [id, name] of sources) {
    const ids = names.get(name) ?? [];
    ids.push(id);
    names.set(name, ids);
  }
  for (const [name, ids] of names) {
    if (ids.length < 2) continue;
    const remote = ids.filter(id => id !== localId).sort();
    if (localId && ids.includes(localId)) sources.set(localId, name + " · " + t("contacts.presence.thisDevice"));
    if (remote.length > 1) remote.forEach((id, i) => sources.set(id, name + " · " + (i + 1)));
  }
  const chosen = choice && choice.account === account ? choice.id : preferredId;
  const id = chosen && sources.has(chosen) ? chosen : undefined;
  return { sources, peerIds, id, name: id ? sources.get(id) ?? "" : "", select: (id?: string) => setChoice({ account, id }) };
}

export type SourceFilter = ReturnType<typeof useInboxSourceFilter>;

export function InboxSourceFilter({ filter, prefix, close }: {
  filter: SourceFilter; prefix: "web" | "im"; close: () => void;
}) {
  const { t } = useI18n();
  if (!filter.sources.size) return null;
  return <div className="inbox-source-options" role="group" aria-label={t("chatlist.filter.device")}>
    <small>{t("chatlist.filter.device")}</small>
    {[["", t("chatlist.filter.allDevices")], ...filter.sources].map(([id, name]) => {
      const selected = (filter.id ?? "") === id;
      return <button key={id} type="button" className={prefix === "web" ? "web-button" : undefined}
        data-testid={id ? `${prefix}-filter-device-${id}` : `${prefix}-filter-devices-all`} aria-pressed={selected}
        onClick={() => { filter.select(id); close(); }}>
        <span dir="auto" title={name}>{name}</span>{selected && <Check size={15} aria-hidden="true" />}
      </button>;
    })}
  </div>;
}
