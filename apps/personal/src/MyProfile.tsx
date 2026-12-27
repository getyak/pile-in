import { ChevronRight, Plus, Share2, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { t } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { Avatar } from "./ContactAvatar";
import { agentDirectoryGroup, compareDirectoryContacts, contactDisplayName } from "./contact-directory.mjs";
import { Modal } from "./ConversationPanels";
import { Friends } from "./Friends";
import { ShareField } from "./FriendShare";
import { availabilityLabel } from "./MessengerDialogs";
import type { MatrixAction } from "./MatrixConversations";
import type { Contact } from "./types";
import "./setting-switch.css";
import "./my-profile.css";

export function MyProfile({ owner, agents, pending, matrix, matrixPending, startSignIn, onClose, onOpenAgent, onAddAgent, onAddFriend, onAccountSettings, onAgentSharing, onApprovals }: {
  owner: Contact;
  agents: Contact[];
  pending: number;
  matrix?: { account: string; ready: boolean; identityReady?: boolean; agents?: { id: string; name: string }[]; act: MatrixAction };
  matrixPending?: boolean;
  startSignIn?: boolean;
  onAddFriend: () => void;
  onAccountSettings: () => void;
  onAgentSharing?: () => void;
  onClose: () => void;
  onOpenAgent: (id: string) => void;
  onAddAgent: () => void;
  onApprovals: () => void;
}) {
  useI18n();
  const [notice, setNotice] = useState("");
  const [matrixSaving, setMatrixSaving] = useState(false);
  const [showAgentRoom, setShowAgentRoom] = useState(false);
  const matrixProfile = Boolean(matrix && !showAgentRoom);
  const orderedAgents = [...agents].sort(compareDirectoryContacts);
  const toggleMatrix = async (agentId: string, visible: boolean) => {
    if (!matrix || matrixSaving) return;
    setMatrixSaving(true);
    setNotice("");
    try { await matrix.act({ action: "profile-agent-set", expectedAccount: matrix.account, agentId, visible }); }
    catch (failure) { setNotice(failure instanceof Error ? failure.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : t("profile.agents.updateFailed")); }
    finally { setMatrixSaving(false); }
  };
  const renderAgentList = ({ publishedAgents, otherAgents, busy, onToggle, onHide }: {
    publishedAgents?: { id: string; name: string }[];
    otherAgents?: { id: string; name: string }[];
    busy: boolean;
    onToggle(id: string, visible: boolean): void;
    onHide(id: string): void;
  }) => (
        <section className="im-my-agents" aria-labelledby="im-my-agent-heading">
          <div className="im-my-section-heading">
            <h3 id="im-my-agent-heading">{t("profile.agents.heading")}</h3>
            <button className="im-text-button" type="button" data-testid="im-me-add-agent" onClick={onAddAgent}><Plus size={16} />{t("profile.agents.add")}</button>
          </div>
          {matrix && <div className="im-my-agent-source">
            <span>{t(matrixProfile ? "profile.agents.sourceMatrix" : "contacts.group.pileInFriend")}</span>
            <button type="button" className="im-text-button" data-testid="im-me-switch-profile-source" onClick={() => setShowAgentRoom(current => !current)}>
              {t(matrixProfile ? "profile.agents.switchToPileIn" : "profile.agents.switchToMatrix")}
            </button>
          </div>}
          {agents.length || otherAgents?.length ? <>
            <p className="im-my-visibility-label">{t(matrixProfile ? "profile.agents.visibilityMatrix" :
              publishedAgents ? "profile.agents.visibilityPublished" : "profile.agents.visibilitySignedOut")}</p>
            {orderedAgents.map(agent => {
              const published = publishedAgents?.find(item => item.id === agent.id);
              const canShow = !matrixProfile || (agent.added !== false && agent.federatedVisibility !== "private" && !agent.externalGuest && !agent.groupLegacy);
              const name = contactDisplayName(agent);
              const status = agent.availability === "ready" || agent.configurationError
                ? ({ ready: t("contacts.directory.ready"), offline: t("contacts.directory.offline"), setup: t("contacts.directory.setup") })[agentDirectoryGroup(agent)]
                : availabilityLabel(agent.availability);
              return <div className="im-my-agent-row" key={agent.id}>
                <button className="im-my-row" type="button" data-testid={`im-me-agent-${agent.id}`} onClick={() => onOpenAgent(agent.id)}>
                  <Avatar size="small" contact={agent} />
                  <span><strong>{name}</strong><small title={agent.configurationError}>{matrixProfile && !canShow ? t(agent.federatedVisibility === "private" ? "profile.agents.private" : "profile.agents.addToShow") : status}</small>
                  {published && published.name !== agent.name && <small>{t("profile.agents.cardName", { name: published.name })}</small>}</span>
                </button>
                {canShow && publishedAgents && <span className="im-my-visibility-state">
                  {t(published ? "profile.agents.shown" : "profile.agents.notShown")}
                </span>}
                <button className="im-setting-switch" type="button" role="switch" aria-checked={Boolean(published)}
                  aria-label={t(matrixProfile ? "profile.agents.showToMatrix" : "profile.agents.showTo", { name })} disabled={!publishedAgents || busy || !canShow}
                  data-testid={`im-me-agent-visibility-${agent.id}`} onClick={() => onToggle(agent.id, !published)} />
              </div>;
            })}
            {!!otherAgents?.length && <div className="im-my-other-agents">
              <h4>{t(matrixProfile ? "profile.agents.missingLocal" : "profile.agents.missingPublished")}</h4>
              {[...otherAgents].sort((a, b) => a.name.localeCompare(b.name, "zh-CN") || a.id.localeCompare(b.id)).map(agent => <div className="im-my-agent-row" key={agent.id}>
                <div className="im-my-row"><strong>{agent.name}</strong></div>
                <button className="im-setting-switch" type="button" role="switch" aria-checked="true"
                  aria-label={t(matrixProfile ? "profile.agents.stopShowingMatrix" : "profile.agents.stopShowing", { name: agent.name })} disabled={busy}
                  data-testid={`im-me-agent-visibility-other-${agent.id}`} onClick={() => onHide(agent.id)} />
              </div>)}
            </div>}
          </> : <p className="im-field-hint">{t("profile.agents.empty")}</p>}
        </section>
  );
  return <Modal title={t("nav.me")} className="im-dialog im-my-dialog" onClose={onClose}>
    <div className="im-my-content" data-testid="im-me">
      <Friends accountOnly shareProfile
        profileHome={{ owner, startSignIn, hasMatrix: Boolean(matrix), onAddFriend }}
        renderAgentList={props => matrixProfile && matrix
          ? renderAgentList({ publishedAgents: matrix.agents, otherAgents: matrix.agents?.filter(card => !agents.some(agent => agent.id === card.id)),
            busy: !matrix.ready || matrixSaving, onToggle: (id, visible) => void toggleMatrix(id, visible), onHide: id => void toggleMatrix(id, false) })
          : renderAgentList(props)} />
      {(matrix || matrixPending) && <section className="im-my-crypto" data-testid="im-me-matrix-account">
        <div className="im-my-account-heading">
          <div><strong>{t("profile.crypto.title")}</strong><small role="status">{matrix?.ready ? matrix.identityReady === false ? t("profile.crypto.identityPending") : t("contacts.availability.ready") : matrix ? t("profile.crypto.reconnecting") : t("profile.crypto.reading")}</small></div>
          <button type="button" className="im-text-button" onClick={onAccountSettings} data-testid="im-me-matrix-settings">{t("profile.crypto.accountSettings")}<ChevronRight size={15} /></button>
        </div>
        {matrix && <ShareField label={t("approvals.relationship.matrixAccount")} value={matrix.account} testId="im-me-matrix-id" onCopied={setNotice} copyOnClick />}
        {onAgentSharing && <button className="im-my-row" type="button" onClick={onAgentSharing} data-testid="im-me-agent-sharing">
          <Share2 size={19} aria-hidden="true" /><span><strong>{t("profile.sharing.title")}</strong></span><ChevronRight size={16} aria-hidden="true" />
        </button>}
        {notice && <small role="status">{notice}</small>}
      </section>}
      <button className="im-my-row im-my-approvals" type="button" onClick={onApprovals} data-testid="im-me-approvals">
        <ShieldCheck size={19} aria-hidden="true" /><span><strong>{t("runs.details.decisions")}</strong>{pending > 0 && <small>{t("profile.approvals.pending", { count: pending })}</small>}</span><ChevronRight size={16} aria-hidden="true" />
      </button>
    </div>
  </Modal>;
}
