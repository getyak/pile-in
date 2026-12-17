import { useState } from "react";
import { t } from "@agentstudio/i18n";
import { api } from "./api";
import { OwnerPermissionReview } from "./ArtifactOwnerReview";
import { ProposalCard, proposalLabel } from "./CreationCard";
import { MatrixApprovalCard, MatrixApprovalHistory, MatrixArtifactCard, MatrixWorkspaceEditCard } from "./MatrixAgents";
import { MatrixInvitationCard, matrixRoomName, type MatrixAction } from "./MatrixConversations";
import type { FriendsState } from "./Friends";
import { useFriendsAccount } from "./FriendsAccount";
import { readFriendDecision, type FriendDecision, type FriendDecisionReply } from "./friend-api";
import { applyFriendDecision } from "./friends-account-state";
import { useI18n } from "./use-i18n";
import type { FederatedApproval } from "./federated-agent-contract";
import { isMatrixInvitation, isMatrixOutgoingRequest, type MatrixCommand, type MatrixRoomSummary, type MatrixSnapshot } from "./matrix-contract";
import type { CapabilityRequest, Contact, CreationProposal } from "./types";

type Category = "people" | "groups" | "agents";
type State = "incoming" | "outgoing" | "history";
export type CollaborationApprovals = {
  threadId: string; title: string;
  proposals: (CreationProposal & { createdAt?: string; decidedAt?: string; contentRestricted?: boolean })[];
  permissionRequests: (Pick<CapabilityRequest, "id" | "requestedBy"> & { state?: string; createdAt?: string; decidedAt?: string; revokedAt?: string })[];
};
type Origin =
  | { source: "friends"; action?:
      { action: "respond"; code: string; version: number } | { action: "group-answer"; groupId: string } }
  | { source: "invitation"; room: MatrixRoomSummary }
  | { source: "federated"; request: FederatedApproval }
  | { source: "proposal"; threadId: string; proposal: CollaborationApprovals["proposals"][number] }
  | { source: "permission"; threadId: string; requestId: string };
export type RelationshipApproval = {
  id: string; account: string; category: Category; label?: string; state: State; title: string;
  description: string; status: string; agentId?: string; actor?: string; requestText?: string; matrixId?: string;
  occurredAt?: string | number; timeLabel?: string; officialGroup?: boolean;
} & Origin;

const categories = () => ({ people: t("approvals.relationship.category.people"), groups: t("approvals.relationship.category.groups"), agents: t("approvals.relationship.category.agents") });

export function relationshipApprovals(friends?: FriendsState, matrix?: MatrixSnapshot, agentApprovals: readonly FederatedApproval[] = [],
  collaboration: readonly CollaborationApprovals[] = [], contacts: readonly Contact[] = []): RelationshipApproval[] {
  const result: RelationshipApproval[] = [];
  for (const group of collaboration) {
    for (const proposal of group.proposals) {
      const history = proposal.state === "approved" || proposal.state === "rejected";
      result.push({ id: `proposal:${proposal.id}`, account: "local", source: "proposal", category: "groups", label: proposalLabel(proposal),
        state: history ? "history" : "incoming", status: proposal.state === "approved" ? t("approvals.status.approved") : proposal.state === "rejected" ? t("approvals.status.rejected") : t("approvals.status.pending"),
        title: proposal.title, requestText: proposal.goal, description: group.title, threadId: group.threadId, proposal,
        occurredAt: proposal.decidedAt ?? proposal.createdAt, timeLabel: proposal.decidedAt ? t("approvals.time.decided") : t("approvals.time.requested") });
    }
    for (const request of group.permissionRequests) {
      const sender = contacts.find(contact => contact.id === request.requestedBy)?.name ?? "Agent";
      // Decided by the request state, never by comparing the label a language renders.
      const decided = request.state === "approved" || request.state === "rejected" || request.state === "revoked";
      const status = request.state === "approved" ? t("approvals.status.approved") : request.state === "rejected" ? t("approvals.status.rejected") : request.state === "revoked" ? t("approvals.status.revoked") : t("approvals.status.pending");
      result.push({ id: `permission:${request.id}`, account: "local", source: "permission", category: "groups", label: t("approvals.relationship.extraPermission"),
        state: decided ? "history" : "incoming", status, title: t("approvals.relationship.extraPermissionTitle"), actor: sender,
        description: group.title, threadId: group.threadId, requestId: request.id, agentId: request.requestedBy,
        occurredAt: request.revokedAt ?? request.decidedAt ?? request.createdAt,
        timeLabel: request.revokedAt ? t("approvals.time.revoked") : request.decidedAt ? t("approvals.time.decided") : t("approvals.time.requested") });
    }
  }
  const profile = friends?.profile;
  if (profile && (!friends.auth?.required || friends.auth.signedIn)) {
    for (const relationship of friends.relationships) {
      if (relationship.state === "removed") continue;
      const { person, direction, version } = relationship;
      const state = relationship.state === "pending" ? direction : "history";
      const status = { pending: direction === "incoming" ? t("approvals.status.pending") : t("approvals.status.waitingOther"),
        accepted: t("approvals.status.friends"), declined: t("approvals.status.declined"), withdrawn: t("approvals.status.withdrawn") }[relationship.state];
      result.push({ id: `friend:${profile.code}:${person.code}`, account: profile.code, source: "friends", category: "people", state, status,
        title: direction === "incoming" ? t("approvals.relationship.friendIncomingTitle") : t("approvals.relationship.friendOutgoingTitle"),
        actor: person.name, description: `${person.code}${relationship.source === "invite" ? ` · ${t("approvals.relationship.viaInvite")}` : ""}`,
        occurredAt: relationship.updatedAt, timeLabel: state === "history" ? t("approvals.time.updated") : t("approvals.time.requested"),
        ...(state !== "history" && { action: { action: "respond", code: person.code, version } }) });
    }
    for (const room of friends.rooms ?? []) {
      if (room.membership !== "invited") continue;
      const inviter = friends.relationships.find(item => item.person.code === room.owner)?.person.name ?? room.owner;
      result.push({ id: `friend-group:${profile.code}:${room.id}`, account: profile.code, source: "friends", category: "groups",
        state: "incoming", status: t("approvals.status.pending"), title: t("approvals.relationship.joinGroupTitle", { title: room.title }),
        actor: inviter, description: t("approvals.relationship.friendGroupDescription"), action: { action: "group-answer", groupId: room.id } });
    }
  }
  const account = matrix?.account?.mxid;
  if (!matrix || !account) return result;
  for (const room of matrix.rooms) {
    const incoming = isMatrixInvitation(room);
    if (!incoming && !isMatrixOutgoingRequest(room)) continue;
    const category = room.kind === "contact" ? "people" : "groups";
    const official = room.id === friends?.communityRoomId || room.id === matrix.officialWelcomeRoom?.roomId;
    const roomTitle = official && room.kind === "group" ? t("timeline.officialGroupName") : room.title;
    result.push({ id: `matrix-invitation:${account}:${room.id}`, account, source: "invitation", room, category, officialGroup: official,
      state: incoming ? "incoming" : "outgoing", status: incoming ? t("approvals.status.pending") : t("approvals.status.waitingOther"),
      title: category === "people" ? incoming ? t("approvals.relationship.matrixContactIncoming", { title: roomTitle }) : t("approvals.relationship.matrixContactOutgoing", { title: roomTitle }) : t("approvals.relationship.joinGroupTitle", { title: roomTitle }),
      actor: category === "people" ? matrixRoomName(room) : room.inviterMxid,
      description: category === "people" ? t("approvals.relationship.matrixDirect") : t("approvals.relationship.matrixGroup"), requestText: room.invitationNote,
      matrixId: room.inviterMxid || room.peerMxid });
  }
  const rooms = new Map(matrix.rooms.map(room => [room.id, room]));
  for (const request of agentApprovals) {
    const id = request.kind === "call" ? request.request.id : request.kind === "outgoing-call" ? request.call.id : request.kind === "identity" ? request.proposal.id : request.draft.id;
    const conversation = request.groupRoomId ? rooms.get(request.groupRoomId)?.title ?? t("approvals.relationship.matrixGroup") : t("approvals.relationship.matrixDirect");
    const channel = rooms.get(request.channelRoomId);
    const actor = channel?.peerMxid === request.requesterMxid ? matrixRoomName(channel) : request.requesterMxid;
    const title = request.kind === "outgoing-call" ? t("approvals.relationship.agentCallTitle", { agent: request.call.agentName }) : request.kind === "call" ? t("approvals.relationship.agentCallTitle", { agent: request.agentName }) : request.kind === "identity" ? t("approvals.relationship.agentIdentityTitle", { agent: request.agentName })
      : request.kind === "workspace" ? t("approvals.relationship.agentWorkspaceTitle", { agent: request.draft.agentName }) : t("approvals.relationship.agentArtifactTitle", { title: request.draft.title });
    const agentId = request.kind === "call" ? request.request.agentId : request.kind === "identity" ? request.proposal.agentId
      : request.kind === "workspace" ? request.draft.agentId : request.kind === "artifact" ? request.agentId : undefined;
    const outgoing = request.kind === "outgoing-call";
    const decision = request.kind === "call" ? request.decision : undefined;
    const state = decision ? "history" : outgoing ? "outgoing" : "incoming";
    const status = decision ? (decision.action === "allow" ? t("approvals.status.approved") : t("approvals.status.rejected")) : outgoing ? t("approvals.status.waitingOtherHandle") : t("approvals.status.pending");
    const occurredAt = request.kind === "call" ? decision?.decidedAt ?? request.request.receivedAt : outgoing ? request.call.sentAt ?? undefined : undefined;
    const requestText = request.kind === "call" ? request.request.purpose : outgoing ? request.call.purpose : undefined;
    result.push({ id: `matrix-agent:${account}:${request.kind}:${id}`, account, source: "federated", request,
      category: "agents", state, status, title, actor, description: conversation, requestText, occurredAt, matrixId: request.requesterMxid,
      timeLabel: decision ? t("approvals.time.decided") : outgoing ? t("approvals.time.sent") : t("approvals.time.requested"), agentId });
  }
  return result;
}

export function RelationshipApprovalDetail({ entry, contacts, matrix, refresh, openMatrixRoom, onResolved }: {
  entry: RelationshipApproval; contacts: Contact[]; matrix: MatrixAction; refresh(): Promise<unknown>; openMatrixRoom(id: string): void; onResolved(message: string): void;
}) {
  useI18n();
  const [pending, setPending] = useState(false);
  const [permissionOpen, setPermissionOpen] = useState(false);
  const [error, setError] = useState("");
  const act = (command: MatrixCommand) => matrix({ ...command, expectedAccount: entry.account });
  const { getSnapshot, setState, refresh: refreshFriends } = useFriendsAccount();
  async function perform(work: () => Promise<string | undefined>, reconcile: () => unknown = refresh) {
    setPending(true);
    setError("");
    try {
      const message = await work();
      if (message) onResolved(message);
    }
    catch (failure) {
      setError(failure instanceof Error ? failure.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : t("approvals.relationship.retryLater"));
    } finally {
      try { await reconcile(); }
      finally { setPending(false); }
    }
  }
  const post = (decision: Exclude<FriendDecision, "remove"> | "join") => {
    if (entry.source !== "friends" || !entry.action) return;
    const action = entry.action;
    if (action.action === "respond" && decision !== "join") {
      const before = getSnapshot();
      void perform(async () => {
        const reply = await api<FriendDecisionReply>("/friends", { ...action, decision, expectedProfileCode: entry.account });
        const { state: current, browserAuthEpoch } = getSnapshot();
        if (!current || current.profile?.code !== entry.account || current.origin !== before.state?.origin ||
            browserAuthEpoch !== before.browserAuthEpoch || (current.auth?.required && !current.auth.signedIn)) return;
        const receipt = readFriendDecision(reply, action.code, action.version, decision);
        setState(state => applyFriendDecision(state, entry.account, receipt));
        return decision === "accept" ? t("approvals.relationship.addedFriend") : decision === "withdraw" ? t("approvals.relationship.withdrewRequest") : t("approvals.relationship.declinedRequest");
      }, () => { void refreshFriends({ fresh: true }); });
    } else {
      void perform(async () => {
        await api("/friends", { ...action, decision, expectedProfileCode: entry.account });
        return decision === "join" ? t("approvals.relationship.joinedGroup") : t("approvals.relationship.declinedRequest");
      });
    }
  };
  const respond = (command: MatrixCommand) => void perform(async () => {
    const snapshot = await act(command);
    if (command.action === "accept") {
      const room = snapshot.rooms.find(room => room.id === command.roomId);
      if (room?.membership === "join" && (room.kind !== "contact" || room.accepted)) {
        openMatrixRoom(room.primaryContactRoomId ?? room.id);
        return room.kind === "contact" ? t("approvals.relationship.addedFriend") : t("approvals.relationship.joinedConversation");
      }
      return t("approvals.relationship.confirmingInvitation");
    }
    if (command.action === "agent-workspace-edit-review" && snapshot.agents?.workspaceEdits?.some(draft => draft.id === command.draftId && draft.state === "conflict")) {
      return t("approvals.relationship.workspaceConflict");
    }
    if (command.action === "agent-identity-review" && snapshot.agents?.identityRequests.some(proposal => proposal.id === command.proposalId && proposal.state === "conflict")) {
      return t("approvals.relationship.identityConflict");
    }
    if (command.action === "agent-decide") return command.decision === "deny" ? t("approvals.relationship.declinedApplication") : t("approvals.relationship.approvedApplication");
    return command.action === "leave" ? t("approvals.relationship.withdrewApplication") : command.action === "reject" ? t("approvals.relationship.declinedInvitation") : t("approvals.relationship.decisionRecorded");
  });
  return <div className="im-approval-content im-relationship-approval" data-testid="im-approval-relationship-detail">
    <div className="im-approval-source">
      <div className="im-approval-sender"><div><span className="im-muted">{entry.label ?? categories()[entry.category]} · {entry.status}</span><h2>{entry.title}</h2>
        <p>{[entry.actor, entry.description].filter(Boolean).join(" · ")}</p>
        {entry.matrixId && entry.actor !== entry.matrixId &&
          <details className="im-approval-technical" data-testid="im-approval-matrix-id">
            <summary data-testid="im-approval-matrix-id-toggle">{t("approvals.relationship.matrixAccount")}</summary><code>{entry.matrixId}</code>
          </details>}
      </div></div>
    </div>
    <div className="friends-panel im-relationship-controls">
      {entry.source === "friends" && entry.action && <div className="friends-actions">
        {entry.state === "outgoing" ? <button type="button" className="friends-button" disabled={pending} data-testid="im-approval-withdraw"
          onClick={() => post("withdraw")}>{t("approvals.relationship.withdraw")}</button> : <>
          <button type="button" className="friends-button primary" disabled={pending} data-testid="im-approval-accept"
            onClick={() => post(entry.category === "groups" ? "join" : "accept")}>{entry.category === "groups" ? t("approvals.relationship.joinGroup") : t("approvals.relationship.accept")}</button>
          <button type="button" className="friends-text" disabled={pending} data-testid="im-approval-decline" onClick={() => post("decline")}>{t("approvals.relationship.decline")}</button>
        </>}
      </div>}
      {entry.source === "invitation" && (entry.state === "incoming"
        ? <MatrixInvitationCard showIdentity={false} room={entry.room} contacts={contacts} pending={pending}
            official={entry.officialGroup} respond={respond} />
        : <button type="button" className="friends-button" disabled={pending} data-testid="im-approval-withdraw"
          onClick={() => respond({ action: "leave", roomId: entry.room.id, approvalMembership: "join" })}>{t("approvals.relationship.withdraw")}</button>)}
      {entry.source === "proposal" && (entry.proposal.contentRestricted
        ? <p className="friends-muted">{entry.proposal.goal}</p>
        : <ProposalCard key={entry.proposal.version} proposal={entry.proposal} contacts={contacts} refresh={refresh} onError={setError} onResolved={onResolved} />)}
      {entry.source === "permission" && <>
        <button type="button" className="friends-button primary" data-testid="artifact-permission-review" onClick={() => setPermissionOpen(true)}>{entry.state === "history" ? t("approvals.relationship.viewPermissionHistory") : t("approvals.relationship.reviewPermission")}</button>
        {permissionOpen && <OwnerPermissionReview requestId={entry.requestId} contacts={contacts} onClose={() => setPermissionOpen(false)} onChanged={refresh} onResolved={onResolved} />}
      </>}
      {entry.source === "federated" && <FederatedReview entry={entry.request} pending={pending} act={act} respond={respond} />}
      {pending && entry.source === "friends" && entry.category === "people" &&
        <p className="friends-notice" role="status">{t("approvals.relationship.handlingFriendRequest")}</p>}
      {error && <p className="friends-error" role="alert" data-testid="im-approval-error">{error}</p>}
    </div>
  </div>;
}

function FederatedReview({ entry, pending, act, respond }: {
  entry: FederatedApproval; pending: boolean; act: MatrixAction; respond(command: MatrixCommand): void;
}) {
  useI18n();
  const where = { roomId: entry.channelRoomId, ...(entry.groupRoomId ? { groupRoomId: entry.groupRoomId } : {}) };
  if (entry.kind === "outgoing-call") return <article className="friends-card" data-testid="im-approval-agent-outgoing">
    <strong>{entry.call.agentName}</strong><p className="matrix-agent-text">{entry.call.purpose}</p>
  </article>;
  if (entry.kind === "call") {
    if (entry.decision) return <MatrixApprovalHistory request={entry.request} decision={entry.decision} />;
    return <MatrixApprovalCard showIdentity={false} request={entry.request} agentName={entry.agentName} pending={pending}
      decide={(decision, workspaceFiles) => respond({ action: "agent-decide", ...where, requestKey: entry.request.id, version: entry.request.version, decision,
        ...(decision !== "deny" ? { workspaceFiles } : {}) })} />;
  }
  if (entry.kind === "artifact") return <MatrixArtifactCard draft={entry.draft} pending={pending}
    review={decision => respond({ action: "agent-artifact-review", ...where, draftId: entry.draft.id, version: entry.draft.version, decision })} />;
  if (entry.kind === "workspace") return <MatrixWorkspaceEditCard key={entry.draft.version} draft={entry.draft} pending={pending}
    preview={async () => (await act({ action: "agent-workspace-edit-preview", ...where, draftId: entry.draft.id })).workspaceEdit}
    review={decision => respond({ action: "agent-workspace-edit-review", ...where, draftId: entry.draft.id, version: entry.draft.version, decision })} />;
  const { proposal } = entry;
  return <article className="friends-card" data-testid="im-approval-agent-identity">
    <strong>{proposal.path} · {t("approvals.relationship.revision", { revision: proposal.expectedRevision })}</strong>
    <details><summary>{t("approvals.relationship.viewSourceAndProposal")}</summary><small>{t("approvals.relationship.originalText")}</small><pre className="matrix-agent-text">{proposal.baseText}</pre>
      <small>{t("approvals.relationship.proposedText")}</small><pre className="matrix-agent-text">{proposal.text}</pre></details>
    <div className="friends-actions">
      <button type="button" className="friends-button primary" disabled={pending} data-testid="matrix-agent-identity-approve"
        onClick={() => respond({ action: "agent-identity-review", ...where, proposalId: proposal.id, version: proposal.version, choice: "approve" })}>{t("approvals.relationship.acceptChange")}</button>
      <button type="button" className="friends-text" disabled={pending} data-testid="matrix-agent-identity-reject"
        onClick={() => respond({ action: "agent-identity-review", ...where, proposalId: proposal.id, version: proposal.version, choice: "reject" })}>{t("approvals.relationship.rejectChange")}</button>
    </div>
  </article>;
}
