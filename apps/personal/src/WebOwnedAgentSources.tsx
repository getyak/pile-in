import { Pin, PinOff } from "lucide-react";
import { useConversationPreferences } from "./conversation-preferences";
import { SyncedAgentAvatar } from "./SyncedAgentAvatar";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { activeLocale, dateTimeFormat, t, type MessageId } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { useFriendsAccount } from "./FriendsAccount";
import { readOwnedAgentSources, removeOwnedAgentSource, webSessionChanged, type OwnedAgentSource } from "./web-agent-api";

/** When a source published its Agents, in the active language. */
const sourceDate = () => dateTimeFormat(activeLocale(), { dateStyle: "medium", timeStyle: "short" });
const statusIds: Record<string, MessageId> = {
  ready: "webworkspace.source.status.ready",
  unavailable: "webworkspace.source.status.unavailable",
  not_installed: "webworkspace.source.status.notInstalled",
  login_required: "webworkspace.source.status.loginRequired",
  configuration_required: "webworkspace.source.status.configurationRequired",
  disconnected: "webworkspace.source.status.disconnected",
  unsupported: "webworkspace.source.status.unsupported",
};

export function WebOwnedAgentSources({ actorCode, onSessionChanged, onOpenChat, desktop = false, localSourceId, children }: {
  children?: ReactNode;
  actorCode: string;
  onSessionChanged: () => void;
  onOpenChat: (sourceId: string, agentId: string, sourceName: string) => void;
  desktop?: boolean;
  localSourceId?: string;
}) {
  useI18n();
  const { state, getSnapshot, ownedWorkspaceHistory } = useFriendsAccount();
  const organization = useConversationPreferences(actorCode);
  const slot = (key: string) => {
    const pin = organization.directory.get(key);
    return pin?.pinned ? pin.order : Number.MAX_SAFE_INTEGER;
  };
  const [sources, setSources] = useState<OwnedAgentSource[]>();
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const [selected, setSelected] = useState<string>();
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState(false);
  const catalogRead = useRef<AbortController | null>(null);
  const removal = useRef<AbortController | null>(null);
  const loading = !sources && !failed;
  const visible = desktop ? sources?.filter(source => source.id !== localSourceId) : sources;

  useEffect(() => {
    const controller = new AbortController();
    catalogRead.current = controller;
    let timer: number | undefined;
    let inFlight = false;
    const current = () => {
      const { state } = getSnapshot();
      return !controller.signal.aborted && state?.auth?.signedIn === true && state.profile?.code === actorCode;
    };
    const read = async (initial = false) => {
      if (inFlight || !current() || (!initial && document.hidden)) return;
      window.clearTimeout(timer);
      inFlight = true;
      try {
        const result = await readOwnedAgentSources(actorCode, controller.signal);
        if (!current()) return;
        setSources(result);
        setFailed(false);
      } catch (error) {
        if (!current()) return;
        if (webSessionChanged(error)) {
          setSources(undefined);
          onSessionChanged();
        } else setFailed(true);
      } finally {
        inFlight = false;
        if (current()) timer = window.setTimeout(wake, 12000);
      }
    };
    const wake = () => { void read(); };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    window.addEventListener("focus", wake);
    void read(true);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
      window.removeEventListener("focus", wake);
    };
  }, [actorCode, getSnapshot, onSessionChanged, revision]);

  useEffect(() => () => removal.current?.abort(), [actorCode]);

  function refresh() {
    setFailed(false);
    setSources(undefined);
    setRevision(value => value + 1);
  }

  async function retire(sourceId: string) {
    if (removal.current) return;
    const controller = new AbortController();
    removal.current = controller;
    setRemoving(true);
    setRemoveError(false);
    const current = () => {
      const snapshot = getSnapshot();
      return !controller.signal.aborted && snapshot.state?.auth?.signedIn === true &&
        snapshot.state.profile?.code === actorCode && snapshot.ownedWorkspaceHistory === ownedWorkspaceHistory;
    };
    try {
      await removeOwnedAgentSource(actorCode, sourceId, controller.signal);
      if (!current()) return;
      for (const [key, entry] of ownedWorkspaceHistory) {
        if (entry.sourceId === sourceId) ownedWorkspaceHistory.delete(key);
      }
      catalogRead.current?.abort();
      setSources(previous => previous?.filter(source => source.id !== sourceId));
      setSelected(undefined);
      setRevision(value => value + 1);
    } catch (error) {
      if (!current()) return;
      if (webSessionChanged(error)) onSessionChanged();
      else setRemoveError(true);
    } finally {
      removal.current = null;
      if (current()) setRemoving(false);
    }
  }

  const title = t(desktop ? "profile.home.workspaceName" : "runner.mac.devices");
  return <section className="web-agent-catalog" aria-label={title} data-testid="web-owned-agent-sources">
    <header><h2>{title}</h2><button type="button" className="web-button" disabled={loading}
      data-testid="web-owned-agent-sources-refresh" onClick={refresh}>{t("quicktools.action.refresh")}</button></header>
    {organization.error && <p role="alert">{organization.error}</p>}
    {loading && <p role="status">{t("webworkspace.source.loading")}</p>}
    {failed && <p className="web-action-error" role="alert">{t("webworkspace.source.error.read")}</p>}
    {desktop && visible?.length === 0 && <p>{t("webworkspace.source.empty.none")}</p>}
    {!!visible?.length && <ul className="web-owned-source-list">{visible.map(source => <li key={source.id}
      data-testid="web-owned-agent-source" data-source-id={source.id}>
      <div className="web-owned-source-heading">
        <h3>{source.name}</h3>
        {source.webChat && <small data-testid="web-device-status">{t(source.webChat.online ? "runner.mac.online" : "runner.mac.offline")}</small>}
        <small>{t("webworkspace.source.publishedAt")} <time dateTime={source.updatedAt}>{sourceDate().format(new Date(source.updatedAt))}</time></small>
        {!desktop && source.id !== "pile-in-account" && state?.mobileSourceRetirement && <button type="button" className="web-button" disabled={removing}
          data-testid="web-owned-source-remove" aria-label={t("webworkspace.source.revoke.aria", { name: source.name })} aria-expanded={selected === source.id}
          onClick={() => { setSelected(selected === source.id ? undefined : source.id); setRemoveError(false); }}>{t("webworkspace.source.revoke.action")}</button>}
      </div>
      {selected === source.id && <div className="web-owned-source-confirm" data-testid="web-owned-source-confirm">
        <p>{t("webworkspace.source.revoke.confirmText")}</p>
        {removeError && <p className="web-action-error" role="alert">{t("webworkspace.source.revoke.error")}</p>}
        <button type="button" className="web-button" disabled={removing} data-testid="web-owned-source-remove-cancel"
          onClick={() => setSelected(undefined)}>{t("common.cancel")}</button>
        <button type="button" className="web-button web-owned-source-revoke-confirm" disabled={removing} data-testid="web-owned-source-remove-confirm"
          onClick={() => void retire(source.id)}>{removing ? t("webworkspace.source.revoke.pending") : t("webworkspace.source.revoke.confirm")}</button>
      </div>}
      {source.agents.length === 0 ? <p>{t("webworkspace.source.empty.agents")}</p> : <ul className="web-owned-agent-list">
        {source.agents.filter(agent => agent.id !== "pile-in-dialog").sort((a, b) => slot(`directory/${source.id}/${a.id}`) - slot(`directory/${source.id}/${b.id}`)).map(agent => {
          const pin = organization.directory.get(`directory/${source.id}/${agent.id}`);
          return <li key={agent.id} data-testid="web-owned-agent" data-agent-id={agent.id} data-status={agent.status}>
          <span className="friends-portrait-label">
            <SyncedAgentAvatar name={agent.name} appearance={agent.appearance} actorCode={actorCode} sourceId={source.id} agentId={agent.id} size="small" />
            <span><strong>{agent.name}</strong>{agent.description && <small>{agent.description}</small>}</span>
          </span>
          {pin && <button type="button" className="web-icon-button" data-testid="web-owned-agent-pin"
            aria-label={t(pin.pinned ? "chatlist.pin.unpinRow" : "chatlist.pin.pinRow", { title: agent.name })} title={t(pin.pinned ? "chatlist.pin.unpinRow" : "chatlist.pin.pinRow", { title: agent.name })}
            aria-pressed={pin.pinned} disabled={organization.pending.has(pin.key)}
            onClick={() => void organization.update(pin.key, "pinned", !pin.pinned)}>
            {pin.pinned ? <PinOff size={16} /> : <Pin size={16} />}</button>}
          {source.webChat ? <button type="button" className="web-button" data-testid="web-owned-agent-open"
            onClick={() => onOpenChat(source.id, agent.id, source.name)}>{source.webChat.online ? t("webworkspace.source.action.openChat") : t("webworkspace.source.action.offline")}</button>
            : <small>{t(statusIds[agent.status] ?? "webworkspace.source.status.unknown")}</small>}
        </li>;
        })}
      </ul>}
    </li>)}</ul>}
    {children}
  </section>;
}
