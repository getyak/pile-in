import { WebConversationOptions } from "./WebConversationOptions";
import { useActionFeedback } from "./use-action-feedback";
import { MessageTools } from "./MessageTools";
import { communityHost } from "./community-host";
import { isSharedAgentHarness } from "../server/local-harness.mjs";
import { memberServer, serverLabel } from "../../desktop/src/shared/group-directory";
import { ChatHistory } from "./ChatHistory";
import { FriendHistoryControl } from "./FriendHistory";
import { MatrixGroupInfo, groupPortraits } from "./MatrixGroupInfo";
import { GroupJoin } from "./GroupJoin";
import { MessageActions, ForwardDraft } from "./MessageActions";
import type { FederatedRemoteAgentCard } from "./federated-agent-contract";
import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode, type RefObject } from "react";
import * as Popover from "@radix-ui/react-popover";
import { ArrowDown, ArrowLeft, ChevronRight, Copy, Ellipsis, LockKeyhole, MessageCircle, Reply, Bot, UserPlus, Users } from "lucide-react";
import { t, type MessageId } from "@agentstudio/i18n";
import { isMatrixInvitation, isMatrixOutgoingRequest, matrixAgentCardBody, matrixContactCardBody, matrixReactionEmoji, type MatrixCommand, type MatrixMessage, type MatrixReactionEmoji, type MatrixRoomSummary, type MatrixSnapshot } from "./matrix-contract";
import type { PersonalDesktopBridge } from "./desktop-contract";
import { MatrixAgents, MatrixFriendAgentProfile, MatrixGroupAgentPanel, type MatrixAgentTarget } from "./MatrixAgents";
import { Avatar, friendPersonPortrait } from "./ContactAvatar";
import { ChatPinButton, ChatPins } from "./ChatPins";
import { ChatBubble, CopyMessageButton } from "./ChatMessage";
import { ContactSummary, ConversationIdentity } from "./MessengerIdentity";
import { Modal } from "./ConversationPanels";
import { messageSource } from "./chat-web-link";
import { ChatWebLink } from "./ChatWebLink";
import { GroupInvitationMessage } from "./GroupInvitationMessage";
import { MatrixMediaMessage, type MatrixMediaDrafts } from "./MatrixMedia";
import { MatrixMentionText } from "./MatrixMentionText";
import { readMatrixDisplayMentions } from "./matrix-mentions";
import { MatrixChatComposer, type MatrixMentionPerson } from "./MatrixChatComposer";
import { MatrixAgentCard, MatrixSharedContactCard, type MatrixAgentCardContext } from "./MatrixAgentCard";
import { MessageReactionChips, MessageReactionPicker } from "./MessageReactions";
import { peerMessageDay, peerMessageTime, startsPeerMessageDay } from "./peer-message-time";
import { useI18n } from "./use-i18n";
import { matrixDraftKey, updateMatrixDraft, useMatrixDraft } from "./matrix-draft";
import { FederatedAgentSelector } from "./FederatedAgentCards";
import { defaultFederatedAgentSelections, type FederatedAgentCandidate, type FederatedAgentConversation, type FederatedAgentSelection, type FederatedApproval } from "./federated-agent-contract";
import type { Contact } from "./types";
import "./friends.css";
import "./peer-message.css";
import "./matrix-chat.css";
import "./matrix-contact-card.css";
import { MatrixContactPreferences } from "./MatrixContactPreferences";

export type MatrixAction = (command: MatrixCommand) => Promise<MatrixSnapshot>;

export function useMatrix(bridge?: PersonalDesktopBridge) {
  const { locale } = useI18n();
  const [snapshot, setSnapshot] = useState<MatrixSnapshot>();
  const latest = useRef<MatrixSnapshot | undefined>(undefined);
  const identityEpoch = useRef(0);
  const [agentInbox, setAgentInbox] = useState<{ mxid: string; rows: FederatedAgentConversation[] }>();
  const [agentApprovals, setAgentApprovals] = useState<{ mxid: string; rows: FederatedApproval[] }>();
  const [agentProfile, setAgentProfile] = useState<{ mxid: string; rows: NonNullable<MatrixSnapshot["profileAgents"]> }>();
  const publish = useCallback((next: MatrixSnapshot) => {
    latest.current = next;
    setSnapshot(next);
  }, []);
  const act = useCallback(async (command: MatrixCommand) => {
    if (!bridge?.matrix) throw new Error(t("matrixconversations.error.noMatrixConnection"));
    const epoch = identityEpoch.current;
    const result = await bridge.matrix(command);
    if (epoch !== identityEpoch.current) throw new Error(t("matrixconversations.error.accountChanged"));
    if (command.action === "media-preview" || command.action === "media-save" || command.action === "friend-preview" || command.action === "pin-open" || result.ownAgentSendRejection) return result;
    publish(result);
    if (!result.account) setAgentApprovals(undefined);
    else if (result.agentApprovals) setAgentApprovals({ mxid: result.account.mxid, rows: result.agentApprovals });
    if (!result.account) setAgentInbox(undefined);
    else if (result.agentConversations) setAgentInbox({ mxid: result.account.mxid, rows: result.agentConversations });
    if (!result.account) setAgentProfile(undefined);
    else if (result.profileAgents) setAgentProfile({ mxid: result.account.mxid, rows: result.profileAgents });
    else if (command.action === "status" && result.state === "ready") setAgentProfile(undefined);
    return result;
  }, [bridge, publish]);
  const signedIn = Boolean(snapshot?.account);
  useEffect(() => {
    if (!bridge?.matrix) return;
    let inFlight = false;
    let queued = false;
    let disposed = false;
    const reconnecting: MatrixSnapshot = { state: "offline", rooms: [], notice: t("matrixconversations.status.reconnecting") };
    const forgetManaged = () => {
      identityEpoch.current++;
      publish(reconnecting);
      setAgentApprovals(undefined);
      setAgentInbox(undefined);
      setAgentProfile(undefined);
    };
    const refresh = async () => {
      if (inFlight) { queued = true; return; }
      inFlight = true;
      const epoch = identityEpoch.current;
      try { await act({ action: "status" }); }
      catch {
        if (!disposed && epoch === identityEpoch.current) {
          if (latest.current?.account?.managed) forgetManaged();
          else publish({ ...latest.current, ...reconnecting,
            rooms: latest.current?.rooms.map(({ peerPresence: _stale, ...room }) => room) ?? [] });
        }
      } finally {
        inFlight = false;
        if (queued && !disposed) { queued = false; void refresh(); }
      }
    };
    const update = () => void refresh();
    if (!signedIn) update();
    const unsubscribe = bridge.onMatrixChanged?.(update);
    const unsubscribeFriends = bridge.onChanged(change => {
      const account = latest.current?.account;
      if (!change?.friendsAccountChanged || account && !account.managed) return;
      forgetManaged();
      update();
    });
    const timer = signedIn ? window.setInterval(() => { if (!document.hidden) update(); }, 10000) : undefined;
    return () => { disposed = true; unsubscribe?.(); unsubscribeFriends?.(); window.clearInterval(timer); };
  }, [act, bridge, locale, publish, signedIn]);
  return { enabled: Boolean(bridge?.matrix), snapshot, act,
    profileAgents: agentProfile && agentProfile.mxid === snapshot?.account?.mxid ? agentProfile.rows : undefined,
    agentApprovals: agentApprovals && agentApprovals.mxid === snapshot?.account?.mxid ? agentApprovals.rows : [],
    agentConversations: agentInbox && agentInbox.mxid === snapshot?.account?.mxid ? agentInbox.rows : [] };
}

export function useManagedMatrix(act: MatrixAction, accountScope: string | undefined, autoConnect: boolean) {
  const attempted = useRef<string | undefined>(undefined);
  const { state, run } = useActionFeedback(2400, { scope: accountScope, keepFailure: true });
  const progress = state === "busy" ? "connecting" : state === "failed" ? "failed" : "idle";
  const connect = useCallback(() => run(async () => {
    const result = await act({ action: "connect-managed" });
    return result.state === "offline" || result.state === "signed-out" ? "failed" : "idle";
  }), [act, run]);
  const pauseAutoConnect = () => { attempted.current = accountScope; };
  useEffect(() => {
    if (!accountScope) { attempted.current = undefined; return; }
    if (!autoConnect || progress === "connecting" || attempted.current === accountScope) return;
    attempted.current = accountScope;
    void connect().catch(() => { /* The Friends panel offers a retry. */ });
  }, [autoConnect, connect, accountScope, progress]);
  return { connect, progress, pauseAutoConnect };
}

function matrixNickname(name?: string, mxid?: string) {
  const cleanName = name?.trim();
  if (cleanName && !/^@[^\s:]+:\S+$/.test(cleanName)) {
    return cleanName.replace(/\s+\(@[^\s:]+:\S+\)$/, "");
  }
  return /^@([^\s:]+):/.exec(mxid ?? cleanName ?? "")?.[1];
}

function matrixMemberName(name: string | undefined, peer: string) {
  const nickname = matrixNickname(name, peer);
  return nickname && !/^@?ar_[a-f0-9]{64}$/i.test(nickname) ? nickname : t("contacts.member.fallback");
}

export function matrixRoomName(room: MatrixRoomSummary, useAlias = true, official = false) {
  if (room.kind === "group") return official ? t("timeline.officialGroupName") : room.title;
  if (useAlias && room.alias) return room.alias;
  return matrixNickname(room.title, room.peerMxid) || t("matrixconversations.fallback.friend");
}

export function isEstablishedMatrixContact(room: MatrixRoomSummary): room is MatrixRoomSummary & { peerMxid: string } {
  return room.kind === "contact" && Boolean(room.peerMxid && room.encrypted && room.membership === "join" &&
    room.accepted && !room.primaryContactRoomId && room.peerMembership !== "leave");
}

const matrixAgentCallStates = {
  pending: "matrixconversations.call.awaitingDevice",
  allowed: "matrixconversations.call.awaitingAnswer",
  running: "matrixconversations.call.answering",
  failed: "matrixconversations.call.answerFailed",
  unknown: "matrixconversations.call.awaitingConfirmation",
  denied: "matrixconversations.call.needsChatPermission",
  expired: "matrixconversations.call.permissionExpired",
  revoked: "matrixconversations.call.permissionRevoked",
} as const satisfies Record<string, MessageId>;

const matrixPresenceLabels = {
  online: "contacts.presence.online",
  offline: "contacts.presence.offline",
  unavailable: "matrixconversations.presence.unavailable",
} as const satisfies Record<string, MessageId>;

export function matrixPeer(room: MatrixRoomSummary) {
  const state = room.peerPresence;
  const presence = state === "online" || state === "offline" ? { state, deviceName: "" } : undefined;
  return { id: room.peerMxid ?? room.id, name: matrixRoomName(room), kind: "human" as const, color: "teal", presence };
}

function MatrixPresenceText({ room }: { room: MatrixRoomSummary }) {
  useI18n();
  return room.peerPresence && <small className="matrix-contact-presence" data-testid="matrix-contact-presence"
    data-state={room.peerPresence}>{t(matrixPresenceLabels[room.peerPresence])}</small>;
}

export function MatrixRoomRow({ room, selected, onOpen, contactRow = false }: {
  room: MatrixRoomSummary; selected?: boolean; onOpen(): void; contactRow?: boolean;
}) {
  useI18n();
  const isGroup = room.kind === "group";
  const name = matrixRoomName(room);
  const displayName = contactRow && room.alias ? matrixRoomName(room, false) : undefined;
  return <button type="button" className={`im-chat-row ${contactRow ? "matrix-directory-row" : ""} ${selected ? "selected" : ""}`}
    data-testid={contactRow ? "matrix-contact-row" : "matrix-room-row"} aria-current={selected || undefined} onClick={onOpen}>
    {isGroup ? <Avatar group members={groupPortraits(room)} /> :
      <Avatar contact={matrixPeer(room)} />}
    <span className="im-row-copy">
      <strong dir="auto">{name}</strong>
      {isGroup ? <small>{t("approvals.relationship.matrixGroup")}</small> : displayName && displayName !== name ? <small dir="auto">{displayName}</small>
        : !contactRow && room.lastMessage && <small>{room.lastMessage}</small>}
      {contactRow && <MatrixPresenceText room={room} />}
    </span>
    {isGroup && room.encrypted && <LockKeyhole size={14} className="im-muted" aria-label={t("chatlist.row.encrypted")} />}
    {(isGroup || contactRow) && <ChevronRight size={15} className="im-muted" aria-hidden="true" />}
  </button>;
}

function MatrixNameEditor({ name, label, fieldLabel = label, hint, testId, optional, icon, save }: {
  name: string; label: string; fieldLabel?: string; hint: string; testId: string; optional?: boolean;
  icon?: ReactNode; save(name: string): Promise<unknown>;
}) {
  useI18n();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(name);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);
  const close = () => {
    setEditing(false);
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  };
  if (!editing) return <button ref={trigger} type="button" className="friends-text matrix-edit-name" data-testid={testId} onClick={() => {
    setDraft(name); setError(""); setEditing(true);
  }}>{icon}{label}</button>;
  return <form className="friends-field matrix-name-editor" data-testid={`${testId}-form`} onSubmit={async event => {
    event.preventDefault();
    setPending(true); setError("");
    try { await save(draft.trim()); close(); }
    catch (failure) { setError(displayError(failure)); }
    finally { setPending(false); }
  }}>
    <label className="friends-field">{fieldLabel}<input autoFocus data-testid={`${testId}-input`} maxLength={80}
      required={!optional} value={draft} onChange={event => setDraft(event.target.value)} disabled={pending} /></label>
    <small>{hint}</small>
    {error && <p className="friends-error" role="alert">{error}</p>}
    <div className="friends-actions">
      <button type="submit" className="friends-button primary" data-testid={`${testId}-save`} disabled={pending || (!optional && !draft.trim())}>{t("common.save")}</button>
      <button type="button" className="friends-text" data-testid={`${testId}-cancel`} disabled={pending} onClick={close}>{t("common.cancel")}</button>
    </div>
  </form>;
}

function MatrixPreviewNames({ names, open }: { names: string[]; open?(): void }) {
  useI18n();
  if (!names.length) return null;
  return <section className="matrix-agent-preview" data-testid="matrix-contact-agent-preview" aria-label={t("matrixconversations.preview.sharedAgents")}>
    <div className="matrix-agent-preview-header"><Bot size={16} aria-hidden="true" /><strong>{t("matrixconversations.preview.sharedAgents")}</strong>
      {open && <button type="button" className="friends-text" data-testid="matrix-contact-agent-preview-open" onClick={open}>{t("webworkspace.empty.viewAgents")}</button>}</div>
    <ul>{names.map(name => <li key={name} dir="auto">{name}</li>)}</ul>
  </section>;
}

export function MatrixContactCard({ room, account, deviceId, act, bridge, onChat, onAgents, onOpenAgent, onImported }: {
  room: MatrixRoomSummary; account?: string; deviceId?: string; act: MatrixAction; bridge?: PersonalDesktopBridge;
  onChat(): void; onAgents(): void; onOpenAgent(target: MatrixAgentTarget): void; onImported(contactId: string): void;
}) {
  useI18n();
  useEffect(() => { void act({ action: "contact-preview-view", roomId: room.id }).catch(() => {}); }, [act, room.id]);
  const contact = matrixPeer(room);
  const displayName = room.alias ? matrixRoomName(room, false) : undefined;
  const server = memberServer(room.peerMxid ?? "");
  const [moreOpen, setMoreOpen] = useState(false);
  const [copyStatus, setCopyStatus] = useState("");
  async function copyAccount() {
    if (!room.peerMxid) return;
    try {
      if (bridge?.copyMatrixAccount) await bridge.copyMatrixAccount(room.peerMxid);
      else await navigator.clipboard.writeText(room.peerMxid);
      setCopyStatus(t("matrixconversations.copy.accountCopied"));
    } catch { setCopyStatus(t("matrixconversations.copy.accountFailed")); }
  }
  return <article className="matrix-contact-card profile-card-surface" data-testid="matrix-contact-card">
    <header className="matrix-profile-hero matrix-person-profile profile-card-header">
      <ContactSummary contact={contact}>
        <MatrixPresenceText room={room} />
      </ContactSummary>
      <div className="matrix-person-actions">
        <button className="im-primary" type="button" data-testid="matrix-contact-send" onClick={onChat}><MessageCircle size={16} aria-hidden="true" />{t("profile.preview.message")}</button>
        <Popover.Root open={moreOpen} onOpenChange={setMoreOpen}>
          <Popover.Trigger className="im-icon" aria-label={t("contacts.editor.moreInfo")} title={t("contacts.editor.moreInfo")} data-testid="matrix-contact-account-toggle">
            <Ellipsis size={18} aria-hidden="true" />
          </Popover.Trigger>
          <Popover.Content className="matrix-contact-settings" align="end" sideOffset={6} collisionPadding={12} aria-label={t("contacts.editor.moreInfo")}
            data-testid="matrix-contact-account" onEscapeKeyDown={event => { event.preventDefault(); setMoreOpen(false); }}
            onCloseAutoFocus={() => setCopyStatus("")}>
            <dl className="matrix-contact-facts">
              {displayName && displayName !== contact.name && <><dt>{t("matrixconversations.contact.originalName")}</dt><dd dir="auto">{displayName}</dd></>}
              {room.peerMxid && <><dt>Matrix ID</dt><dd className="matrix-account-copy">
                <bdi dir="ltr" data-testid="matrix-contact-mxid">{room.peerMxid}</bdi>
                <button type="button" className="im-icon" data-testid="matrix-contact-copy" aria-label={t("matrixconversations.copy.fullAccount")} title={t("matrixconversations.copy.fullAccount")}
                  onClick={() => void copyAccount()}><Copy size={14} aria-hidden="true" /></button>
              </dd></>}
              {server && <><dt>{t("matrixconversations.contact.server")}</dt><dd><bdi dir="ltr" data-testid="matrix-contact-server" title={serverLabel(server) === server ? undefined : server}>{serverLabel(server)}</bdi></dd></>}
            </dl>
            {copyStatus && <p className="matrix-copy-status" role="status" data-testid="matrix-contact-copy-status">{copyStatus}</p>}
            <MatrixContactPreferences key={JSON.stringify([account, deviceId, room.peerMxid, room.id])}
              room={room} account={account} deviceId={deviceId} act={act} />
            <button className="matrix-contact-agent-link" type="button" data-testid="matrix-contact-agent-directory"
              onClick={() => { setMoreOpen(false); onAgents(); }}>
              <Bot size={15} aria-hidden="true" />{t("matrixconversations.action.sharingAndEncryption")}<ChevronRight size={15} aria-hidden="true" />
            </button>
          </Popover.Content>
        </Popover.Root>
      </div>
    </header>
    <MatrixAgents roomId={room.id} act={act} bridge={bridge} onImported={onImported} directoryOnly legacyPreviewNames={room.agentPreview}
      onOpenAgent={card => onOpenAgent({ roomId: room.id, publicationId: card.publicationId, targetKey: card.targetKey, name: card.name, avatar: card.avatar })} />
  </article>;
}

export function MatrixMemberCard({ peer, name, relationship, account, deviceId, act, onOpenRequest }: {
  peer: string; name?: string; relationship?: MatrixRoomSummary; account?: string; deviceId?: string;
  act: MatrixAction; onOpenRequest?(roomId: string): void;
}) {
  useI18n();
  const displayName = matrixMemberName(name, peer);
  const [showAccount, setShowAccount] = useState(false);
  const incoming = relationship && isMatrixInvitation(relationship);
  const outgoing = relationship && isMatrixOutgoingRequest(relationship);
  const [confirm, setConfirm] = useState(false);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const request = useRef(false);
  const addButton = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const wasConfirming = useRef(false);
  useLayoutEffect(() => {
    if (confirm) cancelButton.current?.focus();
    else if (wasConfirming.current) addButton.current?.focus();
    wasConfirming.current = confirm;
  }, [confirm]);
  useLayoutEffect(() => {
    if (!confirm || sending) return;
    // The dialog's close button is a sibling of the card and can also receive Escape.
    const dialog = cancelButton.current?.closest("dialog");
    function cancelPreview(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.isComposing || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      setConfirm(false);
    }
    dialog?.addEventListener("keydown", cancelPreview);
    return () => dialog?.removeEventListener("keydown", cancelPreview);
  }, [confirm, sending]);
  async function add() {
    if (!account || !deviceId || request.current) return;
    request.current = true;
    setSending(true);
    setError("");
    try {
      await act({ action: "friend-request", mxid: peer, expectedAccount: account, expectedDeviceId: deviceId });
      setSent(true);
      setConfirm(false);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : t("matrixagentcard.error.requestFailed"));
    } finally {
      request.current = false;
      setSending(false);
    }
  }
  return <article className="matrix-contact-card matrix-member-card profile-card-surface" data-testid="matrix-member-card">
    <button type="button" className="im-icon matrix-member-more" data-testid="matrix-member-account-toggle"
      aria-expanded={showAccount} aria-label={t("contacts.editor.moreInfo")} title={t("contacts.editor.moreInfo")}
      onClick={() => setShowAccount(open => !open)}><Ellipsis size={18} aria-hidden="true" /></button>
    <ContactSummary contact={friendPersonPortrait(peer, displayName)}>
      {showAccount && <p dir="ltr" data-testid="matrix-member-mxid">{peer}</p>}
    </ContactSummary>
    {incoming && relationship ? <button className="im-primary" type="button" data-testid="matrix-member-view-request"
      onClick={() => onOpenRequest?.(relationship.id)}>{t("matrixconversations.action.viewFriendRequest")}</button>
      : outgoing || sent ? <p className="matrix-member-status" role="status" data-testid="matrix-member-status">{t("matrixagentcard.status.requestSent")}</p>
      : confirm ? <div className="matrix-member-confirm" data-testid="matrix-member-confirm">
        {error && <p role="alert" data-testid="matrix-member-error">{error}</p>}
        <button ref={cancelButton} className="im-secondary" type="button" disabled={sending} data-testid="matrix-member-cancel"
          onClick={() => setConfirm(false)}>{t("common.cancel")}</button>
        <button className="im-primary" type="button" disabled={sending || !account || !deviceId} data-testid="matrix-member-confirm-send"
          onClick={event => {
            // This button replaces Add in place. Ignore the second click of a double-click.
            if (event.detail > 1) cancelButton.current?.focus();
            else void add();
          }}>{sending ? t("matrixagentcard.action.sending") : t("profile.preview.sendRequest")}</button>
      </div>
      : <button ref={addButton} className="im-primary" type="button" data-testid="matrix-member-add" disabled={!account || !deviceId}
        onClick={() => { setError(""); setConfirm(true); }}><UserPlus size={16} aria-hidden="true" />{t("profile.home.addFriend")}</button>}
  </article>;
}

function displayError(error: unknown) {
  const message = error instanceof Error ? error.message : t("matrixconversations.error.actionFailed");
  return message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
}

function MatrixKeyFiles({ act, disabled }: { act: MatrixAction; disabled: boolean }) {
  useI18n();
  const [mode, setMode] = useState<"keys-export" | "keys-import">("keys-export");
  const [passphrase, setPassphrase] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const exporting = mode === "keys-export";
  const clear = () => { setPassphrase(""); setConfirmation(""); };
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending || disabled) return;
    if (exporting && passphrase !== confirmation) { setError(t("matrixconversations.keys.passwordMismatch")); return; }
    const command = { action: mode, passphrase };
    clear();
    setError(""); setNotice(""); setPending(true);
    try { setNotice((await act(command)).notice ?? ""); }
    catch (failure) { setError(displayError(failure)); }
    finally { setPending(false); }
  }
  return <details className="friends-card" onToggle={event => { if (!event.currentTarget.open) clear(); }}>
    <summary data-testid="matrix-keys-open">{t("matrixconversations.keys.restoreHistory")}</summary>
    <form className="friends-field" onSubmit={event => void submit(event)}>
      <label className="friends-field">{t("matrixconversations.keys.roomKeys")}
        <select data-testid="matrix-keys-mode" disabled={pending || disabled} value={mode}
          onChange={event => { setMode(event.target.value === "keys-import" ? "keys-import" : "keys-export"); clear(); setError(""); setNotice(""); }}>
          <option value="keys-export">{t("matrixconversations.keys.exportFromDevice")}</option>
          <option value="keys-import">{t("matrixconversations.keys.importToDevice")}</option>
        </select>
      </label>
      <small>{exporting ? t("matrixconversations.keys.exportHint") : t("matrixconversations.keys.importHint")}</small>
      <label className="friends-field">{t("matrixconversations.keys.filePassword")}
        <input type="password" autoComplete="off" data-testid="matrix-keys-password" value={passphrase} required
          onChange={event => setPassphrase(event.target.value)} minLength={exporting ? 12 : undefined} disabled={pending || disabled} />
      </label>
      {exporting && <label className="friends-field">{t("matrixconversations.keys.confirmPassword")}
        <input type="password" autoComplete="off" data-testid="matrix-keys-confirm" value={confirmation} required
          onChange={event => setConfirmation(event.target.value)} disabled={pending || disabled} />
      </label>}
      <div className="friends-actions"><button type="submit" className="friends-button" data-testid="matrix-keys-submit" disabled={pending || disabled}>
        {exporting ? t("matrixconversations.keys.saveFile") : t("matrixconversations.keys.chooseFile")}
      </button></div>
      {error && <p className="friends-error" role="alert" data-testid="matrix-keys-error">{error}</p>}
      {notice && <small role="status" data-testid="matrix-keys-result">{notice}</small>}
    </form>
  </details>;
}

function invitationCandidates(localContacts: readonly Contact[]): FederatedAgentCandidate[] {
  return localContacts.filter(contact => contact.kind === "agent" && contact.added !== false &&
    contact.binding?.type === "local" && isSharedAgentHarness(contact.binding.localAgentId) && !contact.externalGuest && !contact.groupLegacy &&
    !contact.systemRole && contact.federatedVisibility !== "private")
    .slice(0, 30).map(contact => ({ agentId: contact.id, name: contact.name, avatar: contact.avatar ?? null, capability: "conversation",
      visibilityVersion: contact.federatedVisibilityVersion ?? 1,
      availability: contact.availability === "ready" ? "ready" : "unavailable", skills: [] }));
}

export function MatrixInvitationCard({ room, contacts, pending, respond, showIdentity = true, official = false }: {
  room: MatrixRoomSummary; contacts: readonly Contact[]; pending: boolean; showIdentity?: boolean; official?: boolean; respond(command: MatrixCommand): void;
}) {
  useI18n();
  const [edited, setEdited] = useState<FederatedAgentSelection[]>();
  const candidates = room.kind === "contact" ? invitationCandidates(contacts) : [];
  const selections = edited ?? room.invitationAgentSelections ?? defaultFederatedAgentSelections(candidates);
  return <div className="friends-card" data-testid="matrix-invitation">
    {showIdentity && <span className="friends-field"><strong>{official ? t("timeline.officialGroupName") : room.title}</strong>
      <small>{room.kind === "contact" ? t("approvals.relationship.category.people") : t("matrixconversations.invite.chatInvitation")} · {room.inviterMxid || room.peerMxid}</small>
    </span>}
    {room.invitationNote && <p>{room.invitationNote}</p>}
    {!room.encrypted && <small>{t("matrixconversations.invite.waitingEncryption")}</small>}
    {room.kind === "contact" && <small>{t("matrixconversations.invite.agentVisibilityHint")}</small>}
    {candidates.length > 0 && <FederatedAgentSelector candidates={candidates} selections={selections}
      onChange={setEdited} disabled={pending} legend={t("matrixconversations.invite.agentLegend")} />}
    <div className="friends-actions">
      <button className="friends-button primary" type="button" data-testid="matrix-accept" disabled={pending || !room.encrypted}
        onClick={() => respond({ action: "accept", roomId: room.id, ...(edited ? {
          agentSelections: selections.flatMap(selection => {
            const candidate = candidates.find(agent => agent.agentId === selection.agentId);
            return candidate ? [{ ...selection, visibilityVersion: candidate.visibilityVersion }] : [];
          }), agentSelectionsEdited: true
        } : {}) })}>{room.acceptancePending ? t("matrixconversations.invite.continueConfirm") : room.kind === "group" ? t("approvals.relationship.joinGroup") : t("approvals.relationship.accept")}</button>
      <button className="friends-text" type="button" data-testid="matrix-reject" disabled={pending}
        onClick={() => respond({ action: "reject", roomId: room.id, approvalMembership: room.membership === "join" ? "join" : "invite" })}>{t("approvals.relationship.decline")}</button>
    </div>
  </div>;
}

export function MatrixConnectionSettings({ snapshot, act, managedAvailable, connectManaged }: {
  snapshot?: MatrixSnapshot; act: MatrixAction; managedAvailable: boolean; connectManaged: () => Promise<void>;
}) {
  useI18n();
  const [homeserver, setHomeserver] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [registering, setRegistering] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function run(work: () => Promise<unknown>) {
    if (pending) return;
    setPending(true);
    setError("");
    try { await work(); setPassword(""); }
    catch (failure) { setError(displayError(failure)); }
    finally { setPending(false); }
  }

  const account = snapshot?.account;
  return <div className="friends-panel matrix-connection-settings">
    {account && <MatrixKeyFiles key={account.mxid} act={act} disabled={pending} />}
    {account?.deviceId && <div className="friends-options">
      <label><input type="checkbox" data-testid="matrix-share-presence" checked={account.sharePresence === true}
        disabled={pending} aria-describedby="matrix-share-presence-hint" onChange={event => {
          const enabled = event.currentTarget.checked;
          void run(() => act({ action: "presence-share-set", enabled, expectedAccount: account.mxid, expectedDeviceId: account.deviceId }));
        }} /> {t("matrixconversations.presence.shareLabel")}</label>
      <small id="matrix-share-presence-hint">{t("matrixconversations.presence.shareHint")}</small>
    </div>}
    {error && <p className="friends-error" role="alert">{error}</p>}
    <details className="friends-card">
      <summary data-testid="matrix-advanced">{t("matrixconversations.settings.advancedServer")}</summary>
      {snapshot?.account ? <div className="friends-field" data-testid="matrix-connection">
        <strong>{snapshot.account.managed ? t("matrixconversations.settings.managedServer") : t("matrixconversations.settings.connectedServer")}</strong>
        <small>{snapshot.account.mxid}</small>
        <small>{snapshot.account.homeserver}</small>
        <div className="friends-actions">
          <button type="button" className="friends-button" data-testid="matrix-logout" disabled={pending}
            onClick={() => void run(() => act({ action: "logout" }))}>{t("matrixconversations.settings.logoutAccount")}</button>
        </div>
      </div> : <form className="friends-field" data-testid="matrix-login" onSubmit={event => {
        event.preventDefault();
        void run(() => act({ action: registering ? "register" : "login", homeserver, username, password }));
      }}>
        <label className="friends-field">{t("matrixconversations.settings.serverLabel")}<input type="url" data-testid="matrix-homeserver" required value={homeserver} onChange={event => setHomeserver(event.target.value)} placeholder="https://matrix.example.org" /></label>
        <label className="friends-field">{registering ? t("contacts.editor.handle") : t("preferences.tabs.account")}<input data-testid="matrix-username" autoComplete="username" required value={username} onChange={event => setUsername(event.target.value)} /></label>
        <label className="friends-field">{t("matrixconversations.settings.password")}<input type="password" data-testid="matrix-password" autoComplete={registering ? "new-password" : "current-password"} required value={password} onChange={event => setPassword(event.target.value)} /></label>
        <div className="friends-actions">
          <button type="submit" className="friends-button primary" data-testid="matrix-login-submit" disabled={pending}>{registering ? t("matrixconversations.settings.register") : t("matrixconversations.settings.connectExisting")}</button>
          <button type="button" className="friends-text" data-testid="matrix-register-toggle" disabled={pending}
            onClick={() => { setRegistering(!registering); setPassword(""); setError(""); }}>{registering ? t("matrixconversations.settings.haveAccount") : t("matrixconversations.settings.createAccount")}</button>
          {managedAvailable && <button type="button" className="friends-text" data-testid="matrix-use-managed" disabled={pending}
            onClick={() => void run(connectManaged)}>{t("matrixconversations.settings.useManaged")}</button>}
          {snapshot?.state === "offline" && <button type="button" className="friends-text" data-testid="matrix-forget-session" disabled={pending}
            onClick={() => void run(() => act({ action: "logout" }))}>{t("matrixconversations.settings.forgetDevice")}</button>}
        </div>
      </form>}
      {snapshot?.notice && <p className="friends-notice" role="status">{snapshot.notice}</p>}
    </details>
  </div>;
}

export function MatrixFriends({ snapshot, act, open, localContacts, bridge }: {
  snapshot?: MatrixSnapshot; act: MatrixAction; open(roomId: string): void; localContacts: readonly Contact[]; bridge?: PersonalDesktopBridge;
}) {
  useI18n();
  const rooms = snapshot?.rooms ?? [];
  const [title, setTitle] = useState("");
  const [members, setMembers] = useState<string[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [openingInvitation, setOpeningInvitation] = useState<string>();
  const [removing, setRemoving] = useState<string>();
  const [showArchived, setShowArchived] = useState(false);
  useEffect(() => {
    const joined = snapshot?.rooms.find(room => room.id === openingInvitation && room.membership === "join" &&
      (room.kind !== "contact" || room.accepted));
    if (joined) {
      setOpeningInvitation(undefined);
      open(joined.primaryContactRoomId ?? joined.id);
    }
  }, [openingInvitation, open, snapshot?.rooms]);
  const invitations = rooms.filter(isMatrixInvitation);
  const outgoing = rooms.filter(isMatrixOutgoingRequest);
  const friends = rooms.filter(isEstablishedMatrixContact).sort((a, b) =>
    Number(Boolean(b.contactPreferences?.pinned)) - Number(Boolean(a.contactPreferences?.pinned)));
  const activeFriends = friends.filter(room => showArchived || !room.contactPreferences?.archived);
  const departedChats = rooms.filter(room => room.contactHistoryAvailable && !room.primaryContactRoomId);
  const unfinishedRemovals = [...new Map(rooms.filter(room => room.contactRemovalPending).map(room => [room.peerMxid, room])).values()];
  async function run(command: MatrixCommand, complete?: (receipt: MatrixSnapshot) => void) {
    setPending(true); setError("");
    try { const receipt = await act(command); complete?.(receipt); }
    catch (failure) { setError(displayError(failure)); }
    finally { setPending(false); }
  }

  const account = snapshot?.account;
  if (!account) return null;
  const accountName = matrixNickname(undefined, account.mxid);
  return <div className="friends-panel matrix-friends-directory" data-testid="matrix-account">
    {error && <p className="friends-error" role="alert">{error}</p>}
    <div className="friends-row">
      <span><strong>{account.displayName || accountName}</strong><small>{account.mxid}</small></span>
      <MatrixNameEditor key={account.mxid} name={account.displayName || ""}
        label={account.displayName && account.displayName !== accountName ? t("matrixconversations.friends.editDisplayName") : t("matrixconversations.friends.setDisplayName")}
        hint={t("matrixconversations.friends.displayNameHint")} testId="matrix-display-name"
        save={name => act({ action: "profile-name-set", name, expectedAccount: account.mxid })} />
    </div>
    {invitations.length > 0 && <section className="friends-list" data-testid="matrix-invitations"><h3>{t("matrixconversations.friends.receivedRequests")}</h3>
      {invitations.map(room => <MatrixInvitationCard key={room.id} room={room} contacts={localContacts} pending={pending} official={room.id === snapshot.officialWelcomeRoom?.roomId} respond={command => {
        if (command.action === "accept") setOpeningInvitation(room.id);
        void run(command);
      }} />)}
    </section>}
    {outgoing.length > 0 && <section className="friends-list" data-testid="matrix-outgoing"><h3>{t("matrixconversations.friends.pendingConfirm")}</h3>{outgoing.map(room => <div key={room.id} className="friends-row">
      <span><strong>{room.title}</strong><small>{room.peerMxid}</small></span>
      <button type="button" className="friends-text" disabled={pending} onClick={() => void run({ action: "leave", roomId: room.id, approvalMembership: "join" })}>{t("matrixconversations.friends.withdraw")}</button>
    </div>)}</section>}
    {unfinishedRemovals.length > 0 && <section className="friends-list"><h3>{t("matrixconversations.friends.unfinishedRemovals")}</h3>{unfinishedRemovals.map(room => <div className="friends-row" key={room.id}>
      <span>{room.title}</span><button type="button" className="friends-text" data-testid="matrix-friend-removal-retry" disabled={pending}
        onClick={() => void run({ action: "friend-remove", roomId: room.id })}>{t("matrixconversations.friends.retryLeave")}</button>
    </div>)}</section>}
    {friends.length > 0 && <>
      <section className="friends-list"><h3>{t("contacts.group.sectionFriends")}</h3>{activeFriends.map(room => {
        const otherChats = rooms.filter(item => item.primaryContactRoomId === room.id && (item.accepted || item.contactHistoryAvailable) && item.membership === "join");
        return <div key={room.id}>
          <div className="friends-row matrix-friend-row">
            <MatrixRoomRow room={room} onOpen={() => open(room.id)} />
            {removing === room.id ? <div className="friends-actions">
              <button type="button" className="friends-text" disabled={pending} onClick={() => setRemoving(undefined)}>{t("common.cancel")}</button>
              <button type="button" className="friends-button" data-testid="matrix-friend-remove-confirm" disabled={pending}
                onClick={() => void run({ action: "friend-remove", roomId: room.id, expectedAccount: account.mxid,
                  expectedDeviceId: account.deviceId }, () => setRemoving(undefined))}>{t("matrixconversations.friends.confirmRemove")}</button>
            </div> : <button type="button" className="friends-text" data-testid="matrix-friend-remove" disabled={pending}
              onClick={() => setRemoving(room.id)}>{t("social.editor.remove")}</button>}
          </div>
          <MatrixFriendAgentProfile roomId={room.id} act={act} bridge={bridge} legacyPreviewNames={room.agentPreview} />
          {otherChats.length > 0 && <details className="friends-card">
            <summary data-testid="matrix-contact-history-open">{t("matrixconversations.friends.otherChats")}</summary>
            {otherChats.map(item => <button type="button" className="friends-text" key={item.id} data-testid="matrix-contact-history"
              onClick={() => open(item.id)}>{t("matrixconversations.friends.chatFrom", { time: new Date(item.updatedAt).toLocaleString() })}</button>)}
          </details>}
        </div>;
      })}
        {friends.some(room => room.contactPreferences?.archived) && <button type="button" className="friends-text"
          data-testid="matrix-archived-friends-toggle" aria-expanded={showArchived}
          onClick={() => setShowArchived(value => !value)}>{showArchived ? t("matrixconversations.friends.hideArchived") : t("matrixconversations.friends.showArchived")}</button>}
      </section>
      <details className="friends-card"><summary data-testid="matrix-group-open">{t("matrixconversations.friends.createEncryptedGroup")}</summary><form className="friends-field" onSubmit={event => {
        event.preventDefault(); void run({ action: "group-create", title, members }, receipt => { if (receipt.activeRoomId) open(receipt.activeRoomId); });
      }}><label className="friends-field">{t("contacts.group.nameLabel")}<input data-testid="matrix-group-title" required value={title} onChange={event => setTitle(event.target.value)} /></label>
        <fieldset className="friends-options"><legend>{t("matrixconversations.friends.inviteFriends")}</legend>{friends.map(room => <label key={room.id}>
          <input type="checkbox" data-testid="matrix-group-member" checked={members.includes(room.peerMxid!)}
            onChange={event => setMembers(old => event.target.checked ? [...old, room.peerMxid!] : old.filter(member => member !== room.peerMxid))} />
          <span>{matrixRoomName(room)}</span>
        </label>)}</fieldset>
        <div className="friends-actions"><button type="submit" className="friends-button primary" data-testid="matrix-group-create" disabled={pending || !members.length}>{t("matrixconversations.friends.createEncryptedGroup")}</button></div>
      </form></details>
    </>}
    {departedChats.length > 0 && <details className="friends-card">
      <summary data-testid="matrix-contact-history-open">{t("matrixconversations.friends.pastChats")}</summary>
      {departedChats.map(room => <button type="button" className="friends-text" key={room.id} data-testid="matrix-contact-history"
        onClick={() => open(room.id)}>{room.title} · {new Date(room.updatedAt).toLocaleString()}</button>)}
    </details>}
  </div>;
}

function MatrixContactDetails({ room, account, act, bridge, onClose, onOpenAgent, onImported, localAgents, identityReady }: {
  room: MatrixRoomSummary; account?: string; act: MatrixAction; bridge?: PersonalDesktopBridge; onClose(): void;
  onOpenAgent(target: MatrixAgentTarget): void; onImported(contactId: string): void;
  localAgents: readonly Contact[]; identityReady?: boolean;
}) {
  useI18n();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [verificationOpen, setVerificationOpen] = useState(false);
  const [previewSelection, setPreviewSelection] = useState<FederatedAgentSelection[]>();
  const roomId = room.id;
  const verification = room.verification;
  const verify = async (command: MatrixCommand) => {
    if (pending) return;
    setPending(true); setError("");
    try { await act(command); return true; }
    catch (failure) { setError(displayError(failure)); }
    finally { setPending(false); }
  };
  const active = verification?.phase === "offer" || verification?.phase === "compare" || verification?.phase === "waiting";
  const verified = verification?.phase === "verified";
  const candidates = invitationCandidates(localAgents);
  return <Modal title={matrixRoomName(room)} className="im-dialog matrix-contact-sheet" onClose={onClose}>
    <div className="friends-panel matrix-chat-details" data-testid="matrix-chat-details-panel">
      <MatrixAgents roomId={roomId} act={act} bridge={bridge} onImported={onImported} legacyPreviewNames={room.agentPreview}
        onOpenAgent={card => onOpenAgent({ roomId, publicationId: card.publicationId, targetKey: card.targetKey, name: card.name, avatar: card.avatar })} />
      {!verified && candidates.length > 0 && <details className="friends-card matrix-agent-start" data-testid="matrix-agent-start">
        <summary>{t("matrixconversations.details.legacyPreview")}</summary>
        {previewSelection ? <>
          <FederatedAgentSelector candidates={candidates} selections={previewSelection} onChange={setPreviewSelection} disabled={pending} />
          <div className="friends-actions">
            <button type="button" className="friends-button primary" disabled={pending} data-testid="matrix-preview-share-save" onClick={async () => {
              const entries = candidates.filter(candidate => previewSelection.some(selection => selection.agentId === candidate.agentId))
                .map(({ agentId, name, visibilityVersion }) => ({ agentId, name, visibilityVersion }));
              if (await verify({ action: "contact-preview-share", roomId, entries, expectedAccount: account })) setPreviewSelection(undefined);
            }}>{t("matrixconversations.details.sharePreview")}</button>
            <button type="button" className="friends-text" disabled={pending} onClick={() => setPreviewSelection(undefined)}>{t("common.cancel")}</button>
          </div>
        </> : <button type="button" className="friends-button" data-testid="matrix-preview-share-edit" disabled={pending}
          onClick={() => setPreviewSelection(room.previewSelections ?? [])}>{room.previewSelections?.length ? t("matrixconversations.details.manageSelected") : t("matrixconversations.details.shareMyAgents")}</button>}
      </details>}
      <details className="friends-card" data-testid="matrix-verification" open={active || verificationOpen}
        onToggle={event => { if (!active) setVerificationOpen(event.currentTarget.open); }}>
        <summary data-testid="matrix-verify-open">{verification?.phase === "verified" ? t("matrixconversations.verify.identityVerified") :
          verification?.phase === "offer" ? t("matrixconversations.verify.requestReceived") : verification?.phase === "compare" ? t("matrixconversations.verify.compareCode") : t("matrixconversations.verify.extraVerification")}</summary>
        {verification?.phase === "compare" && <div className="friends-field">
          <strong>{t("matrixconversations.verify.compareWithPeer")}</strong>
          {verification.emoji && <p aria-label={t("matrixconversations.verify.emojiCode")}>{verification.emoji.map(([emoji]) => emoji).join(" ")}</p>}
          {verification.decimal && <p aria-label={t("matrixconversations.verify.decimalCode")}>{verification.decimal.join("　")}</p>}
          <div className="friends-actions">
            <button className="friends-button primary" type="button" data-testid="matrix-verify-match" disabled={pending}
              onClick={() => void verify({ action: "verify-reply", roomId, flowId: verification.flowId, comparisonId: verification.comparisonId, matches: true })}>{t("matrixconversations.verify.matches")}</button>
            <button className="friends-text" type="button" data-testid="matrix-verify-mismatch" disabled={pending}
              onClick={() => void verify({ action: "verify-reply", roomId, flowId: verification.flowId, comparisonId: verification.comparisonId, matches: false })}>{t("matrixconversations.verify.mismatch")}</button>
          </div>
        </div>}
        {verification?.phase === "verified" && <small>{t("matrixconversations.verify.friendVerified")}</small>}
        {verification?.phase !== "verified" && verification?.phase !== "compare" && <div className="friends-field">
          {verification?.phase === "waiting" && <p>{t("matrixconversations.verify.waitingPeer")}</p>}
          <div className="friends-actions">
            {verification?.phase !== "waiting" && <button className="friends-button" type="button" disabled={pending}
              data-testid={verification?.phase === "offer" ? "matrix-verify-accept" : "matrix-verify-start"}
              onClick={() => void verify(verification?.phase === "offer"
                ? { action: "verify-accept", roomId, flowId: verification.flowId } : { action: "verify-start", roomId })}>
              {verification?.phase === "offer" ? t("matrixconversations.verify.accept") : t("matrixconversations.verify.start")}
            </button>}
            {(verification?.phase === "offer" || verification?.phase === "waiting") && <button className="friends-text" type="button" disabled={pending}
              data-testid="matrix-verify-cancel" onClick={() => void verify({ action: "verify-cancel", roomId, flowId: verification.flowId })}>{t("common.cancel")}</button>}
            {!identityReady && <button className="friends-button" type="button" data-testid="matrix-verify-setup" disabled={pending}
              onClick={() => void verify({ action: "verify-setup", roomId })}>{t("matrixconversations.verify.enableIdentity")}</button>}
          </div>
        </div>}
      </details>
      {error && <p className="friends-error" role="alert">{error}</p>}

    </div>
  </Modal>;
}

const emptyMatrixTimeline: readonly MatrixMessage[] = [];

function continuesMatrixMessage(message: MatrixMessage, previous: MatrixMessage | undefined, startsDay: boolean) {
  if (!previous || previous.welcomeContact || startsDay || message.replyTo || message.sender !== previous.sender || message.agent || previous.agent || message.agentCard || previous.agentCard ||
      message.text === null || previous.text === null) return false;
  const elapsed = message.sentAt - previous.sentAt;
  return elapsed >= 0 && elapsed <= 2 * 60_000;
}

function matrixPinnedLabel(message: MatrixMessage) {
  return message.media?.kind === "image" ? t("webworkspace.preview.image") : message.media?.kind === "audio" ? t("matrixconversations.media.voice") :
    message.media ? t("matrixconversations.media.file", { name: message.media.name }) : message.unsupportedAttachment ? t("matrixconversations.media.encryptedAttachment") : message.text || t("matrixconversations.media.pinnedMessage");
}

function GroupMessageSender({ account, name, onOpen, byline }: {
  account: string; name: string; onOpen?(trigger: HTMLButtonElement): void; byline: ReactNode;
}) {
  useI18n();
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  const server = memberServer(account);
  const label = serverLabel(server);
  return <div className="matrix-group-sender">
    {onOpen ? <button type="button" className="matrix-chat-sender matrix-group-sender-contact" data-testid="matrix-group-sender-contact"
      aria-haspopup="dialog" aria-label={t("matrixconversations.message.contactInfo", { name })}
      onClick={event => onOpen(event.currentTarget)}>{name}</button> : byline}
    <button type="button" className="matrix-group-account" data-testid="matrix-group-message-sender-toggle"
      aria-expanded={expanded} aria-controls={id}
      aria-label={[label, t("matrixconversations.message.senderAccount", { name })].filter(Boolean).join(" · ")}
      onClick={() => setExpanded(value => !value)}>
      {server && <bdi dir="ltr" className="group-sender-server" data-testid="group-sender-server" title={label === server ? undefined : server}>{label}</bdi>}
      <ChevronRight size={12} aria-hidden="true" />
    </button>
    <p id={id} hidden={!expanded} dir="ltr" data-testid="matrix-group-message-sender-id">{account}</p>
  </div>;
}

function MatrixChatMessage({ message, room, mxid, ownName, continued, failedAgent, reacting, original, mediaScope, act, onReact, onReply, onCopyStatus, onJump, onOpenContact, agentCardActions, sharedContact, pin, agentCallNotice }: {
  message: MatrixMessage; room?: MatrixRoomSummary; mxid?: string; ownName?: string; continued: boolean; failedAgent?: string; reacting: boolean;
  original?: MatrixMessage; mediaScope?: Parameters<typeof MatrixMediaMessage>[0]["scope"]; act: MatrixAction; onReact?(emoji: MatrixReactionEmoji | null): void; onReply?(): void;
  onCopyStatus(message: string): void; onJump?(id: string): void; onOpenContact?(trigger: HTMLButtonElement): void;
  agentCardActions?: Pick<MatrixAgentCardContext, "onAsk" | "onManage" | "readAccess" | "onOpen">;
  sharedContact?: ReactNode;
  agentCallNotice?: string;
  pin?: { active: boolean; busy: boolean; toggle(): void };
}) {
  useI18n();
  const mine = message.sender === mxid;
  const isGroup = room?.kind === "group";
  const messageTime = new Date(message.sentAt);
  const sentAt = Number.isFinite(messageTime.getTime()) ? messageTime : undefined;
  const reactions = message.reactions ?? [];
  const ownReactions = new Set(reactions.filter(reaction => reaction.sender === mxid).map(reaction => reaction.emoji));
  const chooseReaction = (value: string) => {
    const emoji = matrixReactionEmoji(value);
    if (emoji) onReact?.(ownReactions.size === 1 && ownReactions.has(emoji) ? null : emoji);
  };
  const chips = <MessageReactionChips scope="matrix" messageId={message.id} disabled={reacting}
    actors={reactions.map(reaction => ({ emoji: reaction.emoji, name: reaction.senderName, own: reaction.sender === mxid }))}
    onSelect={onReact && chooseReaction} />;
  const controls = message.text !== null && <MessageTools>
    {onReply && <button type="button" className="im-icon matrix-reply-action" data-reply data-testid="matrix-reply" title={t("timeline.action.reply")}
      aria-label={t("timeline.action.reply")} onClick={onReply}><Reply size={15} aria-hidden="true" /></button>}
    {onReact && <MessageReactionPicker scope="matrix" messageId={message.id} disabled={reacting}
      selected={emoji => ownReactions.has(emoji)} onSelect={chooseReaction} />}
    {pin && <ChatPinButton pinned={pin.active} disabled={pin.busy} onClick={pin.toggle} />}
    <CopyMessageButton messageId={message.id} text={message.text} onError={onCopyStatus} onCopied={() => onCopyStatus(t("card.notice.copied"))} />
    {sentAt && <time className="im-peer-message-time" dateTime={sentAt.toISOString()}>{peerMessageTime.format(sentAt)}</time>}
  </MessageTools>;
  const senderName = mine ? ownName || t("nav.me") : room?.peerMxid === message.sender ? matrixRoomName(room) :
    matrixMemberName(message.senderName, message.sender);
  const { agent, agentCard, contactCard } = message;
  const portrait = agent ? {
    id: `${message.sender}/${agent.name}`, kind: "agent" as const, name: agent.name, color: "teal",
    avatarAgent: agent.runtime, avatar: null,
  } : friendPersonPortrait(mine ? "self" : message.sender, senderName);
  const byline = agent ? <span className="matrix-chat-agent-byline">
    <strong>{agent.name}</strong><small>{mine ? t("matrixconversations.agent.myAgent") : t("matrixconversations.agent.ofOwner", { name: senderName })}</small>
  </span> : <strong className="matrix-chat-sender">{senderName}</strong>;
  const cardLabel = agentCard ? matrixAgentCardBody(agentCard) : contactCard ? matrixContactCardBody(contactCard) : undefined;
  const caption = message.text === cardLabel ? undefined :
    cardLabel && message.text?.startsWith(`${cardLabel}\n\n`) ? message.text.slice(cardLabel.length + 2) : message.text;
  const mentionContext = { senderName, mine, group: isGroup };
  const captionMentions = message.text && caption && message.displayMentions
    ? readMatrixDisplayMentions(message.displayMentions.map(mention => ({ ...mention, start: mention.start - (message.text?.length ?? 0) + caption.length })), caption)
    : undefined;
  const source = isGroup && message.text ? messageSource(message.text) : undefined;
  const bubble = message.unsupportedAttachment
    ? <p className="im-peer-bubble" data-testid="matrix-unsupported-attachment">{t("matrixconversations.media.attachmentUnavailable")}</p>
    : message.media ? <MatrixMediaMessage key={mediaScope?.expectedDeviceId ?? "unavailable"}
    media={message.media} eventId={message.id} scope={mediaScope} act={act} /> :
    (agentCard || sharedContact) ? <div className="matrix-agent-card-message">
      {caption && <div className="im-peer-bubble" dir="auto" data-testid="matrix-message-text">{captionMentions?.length
        ? <MatrixMentionText text={caption} mentions={captionMentions} context={mentionContext} /> : caption}</div>}
      {agentCard ? <MatrixAgentCard card={agentCard} context={{ ...agentCardActions, senderName, mine, group: isGroup }} /> : sharedContact}
    </div> :
    message.text && message.displayMentions?.length
      ? <div className="im-peer-bubble" dir="auto" data-testid="matrix-message-text"><MatrixMentionText text={message.text} mentions={message.displayMentions} context={mentionContext} /></div> :
    <ChatWebLink text={message.text} testId="matrix-web-link-card">
      <p className="im-peer-bubble" dir="auto" data-testid="matrix-message-text">{message.text === null ? t("matrixconversations.message.awaitingKeys") :
        source ? <>{source.prefix}<a className="matrix-message-source" data-testid="matrix-message-source" href={source.href} target="_blank" rel="noopener noreferrer" dir="ltr">{source.href}</a></> :
        isGroup ? message.text : <GroupInvitationMessage text={message.text} />}</p>
    </ChatWebLink>;
  return <article className={`im-peer-message ${isGroup ? "matrix-group-message" : "matrix-direct-message"} ${mine ? "mine" : ""} ${continued ? "continued" : ""}`}
    data-group-message={isGroup ? (mine ? "out" : "in") : undefined} data-testid="matrix-message" data-author={agent ? "agent" : mine ? "user" : "human"} data-message-id={message.id} tabIndex={-1} data-continued={continued || undefined}>
    {continued ? <span className="matrix-avatar-spacer" aria-hidden="true" /> : !mine && !agent && onOpenContact ?
      <button type="button" className="im-peer-message-contact" data-testid="matrix-message-contact"
        aria-label={t("matrixconversations.message.contactInfo", { name: senderName })} aria-haspopup="dialog" onClick={event => onOpenContact(event.currentTarget)}><Avatar contact={portrait} size="small" /></button> :
      <Avatar contact={portrait} size="small" />}
    <div className="im-peer-message-body" data-testid={agent ? "matrix-agent-message" : undefined}>
      {isGroup && !continued && (agent || !mine) ? <GroupMessageSender key={message.sender}
        account={message.sender} name={senderName} onOpen={agent ? undefined : onOpenContact} byline={byline} /> : agent && byline}
      {message.replyTo && (original?.text != null ? <button type="button" className="im-reply-quote matrix-reply-quote"
        data-testid="matrix-message-quote" data-reply-to={message.replyTo} onClick={() => onJump?.(original.id)}>
        <span className="im-quote-text"><bdi className="im-quote-author">{original.agent?.name || original.senderName || t("matrixchat.reply.senderOriginal")}</bdi>{" "}{original.text}</span>
      </button> : <div className="im-reply-quote" data-testid="matrix-message-quote-unavailable">{t("timeline.reply.unavailable")}</div>)}
      <div className="im-peer-message-line">{bubble}{controls}</div>
      {message.mentionsMe && <small className="matrix-chat-mentioned" data-testid="matrix-mentioned-me">{t("matrixconversations.message.mentionedYou")}</small>}
      {chips}
      {mine && agentCallNotice && <small className="matrix-chat-mentioned" data-testid="matrix-friend-agent-call-status">{agentCallNotice}</small>}
      {mine && !agent && failedAgent && <small className="matrix-chat-agent-failure" data-testid="matrix-own-agent-failure">{t("matrixconversations.message.agentNoReply", { name: failedAgent })}</small>}
    </div>
  </article>;
}

export function MatrixChat({ roomId, room, official, mxid, deviceId, ownName, ownAgents, shareAgents, shareContacts, contactRooms, act, onBack, onOpenAgent, onOpenRoom, onOpenContactRequest, friendsCardAction, onImported, onOpenContact, contactMxids, bridge, identityReady, contactDetailsOpen, setContactDetailsOpen, composerRef, mediaDrafts, toolbar }: {
  contactDetailsOpen: "chat" | "agents" | null; setContactDetailsOpen(value: "chat" | "agents" | null): void;
  composerRef: RefObject<HTMLTextAreaElement | null>; mediaDrafts: MatrixMediaDrafts;
  toolbar: ReactNode;
  official?: boolean;
  roomId: string; room?: MatrixRoomSummary; mxid?: string; deviceId?: string; ownName?: string; ownAgents: readonly Contact[]; act: MatrixAction; onBack(): void;
  shareAgents: readonly Contact[]; shareContacts: readonly MatrixMentionPerson[]; contactRooms: readonly MatrixRoomSummary[];
  onOpenAgent(target: MatrixAgentTarget): void; onOpenRoom(roomId: string): void; onOpenContactRequest(roomId: string): void;
  friendsCardAction?(code: string): { label: string; run: () => void } | undefined;
  onImported(contactId: string): void; onOpenContact?(peer: string, trigger: HTMLButtonElement | undefined, name?: string): void; contactMxids: ReadonlySet<string>; bridge?: PersonalDesktopBridge; identityReady?: boolean;
}) {
  const { locale } = useI18n();
  const [chatTimeline, setChatTimeline] = useState<Pick<MatrixSnapshot, "messages" | "ownAgentFailures" | "mentionableMxids" | "friendAgentCalls" | "groupParticipation" | "pins" | "groupRoster" | "hasEarlier">>({});
  const [groupInfo, setGroupInfo] = useState(false);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [earlierError, setEarlierError] = useState("");
  const expanded = useRef(false);
  const messages = chatTimeline.messages ?? emptyMatrixTimeline;
  const messagesById = new Map(messages.map(message => [message.id, message]));
  const draftKey = mxid ? matrixDraftKey(mxid, roomId) : undefined;
  const draft = useMatrixDraft(draftKey);
  const sendAttempt = draft.attempt?.deviceId === deviceId ? draft.attempt : undefined;
  const outgoing = sendAttempt && !messages.some(message => message.ownTransactionId === sendAttempt.transactionId)
    ? sendAttempt : undefined;
  const failures = new Map(chatTimeline.ownAgentFailures?.map(({ requestId, name }) => [requestId, name]));
  const [groupAgentsOpen, setGroupAgentsOpen] = useState(false);
  const [friendAgents, setFriendAgents] = useState<FederatedRemoteAgentCard[]>([]);
  const friendChatReady = room?.kind === "contact" && room.accepted && room.peerMembership === "join";
  useEffect(() => {
    setFriendAgents([]);
    if (!friendChatReady || !mxid || !deviceId) return;
    let disposed = false;
    const load = async () => {
      try {
        const result = await act({ action: "agent-view", roomId, expectedAccount: mxid, expectedDeviceId: deviceId });
        if (!disposed) setFriendAgents(result.agents?.ready ? result.agents.cards : []);
      } catch { if (!disposed) setFriendAgents([]); }
    };
    void load();
    const timer = window.setInterval(() => void load(), 15_000);
    return () => { disposed = true; window.clearInterval(timer); };
  }, [act, roomId, mxid, deviceId, friendChatReady]);
  const reactionRequests = useRef(new Set<string>());
  const [reacting, setReacting] = useState(new Set<string>());
  const [reactionError, setReactionError] = useState("");
  const [copyStatus, setCopyStatus] = useState("");
  const pinScope = JSON.stringify([mxid, deviceId, roomId]);
  const pinRequest = useRef<symbol | undefined>(undefined);
  const [pinBusy, setPinBusy] = useState(false);
  const [pinPreview, setPinPreview] = useState<{ scope: string; eventId: string; timelineRevision: number; message?: MatrixMessage; error?: string }>();
  const timeline = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const previousMessages = useRef<readonly MatrixMessage[]>(emptyMatrixTimeline);
  const [historyStatus, setHistoryStatus] = useState<"latest" | "history" | "new">("latest");
  const timelineRequest = useRef(0);
  const paging = useRef<{ refresh: boolean } | undefined>(undefined);
  const prepend = useRef<{ row: HTMLElement; top: number; focus: boolean } | undefined>(undefined);
  const canPage = Boolean(chatTimeline.hasEarlier && mxid && deviceId && room?.encrypted && room.membership === "join");
  const loadTimeline = useCallback(async (older = false, inline = false): Promise<void> => {
    if (paging.current) {
      // SDK scrollback emits sync events while the older messages are still decrypting.
      // Apply this page and its anchor first, then refresh once for all intervening events.
      if (!older) paging.current.refresh = true;
      return;
    }
    const page = older ? { refresh: false } : undefined;
    if (older) {
      paging.current = page;
      expanded.current = true;
      setEarlierError("");
      setLoadingEarlier(true);
    }
    const request = ++timelineRequest.current;
    try {
      const result = await act({ action: "timeline", roomId, expectedAccount: mxid,
        expectedDeviceId: mxid ? deviceId : undefined, ...(expanded.current && { history: older ? "older" : "expanded" }) });
      if (request !== timelineRequest.current) return;
      const area = timeline.current;
      const first = previousMessages.current[0]?.id;
      const added = first && result.messages?.[0]?.id !== first;
      const focus = !result.hasEarlier && Boolean(area?.querySelector("[data-friend-history]")?.contains(document.activeElement));
      if (area && page && (focus || (added && (!following.current || inline)))) {
        const bounds = area.getBoundingClientRect();
        const row = Array.from(area.querySelectorAll<HTMLElement>("[data-message-id]")).find(node => {
          const rect = node.getBoundingClientRect();
          return rect.bottom > bounds.top && rect.top < bounds.bottom;
        });
        if (row) {
          // For a short initial window reveal some earlier messages alongside the original first row.
          const reveal = added && area.scrollHeight <= area.clientHeight + 1 ? area.clientHeight / 2 : 0;
          prepend.current = { row, top: row.getBoundingClientRect().top + reveal, focus };
        } else if (focus) {
          area.focus({ preventScroll: true });
        }
      }
      setChatTimeline({ messages: result.messages, groupRoster: result.groupRoster, hasEarlier: result.hasEarlier, ownAgentFailures: result.ownAgentFailures, mentionableMxids: result.mentionableMxids,
        friendAgentCalls: result.friendAgentCalls, groupParticipation: result.groupParticipation, pins: result.pins });
    } catch {
      if (page && paging.current === page) setEarlierError(t("friends.history.error.readFailed"));
    } finally {
      if (page && paging.current === page) {
        paging.current = undefined;
        setLoadingEarlier(false);
        if (page.refresh) void loadTimeline();
      }
    }
  }, [act, roomId, mxid, deviceId, locale]);
  useEffect(() => {
    setLoadingEarlier(false);
    void loadTimeline();
    const unsubscribe = bridge?.onMatrixChanged?.(() => void loadTimeline());
    return () => { timelineRequest.current++; paging.current = undefined; prepend.current = undefined; unsubscribe?.(); };
  }, [bridge, loadTimeline]);
  useEffect(() => {
    setPinBusy(false);
    setPinPreview(undefined);
    return () => { pinRequest.current = undefined; };
  }, [pinScope]);
  useLayoutEffect(() => {
    const previous = previousMessages.current;
    previousMessages.current = messages;
    const area = timeline.current;
    if (!area) return;
    const anchor = prepend.current;
    prepend.current = undefined;
    if (anchor && area.contains(anchor.row)) {
      area.scrollTop += anchor.row.getBoundingClientRect().top - anchor.top;
      if (anchor.focus) anchor.row.focus({ preventScroll: true });
      updateScrollPosition(area);
    }
    if (following.current) {
      area.scrollTop = area.scrollHeight;
    } else {
      const latest = messages.at(-1);
      if (latest && !previous.some(message => message.id === latest.id)) setHistoryStatus("new");
    }
  }, [messages, outgoing?.transactionId, canPage]);

  function updateScrollPosition(area: HTMLDivElement) {
    const atEnd = area.scrollHeight - area.clientHeight - area.scrollTop <= 48;
    following.current = atEnd;
    setHistoryStatus(status => atEnd ? "latest" : status === "latest" ? "history" : status);
  }

  function jumpToLatest() {
    const area = timeline.current;
    if (!area) return;
    area.scrollTop = area.scrollHeight;
    updateScrollPosition(area);
  }

  const jumpTo = (id: string) => {
    const area = timeline.current;
    const row = area?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(id)}"]`);
    if (!area || !row) return false;
    row.dataset.replyFocus = "";
    row.addEventListener("blur", () => delete row.dataset.replyFocus, { once: true });
    row.focus({ preventScroll: true });
    row.scrollIntoView({ block: "center" });
    updateScrollPosition(area);
    return true;
  };
  const canSend = room?.membership === "join" && room.encrypted && (room.kind !== "contact" || room.accepted);
  const react = async (eventId: string, emoji: MatrixReactionEmoji | null) => {
    if (!canSend || !mxid || reactionRequests.current.has(eventId)) return;
    reactionRequests.current.add(eventId);
    setReacting(new Set(reactionRequests.current));
    setReactionError("");
    try { await act({ action: "react", roomId, eventId, emoji, expectedAccount: mxid }); }
    catch (error) { setReactionError(error instanceof Error ? error.message : t("matrixconversations.error.reactFailed")); }
    finally {
      await loadTimeline();
      reactionRequests.current.delete(eventId);
      setReacting(new Set(reactionRequests.current));
    }
  };
  const isGroup = room?.kind === "group";
  const pins = isGroup && canSend && mxid && deviceId ? chatTimeline.pins : undefined;
  const canEditPins = pins?.canEdit === true;
  const setPin = async (eventId: string, active: boolean) => {
    if (!mxid || !deviceId || !canEditPins || pinRequest.current) return;
    const request = Symbol();
    pinRequest.current = request;
    setPinBusy(true);
    setCopyStatus("");
    try {
      const result = await act({ action: "pin-set", roomId, eventId, active, expectedAccount: mxid, expectedDeviceId: deviceId });
      if (pinRequest.current === request) {
        // Pin responses carry only the latest page. Keep any expanded history.
        setChatTimeline(current => ({ ...current, pins: result.pins }));
      }
    } catch (error) {
      if (pinRequest.current === request) setCopyStatus(error instanceof Error ? error.message : t("matrixconversations.error.pinUpdateFailed"));
    } finally {
      if (pinRequest.current === request) {
        pinRequest.current = undefined;
        setPinBusy(false);
      }
    }
  };
  const openPin = (eventId: string) => {
    if (jumpTo(eventId)) return;
    if (!mxid || !deviceId || !pins || pinRequest.current) return false;
    const { timelineRevision } = pins;
    const request = Symbol();
    pinRequest.current = request;
    setPinBusy(true);
    setPinPreview({ scope: pinScope, eventId, timelineRevision });
    void act({ action: "pin-open", roomId, eventId, expectedAccount: mxid, expectedDeviceId: deviceId }).then(result => {
      if (pinRequest.current !== request) return;
      setPinPreview({ scope: pinScope, eventId, timelineRevision: result.pins?.timelineRevision ?? timelineRevision, message: result.pinnedMessage,
        error: result.pinnedMessage ? undefined : t("matrixconversations.media.pinnedUnavailable") });
    }, () => {
      if (pinRequest.current === request) setPinPreview({ scope: pinScope, eventId, timelineRevision, error: t("matrixconversations.media.pinnedUnavailable") });
    }).finally(() => {
      if (pinRequest.current === request) {
        pinRequest.current = undefined;
        setPinBusy(false);
      }
    });
    return false;
  };
  const unavailablePins = new Set(pins?.unavailableEventIds);
  const preview = pinPreview?.scope === pinScope && pins?.timelineRevision === pinPreview.timelineRevision &&
    pins.eventIds.includes(pinPreview.eventId) ? pinPreview : undefined;
  const previewMessage = preview && !unavailablePins.has(preview.eventId) ? preview.message : undefined;
  useEffect(() => {
    setPinPreview(current => {
      if (!current || current.scope !== pinScope) return current;
      if (pins?.timelineRevision !== current.timelineRevision || !pins.eventIds.includes(current.eventId)) return undefined;
      if (current.message && pins.unavailableEventIds?.includes(current.eventId)) {
        return { ...current, message: undefined, error: t("matrixconversations.media.pinnedUnavailable") };
      }
      return current;
    });
  }, [pins, pinScope]);
  const mediaScope = mxid && deviceId && (canSend || room?.contactHistoryAvailable)
    ? { roomId, expectedAccount: mxid, expectedDeviceId: deviceId } : undefined;
  const verificationRequest = room?.verification?.phase === "offer" ? t("matrixconversations.verify.requestReceived") :
    room?.verification?.phase === "compare" ? t("matrixconversations.verify.compareCode") : undefined;
  const contact = canSend && room?.kind === "contact" ? room : undefined;
  const contactCardRoom = room && isEstablishedMatrixContact(room) && room.peerMembership === "join";
  const cardSharing = contactCardRoom || Boolean(isGroup && canSend);
  // The built-in feedback contact has no Matrix DM, but is a real member here.
  const mentionContacts = official && isGroup && chatTimeline.mentionableMxids?.includes(communityHost.mxid) &&
    !shareContacts.some(person => person.mxid === communityHost.mxid) ? [communityHost, ...shareContacts] : shareContacts;
  const contactRelationships = new Map(contactRooms.filter(candidate => isEstablishedMatrixContact(candidate) ||
    candidate.kind === "contact" && (isMatrixOutgoingRequest(candidate) || isMatrixInvitation(candidate)))
    .map(candidate => [candidate.peerMxid ?? candidate.inviterMxid, candidate]));
  const name = room ? matrixRoomName(room, true, official) : "";
  const peer = room?.peerMxid;
  const readSharedAgentAccess = useCallback(async () =>
    (await act({ action: "agent-view", roomId, expectedAccount: mxid, expectedDeviceId: deviceId })).agents,
  [act, roomId, mxid, deviceId]);

  function askAboutSharedAgent(message: MatrixMessage, name: string) {
    if (!draftKey) return;
    if (!draft.text && !draft.replyTo && !draft.agentId && !draft.agentCard && !draft.contactCard && !draft.attempt && !draft.recoveryError) {
      updateMatrixDraft(draftKey, { replyTo: message.id, replyAgent: undefined, text: t("matrixconversations.agent.askHowToChat", { name }) });
    }
    requestAnimationFrame(() => composerRef.current?.focus({ preventScroll: true }));
  }
  return <MessageActions scope={JSON.stringify([mxid, deviceId, roomId])} rows={messages}>
    <header className="im-header im-conversation-header" data-group-header={isGroup || undefined}>
      <button className="im-icon" type="button" aria-label={t("matrixconversations.chat.backToList")} title={t("matrixconversations.chat.backToList")} data-testid="matrix-chat-back" onClick={onBack}><ArrowLeft size={20} /></button>
      {toolbar}
      {room && isGroup && canSend ? <ConversationIdentity name={name} testId="matrix-group-title"
        portrait={<Avatar group members={groupPortraits(room, mxid)} size="small" />}
        status={[chatTimeline.groupRoster && t("friends.chat.memberCount", { count: chatTimeline.groupRoster.joined.length }), t("chatlist.row.encrypted")].filter(Boolean).join(" · ")}
        onOpen={() => setGroupInfo(true)} /> : room && !isGroup && peer && contactMxids.has(peer) && onOpenContact ?
        <ConversationIdentity name={name} portrait={<Avatar contact={matrixPeer(room)} size="small" />}
          status={room.peerPresence && t(matrixPresenceLabels[room.peerPresence])} testId="matrix-chat-contact"
          className="im-chat-contact-trigger" onOpen={trigger => onOpenContact(peer, trigger)} /> :
        <>
          {room && !isGroup && <Avatar contact={matrixPeer(room)} size="small" />}
          <span className="im-header-copy"><strong>{name}</strong>{isGroup && <small>{room.encrypted ? t("chatlist.row.encrypted") : "Matrix"}</small>}</span>
        </>}
      <ChatHistory title={name} timeline={timeline} jump={jumpTo}
        paging={{ hasMore: canPage, loading: loadingEarlier, error: earlierError, older: () => void loadTimeline(true) }}
        rows={() => messages.flatMap(message => {
          if (message.welcomeContact || message.text === null) return [];
          const author = message.agent?.name || (message.sender === mxid ? t("timeline.sender.you") :
            message.sender === peer ? name : matrixNickname(message.senderName, message.sender) || message.sender);
          return [{ id: message.id, text: message.text, name: author, at: message.sentAt, files: message.media && [message.media],
            portrait: message.agent ? { kind: "agent", name: author, avatarAgent: message.agent.runtime, avatar: null, color: "teal" } :
              friendPersonPortrait(message.sender === mxid ? "self" : message.sender, author) }];
        })} />
      {contact && <div className="im-header-actions">
        <button className="im-text-button matrix-chat-agents-trigger" type="button" data-testid="matrix-contact-agents-open" aria-haspopup="dialog"
          onClick={() => setContactDetailsOpen("agents")}><Bot size={15} aria-hidden="true" />Agent</button>
        {verificationRequest && <button className="im-text-button matrix-chat-verify-request" type="button" aria-haspopup="dialog" data-testid="matrix-verify-request"
          onClick={() => setContactDetailsOpen("chat")}>{verificationRequest}</button>}
        <button className="im-icon" type="button" aria-label={t("matrixconversations.chat.details")} title={t("matrixconversations.chat.details")} aria-haspopup="dialog"
          data-testid="matrix-chat-details" onClick={() => setContactDetailsOpen("chat")}><Ellipsis size={21} /></button>
      </div>}
      {canSend && isGroup && <WebConversationOptions inHeader title={name}
        requests={chatTimeline.groupRoster?.requests.length} groupActions={[
          { id: "matrix-group-info-open", label: t("timeline.search.groupInfo"), icon: <Users size={16} />, open: () => setGroupInfo(true) },
          { id: "matrix-group-agent-open", label: t("matrixconversations.agent.groupLabel"), icon: <Bot size={16} />, open: () => setGroupAgentsOpen(true) },
        ]} />}
    </header>
    {groupInfo && isGroup && room && canSend && <MatrixGroupInfo official={official} room={room} own={mxid} roster={chatTimeline.groupRoster}
      friends={contactRooms.filter(isEstablishedMatrixContact).map(friend => ({ mxid: friend.peerMxid, name: matrixRoomName(friend) }))}
      onOpenMember={person => { if (!onOpenContact || person.mxid === mxid) return; setGroupInfo(false); onOpenContact(person.mxid, undefined, person.name); }}
      close={() => setGroupInfo(false)} agents={() => { setGroupInfo(false); setGroupAgentsOpen(true); }}
      leave={async () => {
        await act({ action: "leave", roomId, expectedAccount: mxid, expectedDeviceId: deviceId });
        if (timeline.current) onBack();
      }}
      invite={async (person, requestId) => {
        await act({ action: "group-invite", roomId, mxid: person, requestId, expectedAccount: mxid, expectedDeviceId: deviceId });
        await loadTimeline();
      }} />}
    {pins && <ChatPins scope={pinScope} entries={pins.eventIds.map(id => {
      if (unavailablePins.has(id)) return { id, label: t("matrixconversations.media.messageUnavailable") };
      const message = messagesById.get(id);
      return {
        id,
        label: message?.media ? matrixPinnedLabel(message) : message?.text?.trim().slice(0, 110) || (message?.unsupportedAttachment ? t("matrixconversations.media.encryptedAttachment") : t("matrixconversations.media.pinnedMessage")),
        detail: message?.text != null ? message.senderName : undefined,
      };
    })} onOpen={openPin} onRemove={canEditPins && !pinBusy ? id => void setPin(id, false) : undefined}>
      {preview && (previewMessage ? <article data-testid="matrix-pin-preview" className="matrix-pin-preview">
        <strong>{previewMessage.senderName}</strong>
        <p dir="auto">{matrixPinnedLabel(previewMessage)}</p>
      </article> : <p role="status" data-testid="matrix-pin-preview-status">{unavailablePins.has(preview.eventId) ? t("matrixconversations.media.pinnedUnavailable") : preview.error || t("matrixconversations.media.readingPinned")}</p>)}
    </ChatPins>}
    {contact && <MatrixPreviewNames names={contact.agentPreview ?? []} open={() => setContactDetailsOpen("agents")} />}
    {contact && contactDetailsOpen && <MatrixContactDetails room={contact} account={mxid} act={act} bridge={bridge} onClose={() => setContactDetailsOpen(null)}
      onOpenAgent={onOpenAgent} onImported={onImported} localAgents={ownAgents} identityReady={identityReady} />}
    {canSend && room?.kind === "group" && groupAgentsOpen && <MatrixGroupAgentPanel roomId={roomId} act={act} bridge={bridge}
      onClose={() => setGroupAgentsOpen(false)} onOpenAgent={onOpenAgent} onOpenRoom={onOpenRoom}
      participation={chatTimeline.groupParticipation} ownAgents={ownAgents} ownMxid={mxid} deviceId={deviceId}
      onParticipationChanged={loadTimeline} />}
    <div className="matrix-chat-history">
      <div className="im-timeline matrix-chat-timeline" ref={timeline} data-testid="matrix-timeline" aria-live="polite" role="region" aria-label={t("matrixconversations.chat.history")} tabIndex={0}
        onScroll={event => updateScrollPosition(event.currentTarget)}>
        <FriendHistoryControl hasMore={canPage} loading={loadingEarlier} error={earlierError} older={() => loadTimeline(true, true)} />
        {messages.map((message, index) => {
          const previous = messages[index - 1];
          const day = new Date(message.sentAt);
          const startsDay = startsPeerMessageDay(day, new Date(previous?.sentAt ?? NaN));
          const dateLabel = startsDay && <div className="im-date im-peer-message-date" data-testid="matrix-chat-date"><span>{peerMessageDay.format(day)}</span></div>;
          if (message.welcomeContact) {
            const joinName = matrixMemberName(message.contactCard?.name ?? message.senderName, message.sender);
            return <Fragment key={message.id}>{dateLabel}
              <GroupJoin server={memberServer(message.sender)} name={joinName} time={message.sentAt}
                avatar={friendPersonPortrait(message.sender === mxid ? "self" : message.sender, joinName)}
                onOpen={onOpenContact && message.sender !== mxid ? trigger => onOpenContact(message.sender, trigger, joinName) : undefined} /></Fragment>;
          }
          const canReact = canSend && mxid && message.text !== null && message.id.startsWith("$");
          const agentCard = message.agentCard;
          const replyPublication = message.sender === peer ? message.agent?.publicationId : undefined;
          const replyAgent = replyPublication ? friendAgents.find(card => card.publicationId === replyPublication && card.ownerReadable && card.roomReplies) : undefined;
          const agentCall = message.ownTransactionId ? chatTimeline.friendAgentCalls?.find(call => call.transactionId === message.ownTransactionId) : undefined;
          const agentCallNotice = agentCall && agentCall.state !== "succeeded"
            ? agentCall.name + " · " + t(matrixAgentCallStates[agentCall.state ?? "pending"]) : undefined;
          const canCheckAgent = Boolean(contactCardRoom && mxid && deviceId && peer === message.sender && agentCard?.publicationId);
          const card = message.contactCard;
          const contactMxid = card?.mxid;
          const relationship = contactMxid ? contactRelationships.get(contactMxid) : undefined;
          const existing = relationship && isEstablishedMatrixContact(relationship);
          const incoming = relationship && isMatrixInvitation(relationship);
          const contactAction = relationship && (existing || incoming) ?
            { label: existing ? t("approvals.decision.openChat") : t("matrixconversations.action.viewFriendRequest"), run: () => (existing ? onOpenRoom : onOpenContactRequest)(relationship.id) } : card?.friendCode ? friendsCardAction?.(card.friendCode) : undefined;
          const contactStatus = contactMxid && contactMxid === mxid ? t("matrixconversations.contact.yourCard") : relationship && isMatrixOutgoingRequest(relationship) ? t("matrixagentcard.status.requestSent") : undefined;
          return <Fragment key={message.id}>
            {dateLabel}
            <MatrixChatMessage message={message} room={room} mxid={mxid} ownName={ownName} mediaScope={mediaScope} act={act} continued={continuesMatrixMessage(message, previous, startsDay)}
              agentCardActions={agentCard && {
                readAccess: canCheckAgent ? readSharedAgentAccess : undefined,
                onOpen: canCheckAgent ? card => onOpenAgent({ roomId, publicationId: card.publicationId,
                  targetKey: card.targetKey, name: card.name, avatar: card.avatar }) : undefined,
                onAsk: canReact && draftKey && !message.agent && message.sender !== mxid ? () => askAboutSharedAgent(message, agentCard.name) : undefined,
                onManage: contactCardRoom && mxid && message.sender === mxid ? () => setContactDetailsOpen("agents") : undefined,
              }}
              sharedContact={card && <MatrixSharedContactCard card={card} action={contactAction} status={contactStatus}
                onAdd={contactMxid && mxid && deviceId && !contactAction && !contactStatus ? async () => {
                  await act({ action: "friend-request", mxid: contactMxid, expectedAccount: mxid, expectedDeviceId: deviceId });
                } : undefined} />}
              onOpenContact={onOpenContact && !message.agent && (isGroup || contactMxids.has(message.sender))
                ? trigger => onOpenContact(message.sender, trigger, matrixNickname(message.senderName, message.sender) ?? undefined)
                : undefined}
              original={message.replyTo ? messagesById.get(message.replyTo) : undefined} onJump={jumpTo}
               onCopyStatus={setCopyStatus}
              onReply={canReact && draftKey ? () => {
                updateMatrixDraft(draftKey, { replyTo: message.id,
                  replyAgent: replyAgent && { publicationId: replyAgent.publicationId, targetKey: replyAgent.targetKey } });
                composerRef.current?.focus({ preventScroll: true });
              } : undefined}
              agentCallNotice={agentCallNotice}
              pin={pins?.canEdit && canReact ? { active: pins.eventIds.includes(message.id), busy: pinBusy,
                toggle: () => void setPin(message.id, !pins.eventIds.includes(message.id)) } : undefined}
              reacting={reacting.has(message.id)} onReact={canReact ? emoji => void react(message.id, emoji) : undefined}
              failedAgent={message.ownTransactionId ? failures.get(message.ownTransactionId) : undefined} />
          </Fragment>;
        })}
        {canSend && outgoing && <ChatBubble incoming={false} label={t("card.pending.label")} testId="matrix-pending-message">
          <p className="im-pending-chat-text">{outgoing.agentCard ? matrixAgentCardBody(outgoing.agentCard, outgoing.text)
            : outgoing.contactCard ? matrixContactCardBody(outgoing.contactCard, outgoing.text) : outgoing.text}</p>
        </ChatBubble>}
      </div>
      {historyStatus !== "latest" && <button type="button" className="im-new-messages matrix-jump-to-latest" data-testid="matrix-jump-to-latest" onClick={event => {
        jumpToLatest();
        if (document.activeElement === event.currentTarget) timeline.current?.focus({ preventScroll: true });
      }}><ArrowDown size={15} aria-hidden="true" />{historyStatus === "new" ? t("matrixconversations.chat.newMessages") : t("card.action.backToLatest")}</button>}
    </div>
    {reactionError && <p className="im-composer-hint friends-error" role="alert" data-testid="matrix-reaction-error">{reactionError}</p>}
    {copyStatus && <p className="im-composer-hint" role="status" data-testid="matrix-copy-status">{copyStatus}</p>}
    {canSend && draftKey && <ForwardDraft destination={"matrix/" + roomId} draft={draft.text} locked={!!draft.attempt}
      change={text => updateMatrixDraft(draftKey, { text })} />}
    {canSend && mxid && deviceId && draftKey ? <MatrixChatComposer key={deviceId} inputRef={composerRef} roomId={roomId} mxid={mxid} deviceId={deviceId}
      agents={contact ? ownAgents : undefined} groupRoom={isGroup} friendAgents={friendAgents} groupAgents={chatTimeline.groupParticipation?.agents}
      groupProactive={chatTimeline.groupParticipation?.proactive && chatTimeline.groupParticipation.agents.some(agent => agent.proactive)}
      shareAgents={cardSharing ? shareAgents : undefined}
      shareContacts={cardSharing ? mentionContacts : undefined}
      mentionableMxids={chatTimeline.mentionableMxids ?? (room?.peerMxid && room.peerMembership === "join" ? [room.peerMxid] : [])} contactRoom={Boolean(contactCardRoom)}
      act={act} draft={draft} draftKey={draftKey} mediaDrafts={mediaDrafts}
      original={draft.replyTo ? messagesById.get(draft.replyTo) : undefined}
      onSent={result => {
        jumpToLatest();
        if (result.messages) setChatTimeline(current => ({ ...current, messages: result.messages, ownAgentFailures: result.ownAgentFailures ?? current.ownAgentFailures }));
        void loadTimeline();
      }} />
      : <p className="im-composer-hint">{room?.kind === "contact" ? room.peerMembership === "leave" ? t("matrixconversations.chat.friendEnded") : t("matrixconversations.chat.waitingFriend") : t("matrixconversations.chat.waitingEncrypted")}</p>}
  </MessageActions>;
}
