import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Sparkles } from "lucide-react";
import { useI18n } from "./use-i18n";
import { readOwnedAgentSources, type OwnedAgentSource } from "./web-agent-api";
import "./desktop-owned-workspaces.css";

const WebOwnedWorkspaceChat = lazy(() => import("./WebOwnedWorkspaceChat").then(module => ({ default: module.WebOwnedWorkspaceChat })));

export function DeviceAgent({ actor, sources, draft, messageId }: { messageId?: string; actor: string; sources: string[]; draft: string }) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const [visible, setVisible] = useState(false);
  const [catalog, setCatalog] = useState<OwnedAgentSource[]>();
  const [selected, select] = useState<{ source: OwnedAgentSource; agent: string }>();
  const scope = JSON.stringify(sources);
  useEffect(() => {
    if (!visible) return;
    const controller = new AbortController();
    const allowed = new Set<string>(JSON.parse(scope));
    dialog.current?.showModal();
    void readOwnedAgentSources(actor, controller.signal).then(rows => {
      if (!controller.signal.aborted) setCatalog(rows.filter(row => allowed.has(row.id) && row.webChat));
    }).catch(() => { if (!controller.signal.aborted) setCatalog([]); });
    return () => controller.abort();
  }, [visible, actor, scope]);
  const close = () => { setVisible(false); select(undefined); setCatalog(undefined); };
  const title = t("devices.chats.agents");
  return <>
    <button type="button" className="im-icon" title={title} aria-label={title} data-testid={messageId ? `device-message-agents-${messageId}` : "device-agents"}
      onClick={() => setVisible(true)}><Sparkles size={18} /></button>
    {visible && createPortal(<dialog className="device-agent-sheet" ref={dialog} aria-label={title} onClose={close}>
      {selected ? <div className="im-owned-workspace-chat">
        <Suspense fallback={<p>{t("connections.services.opening")}</p>}>
          <WebOwnedWorkspaceChat actorCode={actor} sourceId={selected.source.id} sourceName={selected.source.name}
            agentId={selected.agent} deviceDraft={draft} onSessionChanged={close} onClose={close} />
        </Suspense>
      </div> : <>
        <strong>{title}</strong>
        {!catalog ? <p>{t("connections.services.opening")}</p> : !catalog.some(source => source.agents.length) ?
          <p>{t("devices.chats.unavailable")}</p> : catalog.flatMap(source => source.agents.map(agent =>
            <button type="button" key={source.id + "/" + agent.id} data-testid={`device-agent-${source.id}-${agent.id}`}
              onClick={() => select({ source, agent: agent.id })}>{agent.name} · {source.name}</button>))}
        <button type="button" onClick={close}>{t("common.cancel")}</button>
      </>}
    </dialog>, document.body)}
  </>;
}
