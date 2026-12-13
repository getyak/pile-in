import { useState, type ReactNode } from "react";
import { useI18n } from "./use-i18n";
import { Modal } from "./ConversationPanels";
import type { SyncedAgentAppearance } from "./ContactAvatar";
import { WebOwnedAgentSources } from "./WebOwnedAgentSources";
import { WebOwnedWorkspaceChat } from "./WebOwnedWorkspaceChat";
import "./web-workspace.css";
import "./desktop-owned-workspaces.css";

type OwnedWorkspaceAgent = { sourceId: string; sourceName: string; agentId: string };

export type OwnedWorkspaceTarget = OwnedWorkspaceAgent & { threadId: string; title: string };

export function DesktopOwnedConversation({ actorCode, chat, appearance, toolbar, onBack, onSessionChanged, onConversationReady }: {
  actorCode: string;
  chat: OwnedWorkspaceTarget;
  appearance?: SyncedAgentAppearance | null;
  toolbar: ReactNode;
  onBack: () => void;
  onSessionChanged: () => void;
  onConversationReady: (key: string) => void;
}) {
  return <div className="im-owned-workspace-chat im-owned-workspace-pane" data-testid="im-owned-workspace-chat">
    <WebOwnedWorkspaceChat actorCode={actorCode} sourceId={chat.sourceId} sourceName={chat.sourceName} agentId={chat.agentId}
      initialThreadId={chat.threadId} initialTitle={chat.title} appearance={appearance} desktopToolbar={toolbar} returnToInbox onClose={onBack}
      onSessionChanged={onSessionChanged} onConversationReady={onConversationReady} />
  </div>;
}

export function DesktopOwnedWorkspaces({ actorCode, localSourceId, onClose, onSessionChanged }: {
  actorCode: string;
  localSourceId?: string;
  onClose: () => void;
  onSessionChanged: () => void;
}) {
  const { t } = useI18n();
  const [chat, setChat] = useState<OwnedWorkspaceAgent>();

  return <Modal title={chat ? t("webworkspace.owned.title.conversation") : t("webworkspace.owned.title.agents")} className="im-dialog im-owned-workspaces" onClose={onClose}>
    {chat ? <div className="im-owned-workspace-chat" data-testid="im-owned-workspace-chat">
      <WebOwnedWorkspaceChat actorCode={actorCode} sourceId={chat.sourceId} sourceName={chat.sourceName} agentId={chat.agentId}
        onSessionChanged={onSessionChanged} onClose={() => setChat(undefined)} />
    </div> : <div className="im-owned-workspace-catalog" data-testid="im-owned-workspace-catalog">
      <WebOwnedAgentSources actorCode={actorCode} desktop localSourceId={localSourceId} onSessionChanged={onSessionChanged}
        onOpenChat={(sourceId, agentId, sourceName) => setChat({ sourceId, agentId, sourceName })} />
    </div>}
  </Modal>;
}
