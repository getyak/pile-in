import { useState } from "react";
import { Check } from "lucide-react";
import { useI18n } from "./use-i18n";
import type { DevicePeer } from "./DeviceChats";
import "./inbox-source-filter.css";
import type { OwnedThreadIndexEntry } from "./web-agent-api";

export function useInboxSourceFilter(account: string | undefined, threads: OwnedThreadIndexEntry[],
  peers?: DevicePeer[], desktops?: { id: string; name: string }[]) {
  const [choice, setChoice] = useState<{ account?: string; id: string }>();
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
  const counts = new Map<string, number>();
  for (const name of sources.values()) counts.set(name, (counts.get(name) ?? 0) + 1);
  for (const [id, name] of sources) {
    if (counts.get(name)! > 1) sources.set(id, name + " · " + id.slice(-5));
  }
  const id = choice && choice.account === account && sources.has(choice.id) ? choice.id : undefined;
  return { sources, peerIds, id, name: id ? sources.get(id) ?? "" : "", select: (id?: string) => setChoice(id ? { account, id } : undefined) };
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
