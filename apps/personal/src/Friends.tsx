import { Modal } from "./Modal";
import { MessageTools } from "./MessageTools";
import { standaloneEmoji } from "./MessageMedia";
import { ChatHistory } from "./ChatHistory";
import { MessageActions, ForwardDraft } from "./MessageActions";
import { CopyMessageButton } from "./ChatMessage";
import type { DeviceIdentity, DevicePeer } from "./DeviceChats";
import { DeviceAgent } from "./DeviceAgent";
import { AccountDraftConflict, MissingDraftReply, useAccountConversationDraft } from "./account-conversation-draft";
import type { ConversationRead, ConversationReadHead } from "./conversation-reading";
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode, type RefObject } from "react";
import { ArrowLeft, MonitorSmartphone, Check, Ellipsis, Hand, ImagePlus, Link2, RefreshCw, Search, UserPlus } from "lucide-react";
import { activeLocale, dateTimeFormat, t, type MessageId } from "@agentstudio/i18n";
import { api, key, RequestError } from "./api";
import { FriendMessageReactions, FriendRoom, FriendRooms, type FriendReaction, type FriendRoomSummary, type SourceAgent } from "./FriendsGroups";
import { FriendReplyButton, FriendReplyPreview, FriendReplyQuote, jumpToFriendMessage, type FriendReplyTarget } from "./FriendReply";
import { groupHints } from "./group-hints";
import { Avatar, friendPersonPortrait } from "./ContactAvatar";
import { ConversationIdentity } from "./MessengerIdentity";
import { abandonFriendMedia, friendMediaNeedsReselection, stageLocalMedia } from "./friend-media";
import { FriendMediaCards, FriendMediaDraftList, FriendMediaPicker, friendMediaParts, localMedia, useFriendMediaDraft, useSentMedia } from "./FriendMedia";
import { ChatComposer } from "./ChatComposer";
import { ChatSendButton } from "./ChatMessage";
import { ComposerEmojiButton, submitComposerOnEnter } from "./ComposerEmojiButton";
import { contactLinkMessage } from "./ContactLink";
import { ChatWebLink } from "./ChatWebLink";
import { isLoopbackHost } from "./loopback.mjs";
import { GroupInvitationMessage } from "./GroupInvitationMessage";
import { useAccountRevisionWatch, useFriendsAccount } from "./FriendsAccount";
import { useLocalFirst } from "./local-first-context";
import { FriendsDiagnostic, FriendsFailure, FriendsSyncStatus } from "./FriendsFailure";
import { friendsConnectionFailure, friendRequestReceipt, friendsUnconfigured, retryFriendsRead, sendFriendRequestWithReadback } from "./friends-diagnostics";
import { ContactLabels, friendLabelTarget } from "./ContactLabels";
import { ContactAgentNames, ContactSharedAgents } from "./ContactSharedAgents";
import type { FriendsProvider } from "./friends-provider";
import { FriendsSignIn, focusFriendsInput } from "./FriendsSignIn";
import { FriendShareEntry, ShareField, SharedAgentIdentity } from "./FriendShare";
import { SyncedFriendContactPreferences } from "./FriendContactPreferences";
import { applyFriendDecision, type FriendContactPreference } from "./friends-account-state";
import { friendAction as act, friendError as errorText, readFriendDecision, type FriendDecision, type FriendDecisionReply } from "./friend-api";
import { confirmFriendDraftTarget, friendDraftRecipients, friendDraftScope, friendDraftTargetKey, readFriendDraftTarget } from "./friend-draft-handoff";
import { friendShareUrl, readAgentInvitationUrl, readFriendShareHash, readFriendShareUrl, type FriendShareTarget } from "./friend-share-links";
import { desktopBridge } from "./native";
import { ProfileHomeAccount } from "./ProfileHomeAccount";
import { ReceivedAgentInvitations } from "./ReceivedAgentInvitations";
import type { ReceivedAgentInvitation } from "./received-agent-api";
import { PairedRunnerPanel } from "./PairedRunnerPanel";
import { matrixFriendAddress, matrixFriendLink } from "./matrix-friend-address";
import type { MatrixFriendPreview, MatrixSnapshot } from "./matrix-contract";
import { ProfileActions, ProfileStats, SocialProfileCard, SocialProfileEditor, type Person, type SocialContact, type SocialProfile, type SocialProfileInput } from "./SocialProfile";
import type { Contact } from "./types";
import { useFriendReadPosition } from "./use-friend-read-position";
import type { ConversationPreference } from "./conversation-preferences";
import type { ReceivedAgentPage } from "./received-agent-api";
import type { OwnedThreadPage } from "./web-agent-api";
import { FriendImageDraft, FriendMessageImage, prepareFriendImage } from "./FriendImage";
import { FriendHistoryControl, QuoteNavigation, useFriendHistory, type FriendHistoryPage } from "./FriendHistory";
import { confirmedFriendMessage, friendMessageDisplay, friendTextPayload, hasVisibleText, type FriendMessageBody, type FriendSendReceipt } from "./friend-message-content";
import { controlCharactersNotice, hasControlCharacters, stripControlCharacters } from "./composer-text";
import { pendingChatRow, type ChatSend } from "./chat-outbox";
import { useFriendDelivery, useFriendSendQueue } from "./use-friend-send-queue";
import { FriendPendingMessage } from "./FriendPendingMessage";
import type { FriendImageDescriptor } from "./friend-image-contract";
import { WebFriendDate, WebFriendFooter, WebFriendHeader, WebFriendMessage, WebFriendTimeline } from "./WebFriendThread";
import { peerMessageDay, peerMessageTime, pendingMessageLayout, startsPeerMessageDay, webMessagesInSequence } from "./peer-message-time";
import { useI18n } from "./use-i18n";
import { composerPasteNotice } from "./composer-emoji";
import { useComposerPaste } from "./composer-paste";
import "./friends.css";
import "./peer-message.css";

type Relationship = {
  person: Person;
  direction: "incoming" | "outgoing";
  state: "pending" | "accepted" | "declined" | "withdrawn" | "removed";
  source: "code" | "invite";
  version: number;
  updatedAt?: string;
};
type Invitation = { id: string; expiresAt: string; claims: number; revealable?: boolean };
type ProfileAgent = { id: string; name: string };
export type FriendsState = {
  currentDevice?: DeviceIdentity;
  devicePeers?: DevicePeer[];
  cardSentRequests?: boolean;
  cardOwnedShares?: boolean;
  cloudAgents?: boolean;
  cardContactShares?: boolean;
  cardAccessApprovals?: boolean;
  enabled: boolean;
  profile: Person | null;
  relationships: Relationship[];
  invitation: Invitation | null;
  origin?: string;
  macDownloadUrl?: string;
  revision?: number;
  serviceId?: string;
  rooms?: FriendRoomSummary[];
  auth?: { required: boolean; available: boolean; signedIn: boolean; providers?: FriendsProvider[] };
  emailDiscovery?: boolean;
  profileAgents?: ProfileAgent[];
  localProfileAgents?: ProfileAgent[];
  otherProfileAgents?: ProfileAgent[];
  managedMatrix?: boolean;
  matrixWebOrigin?: string;
  matrixWelcome?: true;
  cloudBot?: import("./web-agent-api").WebAgent;
  officialFeedback?: true;
  feedbackAt?: number;
  feedbackPreview?: import("./inbox-preview").InboxPreview | null;
  communityRoomId?: string;
  communityUserId?: string;
  sessionExpired?: boolean;
  profileNameEditing?: boolean;
  messageReactions?: boolean;
  messageReplies?: boolean;
  messageReceiptVersion?: number;
  friendMediaVersion?: number;
  deviceMediaVersion?: number;
  readPositions?: boolean;
  conversationReads?: ConversationRead[];
  conversationReadHeads?: ConversationReadHead[];
  mobileSourceRetirement?: boolean;
  directImageWrites?: boolean;
  friendInbox?: { direct: { code: string; lastMessageAt: number; unread: boolean;
    preview?: { kind: "text" | "image" | "file"; text: string; mine: boolean } }[]; groupUnread: string[] };
  conversationPreferences?: ConversationPreference[];
  agentDirectoryPins?: Pick<ConversationPreference, "key" | "pinned" | "version">[];
  dialogList?: { key: string; activityAt: number; pinOrder?: number; hasDraft?: boolean }[];
  conversationMute?: boolean;
  conversationDrafts?: boolean;
  conversationDraftContext?: boolean;
  conversationDraftPreviews?: Record<string, string>;
  conversationPreferenceSources?: string[];
  receivedConversations?: ReceivedAgentPage;
  receivedAgentResume?: true;
  receivedAgentExcerpt?: true;
  boundSessionRevocation?: true;
  ownedAgentThreads?: OwnedThreadPage;
  accountWelcome?: true;
  welcomeSeen?: ("guide" | "community")[];
  desktopDirectory?: import("./DesktopDirectory").DesktopSource[];
  localOwnedWorkspaceId?: string;
  localHistorySync?: boolean;
  accountIMProtocol?: number;
  localAccountIM?: boolean;
  accountSyncFailed?: boolean;
  requestActors?: boolean;
  friendJoinActor?: boolean;
  socialProfile?: SocialProfile;
  socialContacts?: SocialContact[];
  contactPreferences?: FriendContactPreference[];
  contactLabelOverrides?: boolean;
  contactLabelsSet?: string[];
};
type Invite = { id: string; url: string; expiresAt: string };
type FriendMessage = FriendMessageBody & { createdAt: string; reactions?: FriendReaction[]; replyTo?: string; image?: FriendImageDescriptor };
type Candidate = { person: Person; socialProfile?: SocialProfile; relationship?: Relationship | null; self?: boolean; token?: string; managedMatrixId?: string; foundByEmail?: boolean };


const timestamp = (value: string) => dateTimeFormat(activeLocale(), { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(value));
const fullEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
const accountKey = (state: FriendsState | null) => state?.profile ? JSON.stringify([state.origin || location.origin, state.profile.code]) : undefined;

function contactHost(origin: string | undefined) {
  if (!origin) return;
  try {
    const url = new URL(origin);
    const local = isLoopbackHost(url.hostname);
    if (origin === url.origin && (url.protocol === "https:" || (local && url.protocol === "http:"))) return url.hostname;
  } catch { /* An older service may omit its origin. */ }
}

function FriendProfile({ person, viewer, social, origin, serviceHost, relationship, friendVersion, revision, busy, labelTarget, receivedInvitations, sharedAgentNames = [], scopedAgentShares, editable, back, onFollow, onMessage, onRequestFriend, requestState, requestBusy, requestError }: {
  person: Person; viewer: Person; social: boolean; origin: string; revision?: number; busy: boolean; back: () => void;
  serviceHost?: string; relationship?: "friend" | "mutual"; friendVersion?: number;
  labelTarget?: string; receivedInvitations?: (hasProfileAgentNames: boolean) => ReactNode;
  sharedAgentNames?: string[]; scopedAgentShares?: boolean; editable: boolean;
  onFollow: (following: boolean) => void; onMessage: () => void;
  onRequestFriend?: () => void; requestState?: "incoming" | "outgoing"; requestBusy?: boolean; requestError?: string;
}) {
  useI18n();
  const [agents, setAgents] = useState<{ items: { name: string }[]; friendVersion?: number }>();
  const [loaded, setCard] = useState<{ profile: SocialProfile; friendVersion?: number }>();
  const { error: accountError } = useFriendsAccount();
  const offline = Boolean(accountError);
  const [readFailure, setReadFailure] = useState<unknown>();
  const reloadProfile = useRef<() => Promise<void>>(undefined);
  const retryRead = useCallback(() => reloadProfile.current?.(), []);
  const [copyNotice, setCopyNotice] = useState("");
  useEffect(() => {
    let current = true;
    let pending: Promise<void> | undefined;
    const read = async () => {
      try {
        if (social) {
          const { socialProfile } = await act<{ socialProfile: SocialProfile }>("profile-view", { code: person.code, actorCode: viewer.code });
          if (socialProfile.person.code !== person.code) throw new Error(t("friends.profile.cardChanged"));
          if (current) setCard({ profile: socialProfile, friendVersion });
        } else {
          const result = await act<{ agents: { name: string }[] }>("profile-agents", { code: person.code });
          if (current) setAgents({ items: result.agents, friendVersion });
        }
        if (current) setReadFailure(undefined);
      } catch (failure) {
        if (current) { setCard(undefined); setAgents(undefined); setReadFailure(failure); }
      }
    };
    const load = () => pending ??= read().finally(() => { pending = undefined; });
    reloadProfile.current = load;
    void load();
    const timer = social ? window.setInterval(() => void load(), 15000) : undefined;
    return () => { current = false; reloadProfile.current = undefined; window.clearInterval(timer); };
  }, [person.code, viewer.code, revision, social, friendVersion, offline]);
  const card = useMemo(() => {
    if (!loaded) return;
    if (friendVersion !== undefined && loaded.friendVersion === friendVersion) return loaded.profile;
    return { ...loaded.profile, presence: undefined, friendAgents: undefined };
  }, [loaded, friendVersion]);
  const names = social ? card?.friendAgents
    : friendVersion !== undefined && agents?.friendVersion === friendVersion ? agents.items.map(agent => agent.name) : undefined;
  const canMessage = Boolean(relationship) && (card?.canMessage ?? true);
  const sharedHeading = useRef<HTMLHeadingElement>(null);
  const rosters = relationship && <div className="friends-profile-rosters">
    <section aria-label={t("friends.profile.sharedWithMe")} data-testid="friends-profile-agents-received">
      <h3>{t("friends.profile.sharedWithMe")}</h3>
      <ContactAgentNames names={names ?? []} testId="friends-peer-profile-agent" />
      {receivedInvitations?.(Boolean(names?.length) || friendVersion !== undefined && names === undefined)}
      {!scopedAgentShares && !names?.length && (names !== undefined || friendVersion === undefined) &&
        <p className="friends-muted" role="status">{t("friends.profile.noSharedAgent")}</p>}
    </section>
    <section aria-label={t("friends.profile.sharedWithThem")} data-testid="friends-profile-agents-shared">
      <h3 ref={sharedHeading} tabIndex={-1} data-testid="friends-profile-agents-shared-heading">{t("friends.profile.sharedWithThem")}</h3>
      <ContactAgentNames names={sharedAgentNames} testId="friends-profile-shared-agent" />
      {scopedAgentShares ? <ContactSharedAgents actorCode={viewer.code} recipientCode={person.code} revision={revision}
        hasProfileAgentNames={sharedAgentNames.length > 0} heading={sharedHeading} /> : !sharedAgentNames.length &&
        <p className="friends-muted" role="status">{t("friends.profile.noSharedAgentByMe")}</p>}
    </section>
  </div>;
  return <section className="friends-card friends-peer-profile" data-testid="friends-peer-profile">
    <div className="friends-peer-toolbar">
      <button type="button" className="friends-button social-profile-back"
        data-testid="friends-peer-profile-back" onClick={back} autoFocus><ArrowLeft size={16} aria-hidden="true" />{t("webchat.chat.backButton")}</button>
      <details className="friends-peer-details">
        <summary aria-label={t("contacts.editor.moreInfo")} title={t("contacts.editor.moreInfo")} data-testid="friends-peer-more"><Ellipsis size={19} aria-hidden="true" /></summary>
        <div className="friends-contact-identity" data-testid="friends-peer-identity">
          <ShareField label={t("profile.account.code")} value={person.code} testId="friends-peer-code" onCopied={setCopyNotice} />
          {relationship === "friend" && serviceHost && <ShareField label={t("social.entry.shareLink")}
            value={friendShareUrl(origin, { kind: "contact", code: person.code })} testId="friends-peer-link" onCopied={setCopyNotice} />}
          {copyNotice && <small className={copyNotice === t("social.share.copied") ? "sr-only" : undefined} role="status">{copyNotice}</small>}
          {serviceHost && <dl className="friends-peer-service"><div><dt>{t("sharing.service.name")}</dt><dd><bdi>{serviceHost}</bdi></dd></div></dl>}
          {card && <ProfileStats counts={card.counts} />}
        </div>
      </details>
    </div>
    <SocialProfileCard profile={card} peer={{ person }} origin={origin} rosters={rosters}
      labels={<ContactLabels target={labelTarget} />}
      actions={viewer.code !== person.code && (canMessage || card) && <ProfileActions
        profile={{ following: card?.following ?? false, followsYou: card?.followsYou ?? false, canMessage }}
        busy={busy} showFollow={Boolean(card)} onFollow={onFollow} onMessage={onMessage} />} />
    {viewer.code !== person.code && !relationship && (requestState || onRequestFriend) &&
      <div className="friends-actions" data-testid="friends-profile-friend-request">
        {requestState
          ? <small role="status" data-testid="friends-profile-request-status">{t(requestState === "incoming" ? "friends.request.incomingShort" : "approvals.status.waitingOther")}</small>
          : <button type="button" className="friends-button primary" data-testid="friends-profile-request" disabled={busy || requestBusy} onClick={onRequestFriend}>
              <UserPlus size={15} aria-hidden="true" />{t("profile.preview.sendRequest")}
            </button>}
      </div>}
    {!relationship && requestError && <p className="friends-error" role="alert" data-testid="friends-profile-request-error">{requestError}</p>}
    <FriendsSyncStatus readFailure={readFailure} retryRead={retryRead} step={t("friends.profile.reading")} />
    {!offline && !readFailure && !card && !agents &&
      <p className="friends-muted" role="status">{t("friends.profile.reading")}</p>}
    {editable && <SyncedFriendContactPreferences actorCode={viewer.code} code={person.code} />}
  </section>;
}

function registrationKey(browser: boolean) {
  if (browser) {
    try {
      const existing = sessionStorage.getItem("agentroom.friends.registration");
      if (existing) return existing;
      const id = key();
      sessionStorage.setItem("agentroom.friends.registration", id);
      return id;
    } catch { /* The current screen can still create a profile. */ }
  }
  return key();
}

type FriendChatDraft = { text: string; canSend: () => boolean; clientId?: string; consumeAutomaticSend?: () => boolean; onDelivered?: () => void };
type FriendChatMedia = {
  relationshipVersion: number; canWrite: boolean; isCurrent: () => boolean;
  verifyAccess: (signal: AbortSignal) => Promise<boolean>;
};

type WorkspaceFriendChat = { toolbar: ReactNode; onBack: () => void; covered: boolean };

function FriendChat({ profile, origin, device, friend, friendshipAt, workspace, webThread, social, revision, refreshCount, accountRefreshes, messageReactions, messageReplies, messageReceiptVersion, friendMediaVersion, readPositions, onBack, handoff, media, contact, onConversationReady }: {
  device?: DevicePeer; profile: Person; origin?: string; friend: Person; friendshipAt?: string; workspace?: WorkspaceFriendChat; webThread?: boolean;
  social: boolean; revision?: number; refreshCount: number;
  accountRefreshes?: boolean; messageReactions?: boolean; messageReplies?: boolean; messageReceiptVersion?: number; friendMediaVersion?: number; readPositions?: boolean; onBack: () => void; handoff?: FriendChatDraft;
  media?: FriendChatMedia;
  onConversationReady?: (key: string) => void;
  contact?: { hidden: boolean; open: (trigger: HTMLButtonElement) => void; buttonRef: RefObject<HTMLButtonElement | null> };
}) {
  useI18n();
  const draftSync = useAccountConversationDraft(profile.code, handoff || device ? undefined : `direct/${friend.code}`, handoff?.text);
  const { text: draft, edit: setDraft } = draftSync;
  const setReplyTarget = (value: FriendReplyTarget | null) => draftSync.edit(text => text, { replyTo: value?.id });
  const [image, setImage] = useState<string>();
  const [imageEligible, setImageEligible] = useState(false);
  const [accessVerified, setAccessVerified] = useState(false);
  const [imageError, setImageError] = useState("");
  const [preparingImage, setPreparingImage] = useState(false);
  const fileTarget = { code: friend.code };
  const fileDraft = useFriendMediaDraft();
  const canAttachFiles = messageReceiptVersion === 1 && friendMediaVersion === 1 && Boolean(media) && !handoff;
  const actorCode = social || handoff || messageReplies ? profile.code : undefined;
  const tooLong = draft.trim().length > (image ? 3990 : 4000);
  const blankDraft = Boolean(draft.trim()) && !hasVisibleText(draft);
  const controlDraft = hasControlCharacters(draft);
  const canSendImage = Boolean(media?.canWrite && imageEligible);
  const imageUnavailable = Boolean(image && !canSendImage);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [readFailure, setReadFailure] = useState<unknown>();
  const outboxScope = JSON.stringify([origin || location.origin, profile.code, "direct", friend.code, handoff?.clientId ?? null]);
  const outbox = useFriendSendQueue(outboxScope);
  const sentMedia = useSentMedia();
  const { queued, current: pending, remove: removePending } = outbox;
  const sending = useRef(false);
  const handoffDelivered = useRef(false);
  const lockedDraft = Boolean(handoff?.clientId && !handoffDelivered.current);
  const composerForm = useRef<HTMLFormElement>(null);
  const active = useRef(true);
  const upload = useRef<AbortController | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const composerInput = useRef<HTMLTextAreaElement>(null);
  const generation = useRef(0);
  const follow = useRef(true);
  const clearAccess = useCallback(() => {
    setAccessVerified(false);
    setImageEligible(false);
  }, []);
  const history = useFriendHistory<FriendMessage>(profile.code, { code: friend.code }, list, problem => {
    generation.current++;
    clearAccess();
    setReadFailure(problem);
  }, messageReceiptVersion === 1, follow);
  const { messages, latest, clear, readPage } = history;
  const byMessageId = useMemo(() => new Map(messages.map(message => [message.id, message])), [messages]);
  const replyTarget = accessVerified && draftSync.replyTo ? byMessageId.get(draftSync.replyTo) : undefined;
  const replyUnavailable = Boolean(draftSync.replyTo && (!replyTarget || !messageReplies));
  const last = messages.at(-1);
  const head = queued[0];
  const requiresReceipt = messageReceiptVersion === 1;
  const outgoing = queued.filter(send => pendingChatRow(messages, send, profile.code, requiresReceipt));
  useEffect(() => {
    if (!accessVerified || busy || !head || pendingChatRow(messages, head, profile.code, requiresReceipt) || (handoff && !handoff.canSend())) return;
    if (removePending(head.clientId) && handoff && head.clientId === handoff.clientId && !handoffDelivered.current) {
      setDraft("");
      handoffDelivered.current = true;
      handoff.onDelivered?.();
    }
  }, [accessVerified, busy, handoff, head, messages, profile.code, removePending, requiresReceipt, setDraft]);
  const visibleForReading = !contact?.hidden && !workspace?.covered;
  useFriendReadPosition(accessVerified && readPositions && visibleForReading && !history.quote ? profile.code : undefined, { code: friend.code }, last?.id, list, refreshCount);

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  useEffect(() => {
    upload.current?.abort();

    setImage(undefined);
    setImageError("");
  }, [media?.relationshipVersion]);

  const refresh = useCallback(async () => {
    const version = ++generation.current;
    try {
      const result = await readPage(() => act<FriendHistoryPage<FriendMessage> & { directImageEligible?: boolean }>("messages", { code: friend.code, ...(actorCode && { actorCode }), ...(readPositions && { includeOutgoingReceipts: true }) }));
      if (version === generation.current) {
        setAccessVerified(true);
        latest(result); setImageEligible(result.directImageEligible === true); setReadFailure(undefined);
        if (visibleForReading) onConversationReady?.(`direct/${friend.code}`);
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      if (version === generation.current) {
        if (error instanceof RequestError && [401, 403, 409].includes(error.status)) {
          clear();
          clearAccess();
        }
        setReadFailure(error);
      }
    }
  }, [actorCode, clear, clearAccess, readPage, friend.code, latest, onConversationReady, readPositions, visibleForReading]);

  useEffect(() => {
    void refresh();
    const timer = revision === undefined && !accountRefreshes ? window.setInterval(() => void refresh(), 4000) : undefined;
    return () => { window.clearInterval(timer); generation.current++; };
  }, [accountRefreshes, refresh, revision, refreshCount]);

  useLayoutEffect(() => {
    if (!contact?.hidden && list.current && follow.current) list.current.scrollTop = list.current.scrollHeight;
  }, [contact?.hidden, last?.id, outgoing.at(-1)?.clientId]);

  const selectImage = async (file: File) => {
    if (preparingImage || fileDraft.files.length || !canSendImage || !media?.isCurrent()) return;
    setPreparingImage(true);
    setImageError("");
    try {
      const base64 = await prepareFriendImage(file);
      if (active.current && media.isCurrent()) setImage(base64);
    } catch (error) {
      if (active.current && media.isCurrent()) setImageError(errorText(error));
    } finally { if (active.current) setPreparingImage(false); }
  };

  // A failed preflight also needs a retry action on the queued row.
  const [sendFailure, setSendFailure] = useState<{ clientId: string; message: string }>();
  const transmit = async (submission: ChatSend) => {
    if ((submission.retryAt ?? 0) > Date.now() || pending.transfer || submission.mediaExpired || !accessVerified || sending.current || pending.current[0]?.clientId !== submission.clientId || (handoff && !handoff.canSend())) return;
    const { clientId, text, replyTo, image, media: files } = submission;
    if (files?.length && (messageReceiptVersion !== 1 || !canAttachFiles || !media?.isCurrent() || submission.relationshipVersion !== media.relationshipVersion) ||
        replyTo && !messageReplies || image && (!canSendImage || !media?.isCurrent() || submission.relationshipVersion !== media.relationshipVersion)) {
      setSendFailure({ clientId, message: t("friends.chat.contactPermissionFailed") });
      return;
    }
    if (!outbox.markAttempted(submission)) {
      setSendFailure({ clientId, message: t("friends.group.outboxFailed") });
      return;
    }
    sending.current = true;
    setBusy(true);
    setError("");
    setImageError("");
    setSendFailure(undefined);
    outbox.setTransfer({ id: clientId });
    try {
      if (submission.uploading && submission.localFiles) {
        const controller = new AbortController();
        await stageLocalMedia(submission.localFiles, profile.code, fileTarget, controller.signal, progress =>
          outbox.setTransfer({ id: clientId, progress }));
        if (pending.current[0]?.clientId !== clientId || !media?.isCurrent()) return;
        if (!outbox.markStaged(clientId)) throw new Error(t("friends.group.outboxFailed"));
      }
      const target = { code: friend.code, clientId, ...(replyTo && { replyTo }),
        ...(messageReceiptVersion === 1 && { receiptVersion: 1 }) };
      let result: { message: FriendMessage; receipt?: FriendSendReceipt };
      if (image) {
        const controller = new AbortController();
        upload.current = controller;
        result = await api<typeof result>("/friends/direct-image", {
          ...target, action: "send-direct-image", actorCode: profile.code, caption: text, base64: image,
        }, "POST", controller.signal);
        if (controller.signal.aborted || !media?.isCurrent()) return;
      } else {
        result = await act<typeof result>("send", {
          ...target, ...friendTextPayload(text, messageReceiptVersion, files), ...(files?.length || !active.current ? { actorCode: profile.code } : actorCode && { actorCode }),
          ...((handoff || desktopBridge()) && { expectedProfileCode: profile.code }),
        });
      }
      if (pending.current[0]?.clientId !== submission.clientId) return;
      const message = confirmedFriendMessage(result, clientId, profile.code, requiresReceipt);
      sentMedia.remember(message.id, submission.localFiles);
      removePending(clientId);
      setSendFailure(undefined);
      if (!active.current || (handoff && !handoff.canSend())) return;
      generation.current++;
      history.append(message);
      if (clientId === handoff?.clientId) {
        setDraft("");
        handoffDelivered.current = true;
        handoff.onDelivered?.();
      }
      if (!pending.current.length) void refresh();
    } catch (failure) {
      if (failure instanceof RequestError && failure.retryAfter && pending.current[0]?.clientId === clientId) {
        outbox.defer(clientId, Date.now() + failure.retryAfter * 1000);
      }
      if (active.current && pending.current[0]?.clientId === submission.clientId && !upload.current?.signal.aborted) {
        if (friendMediaNeedsReselection(failure)) outbox.markMediaExpired(clientId);
        if (failure instanceof RequestError && [400, 403, 404, 409, 413].includes(failure.status)) outbox.markError(clientId, errorText(failure));
        setSendFailure({ clientId, message: errorText(failure) });
      }
    } finally {
      outbox.setTransfer();
      upload.current = null;
      sending.current = false;
      if (active.current) setBusy(false);
      else if (!handoff) outbox.continueIfAway(transmit);
    }
  };

  const send = async (event: FormEvent) => {
    event.preventDefault();
    const text = draft.trim();
    if (draftSync.changedOnAnotherDevice || blankDraft || controlDraft || (!text && !image && !fileDraft.files.length) || tooLong || (handoff && pending.current.length > 0) || preparingImage || replyUnavailable || imageUnavailable) return;
    if (handoff && !handoff.canSend()) {
      setError(t("friends.chat.relationshipChanged"));
      return;
    }
    if (image && !media?.isCurrent()) return;
    const handoffId = handoffDelivered.current ? undefined : handoff?.clientId;
    if (handoffId && (text !== handoff?.text.trim() || replyTarget || image)) {
      setError(t("friends.chat.draftReceiptCheck"));
      return;
    }
    const delivery = draftSync.captureDelivery();
    const expectedVersion = media?.relationshipVersion;
    if (fileDraft.files.length && (messageReceiptVersion !== 1 || !canAttachFiles || image || !media?.isCurrent())) return;
    const submission = { text, image, ...localMedia(fileDraft.files), clientId: handoffId ?? key(), replyTo: messageReplies ? replyTarget?.id : undefined,
      createdAt: new Date().toISOString(), ...((image || fileDraft.files.length) && { relationshipVersion: expectedVersion }) };
    if (!outbox.enqueue(submission)) {
      setError(t("friends.group.draftSaveFailed"));
      return;
    }
    if (history.quote) history.cancelOlder();
    follow.current = true;
    draftSync.clearSent(delivery);
    setImage(undefined);
    fileDraft.clear();
  };
  useFriendDelivery(head, Boolean(accessVerified && !busy && (!handoff || handoff.canSend()) &&
    !pending.transfer && head && outgoing[0] === head), transmit);
  const consumeAutomaticSend = handoff?.consumeAutomaticSend;
  useEffect(() => {
    if (consumeAutomaticSend?.()) composerForm.current?.requestSubmit();
  }, [consumeAutomaticSend]);

  const acceptedTime = Date.parse(friendshipAt ?? "");
  const welcomeInView = Number.isFinite(acceptedTime) &&
    (!history.hasMore || acceptedTime >= Date.parse(messages[0]?.createdAt ?? ""));
  const welcomeBefore = welcomeInView ? messages.findIndex(message => Date.parse(message.createdAt) >= acceptedTime) : -1;
  const welcome = welcomeInView && <div className="friends-friendship-notice" data-testid="friends-friendship-notice">
    <time dateTime={friendshipAt}>{dateTimeFormat(activeLocale(), {
      year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit",
    }).format(new Date(acceptedTime))}</time>
    <span><Hand size={15} aria-hidden="true" />{t("friends.chat.friendshipWelcome")}</span>
  </div>;
  const openContact = (trigger: HTMLButtonElement) => { history.cancelOlder(); contact?.open(trigger); };
  const portrait = device ? <span className="device-chat-icon"><MonitorSmartphone size={20} /></span> : <Avatar contact={friendPersonPortrait(friend.code, friend.name)} size="small" />;
  const ownPortrait = workspace ? <Avatar contact={friendPersonPortrait(profile.code, profile.name)} size="small" /> : undefined;
  const contactPortrait = contact ? <button type="button" className="friends-chat-avatar" ref={contact.buttonRef}
    data-testid="friends-chat-contact" aria-label={t("friends.chat.viewFriendCard")} title={t("friends.chat.viewFriendCard")} onClick={event => openContact(event.currentTarget)}>{portrait}</button> : portrait;

  const pendingLayout = pendingMessageLayout(outgoing, profile.code, last, Boolean(welcomeInView && welcomeBefore === -1));
  const timelineContent = <MessageActions scope={profile.code + "/" + "direct/" + friend.code} rows={messages}>
      <FriendHistoryControl {...history} />
      {messages.map((message, index) => {
        const mine = message.from === profile.code;
        const sentAt = new Date(message.createdAt);
        const welcomeOnDay = index === welcomeBefore && sentAt.toDateString() === new Date(acceptedTime).toDateString();
        const previous = messages[index - 1], next = messages[index + 1];
        const startsDay = (workspace || webThread) && !welcomeOnDay && startsPeerMessageDay(sentAt, new Date(previous?.createdAt ?? NaN));
        const original = message.replyTo ? byMessageId.get(message.replyTo) : undefined;
        const quote = message.replyTo && <FriendReplyQuote target={original} author={original?.from === profile.code ? t("timeline.sender.you") : friend.name}
          targetId={message.replyTo} onJump={id => history.locateQuote(id, message.id)} />;
        const display = friendMessageDisplay(message, Boolean(message.image && media));
        const files = friendMediaParts(message);
        const emoji = !files.length && !message.replyTo && standaloneEmoji(display);
        const sharedContact = display && !/\s/.test(display) && contactLinkMessage(display, origin);
        const body = <>
          {message.image && media && <FriendMessageImage key={media.relationshipVersion} image={message.image} messageId={message.id} actorCode={profile.code}
            code={friend.code} isCurrent={media.isCurrent} verifyAccess={media.verifyAccess} />}
          {files.length > 0 && (media && accessVerified ? <FriendMediaCards key={media.relationshipVersion} files={files}
            verifyAccess={async signal => await media.verifyAccess(signal) && media.isCurrent()} local={mine ? sentMedia.forMessage(message.id) : undefined}
            actorCode={profile.code} messageId={message.id} target={fileTarget} /> : <span>{files[0]?.name}</span>)}
          {display && <span dir="auto" data-friend-message-body className={emoji ? "chat-emoji" : undefined}>
            {sharedContact ? sharedContact.card : <ChatWebLink text={display}><GroupInvitationMessage text={display} ownMessage={mine} /></ChatWebLink>}
          </span>}
        </>;
        const reply = <>{messageReplies && <>
          {display && !!device?.sourceIds.length && <DeviceAgent key={JSON.stringify(device.sourceIds)} actor={profile.code}
            sources={device.sourceIds} draft={display} messageId={message.id} />}
          <FriendReplyButton disabled={lockedDraft} onReply={() => {
          setReplyTarget(message);
          composerInput.current?.focus();
        }} /></>}{display && <CopyMessageButton messageId={message.id} text={display} onError={setError} />}</>;
        const layout = (picker?: ReactNode, details?: ReactNode) => <div className="im-peer-message-body">
          {quote}
          <div className="im-peer-message-line">
            <div className="im-peer-bubble">{body}</div>
            <MessageTools>
              {reply}{picker}
              {Number.isFinite(sentAt.getTime()) && <time className="im-peer-message-time" dateTime={message.createdAt}>{peerMessageTime.format(sentAt)}</time>}
            </MessageTools>
          </div>
          {details}
        </div>;
        const connected = Boolean(webThread) && index !== welcomeBefore && webMessagesInSequence(message, previous);
        const webLayout = (picker?: ReactNode, details?: ReactNode) => <WebFriendMessage testId="friends-message" body={body} quote={quote}
          avatar={!mine && !connected && (contact ? <button type="button" className="web-peer-message-contact"
            aria-label={t("friends.chat.viewFriendCardOf", { name: friend.name })} data-testid="friends-message-contact"
            onClick={event => openContact(event.currentTarget)}>{portrait}</button> : portrait)}
          sentAt={message.createdAt} messageId={message.id} mine={mine} connected={connected}
          continues={index + 1 !== welcomeBefore && (next ? webMessagesInSequence(next, message) :
            Boolean(pendingLayout[0]?.connected))}
          controls={reply || picker ? <>{reply}{picker}</> : undefined} details={details} />;
        const compactLayout = (picker?: ReactNode, details?: ReactNode) => <>
          <MessageTools>{reply}{picker}</MessageTools>{details}
        </>;
        const reactions = messageReactions && <FriendMessageReactions message={message} profile={profile} name={() => friend.name}
          layout={webThread ? webLayout : workspace ? layout : compactLayout}
          submit={async (emoji, clientId) => {
            await act("react", { code: friend.code, actorCode: profile.code, messageId: message.id, emoji, clientId });
            history.react(message.id, emoji);
            await refresh();
          }} />;
        return <Fragment key={message.id}>
          {index === welcomeBefore && welcome}
          {startsDay && (webThread ? <WebFriendDate value={sentAt} />
            : <div className="im-date im-peer-message-date" data-testid="friends-message-date"><span>{peerMessageDay.format(sentAt)}</span></div>)}
          {webThread ? reactions || webLayout() : <article className={`${workspace ? "im-peer-message" : "friends-message"} ${mine ? "mine" : ""}`}
            data-testid="friends-message" data-friend-message-id={message.id} tabIndex={-1}>
            {workspace ? <>
              {mine ? ownPortrait : contact ? <button type="button" className="im-peer-message-contact"
                aria-label={t("friends.chat.viewFriendCardOf", { name: friend.name })} data-testid="friends-message-contact" onClick={event => openContact(event.currentTarget)}>{portrait}</button> : portrait}
              {reactions || layout()}
            </> : <>
              {quote}{body}
              <time dateTime={message.createdAt}>{timestamp(message.createdAt)}</time>
              {reactions || compactLayout()}
            </>}
          </article>}
        </Fragment>;
      })}
      {welcomeBefore === -1 && welcome}
      {messages.length === 0 && !welcomeInView && !outgoing.length && <p className="friends-muted">{t("friends.chat.noMessages")}</p>}
      {pendingLayout.map(({ item, startsDay, ...layout }, index) => <FriendPendingMessage key={item.clientId} send={item} sending={outbox.transfer?.id === item.clientId} progress={outbox.transfer?.id === item.clientId ? outbox.transfer.progress : undefined} portrait={ownPortrait}
        timeline={webThread ? layout : undefined}
        startsDay={startsDay && !(index === 0 && welcomeBefore === -1 && welcomeInView &&
          new Date(item.createdAt).toDateString() === new Date(acceptedTime).toDateString())}
        replyAuthor={item.replyTo && byMessageId.get(item.replyTo)?.from === profile.code ? t("timeline.sender.you") : friend.name}
        reply={item.replyTo ? byMessageId.get(item.replyTo) : undefined} jump={id => jumpToFriendMessage(list.current, id)}
        retry={item === head && !item.mediaExpired ? () => void transmit(item) : undefined}
        failure={sendFailure?.clientId === item.clientId ? sendFailure : item.lastError ? { clientId: item.clientId, message: item.lastError } : undefined}
        recoverMedia={item.mediaExpired ? () => {
          const quote = item.replyTo ? byMessageId.get(item.replyTo) : undefined;
          if (draft.trim() || draftSync.replyTo || fileDraft.files.length || item.replyTo && !quote) {
            setError(t("friends.chat.draftConflict"));
            return;
          }
          if (!removePending(item.clientId)) return;
          abandonFriendMedia(profile.code, item.media);
          setDraft(item.text);
          setReplyTarget(quote ?? null);
          setError(t("friends.chat.draftRestored"));
        } : undefined}
        discard={() => {
          if (!removePending(item.clientId)) return;
          abandonFriendMedia(profile.code, item.media);
          setError("");
        }} />)}
  </MessageActions>;

  const paste = useComposerPaste(composerInput, lockedDraft && head ? "" : draft, setDraft);
  const attachments = <FriendMediaDraftList draft={fileDraft} />;
  const feedback = <>
    {error && <p role="alert" className="friends-error" data-testid="friends-chat-error">{error}</p>}
    {imageError && <p role="alert" className="friends-error">{imageError}</p>}
    {tooLong && <p role="status" className="friends-muted">{t(image ? "friends.chat.imageCaptionLimit" : "friends.chat.messageLimit")}</p>}
    {blankDraft && <p role="status" className="friends-muted">{t("friends.chat.blankDraft")}</p>}
    {paste.dropped > 0 && <p role="status" className="friends-muted" data-testid="friends-paste-notice">{composerPasteNotice(paste.dropped, paste.limit)}</p>}
    {controlDraft && <p role="status" className="friends-muted" data-testid="friends-control-notice">{controlCharactersNotice()}
      <button type="button" className="friends-text" data-testid="friends-control-cleanup" onClick={() => {
        setDraft(stripControlCharacters(draft));
        composerInput.current?.focus();
      }}>{t("friends.chat.cleanControl")}</button></p>}
    {replyTarget && <FriendReplyPreview target={replyTarget} disabled={lockedDraft} onCancel={() => {
      setReplyTarget(null);
      composerInput.current?.focus();
    }} />}
    {draftSync.replyTo && !replyTarget && <MissingDraftReply remove={() => setReplyTarget(null)}
      find={accessVerified && history.hasMore && !history.loading ? () => void history.locateQuote(draftSync.replyTo!) : undefined} />}
    {replyTarget && replyUnavailable && <p role="status" className="friends-muted">{t("friends.chat.replyUnavailable")}</p>}
    {image && media && <FriendImageDraft base64={image} disabled={preparingImage} onRemove={() => {
      setImage(undefined);
      setImageError("");
      composerInput.current?.focus();
    }} />}
    {preparingImage && <p role="status" className="friends-muted">{t("friends.chat.preparingImage")}</p>}
    {imageUnavailable && media && <p role="status" className="friends-muted">{t("friends.chat.imagePaused")}</p>}
    <AccountDraftConflict draft={draftSync} describe={value => {
      const quote = accessVerified && value.replyTo ? byMessageId.get(value.replyTo) : undefined;
      return !value.replyTo ? "" : quote ? t("friendmedia.draft.quote", { text: quote.text.slice(0, 100) })
        : t("friendmedia.draft.missingReply");
    }} />
  </>;
  const form = <form className={workspace ? "im-composer-area" : undefined} ref={composerForm} onSubmit={send}>
      {!webThread && attachments}
      <ForwardDraft destination={"direct/" + friend.code} draft={draft} change={setDraft} locked={busy || lockedDraft || !!handoff} limit={4000} />
        <ChatComposer onFiles={lockedDraft || preparingImage || image ? undefined : canAttachFiles ? fileDraft.select :
          canSendImage ? files => {
            if (files.length === 1 && files[0]) void selectImage(files[0]);
            else setImageError(t("composer.tooMany", { count: 1 }));
          } : undefined} tools={<>
        {!!device?.sourceIds.length && <DeviceAgent key={JSON.stringify(device.sourceIds)} actor={profile.code} sources={device.sourceIds} draft={draft} />}
        {canAttachFiles && <FriendMediaPicker draft={fileDraft} images={!canSendImage} disabled={lockedDraft || preparingImage || Boolean(image)} />}
        {canSendImage && <label className="im-icon im-file-button" title={t("friends.chat.chooseFriendImage")}>
          <ImagePlus size={18} aria-hidden="true" />
          <input type="file" aria-label={t("friends.chat.chooseFriendImage")} accept="image/jpeg,image/png" data-testid="friends-image-input" disabled={lockedDraft || preparingImage || !!fileDraft.files.length}
            onChange={event => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) void selectImage(file);
            }} />
        </label>}
        <ComposerEmojiButton input={composerInput} onChange={setDraft} disabled={lockedDraft} />
      </>} send={<ChatSendButton testId="friends-send" sending={busy}
        disabled={draftSync.changedOnAnotherDevice || Boolean(handoff && head) || preparingImage || tooLong || blankDraft || controlDraft || replyUnavailable || imageUnavailable || (!image && !draft.trim() && !fileDraft.files.length)} />}>
        <textarea ref={composerInput} aria-label={t("friends.chat.messageToFriend")} onKeyDown={submitComposerOnEnter} data-testid="friends-message-input"
          placeholder={t("friends.chat.composerPlaceholder")} rows={1} maxLength={4000} value={lockedDraft && head ? "" : draft} onChange={event => setDraft(event.target.value)} onPaste={paste.onPaste} readOnly={lockedDraft} />
      </ChatComposer>
    </form>;

  const searchHistory = <ChatHistory key={friend.code} title={friend.name} timeline={list} paging={history}
    rows={() => messages.map(message => {
      const mine = message.from === profile.code;
      const files = friendMediaParts(message);
      return { id: message.id, name: mine ? t("timeline.sender.you") : friend.name, at: message.createdAt,
        portrait: friendPersonPortrait(message.from, mine ? profile.name : friend.name),
        text: friendMessageDisplay(message, Boolean(message.image)), files: message.image
          ? [...files, { name: t("webworkspace.preview.image"), kind: "image" }] : files };
    })} />;
  return <section className={webThread ? "web-peer-chat" : workspace ? "friends-chat friends-workspace-chat" : "friends-chat"} data-testid="friends-chat" hidden={contact?.hidden}>
    {workspace ? <header className="im-header im-conversation-header">
      <button type="button" className="im-icon" aria-label={t("matrixconversations.chat.backToList")} title={t("matrixconversations.chat.backToList")} data-testid="im-back" onClick={workspace.onBack}><ArrowLeft size={21} /></button>
      {workspace.toolbar}
      {contact ? <ConversationIdentity name={friend.name} portrait={portrait} status={t("friends.chat.direct")} className="im-chat-contact-trigger"
        testId="friends-chat-contact" onOpen={openContact} buttonRef={contact.buttonRef} opensDialog={false} />
        : <>{portrait}<div className="im-header-copy"><strong dir="auto">{friend.name}</strong><small>{t(device ? "devices.chats.title" : "friends.chat.direct")}</small></div></>}
      {searchHistory}
    </header> : webThread
      ? <WebFriendHeader headerAction={searchHistory} name={friend.name} avatar={portrait} detail={t(device ? "devices.chats.title" : "friends.chat.directWithFriend")} backId="friends-chat-back" busy={false} onBack={onBack}
          contactRef={contact?.buttonRef} onOpenContact={contact && openContact} />
      : <header className="friends-row">
      <button type="button" className="friends-button" onClick={onBack} data-testid="friends-chat-back"><ArrowLeft size={16} />{t("contacts.group.sectionFriends")}</button>
      <div className="friends-portrait-label">{contactPortrait}<span><strong>{friend.name}</strong><small>{friend.code}</small></span></div>
      {searchHistory}
    </header>}
    {!contact?.hidden && <QuoteNavigation {...history} />}
    {!contact?.hidden && <FriendsSyncStatus readFailure={readFailure} retryRead={refresh} />}
    {lockedDraft && <p className="friends-muted" data-testid="friends-draft-confirmed-recipient">{t("friends.chat.sendingTo", { name: friend.name, code: friend.code })}</p>}
    {webThread ? <WebFriendTimeline label={t("friends.chat.friendMessages")} list={list} follow={follow}>{timelineContent}</WebFriendTimeline>
      : <div className={workspace ? "im-timeline friends-workspace-timeline" : "friends-messages"} role="log" aria-label={t("friends.chat.friendMessages")} ref={list} onLoadCapture={() => { if (list.current && follow.current) list.current.scrollTop = list.current.scrollHeight; }} onScroll={event => {
        const node = event.currentTarget;
        follow.current = node.scrollHeight - node.scrollTop - node.clientHeight < 60;
      }}>{timelineContent}</div>}
    {webThread ? <WebFriendFooter feedback={<>{feedback}{attachments}</>}>{form}</WebFriendFooter> : <>{feedback}{form}</>}
  </section>;
}

export function FriendDraftHandoff({ scope, threadId, text, send, onClose, onDelivered }: {
  scope: string; threadId: string; text: string; send?: { recipientName: string; clientId: string }; onClose: () => void;
  onDelivered?: (name: string) => void;
}) {
  useI18n();
  const { state, error, getSnapshot } = useFriendsAccount();
  const [selection, setSelection] = useState<{ code?: string; error?: string }>({});
  const automaticRecipient = useRef<string | undefined>(undefined);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const profile = state?.profile;
  const current = !error && friendDraftScope(state) === scope;
  const targetKey = current && send ? friendDraftTargetKey(scope, threadId, send.clientId) : undefined;
  let confirmedCode: string | undefined;
  let targetError: string | undefined;
  try { if (targetKey) confirmedCode = readFriendDraftTarget(localStorage, targetKey); }
  catch { targetError = t("friends.draft.recipientUnverified"); }
  const recipients = current ? friendDraftRecipients(state, confirmedCode ? undefined : send?.recipientName) : [];
  const recipientCode = confirmedCode ?? selection.code;
  const recipient = recipients.find(person => person.code === recipientCode);
  useLayoutEffect(() => {
    if (recipientCode && !recipient) automaticRecipient.current = undefined;
  }, [recipientCode, recipient]);
  const canUseRecipient = (code: string, recipientName?: string) => {
    const snapshot = getSnapshot();
    return !snapshot.error && friendDraftScope(snapshot.state) === scope &&
      friendDraftRecipients(snapshot.state, recipientName).some(person => person.code === code);
  };
  const chooseRecipient = async (code: string) => {
    if (!targetKey) {
      if (canUseRecipient(code)) setSelection({ code });
      return;
    }
    try {
      await navigator.locks.request(targetKey, () => {
        if (!mounted.current || !canUseRecipient(code, send?.recipientName)) return;
        const existing = readFriendDraftTarget(localStorage, targetKey);
        const original = existing ?? confirmFriendDraftTarget(localStorage, targetKey, code);
        if (!existing) automaticRecipient.current = original;
        setSelection({ code: original });
      });
    } catch {
      if (mounted.current) setSelection({ error: t("friends.draft.recipientUnconfirmed") });
    }
  };
  const maySend = (code: string) => {
    if (!canUseRecipient(code)) return false;
    try { return !targetKey || readFriendDraftTarget(localStorage, targetKey) === code; }
    catch { return false; }
  };
  const consumeInitialSend = (code: string) => {
    const initial = automaticRecipient.current;
    automaticRecipient.current = undefined;
    return initial === code && maySend(code);
  };

  const invalid = !current || Boolean(!confirmedCode && recipientCode && !recipient);
  useEffect(() => {
    if (invalid) onClose();
  }, [invalid, onClose]);

  if (invalid || !profile) return null;
  if (targetError) return <p role="alert" className="friends-muted">{targetError}</p>;
  if (recipient) return <FriendChat key={JSON.stringify([accountKey(state), recipient.code, send?.clientId])} profile={profile} origin={state?.origin || location.origin} friend={recipient} social={Boolean(state?.socialProfile)}
    revision={state?.revision} refreshCount={0} onBack={onClose} messageReplies={state?.messageReplies} messageReceiptVersion={state?.messageReceiptVersion} readPositions={state?.readPositions}
    handoff={{ text, canSend: () => maySend(recipient.code), clientId: send?.clientId, consumeAutomaticSend: () => consumeInitialSend(recipient.code),
      onDelivered: () => onDelivered?.(recipient.name) }} />;
  if (confirmedCode) return <section className="friends-list" aria-label={t("friends.draft.originalRecipient")}>
    <p className="friends-draft-preview">{text.trim()}</p>
    <p role="status" className="friends-muted" data-testid="friends-draft-confirmed-recipient">{t("friends.draft.originalRecipientUnavailable", { code: confirmedCode })}</p>
  </section>;
  return <section className="friends-list friends-draft-recipients" aria-label={t("friends.draft.chooseRecipient")} data-testid="friends-draft-recipients">
    {selection.error && <p role="alert" className="friends-muted">{selection.error}</p>}
    {send && <p className="friends-draft-preview" data-testid="friends-draft-preview">{text.trim()}</p>}
    {send && text.trim().length > 4000 && <p className="friends-muted">{t("friends.draft.tooLong")}</p>}
    {recipients.length ? recipients.map(person => <div className="friends-row" key={person.code}>
      <button type="button" className="friends-person" data-testid={`friends-draft-select-${person.code}`}
        disabled={Boolean(send && text.trim().length > 4000)} aria-label={send ? t("friends.draft.sendTo", { name: person.name, code: person.code }) : undefined}
        onClick={() => void chooseRecipient(person.code)}>
        <strong>{person.name}</strong><small>{person.code}</small>
      </button>
    </div>) : <p className="friends-muted">{send ? t("friends.draft.noRecipient", { name: send.recipientName }) : t("friends.draft.noFriends")}</p>}
  </section>;
}

export function Friends({ browser = false, agentsOnly = false, receivedAgentResume, accountOnly = false, shareProfile = false, sourceAgents = [], shareTarget, shareAgentId, renderAgentList, matrix, initialChat, initialProfile, profileHome, focusAddFriend, initialLookupCode, webWorkspace, workspaceChat, onOpenChat, onConversationReady }: {
  browser?: boolean; accountOnly?: boolean; shareProfile?: boolean; sourceAgents?: SourceAgent[];
  shareTarget?: FriendShareTarget; shareAgentId?: string;
  agentsOnly?: boolean; receivedAgentResume?: true;
  initialChat?: { actorCode: string; person: Person };
  initialProfile?: { actorCode: string; person: Person };
  profileHome?: { owner: Contact; startSignIn?: boolean; hasMatrix?: boolean; onAddFriend: () => void };
  focusAddFriend?: boolean;
  initialLookupCode?: string;
  onConversationReady?: (key: string) => void;
  workspaceChat?: WorkspaceFriendChat;
  onOpenChat?: (person: Person) => void;
  webWorkspace?: { groupId?: string; onOpenChat?: (person: Person) => void; onOpenGroup?: (groupId: string) => void; onCloseChat?: () => void };
  renderAgentList?: (value: { publishedAgents?: ProfileAgent[]; otherAgents?: ProfileAgent[]; busy: boolean;
    onToggle: (contactId: string, visible: boolean) => void; onHide: (agentId: string) => void }) => ReactNode;
  matrix?: {
    mxid?: string; deviceId?: string; directory: ReactNode; preferManagedLookup?: boolean;
    preview?: (mxid: string) => Promise<MatrixFriendPreview | undefined>;
    request?: (mxid: string) => Promise<MatrixSnapshot>;
    open?: (roomId: string) => void;
  };
}) {
  useI18n();
  const { state, error: accountError, failure: accountFailure, setState, refresh, getSnapshot, refreshCount, unconfirmedRequests, manualRefreshing: refreshing } = useFriendsAccount();
  const localFirst = useLocalFirst();
  const friendInbox = localFirst?.overlay.friendInbox ?? state?.friendInbox;
  const accountRevisionWatch = useAccountRevisionWatch();
  const watchInWorkspace = Boolean(webWorkspace) || accountRevisionWatch;
  const profileCode = state?.profile?.code;
  const activeAccountKey = accountKey(state);
  const supportsEmailDiscovery = state?.auth?.signedIn === true && typeof state.emailDiscovery === "boolean";
  const scopedProfile = supportsEmailDiscovery && profileCode
    ? { actorCode: profileCode, ...(desktopBridge() && { expectedProfileCode: profileCode }) }
    : {};
  const [account, setAccount] = useState({ key: activeAccountKey, lastKey: activeAccountKey });
  const onProfileHome = Boolean(profileHome);
  const offline = Boolean(accountError);
  const [name, setName] = useState("");
  const [query, setQuery] = useState(initialLookupCode ?? "");
  const [candidate, setCandidate] = useState<Candidate | null>(null);
  const [matrixCandidate, setMatrixCandidate] = useState<{ scope: string; query: string; preview: MatrixFriendPreview }>();
  const [emailUnavailable, setEmailUnavailable] = useState(false);
  const [showCopyFallback, setShowCopyFallback] = useState(false);
  const [link, setLink] = useState<Invite | null>(null);
  const [selected, setSelected] = useState<Person | null>(() => initialChat?.actorCode === profileCode ? initialChat?.person ?? null : null);
  const [initialSelection, setInitialSelection] = useState(() => profileCode ? undefined : initialChat);
  const [viewedProfile, setViewedProfile] = useState<Person | null>(() => initialProfile?.actorCode === profileCode ? initialProfile?.person ?? null : null);
  const [profileRequestCode, setProfileRequestCode] = useState<string>();
  const [profileFromChat, setProfileFromChat] = useState(false);
  const chatContactButton = useRef<HTMLButtonElement>(null);
  const chatContactTrigger = useRef<HTMLButtonElement>(null);
  const [editingProfile, setEditingProfile] = useState(false);
  const [openedRoom, setOpenedRoom] = useState<{ groupId: string; agentId?: string } | null>();
  const [continueInBrowser, setContinueInBrowser] = useState(false);
  const room = webWorkspace?.groupId ? { groupId: webWorkspace.groupId, agentId: undefined }
    : openedRoom === undefined && shareTarget?.kind === "agent" ? shareTarget : openedRoom;
  const groupInvite = webWorkspace?.groupId && state?.rooms?.find(item => item.id === webWorkspace.groupId && item.membership === "invited");
  const inviteToken = shareTarget?.kind === "friend" ? shareTarget.token : undefined;
  const sharedContactCode = shareTarget?.kind === "contact" ? shareTarget.code : undefined;
  const showShareEntry = browser && Boolean(shareTarget) && !sharedContactCode && !continueInBrowser;
  const [shareRetry, setShareRetry] = useState(0);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const [responding, setResponding] = useState(false);
  const [directorySearch, setDirectorySearch] = useState("");
  const addFriendInput = useRef<HTMLInputElement>(null);
  const [showHiddenContacts, setShowHiddenContacts] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ error: unknown; step: MessageId; retryQuery?: string }>();
  const [notice, setNotice] = useState("");
  const registration = useRef<string>(null);
  const inviteKey = useRef<{ account: typeof account; key: string }>(null);
  const latestAccount = useRef(account);
  latestAccount.current = account;
  const latestQuery = useRef(query);
  latestQuery.current = query;
  const matrixScope = matrix?.mxid && matrix.deviceId ? JSON.stringify([matrix.mxid, matrix.deviceId]) : "";
  const latestMatrixScope = useRef(matrixScope);
  latestMatrixScope.current = matrixScope;
  const matrixResult = matrixCandidate?.scope === matrixScope && matrixCandidate.query === query.trim()
    ? matrixCandidate.preview : undefined;
  const isCurrentAccount = () => latestAccount.current === account && accountKey(getSnapshot().state) === account.key;

  if (account.key !== activeAccountKey) {
    setAccount({ key: activeAccountKey, lastKey: activeAccountKey ?? account.lastKey });
    setSelected(initialSelection?.actorCode === profileCode ? initialSelection?.person ?? null : null);
    if (profileCode) setInitialSelection(undefined);
    setViewedProfile(null);
    setProfileFromChat(false);
    setEditingProfile(false);
    setOpenedRoom(current => current?.agentId ? current : undefined);
    setLink(null);
    if (activeAccountKey && account.lastKey && activeAccountKey !== account.lastKey &&
        readFriendShareUrl(query.trim(), state?.origin || location.origin)?.kind !== "friend") {
      setQuery("");
    }
    setConfirmRemove(null);
    setShowHiddenContacts(false);
    setDirectorySearch("");
    setCandidate(current => current?.token ? { person: current.person, token: current.token, socialProfile: current.socialProfile } : null);
    setMatrixCandidate(undefined);
    setEmailUnavailable(false);
    setShowCopyFallback(false);
    setNotice("");
    if (activeAccountKey) setFailure(undefined);
  }

  const lockAccount = useCallback((actor: string | undefined) => {
    setState(current => current && actor && accountKey(current) === actor ? {
      ...current, profile: null, relationships: [], invitation: null, rooms: [], revision: undefined,
      profileAgents: undefined, localProfileAgents: undefined, otherProfileAgents: undefined,
      socialProfile: undefined, socialContacts: undefined, contactPreferences: undefined, contactLabelOverrides: undefined,
      contactLabelsSet: undefined,
      messageReactions: undefined, emailDiscovery: undefined,
      auth: { ...current.auth, required: true, available: current.auth?.available ?? false, signedIn: false },
      sessionExpired: true,
    } : current);
  }, [setState]);

  // The runner panel restarts its polling chain whenever this identity changes, so it has to stay stable between renders.
  const runnerSessionChanged = useCallback(() => {
    lockAccount(activeAccountKey);
    void refresh({ fresh: true });
  }, [activeAccountKey, lockAccount, refresh]);

  const observed = useRef<number | undefined>(undefined);
  observed.current = state?.revision;
  const supportsWatch = state?.revision !== undefined;
  useEffect(() => {
    if (onProfileHome || focusAddFriend || accountOnly) void refresh();
  }, [accountOnly, focusAddFriend, onProfileHome, refresh]);

  useEffect(() => {
    if (watchInWorkspace || (accountOnly && !shareProfile) || showShareEntry || !profileCode) return;
    if (!supportsWatch) {
      const timer = window.setInterval(() => void refresh(), 5000);
      return () => window.clearInterval(timer);
    }
    let disposed = false;
    let timer: number | undefined;
    let releaseDelay: (() => void) | undefined;
    let revision = observed.current ?? 0;
    const delay = (ms: number) => new Promise<void>(resolve => {
      releaseDelay = resolve;
      timer = window.setTimeout(resolve, ms);
    });
    const watch = async () => {
      while (!disposed) {
        try {
          const next = browser ? await act<{ revision: number }>("watch", { revision })
            : await api<{ revision: number }>("/friends/watch", { revision });
          if (!disposed) {
            // Re-read on heartbeat as well as on delivery. A transient view or
            // state failure must not permanently consume the notification.
            const current = await refresh();
            if (!disposed && current?.revision !== undefined) {
              revision = current.revision;
            } else if (!disposed) {
              await delay(1500);
            }
          }
          if (!Number.isSafeInteger(next.revision)) await delay(1500);
        } catch (error) {
          if (!disposed && error instanceof RequestError && error.code === "friend_login_required") {
            lockAccount(activeAccountKey);
            await refresh({ fresh: true });
            return;
          }
          if (!disposed && onProfileHome) await refresh();
          if (!disposed) await delay(1500);
        }
      }
    };
    void watch();
    return () => { disposed = true; window.clearTimeout(timer); releaseDelay?.(); };
  }, [accountOnly, activeAccountKey, browser, lockAccount, onProfileHome, profileCode, refresh, shareProfile, showShareEntry, supportsWatch, watchInWorkspace]);

  useEffect(() => {
    if (!inviteToken) return;
    let active = true;
    void retryFriendsRead(() => act<Pick<Candidate, "person" | "socialProfile">>("preview", { token: inviteToken }),
      () => active).then(result => {
      if (active) setCandidate({ ...result, token: inviteToken });
    }, error => {
      if (active) setFailure({ error, step: "friends.step.previewInvite" });
    });
    return () => { active = false; };
  }, [inviteToken, shareRetry]);

  useEffect(() => {
    if (!sharedContactCode || !profileCode) return;
    let active = true;
    const current = () => active && accountKey(getSnapshot().state) === activeAccountKey;
    setFailure(undefined);
    setCandidate(null);
    const fields = !browser && state?.auth?.signedIn ? { expectedProfileCode: profileCode } : {};
    void retryFriendsRead(() => act<Candidate>("lookup", { code: sharedContactCode, ...fields }), current).then(result => {
      if (current()) setCandidate(result);
    }, error => {
      if (!current()) return;
      setFailure({ error, step: "friends.step.findContactCard" });
      if (error instanceof RequestError && error.code === "friend_login_required") {
        lockAccount(activeAccountKey);
        void refresh({ fresh: true });
      }
    });
    return () => { active = false; };
  }, [sharedContactCode, profileCode, activeAccountKey, getSnapshot, browser, state?.auth?.signedIn, shareRetry, lockAccount, refresh]);

  const candidatePreviewToken = candidate?.socialProfile ? candidate.token : undefined;
  useEffect(() => {
    if (!candidatePreviewToken || !profileCode || showShareEntry) return;
    let current = true;
    void act<Pick<Candidate, "person" | "socialProfile">>("preview", { token: candidatePreviewToken }).then(result => {
      if (current) setCandidate(previous => previous?.token === candidatePreviewToken ? { ...previous, ...result } : previous);
    }, failure => {
      if (current && failure instanceof RequestError && failure.status === 404) {
        setCandidate(previous => previous?.token === candidatePreviewToken ? { person: previous.person } : previous);
        setFailure({ error: failure, step: "friends.step.previewInvite" });
      }
    });
    return () => { current = false; };
  }, [candidatePreviewToken, profileCode, showShareEntry, state?.revision]);

  const run = async (work: () => Promise<void>, step: MessageId = "friends.step.operateService", retryQuery?: string) => {
    if (busy) return false;
    setBusy(true);
    // A retry owns the existing focused button until its lookup settles.
    const retryingLookup = retryQuery !== undefined && failure?.retryQuery === retryQuery;
    if (!retryingLookup) setFailure(undefined);
    setNotice("");
    try {
      await work();
      if (retryingLookup) setFailure(current => current === failure ? undefined : current);
      return true;
    }
    catch (error) {
      if (!isCurrentAccount()) return false;
      setFailure({ error, step, retryQuery });
      if (error instanceof RequestError && error.code === "friend_login_required") lockAccount(account.key);
      if (error instanceof RequestError && ["friend_login_required", "friend_login_changed"].includes(error.code)) {
        await refresh({ fresh: true });
      }
      return false;
    }
    finally { setBusy(false); }
  };

  const updateAccount = (next: FriendsState) => {
    setState(current => accountKey(current) === account.key ? next : current);
  };

  const expectedProfileCode = !browser && state?.auth?.signedIn ? profileCode : undefined;
  const actAsProfile = <T,>(action: string, fields: Record<string, unknown> = {}) =>
    act<T>(action, { ...fields, ...(expectedProfileCode && { expectedProfileCode }) });

  const signOut = () => run(async () => {
    const next = await actAsProfile<FriendsState>("auth-logout", supportsEmailDiscovery ? { actorCode: profileCode } : {});
    if (!isCurrentAccount()) return;
    setQuery("");
    updateAccount(next);
  });
  const changeEmailDiscovery = (enabled: boolean) => void run(async () => {
    if (!supportsEmailDiscovery || !profileCode) return;
    const { emailDiscovery } = await act<{ emailDiscovery: boolean }>("set-email-discovery", { enabled, ...scopedProfile });
    if (!isCurrentAccount()) return;
    setState(current => current && accountKey(current) === account.key ? { ...current, emailDiscovery } : current);
  });
  const followPerson = (person: Person, following: boolean) => void run(async () => {
    const actorCode = profileCode;
    if (!actorCode) return;
    await act("follow", { code: person.code, actorCode, following });
    await refresh({ fresh: true });
  });
  const saveProfile = (input: SocialProfileInput) => run(async () => {
    const actorCode = profileCode;
    if (!actorCode) return;
    const { socialProfile } = await act<{ socialProfile: SocialProfile }>("profile-update", { actorCode, ...input });
    if (!isCurrentAccount()) return;
    setState(current => current && accountKey(current) === account.key ? { ...current, profile: socialProfile.person, socialProfile } : current);
    setEditingProfile(false);
    await refresh({ fresh: true });
  });
  const changeProfileAgent = (action: string, input: Record<string, string | boolean>) => void run(async () => {
    if (!profileCode || !state?.localProfileAgents) return;
    const next = await act<Pick<FriendsState, "localProfileAgents" | "otherProfileAgents">>(action, { ...input, profileCode });
    if (!isCurrentAccount()) return;
    setState(current => current && accountKey(current) === account.key ? { ...current, ...next } : current);
    if (state.socialProfile) await refresh({ fresh: true });
  });

  const sendMatrixRequest = async (mxid: string) => {
    if (!matrix?.request) throw new Error(t("friends.error.encryptedWaiting"));
    const result = await matrix.request(mxid);
    if (!isCurrentAccount() || latestMatrixScope.current !== matrixScope) return;
    setCandidate(null);
    setMatrixCandidate(undefined);
    setQuery(current => current === query ? "" : current);
    const room = result.rooms.find(room => room.id === result.activeRoomId && room.peerMxid === mxid);
    if (room?.accepted && matrix.open) matrix.open(room.id);
    else setNotice(t(room?.membership === "invite" ? "friends.notice.requestReceived" : "friends.notice.requestSent"));
  };

  const search = async (event?: FormEvent) => {
    event?.preventDefault();
    const value = query.trim();
    const mxid = matrix && matrixFriendAddress(value);
    await run(async () => {
      const currentSearch = () => isCurrentAccount() && latestQuery.current.trim() === value;
      setCandidate(null);
      setMatrixCandidate(undefined);
      setEmailUnavailable(false);
      setShowCopyFallback(false);
      if (mxid) {
        if (!matrix?.preview || !matrixScope) throw new Error(t("friends.error.connectEncryptedFirst"));
        const result = await matrix.preview(mxid);
        if (!currentSearch() || latestMatrixScope.current !== matrixScope) return;
        if (result?.mxid !== mxid) throw new Error(t("friends.error.noContactCard"));
        setMatrixCandidate({ scope: matrixScope, query: value, preview: result });
        return;
      }
      if (matrix && !state?.profile) throw new Error(t("friends.error.matrixIdRequired"));
      if (/^https?:\/\//i.test(value)) {
        const origin = state?.origin || location.origin;
        const target = readFriendShareUrl(value, origin);
        if (readAgentInvitationUrl(value, origin)) throw new Error(t("messenger.newChat.useAgents"));
        if (!target || target.kind === "agent" || target.kind === "card") throw new Error(t("friends.error.shareLinkWrongService"));
        if (target.kind === "contact") {
          const result = await retryFriendsRead(() => actAsProfile<Candidate>("lookup", { code: target.code }), currentSearch);
          if (currentSearch()) setCandidate(result);
          return;
        }
        const result = await retryFriendsRead(() => act<Pick<Candidate, "person" | "socialProfile">>("preview", { token: target.token }), currentSearch);
        if (currentSearch()) setCandidate({ ...result, token: target.token });
      } else if (supportsEmailDiscovery && profileCode && fullEmail.test(value)) {
        const result = await retryFriendsRead(() => act<{ person: Person | null; relationship?: Relationship | null }>(
          "lookup-email", { email: value, ...scopedProfile }), currentSearch);
        if (!currentSearch()) return;
        if (result.person) setCandidate({ person: result.person, relationship: result.relationship, foundByEmail: true });
        else setEmailUnavailable(true);
      } else {
        const result = await retryFriendsRead(() => actAsProfile<Candidate>("lookup", { code: value }), currentSearch);
        if (currentSearch()) setCandidate(result);
      }
    }, "friends.step.findFriend", value);
  };

  const register = async (event: FormEvent) => {
    event.preventDefault();
    await run(async () => {
      registration.current ||= registrationKey(browser);
      const next = await act<FriendsState>("register", { name, clientId: registration.current });
      updateAccount(next);
      if (browser) { try { sessionStorage.removeItem("agentroom.friends.registration"); } catch { /* Storage can be disabled. */ } }
    });
  };

  const request = (person: Candidate) => run(async () => {
    if (matrix?.preferManagedLookup && !person.foundByEmail && person.managedMatrixId && !person.token && !person.relationship &&
        !state?.relationships.some(item => item.person.code === person.person.code)) {
      await sendMatrixRequest(person.managedMatrixId);
      return;
    }
    const epoch = getSnapshot().browserAuthEpoch;
    const current = () => isCurrentAccount() && getSnapshot().browserAuthEpoch === epoch;
    const target = person.person.code;
    const requestKey = JSON.stringify([account.key, epoch, target]);
    const previous = unconfirmedRequests.get(requestKey);
    const version = previous?.version ?? state?.relationships.find(item => item.person.code === target)?.version ?? person.relationship?.version ?? 0;
    const readback = async () => {
      if (!current()) return undefined;
      const latest = await refresh({ fresh: true });
      if (!latest?.enabled || !current()) return undefined;
      return friendRequestReceipt(latest.relationships.find(item => item.person.code === target), version);
    };
    const send = async () => {
      const result = person.token ? await actAsProfile<{ relationship: Relationship }>("join",
        { token: person.token, version, ...(state?.friendJoinActor && profileCode && { actorCode: profileCode }) })
        : await actAsProfile<{ relationship: Relationship }>("request",
          { code: target, version, ...scopedProfile, ...(state?.requestActors && profileCode && { actorCode: profileCode }) });
      if (!result.relationship) {
        throw new RequestError(t("friends.error.requestReceiptMissing"), "friends_invalid_response", 200);
      }
      return result.relationship;
    };
    let receipt: Relationship;
    try {
      const previousReceipt = previous && await readback();
      if (!current()) return;
      if (previous && previousReceipt === undefined) {
        throw new RequestError(t("friends.error.requestStatusUnavailable"),
          "friends_request_unconfirmed", previous.error.status, previous.error);
      }
      receipt = previousReceipt ?? await sendFriendRequestWithReadback(send, readback);
    } catch (error) {
      if (current() && error instanceof RequestError) {
        if (["friends_request_unconfirmed", "friends_request_not_observed"].includes(error.code)) {
          unconfirmedRequests.set(requestKey, { version, error });
        } else if (error.code === "friends_request_changed") {
          unconfirmedRequests.delete(requestKey);
          if (latestQuery.current === query) setCandidate(null);
        }
      }
      throw error;
    }
    if (!current()) return;
    unconfirmedRequests.delete(requestKey);
    const openedLink = browser && readFriendShareHash(location.hash);
    if (openedLink && openedLink.kind === "friend" && openedLink.token === person.token) history.replaceState(history.state, "", location.pathname + location.search);
    if (latestQuery.current === query) setCandidate({ person: person.person, relationship: receipt, foundByEmail: person.foundByEmail });
    setQuery(current => current === query ? "" : current);
    setNotice(receipt.state === "accepted" ? t("friends.notice.alreadyFriends") :
      receipt.direction === "incoming" ? t("friends.notice.incomingAlso") : t("friends.notice.requestSent"));
    await refresh({ fresh: true });
  }, "friends.step.sendRequest");

  const respond = (item: Relationship, decision: FriendDecision) => run(async () => {
    if (!profileCode) return;
    setResponding(true);
    try {
      const reply = await act<FriendDecisionReply>("respond", { code: item.person.code, version: item.version, decision,
        ...(!browser && expectedProfileCode && decision !== "remove" && { expectedProfileCode }),
        ...(state?.requestActors && { actorCode: profileCode }) });
      if (!isCurrentAccount()) return;
      const receipt = readFriendDecision(reply, item.person.code, item.version, decision);
      setState(current => applyFriendDecision(current, profileCode, receipt));
    } finally {
      setResponding(false);
      if (isCurrentAccount()) void refresh({ fresh: true });
    }
    if (!isCurrentAccount()) return;
    setNotice({ accept: t("approvals.relationship.addedFriend"), decline: t("approvals.relationship.declinedApplication"), withdraw: t("approvals.relationship.withdrewApplication"), remove: t("friends.notice.friendRemoved") }[decision]);
    setConfirmRemove(null);
    if (decision === "remove" && selected?.code === item.person.code) setSelected(null);
  });

  const copyInvitation = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      if (isCurrentAccount()) setNotice(t("friends.notice.inviteLinkCopied"));
    } catch {
      if (isCurrentAccount()) setShowCopyFallback(true);
    }
  };

  const createLink = (existing?: string, copy = false) => run(async () => {
    if (copy && activeLink) {
      await copyInvitation(activeLink.url);
      return;
    }
    if (!existing && inviteKey.current?.account !== account) inviteKey.current = { account, key: key() };
    const clientId = existing || inviteKey.current?.key;
    let result: { link: Invite };
    try { result = await actAsProfile("invite", { clientId, ...scopedProfile }); }
    catch (error) {
      if (isCurrentAccount() && !existing && error instanceof RequestError && error.code === "friend_state_changed") inviteKey.current = null;
      throw error;
    }
    if (!isCurrentAccount()) return;
    if (!existing) inviteKey.current = null;
    setLink(result.link);
    await refresh({ fresh: true });
    if (copy && isCurrentAccount() && getSnapshot().state?.invitation?.id === result.link.id) await copyInvitation(result.link.url);
  });

  const revoke = (current: Invitation) => run(async () => {
    await actAsProfile("revoke", { inviteId: current.id });
    if (!isCurrentAccount()) return;
    setLink(null);
    setNotice(t("friends.notice.inviteLinkRevoked"));
    await refresh({ fresh: true });
  });

  const accepted = state?.relationships.filter(item => item.state === "accepted") || [];
  const incoming = state?.relationships.filter(item => item.state === "pending" && item.direction === "incoming") || [];
  const outgoing = state?.relationships.filter(item => item.state === "pending" && item.direction === "outgoing") || [];
  const candidateState = candidate && (state?.relationships.find(item => item.person.code === candidate.person.code) || candidate.relationship);
  const canOpenCandidateProfile = !candidate?.foundByEmail || candidateState?.state === "accepted";
  const activeLink = link && state?.invitation?.id === link.id ? link : null;
  const socialContacts = state?.socialContacts ?? [];
  const preferences = new Map(state?.contactPreferences?.map(item => [item.code, item]));
  const webDirectory = Boolean(webWorkspace && !webWorkspace.groupId && !sharedContactCode);
  const directoryTerm = webDirectory ? directorySearch.trim().toLocaleLowerCase() : "";
  const contactVisible = ({ person }: { person: Person }) => {
    const preference = preferences.get(person.code);
    if (!showHiddenContacts && preference?.hidden) return false;
    return !directoryTerm || [person.name, person.code, preference?.alias, ...(preference?.labels ?? [])]
      .some(value => value?.toLocaleLowerCase().includes(directoryTerm));
  };
  const favoriteFirst = (a: { person: Person }, b: { person: Person }) =>
    Number(Boolean(preferences.get(b.person.code)?.favorite)) - Number(Boolean(preferences.get(a.person.code)?.favorite));
  const contactName = (person: Person) => preferences.get(person.code)?.alias || person.name;
  const listedFriends = accepted.filter(contactVisible).sort((a, b) => favoriteFirst(a, b) || contactName(a.person).localeCompare(contactName(b.person)));
  const listedSocialContacts = socialContacts.filter(contactVisible).sort(favoriteFirst);
  const hasHiddenContacts = [...accepted, ...socialContacts].some(item => preferences.get(item.person.code)?.hidden);
  const socialEnabled = Boolean(state?.socialProfile);
  const imageRelationship = accepted.find(item => item.person.code === selected?.code);
  const selectedDevice = state?.devicePeers?.find(peer => peer.code === selected?.code);
  const selectedFriend = selectedDevice ?? imageRelationship?.person ??
    socialContacts.find(item => item.person.code === selected?.code && item.canMessage)?.person;
  useEffect(() => { if (selected && !selectedFriend) setSelected(null); }, [selected, selectedFriend]);
  const deviceMedia = selectedDevice && state?.deviceMediaVersion === 1;
  const sameDevice = (snapshot: FriendsState | null) => Boolean(selectedDevice && snapshot?.auth?.signedIn &&
    accountKey(snapshot) === accountKey(state) && snapshot.devicePeers?.some(peer => peer.code === selectedDevice.code));
  const mayOpenImage = (snapshot: FriendsState | null) => Boolean(imageRelationship && snapshot?.auth?.signedIn &&
    accountKey(snapshot) === accountKey(state) && snapshot.relationships.some(item => item.person.code === imageRelationship.person.code &&
      item.state === "accepted" && item.version === imageRelationship.version));
  const profileRelationship = accepted.find(item => item.person.code === viewedProfile?.code);
  const profileSocialContact = socialContacts.find(item => item.person.code === viewedProfile?.code);
  const profileFriend = viewedProfile && (socialEnabled || profileRelationship)
    ? profileRelationship?.person ?? profileSocialContact?.person ?? viewedProfile : null;
  const profileRelation = profileRelationship ? "friend" : profileSocialContact?.canMessage ? "mutual" : undefined;
  const scopedAgentShares = Boolean(!offline && profileRelationship && state?.auth?.signedIn && state.cardContactShares);
  const sharedAgentNames = !offline && profileRelationship
    ? (state?.profileAgents ?? [...(state?.localProfileAgents ?? []), ...(state?.otherProfileAgents ?? [])]).map(agent => agent.name)
    : [];
  const profileOverChat = Boolean(profileFromChat && profileFriend && profileFriend.code === selectedFriend?.code);
  const origin = state?.origin || location.origin;
  const receivedInvitations = (owner?: Person, hasProfileAgentNames?: boolean) => {
    if (!profileCode || offline || !state?.auth?.signedIn) return null;
    const open = desktopBridge()?.openReceivedAgentCard;
    if (!browser && !open) return null;
    const openConversation = open && ((url: string, invitation: ReceivedAgentInvitation) => {
      if (!invitation.conversationId) return Promise.reject(new Error(t("friends.error.inviteNoConversation")));
      return open({ actorCode: profileCode, conversationId: invitation.conversationId, url });
    });
    return <ReceivedAgentInvitations actorCode={profileCode} revision={state.revision} owner={owner} onOpen={openConversation} receivedAgentResume={receivedAgentResume} hideWhenEmpty={browser && !owner}
      profileRoster={Boolean(owner && scopedAgentShares)} hasProfileAgentNames={hasProfileAgentNames} />;
  };
  const openMessage = (person: Person) => {
    setViewedProfile(null);
    setProfileFromChat(false);
    const open = onOpenChat ?? webWorkspace?.onOpenChat;
    if (open) open(person);
    else setSelected(person);
  };
  const closeProfile = () => {
    const trigger = chatContactTrigger.current;
    chatContactTrigger.current = null;
    setProfileRequestCode(undefined);
    setViewedProfile(null);
    setProfileFromChat(false);
    if (profileOverChat) requestAnimationFrame(() => {
      if (isCurrentAccount()) (trigger?.isConnected ? trigger : chatContactButton.current)?.focus();
    });
  };
  const openGroup = webWorkspace?.onOpenGroup ?? (groupId => setOpenedRoom({ groupId }));
  const candidateSocial = candidate && (socialContacts.find(item => item.person.code === candidate.person.code) ?? {
    person: candidate.person, following: false, followsYou: false, canMessage: false,
  });
  const primaryFriendRequest = sharedContactCode ? !candidateSocial?.canMessage : !socialEnabled || !canOpenCandidateProfile;
  const supportsAgentProfiles = state?.profileAgents !== undefined || state?.localProfileAgents !== undefined;
  const signedInAccount = accountOnly && state?.auth?.signedIn;
  const agentToShare = shareAgentId ? sourceAgents.find(agent => agent.id === shareAgentId) : undefined;
  const matrixDirectory = matrix && !accountOnly && !room && !profileFriend && !selectedFriend;
  const friendsUnavailable = state?.enabled === false && !matrix?.mxid;
  const hasSyncStatus = !accountOnly && state?.profile && !groupInvite && !showShareEntry && (room || profileFriend || selectedFriend);
  const inlineConnection = friendsConnectionFailure(accountFailure) && Boolean(onProfileHome || hasSyncStatus);
  const visibleError = failure ? errorText(failure.error) : inlineConnection ? "" : accountError;
  const failureMessage = visibleError || (friendsUnavailable ? friendsUnconfigured().message : "");
  const retryShare = failure?.step === "friends.step.findContactCard" || failure?.step === "friends.step.previewInvite" ||
    Boolean((sharedContactCode || inviteToken) && failure?.error instanceof RequestError && failure.error.code === "friends_request_changed");
  const retrySearch = failure?.retryQuery === query.trim();
  // The failure panel reports progress until this settles, so every branch
  // returns the work it starts. The share retry re-runs an effect and owns no
  // promise; it clears the panel immediately instead of faking progress.
  const retryFailure = async () => {
    if (retrySearch) { await search(); return; }
    if (retryShare) {
      setFailure(undefined);
      setShareRetry(attempt => attempt + 1);
      return;
    }
    await refresh({ fresh: true });
    setFailure(current => current === failure ? undefined : current);
  };
  const errorPanel = failureMessage && <FriendsFailure message={failureMessage}
    error={failure?.error ?? accountFailure ?? friendsUnconfigured()} step={t(failure?.step ?? "friends.step.readAccount")}
    origin={state?.origin || (browser ? location.origin : undefined)} retry={retryFailure}
    retryLabel={t(!failure || retryShare || retrySearch ? "common.retry" : "sharing.links.refresh")}
    unconfigured={!visibleError} />;
  const contactLists = () => <>
      {webDirectory && <div className="web-directory-tools">
        <label className="web-search">
          <Search size={16} aria-hidden="true" />
          <input type="search" data-testid="web-contact-search" aria-label={t("friends.search.existingContacts")} placeholder={t("friends.search.existingContacts")}
            value={directorySearch} onChange={event => {
              setDirectorySearch(event.target.value);
              setConfirmRemove(null);
            }} />
        </label>
        <button type="button" className="web-button" data-testid="web-contact-add" aria-label={t("chatlist.newContact")} title={t("chatlist.newContact")}
          onClick={() => addFriendInput.current?.focus()}><UserPlus size={18} aria-hidden="true" /></button>
      </div>}
      {hasHiddenContacts && <button type="button" className="friends-text" onClick={() => setShowHiddenContacts(value => !value)}
        aria-pressed={showHiddenContacts} data-testid="friend-contact-show-hidden">{t(showHiddenContacts ? "friends.list.hideHidden" : "friends.list.showHidden")}</button>}
      {!!listedSocialContacts.length && <section className="friends-list" aria-label={t("friends.list.followingAndFollowers")}><h3>{t("friends.list.followingAndFollowers")}</h3>
        {listedSocialContacts.map(item => <div key={item.person.code} className="friends-row" data-testid={`friends-social-${item.person.code}`}>
          <button type="button" className="friends-person" onClick={() => setViewedProfile(item.person)}>
            <strong>{contactName(item.person)}</strong><small>{t(item.following && item.followsYou ? "friends.list.mutual" : item.following ? "friends.list.alreadyFollowing" : "friends.list.followedYou")}</small>
          </button>
          <ProfileActions profile={item} busy={busy} onFollow={following => followPerson(item.person, following)} onMessage={() => openMessage(item.person)} />
        </div>)}
      </section>}
      {(!directoryTerm || listedFriends.length > 0) && <section className="friends-list" aria-label={t("friends.list.friendsTitle")}><h3>{t(matrix ? "friends.list.legacyFriends" : "contacts.group.sectionFriends")}</h3>
        {listedFriends.length ? listedFriends.map(item => <div key={item.person.code} className="friends-row">
          <button type="button" className="friends-person" onClick={() => openMessage(item.person)} data-testid={`friends-open-${item.person.code}`}><span className="friends-portrait-label"><Avatar contact={friendPersonPortrait(item.person.code, contactName(item.person))} size="small" /><span><strong>{contactName(item.person)}</strong><small>{item.person.code}</small></span></span></button>
          {confirmRemove === item.person.code ? <div className="friends-actions"><button type="button" className="friends-text" onClick={() => setConfirmRemove(null)}>{t("common.cancel")}</button><button type="button" className="friends-button" disabled={busy} onClick={() => void respond(item, "remove")}>{t("matrixconversations.friends.confirmRemove")}</button></div> :
            <div className="friends-actions">
              {(socialEnabled || supportsAgentProfiles) && <button type="button" className="friends-text" data-testid={`friends-profile-open-${item.person.code}`} onClick={() => setViewedProfile(item.person)}>{t("friends.list.openCard")}</button>}
              <button type="button" className="friends-text" onClick={() => setConfirmRemove(item.person.code)}>{t("social.editor.remove")}</button>
            </div>}
        </div>) : <p className="friends-muted">{t(matrix ? "friends.list.noLegacyFriends" : "friends.list.noFriends")}</p>}
      </section>}
      {directoryTerm && !listedFriends.length && !listedSocialContacts.length &&
        <p role="status" className="friends-muted" data-testid="web-contact-empty">{t("friends.list.noMatchingContacts")}</p>}
    </>;
  const addFriend = <form className="friends-field" onSubmit={search}>
    <label htmlFor="friend-search" className={focusAddFriend ? "sr-only" : undefined}>{t("chatlist.newContact")}</label>
    <div className="friends-row">
      <input id="friend-search" ref={focusAddFriend ? focusFriendsInput : addFriendInput} value={query} maxLength={500}
        placeholder={t(matrix ? "friends.search.placeholderMatrix" : supportsEmailDiscovery ? "friends.search.placeholderEmail" : "friends.search.placeholderCode")}
        onChange={event => {
          setQuery(event.target.value);
          setMatrixCandidate(undefined);
          setEmailUnavailable(false);
          setShowCopyFallback(false);
          if (candidate?.foundByEmail) setCandidate(null);
        }} data-testid="friends-search" />
      <button type="submit" className="friends-button primary" disabled={busy || !query.trim()} data-testid="friends-find">{t("friends.search.find")}</button>
    </div>
  </form>;

  const inviteControls = <>
    {activeLink && <ShareField label={t("friends.invite.link")} value={activeLink.url} testId="friends-invite-url" onCopied={setNotice} />}
    {state?.invitation && <small>{t("friends.invite.validUntil", { expires: timestamp(state.invitation.expiresAt), claims: state.invitation.claims })}</small>}
    <div className="friends-actions">
      {!state?.socialProfile && !accountOnly && browser && !webWorkspace && state?.auth?.signedIn && <button type="button" className="friends-text" disabled={busy} onClick={() => void signOut()} data-testid="friends-account-logout">{t("friends.account.signOut")}</button>}
      {state?.invitation && state.invitation.revealable !== false && !activeLink && <button type="button" className="friends-button" disabled={busy} onClick={() => void createLink(state.invitation!.id)} data-testid="friends-show-invite"><Link2 size={16} />{t("friends.invite.showLink")}</button>}
      <button type="button" className={state?.invitation ? "friends-text" : "friends-button"} disabled={busy} onClick={() => void createLink()} data-testid="friends-create-invite">{t(state?.invitation ? "friends.invite.replaceLink" : "friends.invite.createLink")}</button>
      {state?.invitation && <button type="button" className="friends-text" disabled={busy} onClick={() => void revoke(state.invitation!)} data-testid="friends-revoke-invite">{t("sharing.revoke.action")}</button>}
    </div>
  </>;
  const accountPrivacy = supportsEmailDiscovery && <fieldset className="friends-options">
        <legend>{t("friends.privacy.title")}</legend>
        <label><input type="checkbox" checked={state.emailDiscovery === true} disabled={busy} data-testid="friends-email-discovery"
          aria-describedby="friends-email-discovery-hint" onChange={event => changeEmailDiscovery(event.target.checked)} />
          {t("friends.privacy.emailDiscovery")}
        </label>
        <small id="friends-email-discovery-hint">{t("friends.privacy.emailDiscoveryHint")}</small>
      </fieldset>;
  const profileCard = state?.profile && (
    <section className="friends-card" aria-label={t("friends.profile.myCard")} data-testid={signedInAccount ? "friends-account-signed-in" : undefined}>
      {state.socialProfile ? <>
        <SocialProfileCard profile={state.socialProfile} origin={origin} />
        <div className="friends-actions">
          {state.auth?.signedIn && (!accountOnly || shareProfile) && !editingProfile &&
            <button type="button" className="friends-button" data-testid="friends-profile-edit" onClick={() => setEditingProfile(true)}>{t("profile.home.edit")}</button>}
          {state.auth?.signedIn && (accountOnly || browser && !webWorkspace) && <button type="button" className="friends-text" disabled={busy}
            onClick={() => void signOut()} data-testid="friends-account-logout">{t("friends.account.signOut")}</button>}
          {!accountOnly && <button type="button" className="friends-button" aria-label={t("friends.list.refreshFriends")}
            aria-busy={refreshing || undefined} aria-disabled={refreshing || undefined}
            data-testid="friends-refresh" onClick={() => void refresh({ manual: true })}><RefreshCw size={16} /></button>}
        </div>
        {editingProfile && <SocialProfileEditor profile={state.socialProfile} origin={origin} busy={busy} allowNameEdit={state.profileNameEditing} onSave={saveProfile}
          onCancel={() => setEditingProfile(false)} />}
      </> : signedInAccount ? <header className="friends-row">
        <div><small>{t("profile.home.accountTitle")}</small><strong>{state.profile.name}</strong></div>
        <button type="button" className="friends-button" disabled={busy} onClick={() => void signOut()} data-testid="friends-account-logout">{t("friends.account.signOut")}</button>
      </header> : <header className="friends-row"><strong>{state.profile.name}</strong><button type="button" className="friends-button" aria-label={t("friends.list.refreshFriends")} aria-busy={refreshing || undefined} aria-disabled={refreshing || undefined} data-testid="friends-refresh" onClick={() => void refresh({ manual: true })}><RefreshCw size={16} /></button></header>}
      <ShareField label={t("profile.share.myCode")} value={state.profile.code} testId="friends-my-code" onCopied={setNotice} copyOnClick />
      {signedInAccount && <small>{t("friends.profile.findByCode")}</small>}
      {accountOnly && (!shareProfile || webWorkspace) && accountPrivacy}
      {(!accountOnly || shareProfile && !webWorkspace) && inviteControls}
    </section>
  );
  if (showShareEntry && shareTarget) return <div className="friends-panel">
    <FriendShareEntry target={shareTarget} inviter={candidate?.person.name} macDownloadUrl={state?.macDownloadUrl} onContinue={() => setContinueInBrowser(true)}
      profile={candidate?.socialProfile && <SocialProfileCard profile={candidate.socialProfile} origin={origin} />} />
    {errorPanel}
  </div>;

  const signIn = state?.auth?.required && <FriendsSignIn<FriendsState> available={state.auth.available} providers={state.auth.providers} origin={state.origin}
    focusOnMount={onProfileHome || focusAddFriend} onSignedIn={updateAccount} />;
  const agentControls = renderAgentList?.({ publishedAgents: offline ? undefined : state?.localProfileAgents,
    otherAgents: offline ? undefined : state?.otherProfileAgents, busy,
    onToggle: (contactId, visible) => changeProfileAgent("set-local-profile-agent", { contactId, visible }),
    onHide: agentId => changeProfileAgent("hide-published-profile-agent", { agentId }) });
  if (profileHome) return <><div className="friends-panel" data-testid="friends-panel">
    <ProfileHomeAccount state={state} offline={offline} busy={busy} origin={origin} {...profileHome}
      diagnostic={inlineConnection && <FriendsDiagnostic step={t("friends.step.readAccount")} error={accountFailure} origin={state?.origin} />}
      signIn={signIn} inviteControls={inviteControls} accountPrivacy={accountPrivacy} onRetry={() => void refresh({ fresh: true })} onSave={saveProfile}
      onSignOut={signOut} onNotice={setNotice} />
    {errorPanel}
    {notice && <p role="status" className="friends-notice" data-testid="friends-notice">{notice}</p>}
  </div>{agentControls}</>;

  const profileOutgoing = outgoing.find(item => item.person.code === viewedProfile?.code);
  const profileIncoming = incoming.find(item => item.person.code === viewedProfile?.code);
  const friendProfileCard = state?.profile && profileFriend && <FriendProfile key={JSON.stringify(["profile", activeAccountKey, profileFriend.code])} person={profileFriend} viewer={state.profile}
    revision={state.revision} busy={busy} social={socialEnabled} origin={origin} back={closeProfile}
    serviceHost={contactHost(state.origin ?? (browser ? location.origin : undefined))} relationship={profileRelation}
    friendVersion={offline ? undefined : profileRelationship?.version}
    editable={Boolean(profileRelationship || profileSocialContact)}
    labelTarget={state.contactPreferences === undefined && state.auth?.signedIn && profileRelation
      ? friendLabelTarget(state.origin, state.profile.code, profileFriend.code) : undefined}
    sharedAgentNames={sharedAgentNames} scopedAgentShares={scopedAgentShares}
    receivedInvitations={profileRelationship ? hasNames => receivedInvitations(profileFriend, hasNames) : undefined}
    onRequestFriend={profileRelationship || profileOutgoing || profileIncoming ? undefined : () => { setProfileRequestCode(profileFriend.code); void request({ person: profileFriend }); }}
    requestState={profileIncoming ? "incoming" : profileOutgoing ? "outgoing" : undefined}
    requestBusy={busy} requestError={!profileRelationship && !profileIncoming && !profileOutgoing && profileRequestCode === profileFriend.code && failure?.step === "friends.step.sendRequest" ? errorText(failure.error) : undefined}
    onFollow={following => followPerson(profileFriend, following)} onMessage={profileOverChat ? closeProfile : () => { setOpenedRoom(null); openMessage(profileFriend); }} />;
  const directView = state?.profile && (profileFriend || selectedFriend) && <>
    {friendProfileCard}
    {selectedFriend && (!profileFriend || profileOverChat) && <FriendChat key={JSON.stringify(["chat", activeAccountKey, selectedFriend.code])} profile={state.profile}
      origin={state.origin || location.origin} friend={{ ...selectedFriend, name: contactName(selectedFriend) }} friendshipAt={imageRelationship?.updatedAt}
      workspace={workspaceChat} webThread={Boolean(webWorkspace?.onCloseChat)} social={socialEnabled}
      revision={state.revision} refreshCount={refreshCount} accountRefreshes={watchInWorkspace}
      device={selectedDevice} messageReactions={!selectedDevice && state.messageReactions} messageReplies={state.messageReplies} messageReceiptVersion={state.messageReceiptVersion} friendMediaVersion={state.friendMediaVersion} readPositions={state.readPositions} onConversationReady={onConversationReady}
      contact={selectedDevice ? undefined : { hidden: profileOverChat, buttonRef: chatContactButton, open: trigger => {
        chatContactTrigger.current = trigger;
        setViewedProfile(selectedFriend);
        setProfileFromChat(true);
      } }}
      media={deviceMedia ? {
        relationshipVersion: 1, canWrite: false,
        isCurrent: () => sameDevice(getSnapshot().state),
        verifyAccess: async signal => sameDevice(await api<FriendsState>("/friends", undefined, "GET", signal)),
      } : state.auth?.signedIn && imageRelationship ? {
        relationshipVersion: imageRelationship.version,
        canWrite: state.directImageWrites === true,
        isCurrent: () => mayOpenImage(getSnapshot().state),
        verifyAccess: async signal => mayOpenImage(await api<FriendsState>("/friends", undefined, "GET", signal)),
      } : undefined}
      onBack={webWorkspace?.onCloseChat ?? (() => setSelected(null))} />}
  </>;
  if (agentsOnly && !room) {
    const link = readAgentInvitationUrl(query.trim(), origin);
    return <div className="friends-panel web-received-agents" data-testid="shared-agent-panel">
      {errorPanel}
      <div className="friends-field">
        <label htmlFor="shared-agent-link" className={browser ? undefined : "sr-only"}>{t("messenger.newChat.agentLink")}</label>
        <div className="friends-row">
          <input id="shared-agent-link" type="url" autoComplete="off" spellCheck={false} value={query} data-testid="shared-agent-link"
            placeholder={t("messenger.newChat.inviteHint")} onChange={event => setQuery(event.target.value)} />
          {!browser && state?.auth?.signedIn && <button type="button" className="friends-button" data-testid="friends-refresh"
            title={t("sharing.links.refresh")} aria-label={t("sharing.links.refresh")} aria-busy={refreshing || undefined} aria-disabled={refreshing || undefined}
            onClick={() => void refresh({ manual: true, fresh: true })}><RefreshCw size={16} /></button>}
        </div>
      </div>
      {link?.kind === "card" ? <a className="friends-button primary" href={friendShareUrl(origin, link)}
        target="_blank" rel="noopener noreferrer" data-testid="friends-open-agent-card">{t("social.card.requestChat")}</a>
        : link?.kind === "agent" ? <button type="button" className="friends-button primary" data-testid="friends-open-group-agent"
          onClick={() => setOpenedRoom(link)}>{t("friends.share.openAgentCard")}</button>
        : query.trim() && <small role="status">{t("messenger.newChat.invalidAgentLink")}</small>}
      {!state?.profile && signIn}
      {receivedInvitations()}
    </div>;
  }
  if (workspaceChat) return <div className="friends-panel friends-workspace-panel" data-testid="friends-panel">
    {errorPanel}
    {directView}
  </div>;

  return <><div className="friends-panel" data-testid="friends-panel">
    {errorPanel}
    {responding && <p role="status" className="friends-notice">{t("approvals.relationship.handlingFriendRequest")}</p>}
    {notice && !profileFriend && <p role="status" className="friends-notice" data-testid="friends-notice">{notice}</p>}
    {matrixDirectory && <>
      {(state?.profile || matrix.request) && addFriend}
      {matrixResult && <div className="friends-card friends-result" data-testid="friends-matrix-result">
        <div className="friends-row">
          <span className="friends-portrait-label">
            <Avatar contact={friendPersonPortrait(matrixResult.mxid, matrixResult.name || matrixResult.mxid)} size="small" />
            <span>
              <strong dir="auto">{matrixResult.name || matrixResult.mxid.slice(1, matrixResult.mxid.indexOf(":"))}</strong>
              <small><bdi>{matrixResult.mxid}</bdi></small>
            </span>
          </span>
          {matrixResult.relationship === "accepted" && matrixResult.roomId && matrix.open
            ? <button type="button" className="friends-button primary" data-testid="friends-matrix-open-chat"
                onClick={() => { if (matrixResult.roomId) matrix.open?.(matrixResult.roomId); }}>{t("social.actions.message")}</button>
            : matrixResult.relationship === "incoming" ? <small>{t("friends.request.incomingShort")}</small>
            : matrixResult.relationship === "outgoing" ? <small>{t("approvals.status.waitingOther")}</small>
            : <button type="button" className="friends-button primary" data-testid="friends-matrix-request" disabled={busy}
                onClick={() => void run(() => sendMatrixRequest(matrixResult.mxid), "friends.step.sendRequest")}>{t("profile.preview.sendRequest")}</button>}
        </div>
      </div>}
      {matrix.mxid && <details className="friends-card friends-matrix-invite">
        <summary data-testid="friends-matrix-invite-open">{t("profile.share.title")}</summary>
        <ShareField label={t("friends.share.myCardLink")} value={matrixFriendLink(matrix.mxid)} testId="friends-matrix-invite" onCopied={setNotice} />
      </details>}
      {!focusAddFriend && matrix.directory}
    </>}
    {!state && !visibleError && <p role="status" className="friends-muted">{t("friends.account.connecting")}</p>}
    {sharedContactCode && state?.enabled && !state.profile && <section className="friends-card" data-testid="friends-contact-share">
      <h2>{t("friends.share.openContactCard")}</h2>
      <p>{t(state.auth?.required ? "friends.share.signInToRequest" : "friends.share.createToRequest")}</p>
    </section>}
    {state?.enabled && !state.profile && <>
      {candidate && <div className="friends-invite-preview" data-testid="friends-invite-preview">
        {candidate.socialProfile ? <SocialProfileCard profile={candidate.socialProfile} origin={origin} /> :
          <p><strong>{candidate.person.name}</strong> {t("friends.share.invitedToPileIn")}</p>}
      </div>}
      {state.auth?.required ? signIn :
        accountOnly ? <p className="friends-muted">{t("friends.account.loginUnavailable")}</p> :
        <form className="friends-card" onSubmit={register}>
          <label className="friends-field">{t("friends.account.displayName")}<input value={name} maxLength={64} required onChange={event => setName(event.target.value)} data-testid="friends-name" /></label>
          <button type="submit" className="friends-button primary" disabled={busy || !name.trim()} data-testid="friends-register"><UserPlus size={16} />{t("friends.account.createCard")}</button>
        </form>}
    </>}
    {accountOnly && state?.profile && (signedInAccount ? profileCard :
      <p className="friends-muted">{t("friends.account.loginUnavailable")}</p>)}
    {sharedContactCode && state?.profile && !candidate && !visibleError &&
      <p role="status" data-testid="friends-contact-share-loading">{t("friends.share.findingContact")}</p>}
    {!accountOnly && state?.profile && (groupInvite ? <>
      <button type="button" className="friends-button" onClick={webWorkspace?.onCloseChat} data-testid="friends-group-back"><ArrowLeft size={16} />{t("webworkspace.nav.chats")}</button>
      <FriendRooms own={browser ? undefined : state.profile.code} rooms={[groupInvite]} allRooms={state.rooms} friends={[]} open={openGroup} refresh={refresh} inviteOnly onDecline={webWorkspace?.onCloseChat} />
    </> : room ? <>
      <FriendRoom key={JSON.stringify([accountKey(state), room.groupId, room.agentId, state.rooms?.find(item => item.id === room.groupId)?.historyScope])} groupId={room.groupId} requestedAgent={room.agentId}
        groupHint={groupHints(state.rooms ?? []).get(room.groupId)}
        revision={state.revision} refreshCount={refreshCount} profile={state.profile} browser={browser} webThread={Boolean(webWorkspace?.groupId)} sourceAgents={sourceAgents}
        listedMembers={state.rooms?.find(candidate => candidate.id === room.groupId)?.avatarMembers}
        listed={state.rooms?.some(candidate => candidate.id === room.groupId && candidate.membership === "joined")}
        messageReactions={state.messageReactions} messageReplies={state.messageReplies} messageReceiptVersion={state.messageReceiptVersion} friendMediaVersion={state.friendMediaVersion} readPositions={state.readPositions} requestActors={state.requestActors}
        origin={state.origin || (browser ? location.origin : undefined)} shareAgentId={shareAgentId}
        onConversationReady={onConversationReady} onOpenProfile={setViewedProfile}
        onSwitchAccount={state.auth?.signedIn && room.agentId ? () => void signOut() : undefined}
        back={webWorkspace?.groupId && webWorkspace.onCloseChat ? webWorkspace.onCloseChat : () => setOpenedRoom(null)} refreshState={refresh} />
      {viewedProfile && friendProfileCard && <Modal title={t("messenger.contact.infoTitle")} className="im-dialog friends-profile-modal" onClose={closeProfile}>
        {friendProfileCard}
      </Modal>}
    </> : directView || <>
      {webDirectory && contactLists()}
      {!sharedContactCode && !matrix && focusAddFriend && addFriend}
      {agentToShare ? <SharedAgentIdentity name={agentToShare.name} owner={state.profile.name}>
        <p>{t("friends.share.chooseGroup")}</p>
      </SharedAgentIdentity> : !focusAddFriend && !candidate?.token && !sharedContactCode && profileCard}
      {!sharedContactCode && !matrix && !focusAddFriend && addFriend}
      {emailUnavailable && <section className="friends-card" data-testid="friends-email-unavailable">
        <p role="status">{t("friends.share.noContactToAdd")}</p>
        {showCopyFallback && activeLink
          ? <ShareField label={t("friends.invite.link")} value={activeLink.url} testId="friends-email-invite-url" onCopied={setNotice} />
          : <button type="button" className="friends-button" disabled={busy} data-testid="friends-email-invite-copy"
            onClick={() => void createLink(state.invitation?.revealable === false ? undefined : state.invitation?.id, true)}>
            <Link2 size={16} aria-hidden="true" />{t(state.invitation?.revealable === false ? "friends.invite.replaceAndCopy" : "friends.invite.copyLink")}
          </button>}
      </section>}
      {candidate && <div className="friends-card friends-result" data-testid="friends-result">
        {candidate.socialProfile && <SocialProfileCard profile={candidate.socialProfile} origin={origin} />}
        <div className="friends-row social-result-row">
        {candidate.foundByEmail ? <span className="friends-email-person">
          <span className="social-person-avatar" aria-hidden="true">{Array.from(candidate.person.name.trim()).slice(0, 2).join("")}</span>
          <strong>{candidate.person.name}</strong>
        </span> : !candidate.socialProfile && <span><strong>{candidate.person.name}</strong><small>{candidate.token ? t("friends.share.invitedToAdd") : candidate.person.code}</small></span>}
        {candidate.self || candidate.person.code === state.profile.code ? <small>{t("friends.share.yourCard")}</small> :
          <div className="friends-actions">
            {canOpenCandidateProfile && socialEnabled && candidateSocial && <ProfileActions profile={{ ...candidateSocial, canMessage: candidateSocial.canMessage || candidateState?.state === "accepted" }}
              busy={busy} showFollow={!sharedContactCode} onFollow={following => followPerson(candidate.person, following)} onMessage={() => openMessage(candidate.person)} />}
            {canOpenCandidateProfile && (socialEnabled || supportsAgentProfiles && candidateState?.state === "accepted") &&
              <button type="button" className="friends-text" data-testid="friends-result-profile" onClick={() => setViewedProfile(candidate.person)}>{t("discovery.page.card.viewCard")}</button>}
            {candidateState?.state === "accepted" ? !socialEnabled && <button type="button" className="friends-button"
              onClick={() => openMessage(candidate.person)}><Check size={16} />{t("friends.chat.openDirect")}</button> :
              candidateState?.state === "pending" ? <small>{t(candidateState.direction === "incoming" ? "friends.request.acceptInbox" : "approvals.status.waitingOther")}</small> :
              <button type="button" className={`friends-button${primaryFriendRequest ? " primary" : ""}`} disabled={busy} onClick={() => void request(candidate)} data-testid="friends-request">{t("profile.preview.sendRequest")}</button>}
          </div>}
        </div>
      </div>}
      {!matrix && candidate?.token && !agentToShare && profileCard}
      {incoming.some(item => !sharedContactCode || item.person.code === sharedContactCode) && <section className="friends-list" aria-label={t("matrixconversations.friends.receivedRequests")}><h3>{t("matrixconversations.friends.receivedRequests")}</h3>{incoming.filter(item => !sharedContactCode || item.person.code === sharedContactCode).map(item => <div key={item.person.code} className="friends-row" data-testid={`friends-incoming-${item.person.code}`}>
        <span><strong>{item.person.name}</strong><small>{item.source === "invite" ? t("friends.request.viaInvite") : item.person.code}</small></span>
        <div className="friends-actions"><button type="button" className="friends-button primary" disabled={busy} onClick={() => void respond(item, "accept")} data-testid={`friends-accept-${item.person.code}`}>{t("approvals.relationship.accept")}</button>
          <button type="button" className="friends-text" disabled={busy} onClick={() => void respond(item, "decline")} data-testid={`friends-decline-${item.person.code}`}>{t("friends.groups.decline")}</button></div>
      </div>)}</section>}
      {!sharedContactCode && !focusAddFriend && <>
      {!!outgoing.length && <section className="friends-list" aria-label={t("friends.list.requestsSent")}><h3>{t("friends.list.awaitingAcceptance")}</h3>{outgoing.map(item => <div key={item.person.code} className="friends-row">
        <span><strong>{item.person.name}</strong><small>{item.person.code}</small></span>
        <button type="button" className="friends-text" disabled={busy} onClick={() => void respond(item, "withdraw")} data-testid={`friends-withdraw-${item.person.code}`}>{t("matrixconversations.friends.withdraw")}</button>
      </div>)}</section>}
      {state.rooms && <FriendRooms own={browser ? undefined : state.profile.code} rooms={state.rooms} friends={accepted.map(item => item.person)} open={openGroup} refresh={refresh}
        legacy={Boolean(matrix)} unreadGroups={friendInbox?.groupUnread} />}
      {!webDirectory && contactLists()}
      {browser && !webWorkspace && !shareTarget && state.auth?.signedIn && <PairedRunnerPanel key={state.profile.code} accountScope={state.profile.code}
        onSessionChanged={runnerSessionChanged} />}
      </>}
    </>)}
    {browser && sharedContactCode && <a className="friends-text" href="/friends">{t("friends.list.backToPileInFriends")}</a>}
  </div>{agentControls}</>;
}
