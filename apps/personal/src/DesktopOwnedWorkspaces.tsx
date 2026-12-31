import { useState, type ReactNode } from "react";
import { useI18n } from "./use-i18n";
import { useFriendsAccount } from "./FriendsAccount";
import { friendAction, friendError } from "./friend-api";
import { Modal } from "./ConversationPanels";
import type { SyncedAgentAppearance } from "./ContactAvatar";
import { WebOwnedAgentSources } from "./WebOwnedAgentSources";
import { WebOwnedWorkspaceChat, type LocalChatControls } from "./WebOwnedWorkspaceChat";
import "./web-workspace.css";
import "./desktop-owned-workspaces.css";

type OwnedWorkspaceAgent = { sourceId: string; sourceName: string; agentId: string };

export type OwnedWorkspaceTarget = OwnedWorkspaceAgent & { threadId?: string; title: string };

export function DesktopOwnedConversation({ actorCode, chat, accountKind, avatarMembers, roster, appearance, indexedVersion, toolbar, localControls, onBack, onSessionChanged, onConversationReady }: {
  actorCode: string;
  chat: OwnedWorkspaceTarget;
  accountKind?: import("./web-agent-api").OwnedThreadIndexEntry["accountKind"];
  avatarMembers?: string[];
  roster?: import("./web-agent-api").OwnedThreadIndexEntry["groupMembers"];
  indexedVersion?: string;
  appearance?: SyncedAgentAppearance | null;
  toolbar: ReactNode;
  localControls?: LocalChatControls;
  onBack: () => void;
  onSessionChanged: () => void;
  onConversationReady: (key: string) => void;
}) {
  return <div className="im-owned-workspace-chat im-owned-workspace-pane" data-testid="im-owned-workspace-chat">
    <WebOwnedWorkspaceChat actorCode={actorCode} sourceId={chat.sourceId} sourceName={chat.sourceName} agentId={chat.agentId}
      accountKind={accountKind} avatarMembers={avatarMembers} roster={roster} initialThreadId={chat.threadId} indexedVersion={indexedVersion} initialTitle={chat.title} appearance={appearance} desktopToolbar={toolbar} localControls={localControls} returnToInbox onClose={onBack}
      onSessionChanged={onSessionChanged} onConversationReady={onConversationReady} />
  </div>;
}

function HistorySync({ actorCode, sourceId }: { actorCode: string; sourceId: string }) {
  const { t } = useI18n();
  const { state, refresh } = useFriendsAccount();
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState("");
  const origin = state?.origin;
  if (!origin || state.profile?.code !== actorCode || state.localOwnedWorkspaceId !== sourceId ||
      state.localHistorySync === undefined) return null;
  const central = state.accountIMProtocol === 1;
  const legacy = central && state.localHistorySync && !state.localAccountIM;
  async function change(enabled: boolean) {
    setSaving(true);
    setFailure("");
    try {
      await friendAction("local-history-sync", { sourceId, origin, expectedProfileCode: actorCode, enabled, ...(central && { accountIM: true }) });
      await refresh({ fresh: true });
    } catch (error) {
      setFailure(friendError(error));
    } finally {
      setSaving(false);
    }
  }
  return <div className="im-history-sync">
    {legacy && <>
      <label><input type="checkbox" role="switch" data-testid="im-legacy-history-sync" checked
        disabled={saving} onChange={() => void change(false)} />{t("webworkspace.owned.historySync")}</label>
      <small>{t("webworkspace.owned.historyScope", { origin })}</small>
    </>}
    <label><input type="checkbox" role="switch" data-testid="im-history-sync" checked={central ? state.localAccountIM === true : state.localHistorySync}
      disabled={saving} aria-describedby="history-sync-scope" onChange={event => void change(event.target.checked)} />
      {t(central ? "webworkspace.owned.accountSync" : "webworkspace.owned.historySync")}</label>
    <small id="history-sync-scope">{t(central ? "webworkspace.owned.accountScope" : "webworkspace.owned.historyScope", { origin })}</small>
    {failure && <p role="alert">{failure}</p>}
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
      {localSourceId && <HistorySync key={localSourceId} actorCode={actorCode} sourceId={localSourceId} />}
      <WebOwnedAgentSources actorCode={actorCode} desktop localSourceId={localSourceId} onSessionChanged={onSessionChanged}
        onOpenChat={(sourceId, agentId, sourceName) => setChat({ sourceId, agentId, sourceName })} />
    </div>}
  </Modal>;
}
