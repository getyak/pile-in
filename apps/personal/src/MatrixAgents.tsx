import { MessageTools } from "./MessageTools";
import { ChatHistory } from "./ChatHistory";
import { MessageActions, turnRows } from "./MessageActions";
import type { Contact } from "./types";
import type { MatrixGroupParticipation } from "./matrix-group-contract";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, Bot, ListChecks, LockKeyhole } from "lucide-react";
import { activeLocale, intlTag, t, type MessageId } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";
import { ComposerEmojiButton, submitComposerOnEnter } from "./ComposerEmojiButton";
import { Avatar } from "./ContactAvatar";
import { ChatComposer } from "./ChatComposer";
import { controlCharactersNotice, hasControlCharacters, stripControlCharacters } from "./composer-text";
import { ChatBubble, ChatSendButton, CopyMessageButton } from "./ChatMessage";
import { RichText } from "./Markdown";
import { CallerFolderPicker, CallerFolderReview } from "./CallerFolder";
import { TemplateDirectory } from "./WorkingDirectories";
import { desktopBridge } from "./native";
import { Modal } from "./ConversationPanels";
import { ContactSummary, ConversationIdentity } from "./MessengerIdentity";
import { ContactLabels } from "./ContactLabels";
import { FederatedAgentCards, FederatedAgentSelector } from "./FederatedAgentCards";
import { defaultFederatedAgentSelections, type AgentCallDecision, type AgentCallDuration, type AgentCallState, type AgentIdentityOutbox, type AgentTemplateImport, type AgentTemplateRuntime, type FederatedAgentConversation,
  type FederatedAgentSelection, type FederatedArtifactDraft, type FederatedGroupAgents, type FederatedOutgoingCall, type FederatedOwnerGrant, type FederatedOwnerRequest,
  type FederatedRemoteAgentCard, type FederatedRoomAgents, type FederatedWorkspaceEdit, type SharedAgentIdentityFile } from "./federated-agent-contract";
import type { MatrixAgentCommand, MatrixCommand } from "./matrix-contract";
import { matrixAgentRequestLimit, matrixAgentRequestText, readMatrixAgentChecklist, type MatrixAgentChecklist } from "./matrix-agent-checklist";
import type { MatrixAction } from "./MatrixConversations";
import type { PersonalDesktopBridge } from "./desktop-contract";
import type { WorkspaceReference } from "./conversation-state";

const durationIds: Record<AgentCallDuration, MessageId> = { once: "matrixagents.duration.once", day: "matrixagents.duration.day",
  week: "sharing.duration.7d", month: "sharing.duration.30d", "long-lived": "matrixagents.duration.longLived" };
const statusIds: Record<AgentCallState, MessageId> = { pending: "matrixagents.status.pending", allowed: "sharing.visitor.allowedNow",
  running: "task.work.group.running", succeeded: "timeline.run.completed", failed: "webchat.status.failed",
  unknown: "approvals.receipt.unknown", denied: "approvals.status.rejected", expired: "matrixagents.status.expired",
  revoked: "approvals.status.revoked" };
const durationLabel = (duration: AgentCallDuration) => t(durationIds[duration]);
const callStateLabel = (state: AgentCallState) => t(statusIds[state]);
/** A file and its revision, as the path and the revision name sit next to each other. */
const fileRevision = (path: string, revision: number) =>
  `${path}${t("connections.run.separator")}${t("approvals.relationship.revision", { revision })}`;
const retryableCallStates: AgentCallState[] = ["pending", "allowed", "running", "unknown"];

type Draft = Extract<MatrixAgentCommand, { action: "agent-call" }>;

type AgentRoom = { roomId: string; act: MatrixAction; bridge?: PersonalDesktopBridge };
export type MatrixAgentTarget = Omit<FederatedAgentConversation, "updatedAt">;

function callDeliveryText(call: FederatedOutgoingCall) {
  if (call.state === "revoked" || call.state === "expired") {
    const status = call.state === "expired" ? t("matrixagents.delivery.expired") :
      call.reason === "scope-changed" ? t("matrixagents.delivery.scopeChanged") : t("matrixagents.delivery.revoked");
    return status + (call.result ? t("matrixagents.delivery.replyKept") : t("matrixagents.delivery.noReply"));
  }
  if (call.state === "pending") return t("matrixagents.delivery.waitingApproval");
  if (call.state === "denied") return t("matrixagents.delivery.declined");
  if (call.state) return callStateLabel(call.state);
  return call.sentAt ? t("matrixagents.delivery.sentWaiting") : t("matrixagents.delivery.unconfirmed");
}

function useRoomAgents({ roomId, act, bridge }: AgentRoom, open: boolean, targetKey?: string, groupRoomId?: string) {
  const [view, setView] = useState<FederatedRoomAgents>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const commandInFlight = useRef(false);
  const commandVersion = useRef(0);

  useEffect(() => {
    if (!open) return;
    let active = true;
    let loading = false;
    const refresh = async () => {
      if (loading || commandInFlight.current) return;
      loading = true;
      const version = commandVersion.current;
      const current = () => active && version === commandVersion.current;
      try { const result = await act({ action: "agent-view", roomId, targetKey, groupRoomId }); if (current()) setView(result.agents); }
      catch { if (current()) setView(undefined); }
      finally { loading = false; }
    };
    void refresh();
    const unsubscribe = bridge?.onMatrixChanged?.(() => { void refresh(); });
    const timer = window.setInterval(refresh, 8000);
    return () => { active = false; window.clearInterval(timer); unsubscribe?.(); };
  }, [act, bridge, open, roomId, targetKey, groupRoomId]);

  async function perform(command: MatrixAgentCommand & Pick<MatrixCommand, "expectedAccount" | "expectedDeviceId">) {
    if (commandInFlight.current) return false;
    commandInFlight.current = true;
    commandVersion.current++;
    setPending(true); setError("");
    try { const result = await act(command); setView(result.agents); return !result.folderCancelled; }
    catch (failure) { setError(failure instanceof Error ? failure.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : t("matrixconversations.error.actionFailed")); return false; }
    finally { commandInFlight.current = false; setPending(false); }
  }
  return { view, perform, pending, error };
}

export function MatrixAgents({ roomId, act, bridge, onOpenAgent, onImported, directoryOnly = false, legacyPreviewNames = [] }: AgentRoom & {
  onOpenAgent(card: FederatedRemoteAgentCard): void; onImported(contactId: string): void;
  directoryOnly?: boolean; legacyPreviewNames?: readonly string[];
}) {
  useI18n();
  const [editingShare, setEditingShare] = useState<{ revision: number; selections: FederatedAgentSelection[]; changeCalls: boolean; showAllFriendProfiles: boolean }>();
  const [identity, setIdentity] = useState<string>();
  const { view, perform, pending, error } = useRoomAgents({ roomId, act, bridge }, true);
  const readyView = view?.ready ? view : undefined;
  const names = readyView?.profileNames ?? (!directoryOnly && readyView?.friendAgentProfiles === undefined ? legacyPreviewNames : []);
  const sharedNames = readyView?.sharedProfileNames ?? readyView?.shared?.cards.map(card => card.name) ?? [];

  function edit() {
    if (!view) return;
    const shared = view.shared;
    setEditingShare({
      revision: shared?.revision ?? 0,
      selections: view.proposedShare ?? (shared?.revision ? view.sharedSelections ?? [] : defaultFederatedAgentSelections(view.candidates)),
      changeCalls: !view.friendshipOnly && Boolean(view.proposedShare),
      showAllFriendProfiles: view.showAllFriendProfiles ?? true,
    });
  }

  return <div className="matrix-agent-panel" data-testid="matrix-agent-panel">
    <FederatedAgentCards cards={readyView?.cards} profiles={readyView?.friendAgentProfiles} names={names} compact={directoryOnly}
      profilesSynced={readyView?.profileNames !== undefined || readyView?.friendAgentProfiles !== undefined}
      outgoing={readyView?.outgoing} waiting={directoryOnly ? (view && !readyView ? t("matrixagents.panel.profileUnavailable") : t("matrixagents.panel.syncing")) :
        (readyView ? undefined : t("matrixagents.panel.syncingFriends"))}
      onCall={onOpenAgent} onIdentity={readyView?.friendshipOnly ? undefined : card => setIdentity(card.targetKey)} />
    {directoryOnly && <section className="contact-agent-directory contact-agent-outgoing" aria-label={t("matrixagents.panel.sharedWithThem")} data-testid="matrix-contact-agents-shared">
      <h3>{t("matrixagents.panel.sharedWithThem")}</h3>
      {sharedNames.length ? <ul className="contact-agent-list" role="list">
        {sharedNames.map((name, index) => <li key={`${name}-${index}`} className="contact-agent-entry" data-testid="matrix-contact-shared-agent">
          <strong dir="auto">{name}</strong>
        </li>)}
      </ul> : <p className="contact-agent-empty" role="status">{readyView ? t("matrixagents.panel.sharedNone") : view ? t("matrixagents.panel.profileUnavailable") : t("matrixagents.panel.syncing")}</p>}
    </section>}
    {view?.ready && <>
      {identity && !view.friendshipOnly && <IdentityEditor key={identity} roomId={roomId} card={view.cards.find(card => card.targetKey === identity)}
        outbox={view.identityOutbox.filter(item => item.targetKey === identity)} perform={perform} pending={pending} error={error}
        templateRuntimes={view.templateRuntimes} act={act} onImported={onImported} onClose={() => setIdentity(undefined)} />}
      {!directoryOnly && <>
      {view.requests.filter(request => request.state === "pending").map(request => <MatrixApprovalCard key={request.id} request={request}
        agentName={view.candidates.find(candidate => candidate.agentId === request.agentId)?.name ?? "Agent"} pending={pending}
        decide={(decision, workspaceFiles) => void perform({ action: "agent-decide", roomId, requestKey: request.id, version: request.version, decision,
          ...(workspaceFiles?.length ? { workspaceFiles } : {}) })} />)}
      <details className="contact-agent-settings">
        <summary data-testid={view.friendshipOnly ? "matrix-agent-friend-sharing-open" : "matrix-agent-panel-open"}>
          {view.friendshipOnly ? t("matrixagents.panel.sharingTitle") : t("matrixagents.panel.sharingAdvancedTitle")}
        </summary>
      <div className="friends-actions"><button type="button" className="friends-button" data-testid="matrix-agent-share-edit" onClick={edit} disabled={pending}>{!view.friendshipOnly && view.proposedShare ? t("matrixagents.panel.confirmRequestedAgents") : t("matrixagents.panel.adjustShare")}</button></div>
      {editingShare && <section className="friends-card">
        <label className="contact-agent-visibility-option">
          <input type="checkbox" checked={editingShare.showAllFriendProfiles} disabled={pending} data-testid="matrix-agent-show-all-profiles"
            onChange={event => setEditingShare({ ...editingShare, showAllFriendProfiles: event.target.checked })} />
          <span>{t("matrixagents.panel.showAllAgents")}<small>{view.friendshipOnly ? t("matrixagents.panel.showAllHintFriend") : t("matrixagents.panel.showAllHintSelection")}</small></span>
        </label>
        {!view.friendshipOnly && <FederatedAgentSelector candidates={view.candidates} selections={editingShare.selections} disabled={pending}
          legend={t("matrixconversations.invite.agentLegend")}
          onChange={selections => setEditingShare({ ...editingShare, selections, changeCalls: true })} />}
        <div className="friends-actions">
          <button type="button" className="friends-button primary" data-testid="matrix-agent-share-save" disabled={pending}
            onClick={async () => {
              if (await perform({ action: "agent-share", roomId, expectedVersion: editingShare.revision,
                ...(!view.friendshipOnly && editingShare.changeCalls && { selections: editingShare.selections }),
                showAllFriendProfiles: editingShare.showAllFriendProfiles })) setEditingShare(undefined);
            }}>{t("matrixagents.panel.saveAndShare")}</button>
          <button type="button" className="friends-text" onClick={() => setEditingShare(undefined)} disabled={pending}>{t("common.cancel")}</button>
        </div>
      </section>}
      {view.identityRequests.filter(proposal => proposal.state === "pending" || proposal.state === "conflict").map(proposal => <details className="friends-card" key={proposal.id}>
        <summary data-testid="matrix-agent-identity-review">{view.candidates.find(agent => agent.agentId === proposal.agentId)?.name ?? "Agent"} · {proposal.path}</summary>
        <small>{t("matrixagents.panel.identitySharedRevision", { revision: proposal.expectedRevision })}</small><pre className="matrix-agent-text">{proposal.baseText}</pre>
        <small>{t("matrixagents.panel.identityProposed")}</small><pre className="matrix-agent-text">{proposal.text}</pre>
        {proposal.state === "conflict" ? <p role="status">{t("matrixagents.panel.identityConflict")}</p> :
          <div className="friends-actions">{(["approve", "reject"] as const).map(choice => <button key={choice} type="button" className="friends-button" disabled={pending}
            data-testid={`matrix-agent-identity-${choice}`} onClick={() => void perform({ action: "agent-identity-review", roomId, proposalId: proposal.id, version: proposal.version, choice })}>
            {choice === "approve" ? t("approvals.relationship.acceptChange") : t("approvals.relationship.rejectChange")}</button>)}</div>}
      </details>)}
      {view.grants.map(grant => <MatrixGrantCard key={grant.id} grant={grant} pending={pending}
        revoke={() => void perform({ action: "agent-revoke", roomId, grantId: grant.id, version: grant.version })} />)}
      {view.artifacts.filter(draft => draft.state !== "dismissed").map(draft => <MatrixArtifactCard key={draft.id} draft={draft} pending={pending}
        review={decision => void perform({ action: "agent-artifact-review", roomId, draftId: draft.id, version: draft.version, decision })} />)}
      {view.workspaceEdits?.map(draft => <MatrixWorkspaceEditCard key={`${draft.id}:${draft.version}`} draft={draft} pending={pending}
        preview={async () => (await act({ action: "agent-workspace-edit-preview", roomId, draftId: draft.id })).workspaceEdit}
        review={decision => void perform({ action: "agent-workspace-edit-review", roomId, draftId: draft.id, version: draft.version, decision })} />)}
      </details>
      </>}
      {error && <p className="friends-error" role="alert">{error}</p>}
    </>}
  </div>;
}

export function MatrixFriendAgentProfile({ roomId, act, bridge, legacyPreviewNames }: AgentRoom & { legacyPreviewNames?: string[] }) {
  useI18n();
  const [open, setOpen] = useState(false);
  const { view } = useRoomAgents({ roomId, act, bridge }, open);
  const ready = view?.ready ? view : undefined;
  const names = ready?.profileNames ?? (ready?.friendAgentProfiles === undefined ? legacyPreviewNames : []);
  return <details className="friends-card" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary data-testid="matrix-friend-profile-open">{t("matrixagents.profile.card")}</summary>
    {open && <FederatedAgentCards cards={ready?.cards} profiles={ready?.friendAgentProfiles} names={names}
      profilesSynced={ready?.profileNames !== undefined || ready?.friendAgentProfiles !== undefined} />}
  </details>;
}

export function MatrixApprovalHistory({ request, decision }: { request: FederatedOwnerRequest; decision: AgentCallDecision }) {
  useI18n();
  return <article className="friends-card contact-agent-approval" data-testid="matrix-agent-approval-history">
    <strong>{t("matrixagents.approval.requestMessage")}</strong>
    {request.callerFolder && <small>{t("matrixagents.approval.callerFolderUsed")}</small>}
    <div className="contact-approval-message"><RichText text={request.purpose} /></div>
    {decision.duration && <small>{t("matrixagents.approval.durationLabel")}{t("connections.run.separator")}{durationLabel(decision.duration)}</small>}
    <small>{t("approvals.time.decided")}{t("connections.run.separator")}<time dateTime={decision.decidedAt}>{new Date(decision.decidedAt).toLocaleString()}</time></small>
    {decision.action === "allow" && <small data-testid="matrix-agent-approval-execution">{t("matrixagents.approval.callStateLabel")}{t("connections.run.separator")}{request.state === "allowed" ? t("creation.state.queued") : callStateLabel(request.state)}</small>}
    {decision.workspaceFiles?.length ? <details><summary>{t("matrixagents.approval.authorizedVersions")}</summary>
      <ul>{decision.workspaceFiles.map(file => <li key={file.path}>{fileRevision(file.path, file.revision)}</li>)}</ul>
    </details> : null}
  </article>;
}

export function MatrixApprovalCard({ request, agentName, pending, decide, showIdentity = true }: {
  request: FederatedOwnerRequest; agentName: string; pending: boolean; showIdentity?: boolean; decide(decision: AgentCallDuration | "deny", workspaceFiles?: WorkspaceReference[]): void;
}) {
  useI18n();
  const [duration, setDuration] = useState<AgentCallDuration>("once");
  const [selectedFiles, setSelectedFiles] = useState<WorkspaceReference[]>([]);
  const choices = request.workspaceChoices ?? [];
  const olderSelectedFiles = selectedFiles.filter(selected => !choices.some(file => file.path === selected.path && file.revision === selected.revision));
  return <article className="friends-card contact-agent-approval" data-testid="matrix-agent-approval">
    {showIdentity ? <><strong>{t("matrixagents.conversation.title", { name: agentName })}</strong><small>{t("matrixagents.approval.requestReceived", { requester: request.requesterMxid })}</small></> : <strong>{t("matrixagents.approval.messageWaiting")}</strong>}
    {request.delegated && <small data-testid="matrix-agent-delegated">{t("matrixagents.approval.delegated")}</small>}
    {request.callerFolder && <small data-testid="matrix-agent-approval-folder">{t("matrixagents.approval.callerFolderConsent")}</small>}
    <div className="contact-approval-message"><RichText text={request.purpose} /></div>
    {!showIdentity && <small>{t("matrixagents.approval.replyDeviceOnly")}</small>}
    <label className="friends-field contact-approval-duration">{t("matrixagents.approval.durationLabel")} <select data-testid="matrix-agent-duration" disabled={pending || request.delegated} value={request.delegated ? "once" : duration} onChange={event => setDuration(event.target.value as AgentCallDuration)}>
      {(Object.keys(durationIds) as AgentCallDuration[]).map(value => <option key={value} value={value}>{durationLabel(value)}</option>)}
    </select></label>
    {duration !== "once" && <small>{t("matrixagents.approval.durationLimit")}</small>}
    {(choices.length > 0 || olderSelectedFiles.length > 0) && <details>
      <summary data-testid="matrix-agent-workspace-open">{t("matrixagents.approval.workspaceFiles")}{selectedFiles.length ? `${t("connections.run.separator")}${t("matrixagents.approval.selectedFiles", { count: selectedFiles.length })}` : ""}</summary>
      <small>{t("matrixagents.approval.workspaceHint")}</small>
      <fieldset className="friends-options" disabled={pending} aria-label={t("matrixagents.approval.workspaceLegend")}>
        {[...olderSelectedFiles, ...choices].map(({ path, revision }) => {
          const checked = selectedFiles.some(file => file.path === path && file.revision === revision);
          return <label key={`${path}:${revision}`}><input type="checkbox" data-testid="matrix-agent-workspace-file" checked={checked}
            disabled={selectedFiles.length >= 20 && !selectedFiles.some(file => file.path === path)}
            onChange={event => setSelectedFiles([...selectedFiles.filter(file => file.path !== path), ...(event.target.checked ? [{ path, revision }] : [])])} />
            <span className="matrix-agent-text">{fileRevision(path, revision)}</span></label>;
        })}
      </fieldset>
    </details>}
    <div className="friends-actions">
      <button type="button" className="friends-button primary" data-testid="matrix-agent-allow" disabled={pending} onClick={() => request.delegated ? decide("once", []) : decide(duration, selectedFiles)}>{t("matrixagents.approval.allow")}</button>
      <button type="button" className="friends-button" data-testid="matrix-agent-deny" disabled={pending} onClick={() => decide("deny")}>{t("matrixagents.approval.deny")}</button>
    </div>
  </article>;
}

function MatrixGrantCard({ grant, pending, subject, revoke }: { grant: FederatedOwnerGrant; pending: boolean; subject?: string; revoke(): void }) {
  useI18n();
  return <article className="friends-card friends-row" data-testid="matrix-agent-grant">
    <span><strong>{subject ?? durationLabel(grant.duration)}</strong><small>{grant.expiresAt ? t("matrixagents.grant.validUntil", { date: new Date(grant.expiresAt).toLocaleString() }) : t("matrixagents.grant.validIndefinitely")}{t("connections.run.separator")}{t("matrixagents.grant.usesLeft", { count: grant.usesRemaining })}</small>
      {grant.workspaceFiles?.map(file => <small className="matrix-agent-text" key={file.path}>{fileRevision(file.path, file.revision)}</small>)}
      <small>{t("matrixagents.grant.revokeHint")}</small></span>
    <button type="button" className="friends-text" data-testid="matrix-agent-revoke" disabled={pending} onClick={revoke}>{t("matrixagents.grant.revoke")}</button>
  </article>;
}

export function MatrixArtifactCard({ draft, pending, review }: { draft: FederatedArtifactDraft; pending: boolean; review(decision: "save" | "dismiss"): void }) {
  useI18n();
  return <article className="friends-card" data-testid="matrix-agent-artifact-draft">
    <strong>{draft.title}</strong>
    {draft.state === "saved" ? <small>{t("matrixagents.artifact.saved")}</small> : <>
      <small>{t("matrixagents.artifact.reviewHint")}</small>
      {draft.files.map(file => <details key={file.path} data-testid="matrix-agent-artifact-file">
        <summary>{file.path}</summary><pre className="matrix-agent-text">{file.text}</pre>
      </details>)}
      <div className="friends-actions">
        <button type="button" className="friends-button primary" data-testid="matrix-agent-artifact-save" disabled={pending} onClick={() => review("save")}>{t("matrixagents.artifact.save")}</button>
        <button type="button" className="friends-text" data-testid="matrix-agent-artifact-dismiss" disabled={pending} onClick={() => review("dismiss")}>{t("matrixagents.artifact.ignore")}</button>
      </div>
    </>}
  </article>;
}

function changedLines(beforeText: string, text: string) {
  const before = beforeText.split("\n"), after = text.split("\n");
  let start = 0, end = 0;
  while (start < Math.min(before.length, after.length) && before[start] === after[start]) start++;
  while (start + end < Math.min(before.length, after.length) && before.at(-end - 1) === after.at(-end - 1)) end++;
  return { line: start + 1, removed: before.slice(start, before.length - end), added: after.slice(start, after.length - end) };
}

export function MatrixWorkspaceEditCard({ draft, pending, preview, review }: {
  draft: FederatedWorkspaceEdit; pending: boolean; preview(): Promise<FederatedWorkspaceEdit | undefined>; review(decision: "apply" | "dismiss"): void;
}) {
  useI18n();
  const [patch, setPatch] = useState<ReturnType<typeof changedLines>>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);

  async function load() {
    setLoading(true); setError(false);
    try {
      const latest = await preview();
      if (latest?.version !== draft.version || latest.beforeText === undefined || latest.text === undefined) throw new Error(t("matrixagents.draft.updated"));
      setPatch(changedLines(latest.beforeText, latest.text));
    } catch { setError(true); }
    finally { setLoading(false); }
  }

  return <article className="friends-card" data-testid="matrix-agent-workspace-edit">
    <strong className="matrix-agent-text">{draft.path}</strong>
    <small>{draft.agentName}{t("connections.run.separator")}{t("matrixagents.workspace.callAction", { requester: draft.requesterMxid })}{t("connections.run.separator")}{t("matrixagents.workspace.basedOn", { revision: draft.baseRevision })}</small>
    {draft.state === "applied" ? <small>{t("matrixagents.workspace.savedAs", { revision: draft.appliedRevision ?? "" })}</small> : <>
      {draft.state === "conflict" && <p role="status" data-testid="matrix-agent-workspace-edit-conflict">
        {draft.currentRevision ? t("matrixagents.workspace.fileMovedOn", { revision: draft.currentRevision }) : t("matrixagents.workspace.revisionChanged")}{t("matrixagents.workspace.keepCurrent")}
      </p>}
      <details onToggle={event => { if (event.currentTarget.open && !patch && !loading) void load(); }}>
        <summary data-testid="matrix-agent-workspace-edit-preview">{t("matrixagents.workspace.viewChanges")}</summary>
        {loading && <small role="status">{t("matrixagents.workspace.readingDraft")}</small>}
        {error && <button type="button" className="friends-text" onClick={() => void load()}>{t("matrixagents.workspace.readDraftAgain")}</button>}
        {patch && <div className="matrix-workspace-patch" data-testid="matrix-agent-workspace-edit-patch">
          <small>{t("matrixagents.workspace.fromLine", { line: patch.line })}</small>
          {patch.removed.length > 0 && <div><small>{t("matrixagents.workspace.originalExcerpt")}</small><pre>{patch.removed.join("\n")}</pre></div>}
          {patch.added.length > 0 && <div><small>{t("matrixagents.workspace.replacementExcerpt")}</small><pre>{patch.added.join("\n")}</pre></div>}
        </div>}
      </details>
      <div className="friends-actions">
        {draft.state === "proposed" && <button type="button" className="friends-button primary" data-testid="matrix-agent-workspace-edit-apply"
          disabled={pending || !patch} onClick={() => review("apply")}>{t("matrixagents.workspace.applyChanges")}</button>}
        <button type="button" className="friends-text" data-testid="matrix-agent-workspace-edit-dismiss" disabled={pending} onClick={() => review("dismiss")}>{t("matrixagents.artifact.ignore")}</button>
      </div>
    </>}
  </article>;
}

export function MatrixGroupAgentPanel({ roomId, act, bridge, onClose, onOpenAgent, onOpenRoom,
  participation, ownAgents, ownMxid, deviceId, onParticipationChanged }: AgentRoom & {
  onClose(): void; onOpenAgent(target: MatrixAgentTarget): void; onOpenRoom(roomId: string): void;
  participation?: MatrixGroupParticipation; ownAgents?: readonly Contact[]; ownMxid?: string; deviceId?: string;
  onParticipationChanged?(): Promise<void>;
}) {
  useI18n();
  const [view, setView] = useState<FederatedGroupAgents>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const version = useRef(0);
  const refresh = useCallback(async () => {
    const current = ++version.current;
    const result = await act({ action: "group-agent-view", roomId }).catch(() => undefined);
    if (current === version.current) setView(result?.groupAgents);
  }, [act, roomId]);
  useEffect(() => {
    const load = () => void refresh();
    load();
    const unsubscribe = bridge?.onMatrixChanged?.(load);
    const timer = window.setInterval(load, 8000);
    return () => { version.current++; unsubscribe?.(); window.clearInterval(timer); };
  }, [bridge, refresh]);

  async function perform(command: MatrixCommand) {
    setPending(true); setError("");
    try {
      const result = await act(command);
      if (command.action === "group-participation-set" || command.action === "group-public-agent-set" || command.action === "group-public-agents-setup") await onParticipationChanged?.();
      if (command.action === "friend-request" && result.activeRoomId) { onOpenRoom(result.activeRoomId); return; }
      await refresh();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : t("matrixconversations.error.actionFailed"));
    } finally { setPending(false); }
  }

  return <Modal title={t("matrixconversations.agent.groupLabel")} className="im-dialog im-friends-center matrix-group-agent-dialog" onClose={onClose}>
    <div className="friends-panel matrix-group-agents" data-testid="matrix-group-agent-panel">
      {participation && <section className="matrix-group-agent-section" aria-label={t("matrixagents.group.answersHeading")}>
        <h3>{t("matrixagents.group.answersHeading")}</h3>
        <label className="friends-row"><span><strong>{t("matrixagents.group.proactiveLabel")}</strong><small>{t("matrixagents.group.proactiveHint")}</small></span>
          <input type="checkbox" data-testid="matrix-group-proactive" checked={participation.proactive}
            disabled={pending || !participation.canManage || !ownMxid || !deviceId}
            onChange={event => void perform({ action: "group-participation-set", roomId, enabled: event.target.checked,
              expectedAccount: ownMxid, expectedDeviceId: deviceId })} />
        </label>
        {participation.canSetupMemberAgents && ownMxid && deviceId && <button className="im-secondary" type="button"
          data-testid="matrix-group-public-agents-setup" disabled={pending}
          onClick={() => void perform({ action: "group-public-agents-setup", roomId, expectedAccount: ownMxid, expectedDeviceId: deviceId })}>
          {t("matrixagents.group.memberSetup")}
        </button>}
        {participation.canManageAgents && ownMxid && deviceId && ownAgents?.map(agent => {
          const assigned = participation.agents.find(entry => entry.ownerMxid === ownMxid && entry.agentId === agent.id);
          return <div className="friends-row" key={agent.id} data-testid="matrix-group-public-agent">
            <span><strong>{agent.name}</strong><small>{t("matrixagents.group.answerHint")}</small></span>
            <label><input type="checkbox" data-testid="matrix-group-agent-room-answer" checked={Boolean(assigned)} disabled={pending}
              onChange={event => void perform({ action: "group-public-agent-set", roomId, agentId: agent.id,
                enabled: event.target.checked, expectedAccount: ownMxid, expectedDeviceId: deviceId })} />{t("matrixagents.group.answerInGroup")}</label>
            {assigned && <label><input type="checkbox" data-testid="matrix-group-agent-proactive" checked={assigned.proactive} disabled={pending}
              onChange={event => void perform({ action: "group-public-agent-set", roomId, agentId: agent.id,
                enabled: true, proactive: event.target.checked, expectedAccount: ownMxid, expectedDeviceId: deviceId })} />{t("matrixagents.group.replyProactively")}</label>}
          </div>;
        })}
      </section>}
      {!view?.ready ? <p className="matrix-group-agent-hint" role="status">{t("matrixagents.group.checkingMembers")}</p> : <>
        {view.offers.length > 0 && <ul className="matrix-group-agent-offers">
          {view.offers.map(({ ownerMxid, agentId, channelRoomId, card }) => <li className="matrix-group-agent-offer" key={JSON.stringify([ownerMxid, agentId])} data-testid="matrix-group-agent-offer">
            {card
              ? <Avatar contact={{ id: card.targetKey, name: card.name, kind: "agent", color: card.avatar?.palette ?? "teal", avatar: card.avatar }} size="small" />
              : <span className="matrix-group-agent-placeholder" aria-hidden="true"><Bot size={17} /></span>}
            <div className="matrix-group-agent-identity">
              <strong>{card?.name ?? (channelRoomId ? t("matrixagents.group.waitingCard") : t("matrixagents.group.noFriendChannel"))}</strong>
              <small title={ownerMxid}>{ownerMxid}</small>
              {card && channelRoomId && card.availability !== "ready" && <small>{t("matrixagents.group.temporarilyUnavailable")}</small>}
            </div>
            {card && channelRoomId && card.availability === "ready" ? <button type="button" className="friends-button" data-testid="matrix-group-agent-call"
              onClick={() => onOpenAgent({ roomId: channelRoomId, groupRoomId: roomId, publicationId: card.publicationId, targetKey: card.targetKey, name: card.name, avatar: card.avatar })}>{t("matrixagents.group.privateCall")}</button>
              : !channelRoomId && <button type="button" className="friends-button" disabled={pending} data-testid="matrix-group-agent-friend"
                onClick={() => void perform({ action: "friend-request", mxid: ownerMxid })}>{t("matrixagents.group.createFriendChannel")}</button>}
          </li>)}
        </ul>}
        {view.reviews.length > 0 && <section className="matrix-group-agent-section" aria-label={t("matrixagents.group.approvalsHeading")}>
          <h3>{t("matrixagents.group.approvalsHeading")}</h3>
          {view.reviews.map(({ channelRoomId, agentName, request }) => <MatrixApprovalCard key={request.id} request={request} agentName={agentName} pending={pending}
            decide={(decision, workspaceFiles) => void perform({ action: "agent-decide", roomId: channelRoomId, groupRoomId: roomId, requestKey: request.id, version: request.version, decision,
              ...(workspaceFiles?.length ? { workspaceFiles } : {}) })} />)}
        </section>}
        {view.grants.length > 0 && <details className="matrix-group-agent-section"><summary>{t("matrixagents.group.existingGrants")}</summary>
          {view.grants.map(({ channelRoomId, agentName, requesterMxid, grant }) => <MatrixGrantCard key={grant.id} grant={grant} pending={pending} subject={`${agentName} · ${requesterMxid}`}
            revoke={() => void perform({ action: "agent-revoke", roomId: channelRoomId, groupRoomId: roomId, grantId: grant.id, version: grant.version })} />)}
        </details>}
        {view.artifacts.map(({ channelRoomId, draft }) => <MatrixArtifactCard key={draft.id} draft={draft} pending={pending}
          review={decision => void perform({ action: "agent-artifact-review", roomId: channelRoomId, groupRoomId: roomId, draftId: draft.id, version: draft.version, decision })} />)}
        {view.workspaceEdits?.map(({ channelRoomId, draft }) => <MatrixWorkspaceEditCard key={`${draft.id}:${draft.version}`} draft={draft} pending={pending}
          preview={async () => (await act({ action: "agent-workspace-edit-preview", roomId: channelRoomId, groupRoomId: roomId, draftId: draft.id })).workspaceEdit}
          review={decision => void perform({ action: "agent-workspace-edit-review", roomId: channelRoomId, groupRoomId: roomId, draftId: draft.id, version: draft.version, decision })} />)}
        {view.canManage && view.own.length > 0 && <section className="matrix-group-agent-section" aria-label={t("matrixconversations.agent.myAgent")}>
          <h3>{t("matrixconversations.agent.myAgent")}</h3>
          {view.own.map(agent => <div className="friends-row" key={agent.agentId} data-testid="matrix-group-agent-own">
            <span><strong>{agent.name}</strong><small>{agent.enabled ? t("matrixagents.group.enabledInGroup") : t("matrixagents.group.canEnable")}</small></span>
            <button type="button" className="friends-button" data-testid="matrix-group-agent-set" disabled={pending}
              onClick={() => void perform({ action: "group-agent-set", roomId, agentId: agent.agentId, enabled: !agent.enabled })}>{agent.enabled ? t("matrixagents.group.disable") : t("matrixagents.group.enable")}</button>
          </div>)}
        </section>}
        {!view.canManage && view.own.some(agent => agent.enabled) && <p>{t("matrixagents.group.adminCanChange")}</p>}
        {!view.offers.length && !view.reviews.length && !view.grants.length && !view.artifacts.length && !view.workspaceEdits?.length && !(view.canManage && view.own.length) && <p className="matrix-group-agent-hint">{t("matrixagents.group.noAgentYet")}</p>}
      </>}
      {error && <p className="friends-error" role="alert">{error}</p>}
    </div>
  </Modal>;
}

export function MatrixAgentChat({ target, groupTitle, owner, callerAccount, callerDeviceId, labelTarget, act, bridge, onBack, onImported }: Omit<AgentRoom, "roomId"> & {
  target: MatrixAgentTarget; groupTitle?: string; owner?: { name: string; mxid: string }; callerAccount?: string; callerDeviceId?: string; labelTarget?: string; onBack(): void; onImported(contactId: string): void;
}) {
  useI18n();
  const { roomId, publicationId, targetKey, groupRoomId } = target;
  const { view, perform, pending, error } = useRoomAgents({ roomId, act, bridge }, true, targetKey, groupRoomId);
  const [purpose, setPurpose] = useState("");
  const [projectId, setProjectId] = useState("");
  const [checklist, setChecklist] = useState<MatrixAgentChecklist>();
  const [readingChecklist, setReadingChecklist] = useState(false);
  const [checklistError, setChecklistError] = useState("");
  const checklistPicker = useRef<HTMLInputElement>(null);
  const [shareAcknowledged, setShareAcknowledged] = useState(false);
  const [profileAnchor, setProfileAnchor] = useState<HTMLButtonElement | null>(null);
  const [identityOpen, setIdentityOpen] = useState(false);
  const [copyError, setCopyError] = useState("");
  const composerInput = useRef<HTMLTextAreaElement>(null);
  const nearBottom = useRef(true);
  const [attempt, setAttempt] = useState<Draft>();
  const inFlight = useRef(false);
  const timeline = useRef<HTMLDivElement>(null);
  const card = view?.cards.find(item => item.targetKey === targetKey);
  const avatar = card?.avatar ?? (view?.ready ? null : target.avatar);
  const contact = { id: targetKey, kind: "agent" as const, name: card?.name ?? target.name, color: avatar?.palette ?? "teal", avatar };
  const portrait = <Avatar contact={contact} size="small" />;
  const ownerLabel = owner ? t("matrixconversations.agent.ofOwner", { name: owner.name }) : t("matrixagents.chat.friendAgent");
  const identityShared = !groupRoomId && Boolean(card?.identityFiles?.length || view?.identityOutbox.length);
  const calls = view?.outgoing.filter(call => call.targetKey === targetKey) ?? [];
  const last = calls.at(-1);
  useEffect(() => {
    if (attempt && !pending && calls.some(call => call.id === attempt.requestId)) setAttempt(undefined);
  }, [attempt, calls, pending]);
  const waiting = !groupRoomId && last && (last.state === "pending" || (last.state === null && !!last.sentAt));
  const application = !groupRoomId && (!last || last.state === "denied" || last.state === "revoked" || last.state === "expired");
  const binding = callerAccount ? { expectedAccount: callerAccount, expectedDeviceId: callerDeviceId } : {};
  const canPickChecklist = Boolean(bridge && callerAccount && callerDeviceId && !groupRoomId);
  const canUseFolder = canPickChecklist && card?.callerFolder && !view?.friendshipOnly && !!desktopBridge()?.chooseExecutionProject;
  const requestText = matrixAgentRequestText(purpose, canPickChecklist ? checklist : undefined);
  const controlDraft = hasControlCharacters(purpose);
  const requestTooLong = requestText.length > matrixAgentRequestLimit;
  const sharedDirect = !groupRoomId && card?.ownerReadable === true;
  const hasSharedCalls = calls.some(call => call.ownerReadable);
  const needsShareAcknowledgement = sharedDirect && !hasSharedCalls;
  const canShareOwnerActivity = !sharedDirect || !needsShareAcknowledgement || shareAcknowledged;
  const ready = card?.availability === "ready";
  const friendName = owner?.name ?? t("matrixagents.chat.thisFriend");
  const authorizedUntil = last?.authorizedUntil ? Date.parse(last.authorizedUntil) : NaN;
  const authorizationActive = Number.isFinite(authorizedUntil) && authorizedUntil > Date.now();
  const showShareCard = !groupRoomId && (sharedDirect || hasSharedCalls);
  const composerLocked = Boolean(waiting || !ready || attempt?.folderProjectId);
  const folderDisabled = !canUseFolder || Boolean(waiting) || pending || Boolean(attempt);
  const checklistDisabled = !canPickChecklist || Boolean(waiting) || pending || readingChecklist || !ready;
  const composerPlaceholder = !ready
    ? view?.ready ? t("matrixagents.chat.agentUnavailable") : t("matrixagents.chat.syncingPermissions")
    : waiting ? t("matrixagents.chat.placeholderWaiting")
    : application ? calls.length ? t("matrixagents.chat.placeholderAskAgain") : t("matrixagents.chat.placeholderFirst")
    : t("friends.chat.composerPlaceholder");
  const headerStatus = groupRoomId
    ? `${groupTitle ?? t("matrixconversations.agent.groupLabel")}${t("connections.run.separator")}${t("matrixagents.group.privateCall")}`
    : !view?.ready ? t("matrixagents.chat.checkingAvailability")
    : !ready ? t("matrixagents.chat.unavailableNow")
    : waiting ? t("matrixagents.chat.headerWaiting", { name: friendName })
    : authorizationActive ? t("matrixagents.chat.headerAuthorizedUntil", { date: new Date(authorizedUntil).toLocaleString(intlTag(activeLocale()), { dateStyle: "medium", timeStyle: "short" }) })
    : last?.authorizedUntil && Number.isFinite(authorizedUntil) && (last.state === "allowed" || last.state === "running" || last.state === "succeeded")
      ? callStateLabel("expired")
    : last?.state === "allowed" || last?.state === "running" ? t("matrixagents.chat.headerAuthorized")
    : last?.state && last.state !== "succeeded" ? callStateLabel(last.state)
    : ownerLabel;
  const canSend = (!projectId || canUseFolder) && ready && canShareOwnerActivity && !waiting && !pending &&
    !attempt && !readingChecklist && !requestTooLong && !controlDraft && Boolean(requestText);
  useEffect(() => {
    if (timeline.current && nearBottom.current) timeline.current.scrollTop = timeline.current.scrollHeight;
  }, [attempt?.requestId, last?.id, last?.state, last?.result]);

  async function selectChecklist(file?: File) {
    if (!file || !canPickChecklist || waiting || pending || readingChecklist) return;
    setReadingChecklist(true);
    setChecklist(undefined);
    setChecklistError("");
    try { setChecklist(await readMatrixAgentChecklist(file)); }
    catch (failure) { setChecklistError(failure instanceof Error ? failure.message : t("matrixagents.chat.checklistUnavailable")); }
    finally { setReadingChecklist(false); }
  }

  async function transmit(command: Draft) {
    if (inFlight.current || !canShareOwnerActivity || card?.availability !== "ready") return;
    inFlight.current = true;
    try {
      const accepted = await perform({ ...command, ...binding });
      if (accepted || command.folderProjectId) setAttempt(undefined);
      if (accepted && command.folderProjectId) {
        setPurpose("");
        setChecklist(undefined);
        setProjectId("");
      }
      void act({ action: "status" }).catch(() => {});
    } finally {
      inFlight.current = false;
    }
  }

  function send() {
    if (!canSend || inFlight.current || controlDraft) return;
    const command: Draft = {
      action: "agent-call", roomId, groupRoomId, publicationId, targetKey, requestId: crypto.randomUUID(),
      ...(projectId && { folderProjectId: projectId }), purpose: requestText, ownerReadable: sharedDirect ? true : undefined,
    };
    nearBottom.current = true;
    setAttempt(command);
    if (!projectId) {
      setPurpose("");
      setChecklist(undefined);
    }
    void transmit(command);
  }

  return <MessageActions scope={JSON.stringify([roomId, targetKey])}
    rows={turnRows(calls.map(call => ({ id: call.id, text: call.purpose, reply: call.result })))}>
    <header className="im-header im-conversation-header">
      <button className="im-icon" type="button" aria-label={groupRoomId ? t("matrixagents.chat.backToGroup") : t("matrixagents.chat.backToFriend")} title={groupRoomId ? t("matrixagents.chat.backToGroup") : t("matrixagents.chat.backToFriend")} data-testid="matrix-agent-chat-back" onClick={onBack}><ArrowLeft size={20} /></button>
      <ConversationIdentity name={contact.name} portrait={portrait} testId="matrix-agent-profile-open"
        status={headerStatus}
        className="im-chat-contact-trigger" onOpen={setProfileAnchor} />
      <ChatHistory title={contact.name} timeline={timeline} rows={() => calls.flatMap(call => [
        { id: call.id, text: call.purpose, name: t("timeline.sender.you"), at: call.createdAt },
        ...(call.result ? [{ id: call.id + "-reply", text: call.result, name: call.agentName, at: call.createdAt }] : []),
      ])} />
    </header>
    {profileAnchor && <Modal title={t("matrixagents.chat.agentProfile")} className="im-dialog matrix-contact-popover" anchor={profileAnchor} onClose={() => setProfileAnchor(null)}>
      <article className="matrix-contact-card profile-card-surface" data-testid="matrix-agent-profile">
        <header className="matrix-profile-hero profile-card-header">
          <ContactSummary contact={contact}>
            <p dir="auto" data-testid="matrix-agent-profile-owner">{ownerLabel}</p>
            {owner && <p className="matrix-agent-owner-id" dir="ltr" data-testid="matrix-agent-profile-owner-id">{owner.mxid}</p>}
            <ContactLabels agents target={labelTarget} />
          </ContactSummary>
          <button className="im-primary" type="button" data-testid="matrix-agent-profile-back" onClick={() => {
            setProfileAnchor(null);
            requestAnimationFrame(() => composerInput.current?.focus({ preventScroll: true }));
          }}>{t("matrixagents.chat.backToConversation")}</button>
        </header>
        <div className="matrix-agent-profile-access">
          <strong>{card?.availability === "ready" ? card.capability === "read-only" ? t("matrixagents.chat.readOnly") : groupRoomId ? t("matrixagents.chat.callInGroup") : t("matrixagents.chat.canRequest") :
            view?.ready ? t("matrixagents.chat.unavailableNow") : t("matrixagents.chat.checkingAvailability")}</strong>
          {card?.availability === "ready" && !groupRoomId && <p>{t("matrixagents.chat.ownerDecides")}</p>}
          {card && card.skills.length > 0 && <ul className="friends-directory-skills" aria-label={t("matrixagents.chat.publishedSkills")}>
            {card.skills.map(skill => <li key={skill}>{skill}</li>)}
          </ul>}
          {identityShared && <button className="im-text-button" type="button" data-testid="matrix-agent-identity-open"
            onClick={() => { setProfileAnchor(null); setIdentityOpen(true); }}>{t("matrixagents.chat.viewIdentityFiles")}</button>}
        </div>
      </article>
    </Modal>}
    {identityOpen && <IdentityEditor roomId={roomId} card={card} outbox={view?.identityOutbox ?? []} perform={perform} pending={pending} error={error}
      templateRuntimes={view?.templateRuntimes} act={act} onImported={onImported} onClose={() => setIdentityOpen(false)} />}
    <div className="im-timeline matrix-agent-timeline" ref={timeline} data-testid="matrix-agent-chat" aria-live="polite"
      onScroll={event => { const node = event.currentTarget; nearBottom.current = node.scrollHeight - node.clientHeight - node.scrollTop < 100; }}>
      {showShareCard && <section className={`matrix-agent-share-card${hasSharedCalls ? " is-confirmed" : ""}`} data-testid="matrix-agent-owner-disclosure">
        <span className="matrix-agent-lock" aria-hidden="true"><LockKeyhole size={18} /></span>
        <div className="matrix-agent-share-copy">
          {!hasSharedCalls && <strong>{t("matrixagents.conversation.title", { name: contact.name })}</strong>}
          <p>{t("matrixagents.chat.ownerDisclosure", { friend: friendName })}</p>
          {!hasSharedCalls && ready && !calls.length && <p>{t("matrixagents.chat.firstQuestion")}</p>}
          <label className="matrix-agent-consent">
            <input type="checkbox" data-testid="matrix-agent-owner-consent" checked={hasSharedCalls || shareAcknowledged} disabled={hasSharedCalls}
              onChange={event => setShareAcknowledged(event.target.checked)} />
            {t("matrixagents.chat.shareConsent")}
          </label>
        </div>
      </section>}
      {!calls.length && !groupRoomId && ready && !showShareCard && <div className="matrix-agent-welcome">
        <span className="matrix-agent-lock"><LockKeyhole size={20} aria-hidden="true" /></span>
        <h2>{t("matrixagents.conversation.title", { name: contact.name })}</h2>
        <p>{t("matrixagents.chat.firstQuestion")}</p>
      </div>}
      {calls.map(call => <div className="matrix-agent-turn" key={call.id} data-testid="matrix-agent-call-result">
        <ChatBubble incoming={false} label={t("card.message.yours")} testId="im-message" messageId={call.id}
          actions={<MessageTools><CopyMessageButton messageId={call.id + "/question"} text={call.purpose} onError={setCopyError} /></MessageTools>}>
          <RichText text={call.purpose} />
        </ChatBubble>
        {call.state !== "succeeded" && <p className="matrix-agent-delivery" data-approval-state={call.state ?? undefined} role="status">
          {callDeliveryText(call)}
        </p>}
        {call.result && <ChatBubble incoming label={t("matrixagents.chat.replyLabel", { name: call.agentName })} testId="im-message" messageId={`${call.id}-reply`} contactId={targetKey}
          avatar={<button type="button" className="im-peer-message-contact" data-testid="matrix-agent-message-profile"
            aria-label={t("matrixagents.chat.viewProfile", { name: call.agentName })} aria-haspopup="dialog" onClick={event => setProfileAnchor(event.currentTarget)}>{portrait}</button>}
          actions={<MessageTools><CopyMessageButton messageId={call.id + "/reply"} text={call.result} onError={setCopyError} onCopied={() => setCopyError("")} /></MessageTools>}>
          <strong className="matrix-agent-result-author" data-testid="matrix-agent-result-author">{call.agentName}</strong>
          <div data-testid="matrix-agent-result-text"><RichText text={call.result} /></div>
          {call.projectSave ? <small className="im-field-hint" data-testid="matrix-agent-project-receipt">
            {t("matrixagents.chat.savedToProject", { project: call.projectSave.projectName, file: call.projectSave.filename })}
          </small> : !call.folder && bridge && callerAccount && !groupRoomId && view?.ready && call.state === "succeeded" &&
            <button type="button" className="im-text-button" data-testid="matrix-agent-project-save" disabled={pending}
              onClick={() => void perform({ action: "agent-project-save", roomId, requestId: call.id, targetKey, ...binding })}>
              {t("matrixagents.chat.saveToProject")}
            </button>}
        </ChatBubble>}
        {call.folder && <CallerFolderReview call={call} pending={pending} review={(choice, draftId) =>
          void perform({ action: "agent-folder-review", roomId, requestId: call.id, targetKey, choice, draftId, ...binding })} />}
        {view?.ready && call.canRetry !== false && (!call.state || retryableCallStates.includes(call.state)) && Date.now() - call.createdAt <= 86_400_000 &&
          (!call.sentAt || Date.now() - call.sentAt >= 30_000) &&
          <button type="button" className="im-text-button matrix-agent-retry" data-testid="matrix-agent-retry" disabled={pending}
            onClick={() => void perform({ action: "agent-call", roomId, groupRoomId, requestId: call.id, publicationId, targetKey, purpose: call.purpose, ownerReadable: call.ownerReadable, ...binding })}>{call.state ? t("matrixagents.chat.checkStatusAgain") : t("card.pending.retry")}</button>}
      </div>)}
      {attempt && !attempt.folderProjectId && !calls.some(call => call.id === attempt.requestId) && <ChatBubble incoming={false} label={t("card.pending.label")} testId="matrix-agent-pending-message">
        <p className="im-pending-chat-text">{attempt.purpose}</p>
        {!pending && <p className="im-message-notice" role="status">{t("card.pending.unconfirmed")}</p>}
        {!pending && <>
          <button className="im-text-button" type="button" onClick={() => void transmit(attempt)}>{t("card.pending.retry")}</button>
          <button className="im-text-button" type="button" onClick={() => setAttempt(undefined)}>{t("matrixagents.chat.removePending")}</button>
        </>}
      </ChatBubble>}
    </div>
    <div className="im-composer-area">
      {(error || copyError || checklistError || requestTooLong) && <p className="im-error" role="alert">
        {error || copyError || checklistError || t("matrixagents.chat.requestTooLong")}
      </p>}
      {!groupRoomId && ready && !sharedDirect && <p className="im-composer-hint">
        {t("matrixagents.chat.shareUnsupported")}
      </p>}
      {projectId && !canUseFolder && <button type="button" data-testid="matrix-agent-folder-clear" className="im-text-button"
        onClick={() => setProjectId("")}>{t("matrixagents.folder.clearUnavailable")}</button>}
      {canPickChecklist && checklist && <section className="matrix-agent-checklist" data-testid="matrix-agent-checklist-preview">
        <div><strong>{checklist.name}</strong><button type="button" className="im-text-button" data-testid="matrix-agent-checklist-remove"
          disabled={pending || readingChecklist} onClick={() => { setChecklist(undefined); setChecklistError(""); }}>{t("social.editor.remove")}</button></div>
        <pre>{checklist.text}</pre>
        <small>{t("matrixagents.chat.checklistBody")}</small>
      </section>}
      {controlDraft && <p className="im-composer-hint" role="status" data-testid="matrix-agent-control-notice">{controlCharactersNotice()}
        <button type="button" className="im-text-button" data-testid="matrix-agent-control-cleanup" onClick={() => {
          setPurpose(stripControlCharacters(purpose));
          composerInput.current?.focus();
        }}>{t("friends.chat.cleanControl")}</button></p>}
      <form data-testid="matrix-agent-call-form" onSubmit={event => { event.preventDefault(); void send(); }}>
        <ChatComposer tools={<>
          <CallerFolderPicker value={projectId} onChange={setProjectId} disabled={folderDisabled}
            disabledHint={!canUseFolder ? t("matrixagents.chat.folderUnavailable") : undefined} />
          <input hidden type="file" accept=".txt,.md" ref={checklistPicker} data-testid="matrix-agent-checklist-file"
            onChange={event => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; void selectChecklist(file); }} />
          <button type="button" className="im-icon" data-testid="matrix-agent-checklist-open"
            aria-label={canPickChecklist ? t("matrixagents.chat.attachChecklist") : t("matrixagents.chat.checklistUnavailableHere")}
            title={canPickChecklist ? t("matrixagents.chat.attachChecklist") : t("matrixagents.chat.checklistUnavailableHere")}
            disabled={checklistDisabled} onClick={() => checklistPicker.current?.click()}><ListChecks size={18} aria-hidden="true" /></button>
          <ComposerEmojiButton input={composerInput} onChange={setPurpose} disabled={composerLocked} />
        </>} send={<ChatSendButton testId="matrix-agent-call-submit" label={application ? t("matrixagents.chat.sendRequest") : t("message.send.label")} disabled={!canSend} sending={pending} />}>
          <textarea ref={composerInput} aria-label={t("matrixagents.chat.messageLabel", { name: contact.name })} placeholder={composerPlaceholder}
            data-testid="matrix-agent-call-purpose" value={purpose} maxLength={matrixAgentRequestLimit} rows={1} disabled={composerLocked}
            onChange={event => setPurpose(event.target.value)} onKeyDown={submitComposerOnEnter} />
        </ChatComposer>
      </form>
    </div>
  </MessageActions>;
}

function IdentityEditor({ roomId, card, outbox, perform, pending, error, templateRuntimes, act, onImported, onClose }: {
  roomId: string; card?: FederatedRemoteAgentCard; outbox: AgentIdentityOutbox[]; perform(command: MatrixAgentCommand): Promise<boolean>;
  pending: boolean; error: string; templateRuntimes?: AgentTemplateRuntime[]; act: MatrixAction; onImported(contactId: string): void; onClose(): void;
}) {
  useI18n();
  const [importOpen, setImportOpen] = useState(card?.allowTemplateImport === true);
  const [draft, setDraft] = useState<{ original: SharedAgentIdentityFile; proposalId: string; text: string }>();
  const original = draft?.original;
  const stale = original && !card?.identityFiles?.some(file => file.path === original.path && file.revision === original.revision && file.shareId === original.shareId);
  const stateIds = { pending: "matrixagents.identity.stateReviewing", approved: "artifactworkspace.status.accepted",
    rejected: "approvals.status.rejected", conflict: "matrixagents.identity.stateConflict", expired: "matrixagents.identity.stateExpired" } as const satisfies Record<string, MessageId>;
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!card || !draft || stale || pending || draft.text === draft.original.text || new TextEncoder().encode(draft.text).length > 2048) return;
    const { original, text, proposalId } = draft;
    if (await perform({ action: "agent-identity-propose", roomId, targetKey: card.targetKey,
      proposal: { id: proposalId, publicationId: card.publicationId, path: original.path, shareId: original.shareId, expectedRevision: original.revision, text } })) setDraft(undefined);
  };
  return <Modal title={card ? importOpen ? t("agentprofile.fork.title") : t("matrixagents.identity.ofAgent", { name: card.name }) : t("matrixagents.identity.agentIdentity")} className="im-dialog im-friends-dialog im-friends-center im-template-dialog" onClose={onClose}>
    <div className="friends-panel" data-testid="matrix-agent-identity-editor">
      {importOpen && card && <div className="matrix-fork-source"><strong dir="auto">{card.name}</strong>
        <p>{t("agentprofile.fork.note")}</p></div>}
      {card?.identityFiles?.map(file => <details open={importOpen} className="friends-card" key={file.path}>
        <summary data-testid="matrix-agent-identity-file">{fileRevision(file.path, file.revision)}</summary><pre className="matrix-agent-text">{file.text}</pre>
        <button type="button" className="friends-button" data-testid="matrix-agent-identity-edit" disabled={pending}
          onClick={() => setDraft({ original: file, proposalId: crypto.randomUUID(), text: file.text })}>{t("matrixagents.identity.proposeChange")}</button>
      </details>)}
      {!card?.identityFiles?.length && <p role="status">{t("matrixagents.identity.noneShared")}</p>}
      {card?.allowTemplateImport && !importOpen && <button type="button" className="friends-button" data-testid="matrix-agent-template-open"
        disabled={pending} onClick={() => setImportOpen(true)}>{t("agentprofile.fork.open")}</button>}
      {importOpen && (card?.allowTemplateImport ? <AgentTemplateForm roomId={roomId} card={card} runtimes={templateRuntimes ?? []} act={act}
        onImported={contactId => { onClose(); onImported(contactId); }} onCancel={() => setImportOpen(false)} />
        : <p role="status">{t("matrixagents.identity.templateWithdrawn")}</p>)}
      {draft && <form className="friends-field" onSubmit={event => void submit(event)}>
        <label>{draft.original.path}<textarea data-testid="matrix-agent-identity-text" rows={8} value={draft.text} disabled={pending || !!stale}
          onChange={event => setDraft({ ...draft, text: event.target.value, proposalId: crypto.randomUUID() })} /></label>
        {stale && <small role="status">{t("matrixagents.identity.staleShared")}</small>}
        <button type="submit" className="friends-button primary" data-testid="matrix-agent-identity-send" disabled={pending || !!stale || draft.text === draft.original.text ||
          new TextEncoder().encode(draft.text).length > 2048}>{t("matrixagents.identity.sendToOwner")}</button>
      </form>}
      {outbox.map(({ targetKey, sentAt, state, ...proposal }) => <div key={proposal.id} className="friends-row" data-testid="matrix-agent-identity-status">
        <span>{proposal.path} · {state ? t(stateIds[state]) : t("matrixagents.identity.waitingDevice")}</span>
        {!state && (!sentAt || Date.now() - sentAt >= 30_000) && card?.identityFiles?.some(file => file.path === proposal.path && file.revision === proposal.expectedRevision && file.shareId === proposal.shareId) &&
          <button className="friends-text" type="button" data-testid="matrix-agent-identity-retry" disabled={pending}
            onClick={() => void perform({ action: "agent-identity-propose", roomId, targetKey, proposal })}>{t("card.pending.retry")}</button>}
      </div>)}
      {error && <p className="friends-error" role="alert">{error}</p>}
    </div>
  </Modal>;
}

function AgentTemplateForm({ roomId, card, runtimes, act, onImported, onCancel }: {
  roomId: string; card: FederatedRemoteAgentCard; runtimes: AgentTemplateRuntime[]; act: MatrixAction;
  onImported(contactId: string): void; onCancel(): void;
}) {
  useI18n();
  const [name, setName] = useState(card.name);
  const [project, setProject] = useState("");
  const [choosing, setChoosing] = useState(false);
  const [templateKey] = useState(card.templateKey ?? "");
  const [runtime, setRuntime] = useState<AgentTemplateRuntime["id"] | "">(runtimes.find(item => item.id === "codex")?.id ?? runtimes[0]?.id ?? "");
  const [editingOptions, setEditingOptions] = useState(!runtime);
  const [files, setFiles] = useState(() => (card.identityFiles ?? []).map(({ path, revision, shareId }) => ({ path, revision, shareId })));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const attempt = useRef<{ signature: string; requestId: string } | undefined>(undefined);
  const stale = !templateKey || card.templateKey !== templateKey;
  const runtimeAvailable = runtime && runtimes.some(item => item.id === runtime);
  const supportsDirectory = runtime && !runtime.startsWith("model_");
  const choosingProject = supportsDirectory && choosing;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending || choosingProject || !runtimeAvailable || !runtime || !name.trim() || !files.length || stale) return;
    const draft = { publicationId: card.publicationId, targetKey: card.targetKey, templateKey, name: name.trim(), localAgentId: runtime, files, ...(supportsDirectory && project && { workingProjectId: project }) };
    const signature = JSON.stringify(draft);
    const requestId = attempt.current?.signature === signature ? attempt.current.requestId : crypto.randomUUID();
    attempt.current = { signature, requestId };
    const input: AgentTemplateImport = { ...draft, requestId };
    setPending(true); setError("");
    try {
      const receipt = await act({ action: "agent-template-import", roomId, input });
      if (!receipt.importedAgent) throw new Error(t("matrixagents.template.resultUnconfirmed"));
      onImported(receipt.importedAgent.contactId);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : t("matrixagents.template.createFailed"));
    } finally { setPending(false); }
  }

  return <form className="im-agent-import" data-testid="matrix-agent-template-form" onSubmit={event => void submit(event)}>
    <small>{t("agentprofile.fork.review")}</small>
    {supportsDirectory && desktopBridge()?.chooseExecutionProject && <TemplateDirectory value={project} onChange={setProject} onBusy={setChoosing} disabled={pending} />}
    <details open={editingOptions} onToggle={event => setEditingOptions(event.currentTarget.open)}>
      <summary data-testid="matrix-agent-template-options">{runtimes.find(item => item.id === runtime)?.name ?? t("matrixagents.template.runnerFallback")}{t("connections.run.separator")}{t("matrixagents.template.instructionCount", { count: files.length })}{t("connections.run.separator")}{t("matrixagents.template.editSetup")}</summary>
      <label>{t("matrixagents.template.newAgentName")} <input data-testid="matrix-agent-template-name" value={name} maxLength={80} disabled={pending} onChange={event => setName(event.target.value)} /></label>
      <label>{t("agentprofile.fork.runtime")} <select data-testid="matrix-agent-template-runtime" value={runtime} disabled={pending} onChange={event => {
        if (event.target.value.startsWith("model_")) { setProject(""); setChoosing(false); }
        setRuntime(event.target.value as AgentTemplateRuntime["id"] | "");
      }}>
        <option value="">{t("matrixagents.template.chooseRunner")}</option>{runtimes.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
      {!runtimes.length && <small>{t("agentprofile.fork.unavailable")}</small>}
      <fieldset className="friends-options" disabled={pending}>
        <legend>{t("matrixagents.template.identityLegend")}</legend>
        {card.identityFiles?.map(({ path, revision, shareId }) => <label key={path}>
          <input type="checkbox" data-testid="matrix-agent-template-file" checked={files.some(file => file.path === path && file.revision === revision && file.shareId === shareId)}
            onChange={event => setFiles([...files.filter(file => file.path !== path), ...(event.target.checked ? [{ path, revision, shareId }] : [])])} />{fileRevision(path, revision)}
        </label>)}
      </fieldset>
    </details>
    {stale && <small role="status">{t("matrixagents.template.staleTemplate")}</small>}
    {error && <p className="friends-error" role="alert">{error}</p>}
    <div className="friends-actions">
      <button type="submit" className="friends-button primary" data-testid="matrix-agent-template-create" disabled={pending || Boolean(choosingProject) || !name.trim() || !runtimeAvailable || !files.length || stale}>{t("agentprofile.fork.create")}</button>
      <button type="button" className="friends-text" disabled={pending} onClick={onCancel}>{t("common.cancel")}</button>
    </div>
  </form>;
}
