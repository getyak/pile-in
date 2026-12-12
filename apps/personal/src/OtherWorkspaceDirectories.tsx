import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { t } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { ChevronDown, Folder, Monitor } from "lucide-react";
import { useFriendsAccount } from "./FriendsAccount";
import { Modal } from "./ConversationPanels";
import { WebOwnedWorkspaceChat } from "./WebOwnedWorkspaceChat";
import { readOwnedAgentSources, readOwnedDirectories, type OwnedAgentSource } from "./web-agent-api";

export function OtherWorkspaceDirectories({ revision }: { revision: number }) {
  useI18n();
  const { state, ownedWorkspaceHistory } = useFriendsAccount();
  const owner = state?.auth?.signedIn ? state.profile?.code : undefined;
  const local = state?.localOwnedWorkspaceId;
  const [sources, setSources] = useState<OwnedAgentSource[]>([]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setSources([]);
    setFailed(false);
    if (!owner) return;
    const controller = new AbortController();
    void readOwnedAgentSources(owner, controller.signal).then(items => {
      if (!controller.signal.aborted) setSources(items.filter(source => source.id !== local && source.webChat && source.agents.length));
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [owner, local, ownedWorkspaceHistory, revision]);
  if (!owner) return null;
  if (failed) return <small>{t("workdirs.others.unavailable")}</small>;
  if (!sources.length) return null;
  return <>
    <strong>{t("workdirs.others.heading")}</strong>
    {sources.map(source => <SourceDirectories key={JSON.stringify([owner, state?.origin, source.id])} source={source} owner={owner} />)}
  </>;
}

function SourceDirectories({ source, owner }: { source: OwnedAgentSource; owner: string }) {
  useI18n();
  const [open, setOpen] = useState(false);
  const [catalog, setCatalog] = useState<Awaited<ReturnType<typeof readOwnedDirectories>>>();
  const [failed, setFailed] = useState(false);
  const [agent, setAgent] = useState("");
  const [target, setTarget] = useState<{ tag: string; parent: Element }>();
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setCatalog(undefined);
    setFailed(false);
    void readOwnedDirectories(owner, source, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setCatalog(result);
      setAgent(result.agents.length === 1 ? result.agents[0]!.id : "");
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [open, owner, source]);
  const id = "im-dir-source-" + source.id;
  return <div className="im-dir-entry">
    <button type="button" className="im-dir-row" data-testid={id} aria-expanded={open} disabled={!source.webChat?.online}
      onClick={() => setOpen(!open)}><Monitor size={16} /><span>{source.name}</span>
      {source.webChat?.online ? <ChevronDown size={15} /> : <small>{t("contacts.presence.offline")}</small>}</button>
    {open && <div className="im-dir-detail">
      {failed ? <small>{t("workdirs.others.readFailed")}</small> :
        !catalog ? <small>{t("mcp.toolsReading")}</small> :
        !catalog.directories.length ? <small>{t("workdirs.others.shareHint")}</small> :
        !catalog.agents.length ? <small>{t("workdirs.others.noAgents")}</small> : <>
          {catalog.agents.length > 1 ? <select data-testid={id+"-agent"} aria-label={t("workdirs.others.agentLabel")} value={agent}
            onChange={event => setAgent(event.target.value)}>
            <option value="">{t("workdirs.others.agentPlaceholder")}</option>
            {catalog.agents.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select> : <small>{t("workdirs.others.openWith", { name: catalog.agents[0]?.name ?? "" })}</small>}
          {catalog.directories.map(item => <button type="button" data-testid={id+"-open"} key={item.tag}
            disabled={!agent} onClick={event => setTarget({ tag: item.tag, parent: event.currentTarget.closest(".im-app") ?? document.body })}><Folder size={16} />{item.name}</button>)}
        </>}
    </div>}
    {target && agent && createPortal(<Modal title={source.name} className="im-dialog im-owned-workspaces" onClose={() => setTarget(undefined)}>
      <div className="im-owned-workspace-chat">
        <WebOwnedWorkspaceChat actorCode={owner} sourceId={source.id} sourceName={source.name} agentId={agent}
          initialDirectory={target.tag} onClose={() => setTarget(undefined)} onSessionChanged={() => { setTarget(undefined); setOpen(false); }} />
      </div>
    </Modal>, target.parent)}
  </div>;
}
