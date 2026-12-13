import { useState } from "react";
import { ChevronDown, Globe, Laptop, MonitorSmartphone, Smartphone } from "lucide-react";
import { useI18n } from "./use-i18n";
import "./device-chats.css";

export type DevicePeer = {
  code: string;
  name: string;
  kind: string;
  sourceIds: string[];
  unread: boolean;
  lastMessageAt?: number;
};

export function DeviceChats({ peers, open }: { peers?: DevicePeer[]; open: (peer: DevicePeer) => void }) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  if (!peers?.length) return null;
  const unread = peers.find(peer => peer.unread);
  return <div className="device-chats">
    <button type="button" data-testid="my-devices" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      <MonitorSmartphone size={18} /><strong>{t("devices.chats.title")}</strong>
      <span>{unread?.name ?? (peers.length === 1 ? peers[0]?.name : peers.length)}</span>
      {unread && <i aria-label={t("chatlist.filter.unread")} />}<ChevronDown size={15} />
    </button>
    {expanded && peers.map(peer => {
      const Icon = peer.kind === "browser" ? Globe : ["iphone", "ipad"].includes(peer.kind) ? Smartphone : Laptop;
      return <button type="button" key={peer.code} data-testid={`my-device-${peer.code}`}
        onClick={() => { setExpanded(false); open(peer); }}>
        <Icon size={17} /><span dir="auto">{peer.name}</span>
        {peer.unread && <i aria-label={t("chatlist.filter.unread")} />}
      </button>;
    })}
  </div>;
}
