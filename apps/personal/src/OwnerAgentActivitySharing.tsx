import { ChevronDown, ChevronRight, CircleCheck, Users } from "lucide-react";
import { useEffect, useRef, useState, type RefObject } from "react";
import { t, type MessageId } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { agentShareDate } from "./AgentShareStatus";
import { Avatar } from "./ContactAvatar";
import type { OwnerAgentActivity as Activity, OwnerAgentActivityGrant as Grant } from "./federated-agent-contract";
import type { MatrixCommand } from "./matrix-contract";

/** The state of a grant, kept as a message id so every language reads the same. */
const grantStatus: Record<Grant["status"], MessageId> = {
  active: "owneractivity.grant.active",
  exhausted: "owneractivity.grant.exhausted",
  expired: "sharing.links.expired",
  revoked: "sharing.status.revoked",
};
const canRevoke = (grant: Grant) => grant.status === "active" || (grant.status === "exhausted" && grant.activeCount > 0);

export function OwnerAgentActivitySharing({ activity, agent, friendName, busy, onCommand, onOpen, openerId, openerRef }: {
  activity: Activity;
  agent?: Activity["agents"][number];
  friendName: (roomId: string, mxid: string) => string;
  busy: boolean;
  onCommand: (command: MatrixCommand) => Promise<boolean>;
  onOpen: (conversationId: string, openerId: string) => void;
  openerId: string;
  openerRef: RefObject<HTMLButtonElement | null>;
}) {
  useI18n();
  const [revocation, setRevocation] = useState<{ roomId: string; restoreFocus: boolean }>();
  const historySummary = useRef<HTMLElement>(null);
  useEffect(() => {
    if (revocation?.restoreFocus) historySummary.current?.focus();
  }, [revocation]);

  async function revoke(button: HTMLButtonElement, roomId: string, grant: Grant) {
    const hadFocus = document.activeElement === button;
    setRevocation(undefined);
    const succeeded = await onCommand({ action: "agent-revoke", roomId, grantId: grant.id, version: grant.version });
    if (succeeded) {
      const restoreFocus = hadFocus && (document.activeElement === document.body || document.activeElement === button);
      setRevocation({ roomId, restoreFocus });
    }
  }

  if (!agent || !activity.friends.length) return <div className="owner-activity-empty" data-testid="owner-agent-activity-empty">
    <Users size={23} aria-hidden="true" />
    <h3>{agent ? t("owneractivity.empty.noVerifiedFriends") : t("owneractivity.empty.noAgentToManage")}</h3>
    <p>{agent ? t("owneractivity.empty.verifiedHint") : t("owneractivity.empty.addAgentHint")}</p>
  </div>;

  const conversationIds = new Set(activity.conversations.map(row => row.id));
  const friends = activity.friends.map(friend => ({
    friend,
    shared: friend.sharedAgentIds.includes(agent.id),
    grants: friend.grants.filter(grant => grant.agentId === agent.id),
  }));
  // Place current authorizations first, then shared contacts, then other verified friends.
  const priority = (item: typeof friends[number]) => item.grants.some(canRevoke) ? 2 : Number(item.shared);
  friends.sort((a, b) => priority(b) - priority(a));

  return <div>
    <p className="owner-activity-mutation-status" role="status" data-testid="owner-agent-activity-mutation-status">
      {revocation && t("owneractivity.status.revoked")}
    </p>
    <ul className="owner-activity-friends" aria-label={t("owneractivity.aria.friendPermissions")}>
      {friends.map(({ friend, shared, grants }) => {
        const name = friendName(friend.roomId, friend.peerMxid);
        const available = shared && friend.availableAgentIds.includes(agent.id);
        const current = grants.filter(canRevoke);
        const past = grants.filter(grant => !canRevoke(grant));

        const renderGrant = (grant: Grant) => {
          const openId = `grant-${grant.id}`;
          return <li key={grant.id} className="owner-activity-grant" data-testid="owner-agent-activity-grant">
            <div className="owner-activity-grant-info">
              <div className="owner-activity-grant-status">
                <strong>{t(grantStatus[grant.status])}</strong>
                {grant.status === "active" && <strong>{t("matrixagents.grant.usesLeft", { count: grant.usesRemaining })}</strong>}
                {grant.activeCount > 0 && <span className="owner-activity-state">{t("owneractivity.grant.activeCount", { count: grant.activeCount })}</span>}
              </div>
              <div className="owner-activity-facts">
                {grant.lastUsedAt ? <span>{t("owneractivity.label.lastUsed")} <time dateTime={grant.lastUsedAt}>{agentShareDate(Date.parse(grant.lastUsedAt))}</time></span> : <span>{t("owneractivity.label.neverUsed")}</span>}
                {grant.expiresAt && <span>{t("owneractivity.label.expires")} <time dateTime={grant.expiresAt}>{agentShareDate(Date.parse(grant.expiresAt))}</time></span>}
              </div>
            </div>
            <div className="owner-activity-actions">
              {conversationIds.has(grant.conversationId) && <button type="button" className="owner-activity-link"
                ref={openerId === openId ? openerRef : undefined} onClick={() => onOpen(grant.conversationId, openId)}>{t("matrixagentcard.action.viewChat")}<ChevronRight size={14} aria-hidden="true" /></button>}
              {canRevoke(grant) && <button type="button" className="owner-activity-link danger" disabled={busy}
                data-testid="owner-agent-activity-revoke" onClick={event => void revoke(event.currentTarget, friend.roomId, grant)}>{t("owneractivity.action.revokeGrant")}</button>}
            </div>
          </li>;
        };

        return <li key={friend.roomId} className="owner-activity-friend" data-testid="owner-agent-activity-friend">
          <div className="owner-activity-friend-heading">
            <Avatar contact={{ id: friend.peerMxid, name, kind: "human", color: "blue" }} />
            <div className="owner-activity-person">
              <h3>{name}</h3>
              <span className={available ? "owner-activity-state available" : "owner-activity-state"}>
                {available && <CircleCheck size={13} aria-hidden="true" />}
                {!shared ? t("owneractivity.share.notShared") : available ? t("owneractivity.share.sharedCanAsk") : t("owneractivity.share.sharedUnavailable")}
              </span>
            </div>
            {(shared || agent.shareable) && <button type="button" className="owner-activity-button" disabled={busy}
              data-testid="owner-agent-activity-share" onClick={() => void onCommand({
                action: "agent-share-one", roomId: friend.roomId, expectedVersion: friend.directoryRevision, agentId: agent.id, enabled: !shared,
              })}>{shared ? t("owneractivity.action.stopSharing") : t("owneractivity.action.shareAgent")}</button>}
          </div>
          {(current.length > 0 || past.length > 0) && <div className="owner-activity-grants">
            {current.length > 0 && <ul aria-label={t("owneractivity.aria.manageableGrants")}>{current.map(renderGrant)}</ul>}
            {past.length > 0 && <details open={past.some(grant => `grant-${grant.id}` === openerId) || undefined}>
              <summary ref={revocation?.roomId === friend.roomId ? historySummary : undefined} data-testid="owner-agent-activity-grant-history"><ChevronDown size={15} aria-hidden="true" />{t("owneractivity.grant.past")} <span>{t("owneractivity.grant.pastCount", { count: past.length })}</span></summary>
              <ul aria-label={t("owneractivity.grant.past")}>{past.map(renderGrant)}</ul>
            </details>}
          </div>}
        </li>;
      })}
    </ul>
  </div>;
}
