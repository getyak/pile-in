import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Folder, Monitor } from "lucide-react";
import { useFriendsAccount } from "./FriendsAccount";
import { Modal } from "./ConversationPanels";
import { WebOwnedWorkspaceChat } from "./WebOwnedWorkspaceChat";
import { readOwnedAgentSources, readOwnedDirectories, type OwnedAgentSource } from "./web-agent-api";

export function OtherWorkspaceDirectories({ revision }: { revision: number }) {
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
  if (failed) return <small>暂时无法读取其他电脑，请刷新。</small>;
  if (!sources.length) return null;
  return <>
    <strong>我的其他工作区</strong>
    {sources.map(source => <SourceDirectories key={JSON.stringify([owner, state?.origin, source.id])} source={source} owner={owner} />)}
  </>;
}

function SourceDirectories({ source, owner }: { source: OwnedAgentSource; owner: string }) {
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
      {source.webChat?.online ? <ChevronDown size={15} /> : <small>离线</small>}</button>
    {open && <div className="im-dir-detail">
      {failed ? <small>读取失败，请检查来源电脑和服务版本后重试。</small> :
        !catalog ? <small>正在读取…</small> :
        !catalog.directories.length ? <small>在来源电脑的「工作目录」中允许其他设备使用即可。</small> :
        !catalog.agents.length ? <small>这个工作区暂无可用的本机 Agent。</small> : <>
          {catalog.agents.length > 1 ? <select data-testid={id+"-agent"} aria-label="执行任务的 Agent" value={agent}
            onChange={event => setAgent(event.target.value)}>
            <option value="">选择这台电脑上的 Agent</option>
            {catalog.agents.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select> : <small>使用 {catalog.agents[0]?.name} 打开对话</small>}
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
