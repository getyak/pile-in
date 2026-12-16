import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Globe, Laptop, MonitorSmartphone, Pencil, Smartphone } from "lucide-react";
import { useI18n } from "./use-i18n";
import { useFriendsAccount } from "./FriendsAccount";
import { friendAction, friendError } from "./friend-api";
import "./device-chats.css";

export type DeviceIdentity = { code: string; name: string; kind: string; alias?: string; baseName?: string; signedInAt?: number };
export type DevicePeer = DeviceIdentity & {
  sourceIds: string[];
  preferenceKey?: string;
  unread: boolean;
  online?: boolean;
  unreadCount?: number;
  lastMessageAt?: number;
  lastMessageId?: string;
  preview?: { kind: "text" | "image" | "file"; text: string; mine: boolean };
};

export function DeviceIcon({ kind }: { kind: string }) {
  const Icon = kind === "browser" ? Globe : ["iphone", "ipad"].includes(kind) ? Smartphone : Laptop;
  return <span className="device-chat-icon" aria-hidden="true"><Icon size={19} /></span>;
}

function RenameDevice({ device, close }: { device: DeviceIdentity; close: () => void }) {
  const { t } = useI18n();
  const { state, refresh, getSnapshot } = useFriendsAccount();
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(device.alias || device.baseName || device.name);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const normalized = name.trim().normalize();
  const valid = Boolean(normalized) && normalized !== device.alias && new TextEncoder().encode(JSON.stringify(normalized)).length <= 96;
  useEffect(() => { dialog.current?.showModal(); }, []);
  async function save(value: string) {
    if (busy || !state?.profile) return;
    setBusy(true);
    setProblem("");
    let error: string | undefined;
    try {
      const receipt = await friendAction<{ ok: boolean }>("device-rename", { actorCode: state.profile.code, code: device.code, name: value });
      if (!receipt.ok) error = t("devices.chats.unconfirmed");
    } catch (reason) { error = friendError(reason); }
    const next = await refresh({ fresh: true }) ?? getSnapshot().state;
    const updated = next?.currentDevice?.code === device.code ? next.currentDevice : next?.devicePeers?.find(p => p.code === device.code);
    if (!error || updated?.alias === value) close();
    else { setProblem(error); setBusy(false); }
  }
  return createPortal(<dialog className="device-editor" aria-labelledby="device-editor-title" ref={dialog} onClose={close}
    onCancel={event => { if (busy) event.preventDefault(); }}>
    <form onSubmit={event => { event.preventDefault(); if (valid) void save(normalized); }}>
      <strong id="device-editor-title">{t("devices.chats.rename")}</strong>
      <input autoFocus onFocus={event => event.target.select()} dir="auto" data-testid="device-name" value={name}
        aria-label={t("devices.chats.rename")} disabled={busy} onChange={event => setName(event.target.value)} />
      <small>{t("devices.chats.sync")}</small>
      {problem && <p role="alert">{problem}</p>}
      <footer>
        {device.alias && <button type="button" data-testid="device-reset" disabled={busy} onClick={() => void save("")}>{t("devices.chats.reset")}</button>}
        <button type="button" disabled={busy} onClick={close}>{t("common.cancel")}</button>
        <button type="submit" data-testid="device-save" disabled={!valid || busy}>{t("common.save")}</button>
      </footer>
    </form>
  </dialog>, document.body);
}

export function DeviceChats({ peers = [], open, children }: { children?: ReactNode; peers?: DevicePeer[]; open: (peer: DevicePeer) => void }) {
  const { t, locale } = useI18n();
  const { state, error, refresh } = useFriendsAccount();
  const current = state?.currentDevice;
  const [expanded, setExpanded] = useState(false);
  const [editing, edit] = useState<DeviceIdentity>();
  if (!current && !peers.length) return children ?? null;
  const unread = peers.some(peer => peer.unread);
  const online = peers.filter(peer => !error && peer.online);
  const rows = [...online, ...peers.filter(peer => error || !peer.online)];
  return <><div className="device-chats">
    <button type="button" data-testid="my-devices" aria-expanded={expanded} onClick={() => {
      if (!expanded) void refresh();
      setExpanded(!expanded);
    }}>
      <MonitorSmartphone size={18} /><strong>{t("devices.chats.title")}</strong>
      {unread && <i aria-label={t("chatlist.filter.unread")} />}
      {!error && <small>{t("devices.chats.online", { count: online.length })}</small>}<ChevronDown size={15} />
    </button>
    {expanded && <div className="device-directory">
      {current && <button type="button" className="device-current" data-testid="my-device-current" onClick={() => edit(current)}>
        <DeviceIcon kind={current.kind} /><span><b dir="auto">{current.name}</b><small>{t("devices.chats.current")}</small></span>
        <Pencil size={15} aria-label={t("devices.chats.rename")} />
      </button>}
      {rows.map(peer => {
        const repeated = peer.signedInAt && (peer.baseName || peers.some(p => p.name === peer.name && p.code !== peer.code));
        const status = error || peer.online === undefined ? t("devices.chats.unknown")
          : t(peer.online ? "contacts.presence.online" : "contacts.presence.offline");
        return <div className="device-choice" key={peer.code}>
          <button type="button" data-testid={`my-device-${peer.code}`} onClick={() => { setExpanded(false); open(peer); }}>
            <DeviceIcon kind={peer.kind} /><span><b dir="auto">{peer.name}</b><small>
              <i data-online={!error && peer.online || undefined} />{status}
              {repeated && " · " + new Date(peer.signedInAt!).toLocaleString(locale, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
            </small></span>
            {peer.unread && <i aria-label={t("chatlist.filter.unread")} />}
          </button>
          {current && <button type="button" data-testid={`my-device-rename-${peer.code}`} title={t("devices.chats.rename")}
            aria-label={t("devices.chats.rename") + " · " + peer.name} onClick={() => edit(peer)}><Pencil size={15} /></button>}
        </div>;
      })}
    </div>}
    {editing && current && (editing.code === current.code || peers.some(peer => peer.code === editing.code)) &&
      <RenameDevice device={editing} close={() => edit(undefined)} />}
  </div>{expanded && children}</>;
}
