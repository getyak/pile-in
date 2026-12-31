import { EmptyList } from "./InboxEmpty";
import { WorkspaceNotices } from "./WorkspaceNotices";
import { noticeText, workspaceIssue, type WorkspaceIssue } from "./workspace-feedback";
import { ConversationMore } from "./ConversationMore";
import { ChatPlan } from "./PlanUI";
import type { PlanDraft } from "./approval-inbox";
import { PlanCenter } from "./PlanCenter";
import { useActionFeedback } from "./use-action-feedback";
import { lastLocalReply, useLocalReplyChecks } from "./local-agent-registration";
import { groupPortraits } from "./MatrixGroupInfo";
import { useInboxSourceFilter } from "./InboxSourceFilter";
import { useLocalFirst } from "./local-first-context";
import { saveLocalCache, validBootstrapCache, validContactsCache } from "./local-first";
import { useLocalThreadSendWorker, useLocalThreadPendingPreviews } from "./use-local-thread-outbox";
import { localThreadOutboxEvent, markLocalThreadSend, readLocalThreadDraft, unmarkLocalThreadSend } from "./local-thread-outbox";
import { pendingFriendPreviews } from "./friend-outbox-recovery";
import { friendOutboxChanged } from "./use-friend-send-queue";
import { holdRestoredReads, releaseRestoredReads } from "./restored-view";
import { ownedPreview, previewLabel } from "./inbox-preview";
import { ChatHistory, ThreadHistory } from "./ChatHistory";
import { ReplyPreview } from "./MessageReply";
import { useWarmInbox } from "./FriendsAccount";
import { WebAgentChat } from "./WebAgentChat";
import { PILE_IN_AI_ID } from "./web-agent-api";
import { useWarmFeedback, FeedbackPortrait, FeedbackAgent, feedbackContact, supportsFeedback } from "./FeedbackAgent";
import { FriendOperations } from "./FriendOperations";
import { AgentMessageList, ConversationHeader } from "./AgentConversation";
import { ErrorBoundary, PanelBoundary } from "./ErrorBoundary";
import { ForwardProvider, ForwardDraft } from "./MessageActions";
import { DeviceChats, DeviceIcon } from "./DeviceChats";
import { ComposerEmojiButton } from "./ComposerEmojiButton";
import { composerPasteNotice, isComposerSendKey } from "./composer-emoji";
import { useComposerPaste } from "./composer-paste";
import { controlCharactersNotice, hasControlCharacters, stripControlCharacters } from "./composer-text";
import { AgentPairAvatar, agentPair, pairTitle } from "./AgentDirect";
import { friendPersonPortrait, groupAvatarMembers } from "./ContactAvatar";
import { SyncedAgentAvatar } from "./SyncedAgentAvatar";
import { sharedAgentPortrait } from "./SharedAgentProfile";
import { useConversationRead } from "./use-conversation-read";
import { useConversationReading } from "./conversation-reading";
import { useLocalConversationUnread } from "./use-local-conversation-unread";
import { useVisibleAgentRead } from "./use-visible-agent-read";
import { contactDescription, contactPresenceBadge, contactStatus } from "./contact-presence";
import { agentDirectoryGroup, compareDirectoryContacts, contactDisplayName, directoryContacts, isPriorityAgent, savedContacts, canStartContactChat } from "./contact-directory.mjs";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { WebPermissions } from "./WebPermissions";
import { ArrowDown, ArrowLeft, Bot, Check, ChevronRight, Cloud, CloudOff, Copy, Cpu, FileText, History, Info, Link2, ListChecks, Loader2, MessageCircle, PanelLeft, Plus, Puzzle, RefreshCw, Share2, ShieldCheck, Sparkles, UserPlus, UserRound, Users, X } from "lucide-react";
import { api, key, RequestError } from "./api";
import { desktopBridge } from "./native";
import { NotificationSettings } from "./NotificationSettings";
import { DecisionView, Modal, Preferences, Reader } from "./ConversationPanels";
import { WorkspaceWelcome } from "./WorkspaceTools";
import { GUIDE_NAME, botGreeting } from "../server/guide-name.mjs";
import { isProcessingRunStatus } from "../server/run-phase.mjs";
import { isBuiltInAgentId, isCliAgentId } from "../server/local-agent-ids.mjs";
import { OfficialWelcomeInvitation, useOfficialWelcome, WorkspaceGuide } from "./WorkspaceGuide";
import { RoomieChat } from "./RoomieChat";
import { BotTemplate, BotWelcome } from "./BotTemplate";
import { NativeAgent } from "./NativeAgent";
import { ComputerSignIn } from "./ComputerSignIn";
import { LocalAgentPicker, type AgentPickerTarget } from "./LocalAgentPicker";
import { AgentCard } from "./AgentCard";
import { AgentOriginTag } from "./AgentOriginTag";
import { AgentDirectoryDisclosure, ContactDirectoryRow, StartChatContacts } from "./ContactDirectoryRow";
import { ContactLabelFilters, ContactLabels, ContactLabelsProvider, contactLabelTarget, friendLabelTarget, matrixAgentLabelTarget, matrixLabelTarget, useContactLabels, useMatrixContactLabelNames } from "./ContactLabels";
import { ContactStatusDetails } from "./ContactStatusDetails";
import { AgentOnboarding } from "./AgentOnboarding";
import { AgentForkAction, ForkOrigin } from "./AgentFork";
import { AgentProfile } from "./AgentProfile";
import { AgentShareControls, canOpenAgentSharing, useVisitorApprovals, VisitorApproval } from "./AgentShareControls";
import { GroupAudience, type PrivateChat } from "./GroupAudience";
import { useGroupMentions } from "./GroupMentions";
import { DirectChatActions, WebConversationOptions } from "./WebConversationOptions";
import { HostDiscovery } from "./HostDiscovery";
import { Discovery, type ToolPreview } from "./Discovery";
import { QuickChatTools } from "./QuickChatTools";
import { ArtifactLibrary, LibraryWelcome, type LibraryMaterial } from "./ArtifactLibrary";
import { ArtifactAgentHandoff } from "./ArtifactAgentHandoff";
import { ArtifactWorkspace } from "./ArtifactWorkspace";
import { CommittedMaterialActions, LibraryMaterialView } from "./LibraryMaterialView";
import "./artifacts.css";
import { ChatComposer, ComposerReconnectHint } from "./ChatComposer";
import { ChatBubble, ChatSendButton } from "./ChatMessage";
import { ChatPins, threadPinEntries } from "./ChatPins";
import { useLiveReplies } from "./use-live-replies";
import { ConversationTimeline } from "./ConversationTimeline";
import { compareConversationRows, conversationRows, latestConversationPublication, newestTimelineSequence, type ConversationRow } from "./conversation-rows";
import { TaskTeamDialog, TaskTeamProgress } from "./TaskTeam";
import { ConversationIdentity } from "./MessengerIdentity";
import { ConversationDetails } from "./ConversationDetails";
import { GroupCollaboration } from "./GroupCollaboration";
import { canInvite, friendDirectory, friendKey, friendSearchText, type DirectoryFriend } from "./friend-directory";
import { CloudAgents } from "./CloudAgents";
import { FriendDraftHandoff, Friends, type FriendsState } from "./Friends";
import { friendDraftScope, friendDraftSendIntent } from "./friend-draft-handoff";
import { FriendsAccountProvider, useFriendsAccount } from "./FriendsAccount";
import { useConversationPreferences } from "./conversation-preferences";
import { AccountDraftConflict, useAccountConversationDraft, type AccountDraftDelivery } from "./account-conversation-draft";
import type { AccountDraftReceipt } from "./account-draft-state";
import { useReceivedConversations } from "./use-received-conversations";
import { DirectoryRow, localInbox } from "./DesktopDirectory";
import { hasOwnedFileWork } from "./OwnedChatFiles";
import { useOwnedDetail } from "./OwnedGroup";
import { DesktopOwnedConversation, DesktopOwnedWorkspaces, type OwnedWorkspaceTarget } from "./DesktopOwnedWorkspaces";
import { useOwnedWorkspaceOutbox, useOwnedWorkspaceSendWorker } from "./use-owned-workspace-outbox";
import { useOwnedWorkspaceThreads } from "./use-owned-workspace-threads";
import { hasSyncedContactLabels } from "./friends-account-state";
import { isEstablishedMatrixContact, MatrixChat, MatrixConnectionSettings, MatrixContactCard, MatrixFriends, MatrixMemberCard, MatrixRoomRow, matrixPeer, matrixRoomName, useManagedMatrix, useMatrix } from "./MatrixConversations";
import { createMatrixMediaDrafts } from "./MatrixMedia";
import { MatrixAgentChat, type MatrixAgentTarget } from "./MatrixAgents";
import { OwnerAgentActivity } from "./OwnerAgentActivity";
import { MyProfile } from "./MyProfile";
import { approvalContact, approvalSender, isUnknownSender } from "./approval-identity";
import { ApprovalSource } from "./ApprovalSource";
import { SentAgentRequests } from "./SentAgentRequests";
import { ApprovalInboxRow, approvalEmptyText, ApprovalModes } from "./ApprovalInbox";
import { AgentWorkDetail, AgentWorkPanel, useAgentWork } from "./AgentWorkPanel";
import { appendActions, appendBlocked, appendScopeLimits, appendScopeNote, appendText, claimAppend, type AppendClaim, type AppendOptions } from "./append-options";
import { agentWorkCounts, lookupAgentWorkDelivery, lookupAgentWorkRow, type AgentWorkRow } from "./agent-work";
import { approvalInboxItems, approvalOperationKey, filterApprovalInbox, isWorkspaceApproval, unresolvedApproval, type ApprovalMode, type ApprovalScreenMode } from "./approval-inbox";
import { useI18n } from "./use-i18n";
import { relationshipApprovals, RelationshipApprovalDetail, type CollaborationApprovals } from "./RelationshipApprovals";
import { VoiceRecording, isRecordingVoice } from "./VoiceRecording";
import { MessageMedia } from "./MessageMedia";
import { ChatFilePickers, prepareChatFiles } from "./ChatFiles";
import { attachmentPath, ChatAttachmentContent, readChatMedia } from "./ChatAttachmentContent";
import { readMatrixContactCard } from "./matrix-contract";
import { DraftAttachments } from "./DraftAttachments";
import { WorkspaceFilePicker } from "./WorkspaceFilePicker";
import { DirectoryRecovery, isOwnerDirectChat, supportsWorkingDirectory, useWorkingDirectory, WorkingDirectoryPicker } from "./WorkingDirectoryPicker";
import { ConversationList, ListToolbar, NavigationRail, navigateList, type ConversationEntry, type MessengerScreen as Screen } from "./MessengerNavigation";
import { Connections } from "./Connections";
import { DesktopUpdateControl } from "./DesktopUpdateControl";
import { emptyDraft, localPendingText, rejectWorkingDirectory, createDraftStore, retryWorkingDirectory, settleCreatedDraft, type ArtifactHandoffDraft, type ConversationDraft as Draft } from "./conversation-state";
import { RichText } from "./Markdown";
import { dateTimeFormat, t } from "@agentstudio/i18n";
import { Avatar, availabilityLabel, ContactEditor, GroupEditor } from "./MessengerDialogs";
import type { TaskCardDelivery } from "./task-card";
import type { Approval, Artifact, ArtifactDetail, Attachment, Bootstrap, Contact, Message, Run, Thread, ThreadSummary } from "./types";
import type { PersonalNotificationCommand, PersonalNotificationPreferences, PersonalNotificationTarget, PersonalServiceId } from "./desktop-contract";
import { matrixCardText } from "./matrix-card-profile";
import { isMatrixOutgoingRequest, isMatrixInvitation, type MatrixRoomSummary } from "./matrix-contract";
import type { FriendShareTarget } from "./friend-share-links";
import "./messenger.css";
import "./messenger-navigation.css";

const drafts = createDraftStore(() => localStorage);
const read = <T,>(name: string, fallback: T): T => {
  try { return JSON.parse(localStorage.getItem(`agentstudio.messenger.${name}`) || "null") ?? fallback; } catch { return fallback; }
};
const write = (name: string, value: unknown) => {
  try { localStorage.setItem(`agentstudio.messenger.${name}`, JSON.stringify(value)); return true; } catch { return false; }
};
const savedUiRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const savedString = (value: unknown): string | undefined =>
  typeof value === "string" && value ? value : undefined;
type SavedFriendsChat = { actorCode: string; origin?: string } &
  ({ code: string; groupId?: never } | { groupId: string; code?: never });
const savedFriendsChat = (value: unknown): SavedFriendsChat | undefined => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const item = value as Record<string, unknown>;
  if (typeof item.actorCode !== "string" || !item.actorCode) return;
  const origin = typeof item.origin === "string" && item.origin ? { origin: item.origin } : {};
  if (typeof item.code === "string" && item.code && item.groupId === undefined) return { actorCode: item.actorCode, ...origin, code: item.code };
  if (typeof item.groupId === "string" && item.groupId && item.code === undefined) return { actorCode: item.actorCode, ...origin, groupId: item.groupId };
  return undefined;
};
const savedFilter = (value: unknown): string =>
  typeof value === "string" && ["all", "unread", "agent", "human", "group", "pinned", "attention"].includes(value) ? value : "all";
const savedOwnedChat = (value: unknown, account: string | undefined): OwnedWorkspaceTarget | undefined => {
  if (!account || !value || typeof value !== "object" || Array.isArray(value)) return;
  const item = value as Record<string, unknown>;
  if (["sourceId", "sourceName", "agentId", "threadId"].some(key => typeof item[key] !== "string" || !item[key])) return;
  if (typeof item.title !== "string") return;
  return { sourceId: item.sourceId as string, sourceName: item.sourceName as string, agentId: item.agentId as string,
    threadId: item.threadId as string, title: item.title };
};
const validCachedBootstrap = (value: unknown): Bootstrap | null => validBootstrapCache(value) ? value : null;
const validCachedContacts = (value: unknown): Contact[] | null => validContactsCache(value) ? value : null;
// Keep only the replay identity. A response can be lost after the task has already removed the entry.
type Withdrawal = { threadId: string; messageId: string; clientId: string };
// New rows and late layout updates should not push a focused disclosure out
// of view while the reader is inspecting a long approval argument.
function shouldFollowTimeline(node: HTMLElement, nearBottom: boolean) {
  return nearBottom && !node.querySelector(".decision-value-toggle:focus-visible");
}

function pendingWithdrawal(storageKey: string) {
  const value = read<Withdrawal | null>(storageKey, null);
  return value && typeof value.threadId === "string" && /^thr_[\w-]+$/.test(value.threadId) &&
    typeof value.messageId === "string" && value.messageId && typeof value.clientId === "string" && value.clientId ? value : undefined;
}
// Offline cache is for identity and navigation. Rehydrate local account
// metadata and reply evidence exclusively from the running workspace.
const cachedContact = (contact: Contact): Contact => contact.binding?.type === "local" || contact.chatBackend?.type === "local"
  ? { ...contact, agentInfo: undefined, localCodexAccount: undefined, replyCheck: undefined, replyIssue: undefined, lastReplyAt: undefined, presence: undefined }
  : contact;
const selectedId = () => new URL(location.href).searchParams.get("thread") || (location.hash.startsWith("#thr_") ? location.hash.slice(1) : null);
const errorText = (e: unknown) => e instanceof Error ? /fetch|network|timeout/i.test(`${e.name} ${e.message}`) ? t("messenger.error.network.dropped") : noticeText(e.message) : t("nodes.connect.error");
const time = (value: string) => new Date(value).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
const date = (value: string) => new Date(value).toLocaleDateString("zh-CN", { month: "long", day: "numeric" });

function IconButton({ label, children, onClick, testId, disabled }: { label: string; children: ReactNode; onClick: () => void; testId?: string; disabled?: boolean }) {
  return <button type="button" className="im-icon" aria-label={label} title={label} onClick={onClick} data-testid={testId} disabled={disabled}>{children}</button>;
}

export function App() {
  const { t } = useI18n();
  return <ErrorBoundary className="im-recovery im-workspace-recovery" testId="im-workspace-error"
    message={t("webworkspace.error.root")}><Workspace /></ErrorBoundary>;
}

function Workspace() {
  useEffect(() => {
    const pause = () => { document.documentElement.dataset.avatarPaused = String(document.hidden); };
    pause(); document.addEventListener("visibilitychange", pause);
    return () => { document.removeEventListener("visibilitychange", pause); delete document.documentElement.dataset.avatarPaused; };
  }, []);
  return <FriendsAccountProvider keepFresh><ContactLabelsProvider><Messenger /></ContactLabelsProvider></FriendsAccountProvider>;
}


function CommunityConnection({ connecting, failed, retry, feedback }: {
  connecting: boolean; failed: boolean; retry(): Promise<"idle" | "failed" | "done">;
  feedback: ReturnType<typeof useActionFeedback>;
}) {
  const { t } = useI18n();
  const busy = feedback.state === "busy";
  const state = connecting ? "connecting" : failed && !busy ? "failed" : feedback.state;
  return <div className="friends-row" role="status" data-testid="im-group-connection" data-state={state}>
    {!connecting && <>
      {t(state === "failed" ? "messenger.modal.matrixFailed" : "messenger.modal.matrixNotConnected")}
      <button type="button" className="friends-button" data-testid="im-group-retry"
        aria-busy={busy || undefined} aria-disabled={busy || undefined}
        onClick={() => void feedback.run(retry).catch(() => {})}>{t("common.retry")}</button>
    </>}
    {(connecting || busy) && <Loader2 size={16} className="working" data-testid="im-group-retry-progress"
      aria-label={t("messenger.modal.matrixConnecting")} />}
  </div>;
}

function Messenger() {
  const desktop = desktopBridge();
  const localFirst = useLocalFirst();
  const localFirstRef = useRef(localFirst);
  localFirstRef.current = localFirst;
  const savedUi = savedUiRecord(localFirst?.ui);
  const initialUrlTarget = useRef((() => {
    const url = new URL(location.href);
    return url.searchParams.has("thread") || url.searchParams.has("artifact") || url.searchParams.has("material") || url.hash.startsWith("#thr_");
  })()).current;
  const savedSelection = !initialUrlTarget ? savedString(savedUi.selected) : undefined;
  // The inbox labels follow the active language, so its memo has to depend on it.
  const { locale, t: translate } = useI18n();
  const labels = useContactLabels();
  const hasLabelFilter = Boolean(labels?.active.length);
  const { state: accountState, error: friendsError, refresh: refreshFriends, getSnapshot: getFriendsSnapshot, browserAuthEpoch } = useFriendsAccount();
  const friendsState = accountState ?? undefined;
  const friendInbox = localFirst?.overlay.friendInbox ?? friendsState?.friendInbox;
  const effectiveReads = localFirst?.overlay.reads ?? friendsState?.conversationReads;
  const savedFriendChat = !initialUrlTarget ? savedFriendsChat(savedUi.friendsChat) : undefined;
  const communityId = supportsFeedback(true, friendsState?.origin) ? friendsState?.communityRoomId : undefined;
  const communityOwner = communityId && friendsState?.profile?.code
    ? JSON.stringify([friendsState.origin, friendsState.profile.code, communityId]) : undefined;
  const matrix = useMatrix(desktop);
  const matrixAccount = matrix.snapshot?.account;
  const matrixMediaDrafts = useMemo(createMatrixMediaDrafts, [matrixAccount?.mxid, matrixAccount?.deviceId]);
  const [matrixViewOwner, setMatrixViewOwner] = useState<string>();
  const [chosenMatrixRoom, setMatrixRoomId] = useState<string | null>(null);
  const [chosenMatrixAgent, setMatrixAgent] = useState<MatrixAgentTarget>();
  const matchesCommunityAccount = Boolean(friendsState?.communityUserId && matrixAccount?.mxid === friendsState.communityUserId);
  const welcomeRoom = matrix.snapshot?.officialWelcomeRoom;
  const leftCommunity = matchesCommunityAccount && welcomeRoom?.left && !welcomeRoom.joined && welcomeRoom.roomId === communityId;
  const openingGroup = Boolean(!leftCommunity && communityOwner && matrixViewOwner === communityOwner && chosenMatrixRoom === communityId);
  const matrixViewIsCurrent = openingGroup || (matrixAccount && matrixViewOwner === matrixAccount.mxid && chosenMatrixRoom !== communityId);
  const matrixRoomId = matrixViewIsCurrent ? chosenMatrixRoom : null;
  const matrixAgent = matrixViewIsCurrent ? chosenMatrixAgent : undefined;
  const matrixComposer = useRef<HTMLTextAreaElement>(null);
  const [matrixProfileTrigger, setMatrixProfileTrigger] = useState<{ peer: string; name?: string; roomId: string; anchor?: HTMLButtonElement } | null>(null);
  const [matrixContactDetails, setMatrixContactDetails] = useState<"chat" | "agents" | null>(null);
  const [showArchivedContacts, setShowArchivedContacts] = useState(false);
  useEffect(() => {
    if (!matrixViewOwner || matrixViewIsCurrent) return;
    setMatrixViewOwner(undefined);
    setMatrixRoomId(null);
    setMatrixAgent(undefined);
    setMatrixProfileTrigger(null);
  }, [matrixViewIsCurrent, matrixViewOwner]);
  const [agentActivity, setAgentActivity] = useState<{ mxid: string; deviceId?: string; conversationId?: string }>();
  const currentAgentActivity = matrixAccount && agentActivity?.mxid === matrixAccount.mxid && agentActivity.deviceId === matrixAccount.deviceId
    ? agentActivity : undefined;
  const agentActivityOpen = Boolean(currentAgentActivity);
  const [screen, setScreen] = useState<Screen>(() => {
    const params = new URL(location.href).searchParams;
    return params.has("artifact") || params.has("material") ? "library" : "chats";
  });
  const [data, setData] = useState<Bootstrap | null>(() =>
    validCachedBootstrap(localFirst?.cache?.bootstrap) ?? validCachedBootstrap(read<unknown>("bootstrap", null)));
  const [contactRecords, setContacts] = useState<Contact[]>(() => {
    const cached = validCachedContacts(localFirst?.cache?.contacts) ?? validCachedContacts(read<unknown>("contacts", null));
    return cached ? cached.map(cachedContact) : [];
  });
  const [serviceAvatars, setServiceAvatars] = useState<Record<string, PersonalServiceId>>({});
  const [serviceImages, setServiceImages] = useState<Record<string, string>>({});
  const [serviceOpeners, setServiceOpeners] = useState<Record<string, string>>({});
  const [issue, setIssue] = useState<WorkspaceIssue | undefined>("offline");
  const [loading, setLoading] = useState(true);
  const connected = !issue;
  const reconnecting = useActionFeedback(2400, { keepFailure: true, scope: issue });
  const officialWelcome = useOfficialWelcome(connected && data?.workspace?.guide?.communityWelcome === true, matrix.snapshot, matrix.act);
  const [inventoryRevision, setInventoryRevision] = useState<string | null>(null);
  const [contactsObserved, setContactsObserved] = useState(false);
  const contacts = useMemo(() => contactRecords.map(raw => {
    const name = contactDisplayName(raw);
    const record = name === raw.name ? raw : { ...raw, name, sourceName: raw.sourceName || raw.name };
    const contact: Contact = (!connected || !contactsObserved) && record.kind === "agent" ? {
      ...record,
      avatarActivity: undefined,
      presence: { state: "unknown", deviceName: record.presence?.deviceName || "", lastSeenAt: record.presence?.lastSeenAt,
        reason: translate("messenger.presence.stale") },
    } : record;
    const connectionId = contact.binding?.type === "connection" ? contact.binding.connectionId : undefined;
    const service = connectionId ? serviceAvatars[connectionId] : undefined;
    return service && connectionId ? { ...contact, avatarService: service, avatarDataUrl: serviceImages[connectionId] || contact.avatarDataUrl } : contact;
  }), [contactRecords, serviceAvatars, serviceImages, connected, contactsObserved, locale]);
  const [libraryHasItems, setLibraryHasItems] = useState(false);
  const [libraryRefreshKey, setLibraryRefreshKey] = useState(0);
  const refreshLibrary = useCallback(() => setLibraryRefreshKey(key => key + 1), []);
  const refreshFeedback = useActionFeedback();
  const accountRetry = useActionFeedback();
  const libraryVisible = useRef(false);
  libraryVisible.current = screen === "library";
  const [materialId, setMaterialId] = useState<string | null>(() => new URL(location.href).searchParams.get("material"));
  const [artifactRevision, setArtifactRevision] = useState<string | null>(() => new URL(location.href).searchParams.get("revision"));
  const [artifactOpenCount, setArtifactOpenCount] = useState(0);
  const [artifactId, setArtifactId] = useState<string | null>(() => new URL(location.href).searchParams.get("artifact"));
  const [planDrafts, setPlanDrafts] = useState<PlanDraft[]>([]);
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [collaborationApprovals, setCollaborationApprovals] = useState<CollaborationApprovals[]>([]);
  const ownedWorkspaceActor = desktop && friendsState?.auth?.signedIn ? friendsState.profile?.code : undefined;
  useOwnedWorkspaceSendWorker(ownedWorkspaceActor, friendsState?.origin);
  useLocalThreadSendWorker();
  const ownedOutbox = useOwnedWorkspaceOutbox(ownedWorkspaceActor, friendsState?.origin);
  const ownedWorkspaceAccount = ownedWorkspaceActor ? JSON.stringify([friendsState?.origin, ownedWorkspaceActor]) : undefined;
  const [ownedWorkspaceRequest, setOwnedWorkspace] = useState<{ account: string; chat?: OwnedWorkspaceTarget } | undefined>(() => {
    if (initialUrlTarget || !ownedWorkspaceAccount || savedUi.ownedWorkspaceAccount !== ownedWorkspaceAccount) return undefined;
    const chat = savedOwnedChat(savedUi.ownedWorkspaceChat, ownedWorkspaceAccount);
    return chat ? { account: ownedWorkspaceAccount, chat } : undefined;
  });
  const ownedWorkspace = ownedWorkspaceRequest?.account === ownedWorkspaceAccount ? ownedWorkspaceRequest : undefined;
  const ownedWorkspaceChat = ownedWorkspace?.chat;
  const restoredView = useRef<boolean | undefined>(undefined);
  if (restoredView.current === undefined) {
    restoredView.current = Boolean(!initialUrlTarget && (savedSelection || savedFriendChat || ownedWorkspaceChat));
    if (restoredView.current) holdRestoredReads();
  }
  const ownedThreadIndex = useOwnedWorkspaceThreads(ownedWorkspaceActor, friendsState?.ownedAgentThreads);
  const sources = ownedWorkspaceActor ? friendsState?.desktopDirectory : undefined;
  const sourceFilter = useInboxSourceFilter(ownedWorkspaceAccount, ownedThreadIndex.threads, friendsState?.devicePeers, sources, friendsState?.localOwnedWorkspaceId, savedString(savedUi.sourceId));
  const localSource = sources?.find(source => source.id === friendsState?.localOwnedWorkspaceId);
  const remoteSources = (sources ?? []).filter(source => source !== localSource);
  const accountScout = ownedThreadIndex.threads.find(item => item.accountKind === "scout");
  const localAccountThreads = new Map(ownedThreadIndex.threads.filter(item =>
    item.accountKind && item.sourceId === friendsState?.localOwnedWorkspaceId).map(item => [item.id, item]));
  const localThreads = localInbox(data?.threads ?? [], localSource);
  const [sourceNotice, setSourceNotice] = useState<{ account: string; source: string; name: string }>();
  const ownedWorkspaceEntry = ownedWorkspaceChat && ownedThreadIndex.threads.find(item =>
    item.sourceId === ownedWorkspaceChat.sourceId && item.agentId === ownedWorkspaceChat.agentId && item.id === ownedWorkspaceChat.threadId);
  const localGroups = new Map(localThreads.filter(item => item.kind === "group" && !item.taskTeam && !item.agentDirect)
    .map(item => [item.id, item]));
  const accountGroup = ownedWorkspaceEntry?.accountKind === "group" && ownedWorkspaceEntry.sourceId === friendsState?.localOwnedWorkspaceId
    ? localGroups.get(ownedWorkspaceEntry.id) : undefined;
  useEffect(() => {
    if (ownedWorkspaceRequest && !ownedWorkspace) setOwnedWorkspace(undefined);
  }, [ownedWorkspace, ownedWorkspaceRequest]);
  const closeOwnedWorkspace = useCallback(() => {
    setOwnedWorkspace(undefined);
    void refreshFriends({ fresh: true });
  }, [refreshFriends]);
  const conversationOrganization = useConversationPreferences(friendsState?.profile?.code);
  const conversationReading = useConversationReading(friendsState?.profile?.code);
  const pendingReadOpen = useRef<{ key: string; ready?: () => void }>(undefined);
  const conversationReady = useCallback((key: string) => {
    const pending = pendingReadOpen.current;
    if (pending?.key !== key) return;
    pendingReadOpen.current = undefined;
    pending.ready?.();
  }, []);
  const receivedIndex = useReceivedConversations(
    desktop?.openReceivedAgentCard && conversationOrganization.preferences ? friendsState?.profile?.code : undefined,
    friendsState?.receivedConversations,
  );
  const friendsOffline = Boolean(friendsError);
  const [selected, setSelected] = useState<string | null>(() => selectedId() ?? savedSelection ?? null);
  const localPendingPreviews = useLocalThreadPendingPreviews();
  const [friendOutboxTick, setFriendOutboxTick] = useState(0);
  useEffect(() => {
    const refresh = () => setFriendOutboxTick(value => value + 1);
    window.addEventListener(friendOutboxChanged, refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener(friendOutboxChanged, refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);
  const currentId = useRef(selected); currentId.current = selected;
  const [thread, setThread] = useState<Thread | null>(() => {
    if (!selected || selected === "new") return null;
    const cached = read<Thread | null>(`thread.${selected}`, null);
    return cached && cached.id === selected && Array.isArray(cached.messages) ? cached : null;
  });
  // Avoid parsing an entire conversation from localStorage on every click.
  const recentThreads = useRef(new Map<string, Thread>());
  const rememberThread = useCallback((value: Thread) => {
    const recent = recentThreads.current;
    recent.delete(value.id);
    recent.set(value.id, value);
    if (recent.size > 8) recent.delete(recent.keys().next().value!);
    write(`thread.${value.id}`, value);
  }, []);
  const [draft, setDraftState] = useState<Draft>(() => selected ? drafts.read(selected) : emptyDraft());
  const draftRef = useRef(draft); draftRef.current = draft;
  const [banner, setBanner] = useState({ message: "", refresh: false });
  const error = banner.message;
  const setError = useCallback((message: string) => setBanner({ message, refresh: false }), []);
  const reportActionError = useCallback((cause: unknown) => {
    // A cached thread can be opened while the workspace is unavailable.
    // A rejection from that same outage belongs to the reconnect control.
    const failure = cause instanceof RequestError && workspaceIssue(cause);
    if (failure) setIssue(failure);
    else setError(errorText(cause));
  }, [setError]);
  const showRefreshError = useCallback((cause: unknown) => {
    const message = errorText(cause);
    setBanner(current => current.message && !current.refresh ? current : { message, refresh: true });
  }, []);
  const [draftWarning, setDraftWarning] = useState(false);
  const [showArchive, setShowArchive] = useState(() => !initialUrlTarget && savedUi.showArchive === true);
  const initialViewEffect = useRef(true);
  useEffect(() => {
    if (initialViewEffect.current) { initialViewEffect.current = false; return; }
    setShowArchive(false);
  }, [screen, conversationOrganization.actorCode]);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState(() => !initialUrlTarget ? savedFilter(savedUi.filter) : "all");
  const [discoveryQuery, setDiscoveryQuery] = useState("");
  const discoveryInput = useRef<HTMLInputElement>(null);
  const [quickToolsThread, setQuickToolsThread] = useState<string>();
  const [directoryPreview, setDirectoryPreview] = useState<ToolPreview>();
  const [pendingMCPAddress, setPendingMCPAddress] = useState("");
  const [contactSelection, setContactSelection] = useState<{ kind: "local" | "matrix"; id: string } | null>(null);
  const [approvalKey, setApprovalKey] = useState<string | null>(null);
  const [approvalReturn, setApprovalReturn] = useState<{
    threadId: string; mode: ApprovalScreenMode; key: string; filter: typeof filter; search: string; agentId: string | null;
  }>();
  const [approvalMode, setApprovalMode] = useState<ApprovalScreenMode>("pending");
  const showingWork = screen === "approvals" && approvalMode === "work";
  const [workSearch, setWorkSearch] = useState("");
  const agentWork = useAgentWork(contacts, workSearch, showingWork);
  const agentWorkNeedsYou = agentWorkCounts(agentWork.rows).needsYou;
  const [workBusy, setWorkBusy] = useState(false);
  const selectedWorkButton = useRef<HTMLButtonElement>(null);
  const [mobileDetail, setMobileDetail] = useState(() => Boolean(selectedId() || new URL(location.href).searchParams.get("artifact")));
  const [compact, setCompact] = useState(() => window.matchMedia("(max-width: 760px)").matches);
  useEffect(() => {
    const viewport = window.matchMedia("(max-width: 760px)");
    const update = () => setCompact(viewport.matches);
    viewport.addEventListener("change", update);
    update();
    return () => viewport.removeEventListener("change", update);
  }, []);
  const skipToList = compact && !mobileDetail && screen !== "discover" && screen !== "plugins";
  // Permanently focusable panes would catch ordinary clicks on non-interactive
  // content, including clicks outside an open file menu.
  const [skipTarget, setSkipTarget] = useState<"im-list" | "im-main">();
  useLayoutEffect(() => {
    if (skipTarget) document.getElementById(skipTarget)?.focus({ preventScroll: true });
  }, [skipTarget]);
  useEffect(() => {
    if (agentActivity && !currentAgentActivity) {
      setAgentActivity(undefined);
      if (screen === "chats") setMobileDetail(false);
    }
  }, [agentActivity, currentAgentActivity, screen]);
  const [listHidden, setListHidden] = useState(() => read<unknown>("listHidden", false) === true);
  const [preferences, setPreferences] = useState<boolean | "account">(false), [newChat, setNewChat] = useState(false);
  const managedMatrixProfile = matrix.enabled && friendsState?.managedMatrix && friendsState.auth?.signedIn
    ? friendsState.profile?.code : undefined;
  const managedScope = managedMatrixProfile && JSON.stringify([friendsState?.origin, managedMatrixProfile, browserAuthEpoch]);
  const managedMatrix = useManagedMatrix(matrix.act, managedScope, matrix.snapshot?.state === "signed-out");
  // Keep a pending read across navigation, but never share it with another identity or room.
  const groupRetry = useActionFeedback(2400, {
    scope: JSON.stringify([communityOwner, browserAuthEpoch, friendsState?.communityUserId, matrixAccount?.mxid, matrixAccount?.deviceId]),
    keepFailure: true,
  });
  const [details, setDetails] = useState<boolean | { threadId: string; runId?: string; decisionId?: string }>(false);
  const [playOpen, setPlayOpen] = useState(false);
  useEffect(() => {
    const open = (event: Event) => { const threadId = (event as CustomEvent).detail; if (typeof threadId === "string" && /^thr_[A-Za-z0-9_-]+$/.test(threadId)) { setAgentActivity(undefined); setFriendsChat(undefined); setOwnedWorkspace(undefined); setSelected(threadId); setScreen("chats"); setPreferences(false); setMobileDetail(true); } };
    window.addEventListener("agentroom:open-device-request", open);
    return () => window.removeEventListener("agentroom:open-device-request", open);
  }, []);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [roomieOpen, setRoomieOpen] = useState(false);
  const [openGuidePins, setOpenGuidePins] = useState<string>();
  const [pinBusy, setPinBusy] = useState(false);
  const pinInFlight = useRef(false);
  const [pinJump, setPinJump] = useState<{ id: string; threadId: string; timeline: HTMLElement }>();
  const [rooThreadId, setRooThreadId] = useState<string | null>(null);
  const guideThreadId = rooThreadId ?? data?.workspace?.guideThreadId ?? data?.workspace?.guide?.threadId;
  const localAccountIM = friendsState?.localOwnedWorkspaceId && friendsState.localAccountIM;
  if (accountScout && guideThreadId && localAccountIM) localAccountThreads.set(guideThreadId, accountScout);
  const [friendsOpen, setFriendsOpen] = useState<boolean | "add" | "agents">(false);
  const [localDetail, setLocalDetail] = useState<string>();
  const accountThread = selected && selected !== localDetail && localAccountThreads.get(selected);
  const executionThread = ownedWorkspaceEntry?.accountKind === "scout" ? (localAccountIM ? guideThreadId : undefined) :
    ownedWorkspaceEntry?.accountKind && ownedWorkspaceEntry.sourceId === friendsState?.localOwnedWorkspaceId ? ownedWorkspaceEntry.id : undefined;
  const execution = executionThread ? data?.threads.find(item => item.id === executionThread) : undefined;
  const executionDetail = useOwnedDetail(ownedWorkspaceAccount, execution, ownedWorkspaceEntry?.historyVersion);
  const groupDetail = accountGroup && executionDetail?.kind === "group" ? executionDetail : undefined;
  useEffect(() => {
    if (roomieOpen || !accountThread || !ownedWorkspaceAccount || screen !== "chats" || ownedWorkspaceRequest || friendsOpen || matrixRoomId) return;
    setSelected(null);
    setOwnedWorkspace({ account: ownedWorkspaceAccount, chat: { sourceId: accountThread.sourceId, sourceName: accountThread.sourceName,
      agentId: accountThread.agentId, threadId: accountThread.id, title: accountThread.title } });
  }, [roomieOpen, accountThread, ownedWorkspaceAccount, screen, ownedWorkspaceRequest, friendsOpen, matrixRoomId]);
  const guideContactId = data?.workspace?.guideContactId ?? data?.workspace?.guide?.contactId;
  useEffect(() => { if (data?.workspace?.onboardingCompleted === false && !selected) setMobileDetail(true); }, [data?.workspace?.onboardingCompleted, selected]);
  const [discoveryOpen, setDiscoveryOpen] = useState(false);
  const replyChecks = useLocalReplyChecks();
  const [localPicker, setLocalPicker] = useState<AgentPickerTarget | "computer" | null>(null);
  const [connectPending, setConnectPending] = useState(false);
  useEffect(() => {
    if (!connectPending) return;
    // Don't dismiss an editor or approval when the browser hands off setup.
    let dialog: HTMLDialogElement | null = null;
    const resume = () => {
      dialog = document.querySelector("dialog[open]");
      if (dialog && localPicker !== "computer") {
        dialog.addEventListener("close", resume, { once: true });
        return;
      }
      setConnectPending(false);
      setLocalPicker("computer");
    };
    resume();
    return () => dialog?.removeEventListener("close", resume);
  }, [connectPending, localPicker]);
  const [cloudOwner, setCloudOwner] = useState<string>();
  const [nativeAgent, setNativeAgent] = useState<Contact | "new" | "template" | null>(null);
  const [botTemplate, setBotTemplate] = useState(false);
  const [contactEditorKind, setContactEditorKind] = useState<"agent" | "human">("agent");
  const [contactEditor, setContactEditor] = useState<Contact | "new" | null>(null);
  const [friendsLookupCode, setFriendsLookupCode] = useState<string>();
  const [friendDraft, setFriendDraft] = useState<{ scope: string; threadId: string; text: string;
    send?: NonNullable<ReturnType<typeof friendDraftSendIntent>> & { revision: number } }>();
  const [friendsChat, setFriendsChat] = useState<SavedFriendsChat | undefined>(() =>
    savedFriendChat && friendsState?.profile?.code === savedFriendChat.actorCode &&
    (!savedFriendChat.origin || savedFriendChat.origin === friendsState?.origin) ? savedFriendChat : undefined);
  const restoredUiOwner = useRef(localFirst?.uiOwner);
  useEffect(() => {
    if (!localFirst || localFirst.uiOwner === restoredUiOwner.current) return;
    const previousOwner = restoredUiOwner.current;
    restoredUiOwner.current = localFirst.uiOwner;
    // Signing in from a signed-out window keeps the user's current view (such
    // as the sign-in dialog). Account-to-account and sign-out transitions
    // replace the previous account's private selection instead.
    if (previousOwner === "device" || previousOwner === undefined) return;
    const ui = savedUiRecord(localFirst.ui);
    const identity = localFirst.identity;
    const nextSelected = selectedId() ?? (!initialUrlTarget ? savedString(ui.selected) : undefined) ?? null;
    currentId.current = nextSelected;
    setSelected(nextSelected);
    const cachedThread = nextSelected && nextSelected !== "new"
      ? recentThreads.current.get(nextSelected) ?? read<Thread | null>(`thread.${nextSelected}`, null) : null;
    setThread(cachedThread && cachedThread.id === nextSelected && Array.isArray(cachedThread.messages) ? cachedThread : null);
    const nextDraft = nextSelected && nextSelected !== "new" ? drafts.read(nextSelected) : emptyDraft();
    draftRef.current = nextDraft;
    setDraftState(nextDraft);
    setShowArchive(!initialUrlTarget && ui.showArchive === true);
    setFilter(savedFilter(ui.filter));
    const nextFriend = !initialUrlTarget ? savedFriendsChat(ui.friendsChat) : undefined;
    setFriendsChat(nextFriend && identity && nextFriend.actorCode === identity.actorCode &&
      (!nextFriend.origin || nextFriend.origin === identity.origin) ? nextFriend : undefined);
    setFriendsOpen(false);
    const account = identity ? JSON.stringify([identity.origin, identity.actorCode]) : undefined;
    const nextOwned = !initialUrlTarget && account && ui.ownedWorkspaceAccount === account
      ? savedOwnedChat(ui.ownedWorkspaceChat, account) : undefined;
    setOwnedWorkspace(nextOwned ? { account: account!, chat: nextOwned } : undefined);
    setFriendsContact(undefined);
    pendingReadOpen.current = undefined;
    if (nextSelected && nextSelected !== "new" || nextFriend || nextOwned) holdRestoredReads();
    if (nextSelected && nextSelected !== "new") {
      void loadThread(nextSelected).catch(error => { if (currentId.current === nextSelected) reportActionError(error); });
    }
    // Only the UI owner transition triggers this restore; the remaining values are read at that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [localFirst?.uiOwner]);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const context = localFirstRef.current;
      if (!context) return;
      const accountScoped = Boolean(context.identity && friendsState?.auth?.signedIn && friendsState?.profile?.code);
      void context.saveUi({
        selected: selected ?? null, showArchive, filter, sourceId: sourceFilter.id ?? null,
        friendsChat: accountScoped ? friendsChat ?? null : null,
        ownedWorkspaceAccount: accountScoped ? ownedWorkspaceAccount ?? null : null,
        ownedWorkspaceChat: accountScoped ? ownedWorkspaceChat ?? null : null,
      }).then(saved => {
        if (!saved) context.warn(translate("chatlist.note.localSaveFailed"));
      });
    }, 120);
    return () => window.clearTimeout(timer);
    // The context object changes after every write; the state values below are the durable snapshot.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, showArchive, filter, sourceFilter.id, friendsChat, ownedWorkspaceAccount, ownedWorkspaceChat, friendsState?.auth?.signedIn, friendsState?.profile?.code, translate]);
  const [friendsContact, setFriendsContact] = useState<{ actorCode: string; person: { code: string; name: string } }>();
  const [friendShare, setFriendShare] = useState<{ target: FriendShareTarget; sequence: number } | null>(null);
  const [shareAgentId, setShareAgentId] = useState<string>();
  const [shareCardId, setShareCardId] = useState<string>();
  const viewingApprovals = screen === "approvals";
  // Older standalone services do not advertise account readiness. Probe the inbox when opened.
  const visitorApprovals = useVisitorApprovals(data?.friendsAccountReady === true ||
    Boolean(viewingApprovals && data && data.friendsAccountReady === undefined), viewingApprovals);
  const refreshVisitorInbox = useRef(visitorApprovals.invalidate);
  refreshVisitorInbox.current = visitorApprovals.invalidate;
  useEffect(() => desktop?.onFriendShare?.(target => {
    if (target.kind === "card") return;
    setFriendShare(current => ({ target, sequence: (current?.sequence ?? 0) + 1 }));
    setShareAgentId(undefined);
    setFriendsOpen(true);
  }), [desktop]);
  const [meOpen, setMeOpen] = useState<boolean | "login">(false);
  const [approvalNotice, setApprovalNotice] = useState<{ message: string; key: string }>();
  const approvalEpoch = useRef(0);
  const clearApprovalSelection = useCallback(() => {
    approvalEpoch.current++;
    setApprovalKey(null);
    setApprovalNotice(undefined);
  }, []);
  const [approvalAgentId, setApprovalAgentId] = useState<string | null>(null);
  const [planCenter, setPlanCenter] = useState(false);
  const [profile, setProfile] = useState<{ id: string; initialSection?: "runs" | "fork"; planId?: string } | null>(null);
  const profileId = profile?.id ?? null;
  const setProfileId = useCallback((id: string | null) => setProfile(id ? { id } : null), []);
  const [groupEditor, setGroupEditor] = useState<Thread | "new" | "promote" | null>(null);
  const [taskTeamSource, setTaskTeamSource] = useState<{ thread: Thread; proposal?: Thread["decisions"][number] } | null>(null);
  const [inviteReview, setInviteReview] = useState<{ threadId: string; friends: DirectoryFriend[] }>();
  const [reading, setReading] = useState<Artifact | null>(null);
  const [taskHandoff, setTaskHandoff] = useState<{ artifactId: string; revisionId: string; versionNumber: number; title: string } | null>(null);
  const [sourcePreview, setSourcePreview] = useState<{ attachment: Attachment; materialId?: string } | null>(null);
  const source = sourcePreview?.attachment;
  const setSource = (attachment: Attachment | null, materialId?: string) => setSourcePreview(attachment ? { attachment, materialId } : null);
  const [sendingScope, setSendingScope] = useState<{ threadId: string; clientId: unknown }>(), [busy, setBusy] = useState("");
  const sending = Boolean(sendingScope);
  const pendingFiles = useRef<{ thread: string; clientId: unknown; files: Attachment[]; caption: boolean } | null>(null);
  const sendingRef = useRef<false | { threadId: string; clientId: unknown }>(false), syncing = useRef(0), threadFetch = useRef(0), mounted = useRef(true);
  const viewEpoch = useRef(0);
  const lastFullRefresh = useRef(0);
  const pendingBootstrap = useRef<Promise<boolean> | undefined>(undefined);
  const [notificationPrefs, setNotificationPrefs] = useState<PersonalNotificationPreferences>();
  const [notificationRouting, setNotificationRouting] = useState(false);
  const [notificationFocus, setNotificationFocus] = useState<PersonalNotificationTarget | null>(null);
  const [notificationNotice, setNotificationNotice] = useState("");
  const notificationOpen = useRef<(target: PersonalNotificationTarget) => void>(undefined);
  const deviceHeads = useRef<{ login: string; heads: Map<string, string | undefined> }>(undefined);
  useEffect(() => {
    const login = friendsState?.currentDevice?.code;
    const previous = deviceHeads.current;
    if (previous && previous.login !== login) {
      void desktop?.notifications?.({ kind: "clear-device-notices" }).catch(() => {});
    }
    if (!login || !desktop?.notifications) { deviceHeads.current = undefined; return; }
    const peers = friendsState.devicePeers ?? [];
    deviceHeads.current = { login, heads: new Map(peers.map(peer => [peer.code, peer.lastMessageId])) };
    if (previous?.login !== login) return;
    for (const peer of peers) {
      if (peer.unread && peer.preview?.mine === false && peer.lastMessageId && previous.heads.get(peer.code) !== peer.lastMessageId) {
        void desktop.notifications({ kind: "device", threadId: peer.code, id: peer.lastMessageId,
          name: peer.name, device: peer.kind, media: peer.preview.kind, text: peer.preview.text }).catch(() => {});
      }
    }
  }, [desktop, friendsState]);
  const notificationEpoch = useRef(0);
  const cancelNotificationRouting = useCallback(() => {
    notificationEpoch.current++;
    setApprovalReturn(undefined);
    setNotificationRouting(false);
    setNotificationFocus(null);
    setNotificationNotice("");
  }, []);
  const changeNotificationSettings = useCallback(async (command: PersonalNotificationCommand) => {
    if (desktop?.platform === "darwin" && desktop.notifications) setNotificationPrefs(await desktop.notifications(command));
  }, [desktop]);
  useEffect(() => { void changeNotificationSettings({ kind: "state" }).catch(() => {}); }, [changeNotificationSettings]);
  useEffect(() => desktop?.onNotificationOpen?.(target => notificationOpen.current?.(target)), [desktop]);
  const [newMessages, setNewMessages] = useState(false), [messageLimit, setMessageLimit] = useState(80);
  const timeline = useRef<HTMLDivElement>(null), nearBottom = useRef(true), input = useRef<HTMLTextAreaElement>(null), searchInput = useRef<HTMLInputElement>(null);
  const clearListSearch = () => {
    if (showingWork) { clearApprovalSelection(); setWorkSearch(""); }
    else {
      if (screen === "approvals") clearApprovalSelection();
      setSearch("");
    }
    searchInput.current?.focus();
  };
  // A local retry can replace the timeline without changing the selected thread.
  // Give the read observers a new target and run the scroll layout on that mount.
  const [readTimeline, setReadTimeline] = useState<{ current: HTMLDivElement | null }>({ current: null });
  const bindTimeline = useCallback((node: HTMLDivElement | null) => {
    timeline.current = node;
    setReadTimeline({ current: node });
  }, []);
  const focusToggle = useRef<HTMLButtonElement>(null);
  const actionRequests = useRef(new Map<string, string>());
  const contactId = contactSelection?.kind === "local" ? contactSelection.id : null;
  const setContactId = (id: string) => setContactSelection({ kind: "local", id });
  const contact = contacts.find(c => c.id === contactId);
  const description = contact ? contactDescription(contact) : "";
  const profileContact = contacts.find(c => c.id === profileId);
  const ownerContact = contacts.find(c => c.id === "self");
  const directContact = thread?.kind === "direct" ? contacts.find(c => thread.memberIds?.includes(c.id) && c.id !== "self") : undefined;
  const localChatId = screen === "chats" && !matrixRoomId && !matrixAgent && !agentActivityOpen && !ownedWorkspace ? selected : null;
  const currentLocalChat = useRef(localChatId); currentLocalChat.current = localChatId;
  const ownerDirectChat = Boolean(selected && thread?.id === selected && isOwnerDirectChat(thread));
  const handoffDraftActive = Boolean(draft.artifactHandoff || draft.pending?.body.artifactHandoff);
  // Opening a Friends chat or group keeps the previous local thread selected in the background.
  const workingDirectoryPath = !friendsChat && !friendsOpen && !roomieOpen && !handoffDraftActive &&
    desktop?.chooseExecutionProject && localChatId && ownerDirectChat && supportsWorkingDirectory(directContact)
    ? `/threads/${selected}/working-directory` : undefined;
  const workingDirectory = useWorkingDirectory(workingDirectoryPath,
    directContact?.binding?.type === "local" ? `${directContact.id}/${directContact.binding.localAgentId}` : undefined);
  const workingProjectId = workingDirectory.state.status === "ready" ? workingDirectory.state.value.effectiveProject?.id ?? null : undefined;
  const directoryData = workingDirectory.state.value;
  const latestRun = thread?.runs.at(-1);
  const directoryRetry = latestRun?.status === "blocked" && latestRun.id === directoryData?.retryRunId ? latestRun : undefined;
  const checkDirectory = workingDirectory.check;
  useEffect(() => {
    if (workingDirectoryPath && latestRun?.status === "blocked") void checkDirectory();
  }, [checkDirectory, workingDirectoryPath, latestRun?.id, latestRun?.status]);
  const workingDirectoryPending = !handoffDraftActive && (!workingDirectory.canSend || Boolean(desktop?.chooseExecutionProject && ownerDirectChat && !directContact));
  const pendingText = draft.pending?.localTextPreview === true ? localPendingText(draft.pending) : undefined;
  const confirmedText = Boolean(pendingText && Array.isArray(thread?.localTextSendClientIds) &&
    thread.localTextSendClientIds.includes(pendingText.clientId));
  const visiblePendingText = confirmedText ? undefined : pendingText;
  const { liveThread, onProgress } = useLiveReplies(thread,
    localChatId === thread?.id && !friendsChat && !friendsOpen && !roomieOpen && !preferences);
  const orderedThread = useMemo(() => {
    const thread = liveThread;
    if (!thread) return undefined;
    const byId = new Map(approvals.filter(approval => approval.threadId === thread.id).map(approval => [approval.id, approval]));
    return { ...thread, decisions: thread.decisions.map(decision => ({ ...byId.get(decision.id), ...decision })) };
  }, [liveThread, approvals]);
  const pendingClientId = visiblePendingText?.clientId;
  const pendingTimeline = draft.pending?.timeline;
  const orderedRows = useMemo(() => orderedThread ? conversationRows(orderedThread,
    pendingClientId ? { clientId: pendingClientId, ...pendingTimeline } : undefined) : [], [orderedThread, pendingClientId, pendingTimeline]);
  const seenPublication = useRef<{ threadId: string; row?: ConversationRow } | undefined>(undefined);
  const workspaceContact = thread?.kind === "direct" && !thread.purpose && !thread.sharedAgent && directContact?.kind === "agent" && !directContact.systemRole && directContact.added !== false &&
    directContact.binding?.type === "local" && isBuiltInAgentId(directContact.binding.localAgentId) ? directContact : undefined;
  const approvalAgent = contacts.find(c => c.id === approvalAgentId);
  const shareCard = contacts.find(item => item.id === shareCardId);
  const openAgentSharing = (id: string) => { setProfileId(null); setShareCardId(id); };
  const inbox = useMemo(() => approvalInboxItems(approvals,
    relationshipApprovals(friendsState, matrix.snapshot, matrix.agentApprovals, collaborationApprovals, contacts),
    visitorApprovals.requests, contacts, planDrafts),
  [planDrafts, approvals, friendsState, matrix.snapshot, matrix.agentApprovals, collaborationApprovals, contacts, visitorApprovals.requests, locale]);
  const actionableApprovals = inbox.filter(item => item.needsDecision);
  const pendingCount = actionableApprovals.length;
  const toggleList = useCallback(() => {
    if (!window.matchMedia("(min-width: 761px)").matches) return;
    const focusWasInList = document.getElementById("im-list")?.contains(document.activeElement);
    setListHidden(hidden => !hidden);
    if (focusWasInList) requestAnimationFrame(() => focusToggle.current?.focus());
  }, []);
  useEffect(() => { write("listHidden", listHidden); }, [listHidden]);
  const focusControl = <button type="button" ref={focusToggle} className="im-icon im-focus-toggle" aria-label={listHidden ? translate("messenger.focus.showList") : translate("messenger.focus.hideListReading")} title={`${listHidden ? translate("messenger.focus.showList") : translate("messenger.focus.hideList")} (⌘\\)`} aria-expanded={!listHidden} aria-controls="im-list" data-testid="im-focus-toggle" onClick={toggleList}><PanelLeft size={19} /></button>;

  const persistDraft = (id: string, value: Draft, requireSaved = false) => {
    if (!drafts.save(id, value, requireSaved)) {
      setDraftWarning(true);
      if (requireSaved) return false;
    }
    if (currentId.current === id) { draftRef.current = value; setDraftState(value); }
    return true;
  };
  const sourceChat = thread?.id === selected ? localThreads.find(item => item.id === selected) : undefined;
  const metadataOnly = localSource?.chats.some(row => row.id === selected);
  const sourceDraftKey = !metadataOnly && sourceChat?.conversationPreferenceReady && !draft.recoveryError && !handoffDraftActive && !(draft.pending && draft.text)
    && conversationOrganization.available(sourceChat.conversationPreferenceKey) ? sourceChat.conversationPreferenceKey : undefined;
  const accountDraft = useAccountConversationDraft(friendsState?.profile?.code, sourceDraftKey, "", () => {
    const local = draftRef.current;
    if (!selected || selected !== currentId.current || !local.text || local.pending || local.recoveryError) return;
    return { text: local.text, release: () => persistDraft(selected, { ...local, text: "" }) };
  });
  const composerText = accountDraft.enabled ? accountDraft.text : draft.text;
  const syncedSubmission = useRef<{ clientId: unknown; delivery: AccountDraftDelivery } | undefined>(undefined);
  useEffect(() => {
    if (!confirmedText || !selected || !draft.pending ||
        currentId.current !== selected || draftRef.current !== draft) return;
    const recordedDraft = draft.pending.accountDraft;
    if (recordedDraft && !friendsState && !friendsError) return;
    // History can carry the exact committed client ID before POST finishes.
    // Retire only this attempt, so its late response cannot clear a newer draft.
    const attempt = sendingRef.current;
    if (attempt) {
      if (!draft.pending.outbox || attempt.threadId !== selected || attempt.clientId !== draft.pending.body.clientId) return;
      sendingRef.current = false;
      setSendingScope(undefined);
    }
    const submitted = syncedSubmission.current;
    if (submitted && submitted.clientId === draft.pending.body.clientId) {
      accountDraft.clearSent(submitted.delivery);
      syncedSubmission.current = undefined;
    } else if (typeof recordedDraft?.key === "string" && recordedDraft.key.endsWith(`/${selected}`)) {
      accountDraft.clearSent({ receipt: recordedDraft });
    }
    persistDraft(selected, draft.revision === draft.pending.revision
      ? { ...emptyDraft(), mode: draft.mode, connectionId: draft.connectionId }
      : { ...draft, pending: undefined });
  }, [confirmedText, draft, selected, sending, friendsState, friendsError, accountDraft.clearSent]);
  const persistDraftRef = useRef(persistDraft);
  persistDraftRef.current = persistDraft;
  const paste = useComposerPaste(input, composerText, text => editDraft({ text }));
  const controlDraft = hasControlCharacters(composerText);
  const editDraft = (patch: Partial<Draft>) => {
    if (!currentId.current) return;
    const { text, ...metadata } = patch;
    if (text === "") metadata.forwardedText = undefined;
    if (accountDraft.enabled && text !== undefined) accountDraft.edit(text);
    persistDraft(currentId.current, { ...draftRef.current, ...metadata,
      ...(!accountDraft.enabled && text !== undefined && { text }), revision: draftRef.current.revision + 1 });
  };
  const loadThread = useCallback(async (id: string) => {
    const sequence = ++threadFetch.current;
    const result = await api<Thread>(`/threads/${id}`);
    if (mounted.current && currentId.current === id && sequence === threadFetch.current) {
      setThread(result); rememberThread(result);
      const last = agentPair(result) ? [...result.messages].reverse().find(message => message.chatActionReceipt?.threadId !== id) : result.messages.at(-1);
      setData(current => current ? { ...current, threads: current.threads.map(item => item.id === id ? { ...item, status: result.status, updatedAt: result.updatedAt, attentionKind: result.attentionKind, pendingApprovals: result.decisions.filter(decision => decision.state === "pending").length, unreadCount: result.unreadCount ?? item.unreadCount, readSequence: result.readSequence ?? item.readSequence, readBaseline: result.readBaseline ?? item.readBaseline, readHeadMessageId: result.readHeadMessageId ?? item.readHeadMessageId, lastMessage: last ? { createdAt: last.createdAt, mine: last.role === "user", text: last.text || last.attachments?.map(file => file.name).join("、") || "", contactId: last.contactId, actionTargetId: last.chatActionReceipt?.messageId ? last.chatActionReceipt.threadId : undefined } : null } : item) } : current);
    }
    return result;
  }, []);
  const didRead = useCallback((id: string, unreadCount: number) => {
    setData(current => current ? { ...current, threads: current.threads.map(item => item.id === id ? { ...item, unreadCount } : item) } : current);
  }, []);
  const localReading = useLocalConversationUnread(didRead);
  const localThreadVisible = !notificationRouting && screen === "chats" && !agentActivityOpen && selected === thread?.id &&
    !ownedWorkspace && !preferences && !newChat && !details && !playOpen && !reading && !source && !onboardingOpen &&
    !discoveryOpen && !localPicker && !cloudOwner && !nativeAgent && !botTemplate && !contactEditor && !profileId && !groupEditor && !friendsOpen && !friendsChat;
  useConversationRead(thread, localThreadVisible, readTimeline, didRead, messageLimit);
  const workspaceReadKey = sourceChat?.conversationPreferenceReady && conversationReading.available(sourceChat.conversationPreferenceKey)
    ? sourceChat.conversationPreferenceKey : undefined;
  const lastAgentReply = thread?.messages.findLast(message => message.role === "assistant");
  const visibleSequence = thread?.readSequence;
  useVisibleAgentRead(localThreadVisible && workspaceReadKey && lastAgentReply && visibleSequence !== undefined &&
    visibleSequence > (conversationReading.read(workspaceReadKey)?.sequence ?? 0)
    ? { id: lastAgentReply.id, key: workspaceReadKey, sequence: visibleSequence } : undefined,
  readTimeline, conversationReading.observe, messageLimit, conversationReading.revision);
  const refreshWorkspace = useCallback(async (waitForDetails = true): Promise<"idle" | "done" | "failed"> => {
    lastFullRefresh.current = Date.now();
    const sequence = ++syncing.current;
    const current = () => mounted.current && sequence === syncing.current;
    let failed = false;
    const reportRefreshError = (error: unknown) => {
      failed = true;
      if (current() && !workspaceIssue(error)) showRefreshError(error);
    };
    // Decorative provider identity must never hold up conversations or approvals.
    void desktop?.nativeIntegration?.({ kind: "services" }).then(catalog => {
      if (!current() || catalog.state !== "catalog") return;
      setServiceAvatars(Object.fromEntries((catalog.instances || []).flatMap(instance => instance.connectionId && instance.service ? [[instance.connectionId, instance.service]] : [])));
      setServiceImages(Object.fromEntries((catalog.instances || []).flatMap(instance => instance.connectionId && instance.avatarDataUrl ? [[instance.connectionId, instance.avatarDataUrl]] : [])));
      setServiceOpeners(Object.fromEntries((catalog.instances || []).flatMap(instance => instance.connectionId && (instance.id || instance.instanceId) && instance.canOpen ? [[instance.connectionId, (instance.id || instance.instanceId)!]] : [])));
    }).catch(() => { /* Keep the last known icons; core refresh works independently. */ });
    const workspace = api<Bootstrap>(desktop ? "/bootstrap?discover=0" : "/bootstrap").then(value => {
      if (!current()) return false;
      setData(value);
      const savedLocal = write("bootstrap", value);
      if (localFirstRef.current?.available) void saveLocalCache("bootstrap", value).then(saved => {
        if (!saved && !savedLocal && current()) localFirstRef.current?.warn(translate("chatlist.note.localSaveFailed"));
      });
      setIssue(undefined);
      setLoading(false);
      return true;
    }, error => {
      if (current()) {
        setIssue(workspaceIssue(error));
        setLoading(false);
        reportRefreshError(error);
      }
      return false;
    });
    if (desktop) {
      pendingBootstrap.current = workspace;
      const clear = () => { if (pendingBootstrap.current === workspace) pendingBootstrap.current = undefined; };
      void workspace.then(clear, clear);
    }
    const details = Promise.all([
      workspace.then(async refreshed => {
        const id = currentId.current;
        if (refreshed && current() && id && id !== "new") await loadThread(id).catch(error => {
          if (currentId.current === id) reportRefreshError(error);
        });
      }),
      api<{ contacts: Contact[]; inventoryRevision?: string | null }>("/contacts").then(({ contacts, inventoryRevision }) => {
        if (!current()) return;
        setInventoryRevision(inventoryRevision ?? null);
        setContacts(contacts);
        const cachedContacts = contacts.map(cachedContact);
        const savedLocal = write("contacts", cachedContacts);
        if (localFirstRef.current?.available) void saveLocalCache("contacts", cachedContacts).then(saved => {
          if (!saved && !savedLocal && current()) localFirstRef.current?.warn(translate("chatlist.note.localSaveFailed"));
        });
        setContactsObserved(true);
      }, error => {
        if (current()) setContactsObserved(false);
        reportRefreshError(error);
      }),
      api<{ approvals: Approval[]; collaboration?: CollaborationApprovals[]; planDrafts?: PlanDraft[] }>("/approvals").then(({ approvals, collaboration, planDrafts }) => {
        if (!current()) return;
        setPlanDrafts(planDrafts ?? []);
        setApprovals(approvals);
        setCollaborationApprovals(collaboration ?? []);
      }, reportRefreshError),
    ]);
    const settled = details.then((): "idle" | "done" | "failed" => {
      if (!current()) return "idle";
      if (!failed) setBanner(current => current.refresh ? { message: "", refresh: false } : current);
      return failed ? "failed" : "done";
    });
    if (waitForDetails) return settled;
    void settled.catch(reportRefreshError);
    const refreshed = await workspace;
    return !current() ? "idle" : refreshed ? "done" : "failed";
  }, [desktop, loadThread, showRefreshError]);
  const refresh = useCallback(async (waitForDetails = true) => {
    await refreshWorkspace(waitForDetails);
  }, [refreshWorkspace]);
  const refreshRelationshipApprovals = async () => {
    await Promise.allSettled([refresh(), refreshFriends(), matrix.enabled ? matrix.act({ action: "status" }) : undefined]);
  };
  const refreshSafely = useCallback(() => void refresh().catch(e => { if (mounted.current) reportActionError(e); }), [refresh, reportActionError]);
  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ threadId?: unknown; ok?: unknown; error?: unknown; accountDraft?: AccountDraftReceipt }>).detail;
      if (!detail || typeof detail.threadId !== "string") return;
      const id = detail.threadId;
      const stored = readLocalThreadDraft(id);
      persistDraftRef.current(id, stored ?? emptyDraft());
      if (detail.accountDraft) accountDraft.clearSent({ receipt: detail.accountDraft });
      if (detail.ok === true) {
        if (currentId.current === id) void loadThread(id).catch(error => { if (currentId.current === id) reportActionError(error); });
        refreshSafely();
      } else if (typeof detail.error === "string" && currentId.current === id) setError(detail.error);
    };
    window.addEventListener(localThreadOutboxEvent, handler);
    return () => window.removeEventListener(localThreadOutboxEvent, handler);
  }, [accountDraft.clearSent, loadThread, refreshSafely, reportActionError]);
  const openThread = useCallback((id: string, push = true, fromNotification = false) => {
    releaseRestoredReads();
    setLocalDetail(fromNotification ? id : undefined);
    setAgentActivity(undefined);
    setMatrixRoomId(null);
    setMatrixAgent(undefined);
    setFriendsChat(undefined);
    setOwnedWorkspace(undefined);
    setRoomieOpen(false);
    setOpenGuidePins(undefined);
    setPinJump(undefined);
    seenPublication.current = undefined;
    cancelNotificationRouting();
    setNotificationRouting(fromNotification);
    viewEpoch.current += 1;
    currentId.current = id; setSelected(id); setScreen("chats"); setApprovalAgentId(null); setMobileDetail(true);
    if (screen !== "chats") { setFilter("all"); setSearch(""); }
    const nextDraft = drafts.read(id, id === guideThreadId);
    setThread(recentThreads.current.get(id) ?? read(`thread.${id}`, null)); setDraftState(nextDraft);
    draftRef.current = nextDraft; setError(""); setReading(null); setDetails(false); setMessageLimit(80); nearBottom.current = !fromNotification; setNewMessages(false);
    if (push) { const url = new URL(location.href); url.hash = ""; url.searchParams.delete("workspace"); url.searchParams.delete("artifact"); url.searchParams.delete("revision"); url.searchParams.delete("material"); url.searchParams.set("thread", id); history.pushState(null, "", url); }
    if (id !== "new") return loadThread(id).catch(e => {
      if (currentId.current === id) reportActionError(e);
      return undefined;
    });
    return Promise.resolve(undefined);
  }, [cancelNotificationRouting, guideThreadId, loadThread, reportActionError, screen]);

  notificationOpen.current = target => {
    setPreferences(false); setNewChat(false); setSource(null); setProfileId(null);
    setFriendsOpen(false); setFriendsContact(undefined); setShareAgentId(undefined); setShareCardId(undefined);
    setGroupEditor(null); setPlayOpen(false); setInviteReview(undefined); setContactEditor(null); setLocalPicker(null); setNativeAgent(null); setBotTemplate(false); setCloudOwner(undefined);
    setOnboardingOpen(false); setDiscoveryOpen(false); setMeOpen(false);
    if (target.kind === "device") {
      const peer = friendsState?.devicePeers?.find(item => item.code === target.threadId);
      if (peer) openFriendChat(peer);
      return;
    }
    const fresh = openThread(target.threadId, true, true);
    const epoch = notificationEpoch.current;
    void fresh.then(async current => {
      if (notificationEpoch.current !== epoch || !mounted.current) return;
      if (!current) { setNotificationRouting(false); return; }
      if (target.kind !== "result" && !current.attentionTargets?.some(item => item.id === target.id && item.kind === target.kind)) {
        setNotificationNotice(translate("messenger.notice.reminder.updated"));
        setNotificationRouting(false);
        return;
      }
      if (target.kind === "approval") {
        const snapshot = await api<{ approvals: Approval[] }>("/approvals").catch(() => undefined);
        if (notificationEpoch.current !== epoch) return;
        const approval = snapshot?.approvals.find(item => item.threadId === target.threadId && item.id === target.id && item.state === "pending");
        if (approval) {
          setApprovals(previous => [...previous.filter(item => item.id !== approval.id), approval]);
          clearApprovalSelection(); setApprovalAgentId(null); setApprovalMode("pending"); setApprovalKey(approvalOperationKey(approval.id));
          setSearch(""); setFilter("all"); setScreen("approvals"); setNotificationRouting(false);
          return;
        }
        if (snapshot) {
          setNotificationNotice(translate("messenger.notice.approval.updated"));
          setNotificationRouting(false);
          return;
        }
      }
      setNotificationFocus(target);
    });
  };
  useEffect(() => {
    const node = timeline.current;
    if (!notificationFocus || !thread || thread.id !== notificationFocus.threadId || screen !== "chats" || !node) return;
    const { kind, id } = notificationFocus;
    const match = kind === "result" || kind === "message-input" ? "message-id"
      : kind === "decision" || kind === "approval" || kind === "decision-recovery" ? "decision-id"
      : kind === "work-recovery" ? "notification-work-id" : "notification-run-id";
    const anchor = node.querySelector<HTMLElement>(`[data-${match}="${CSS.escape(id)}"]`);
    const fullLimit = Math.ceil(orderedRows.length / 2);
    if (!anchor && messageLimit < fullLimit) {
      setMessageLimit(fullLimit);
      return;
    }
    const frame = requestAnimationFrame(() => {
      if (anchor) {
        nearBottom.current = false;
        const disclosure = anchor.closest("details");
        if (disclosure) disclosure.open = true;
        anchor.dataset.notificationFocus = "";
        anchor.scrollIntoView({ block: "center" });
        anchor.tabIndex = -1;
        anchor.focus({ preventScroll: true });
        anchor.addEventListener("blur", () => delete anchor.dataset.notificationFocus, { once: true });
        if (kind === "result") setNotificationNotice(translate("messenger.notice.reply.located"));
      } else setNotificationNotice(translate(kind === "decision" ? "timeline.locate.failed" : "messenger.notice.reminder.conversationOpened"));
      setNotificationFocus(null);
      setNotificationRouting(false);
    });
    return () => cancelAnimationFrame(frame);
  }, [notificationFocus, thread, screen, messageLimit, orderedRows.length]);

  const openMatrixRoom = (id: string, details: "agents" | null = null) => {
    setAgentActivity(undefined);
    const owner = id === communityId && communityOwner ? communityOwner : matrixAccount?.mxid;
    if (!owner) return;
    cancelNotificationRouting();
    setOwnedWorkspace(undefined);
    setMatrixViewOwner(owner);
    setMatrixAgent(undefined);
    setMatrixProfileTrigger(null);
    setMatrixContactDetails(details);
    setMatrixRoomId(id); setScreen("chats"); setMobileDetail(true); setFriendsOpen(false); setFriendsChat(undefined); setFriendsContact(undefined);
    setSearch(""); if (screen !== "chats" || filter === "agent") setFilter("all");
  };

  const focusMatrixComposer = () => requestAnimationFrame(() => matrixComposer.current?.focus({ preventScroll: true }));

  const openApprovalChat = async (approval: Approval) => {
    const matrixRoom = approval.source?.matrix?.roomId;
    if (matrixRoom) { openMatrixRoom(matrixRoom); return; }
    const { threadId, id } = approval;
    // Use the original local thread and suspend follow/read reporting until
    // the decision is located, even when cached messages render immediately.
    const request = openThread(threadId, true, true);
    const epoch = notificationEpoch.current;
    setApprovalReturn({ threadId, mode: approvalMode, key: approvalOperationKey(id), filter, search, agentId: approvalAgentId });
    const current = await request;
    if (!mounted.current || notificationEpoch.current !== epoch || currentId.current !== threadId) return;
    if (!current) { setNotificationRouting(false); return; }
    const decision = current.decisions.find(item => item.id === id);
    if (!decision) { setNotificationRouting(false); setError(translate("timeline.locate.failed")); return; }
    if (decision.webPermission && decision.decision?.basis?.startsWith("web_")) {
      setDetails({ threadId, decisionId: id });
      setNotificationRouting(false);
      return;
    }
    setNotificationFocus({ kind: "decision", threadId, id });
  };

  const openMatrixAgent = (target: MatrixAgentTarget) => {
    setAgentActivity(undefined);
    if (!matrixAccount) return;
    cancelNotificationRouting();
    setOwnedWorkspace(undefined);
    setMatrixViewOwner(matrixAccount.mxid);
    setMatrixProfileTrigger(null); setMatrixContactDetails(null);
    setMatrixAgent(target); setMatrixRoomId(null); setScreen("chats"); setMobileDetail(true); setFriendsOpen(false); setFriendsChat(undefined); setFriendsContact(undefined);
    if (filter !== "all" && filter !== "agent") setFilter("all");
  };

  const openImportedAgent = (id: string) => {
    cancelNotificationRouting();
    setMatrixProfileTrigger(null); setMatrixContactDetails(null); setFriendsOpen(false);
    setMatrixAgent(undefined); setMatrixRoomId(null); setContactId(id); setScreen(contacts.find(item => item.id === id)?.kind === "human" ? "contacts" : "agents"); setMobileDetail(true);
    setSearch(""); setFilter("all");
    const epoch = ++viewEpoch.current;
    void api<Thread>("/chats", { kind: "direct", memberIds: [id], clientId: key() }).then(chat => {
      if (epoch === viewEpoch.current) openThread(chat.id);
    }).catch(error => { if (epoch === viewEpoch.current) reportActionError(error); }).finally(refreshSafely);
  };

  const openGuideSetup = async () => {
    try {
      const state = await api<{threadId:string;contact:Contact}>("/roomie");
      setRooThreadId(state.threadId);
      setContacts(previous=>[...previous.filter(contact=>contact.id!==state.contact.id),state.contact]);
      openThread(state.threadId); setOpenGuidePins(state.threadId); setRoomieOpen(true);
    }
    catch (e) { reportActionError(e); }
  };
  useEffect(()=>{
    if (directContact?.systemRole !== "guide" || guideThreadId) return;
    let live=true;
    void api<{threadId:string}>("/roomie").then(state=>{if(live)setRooThreadId(state.threadId);}).catch(e=>{if(live)reportActionError(e);});
    return()=>{live=false;};
  }, [directContact?.id, directContact?.systemRole, guideThreadId]);

  useEffect(() => {
    const guide = data?.workspace?.guide;
    if (!ownedWorkspace && connected && guide && data.workspace?.onboardingCompleted === false && !currentId.current && screen === "chats" && !agentActivityOpen &&
        !matrixRoomId && !matrixAgent && !friendsChat && !roomieOpen && !new URL(location.href).searchParams.has("artifact")) {
      openThread(guide.threadId, false);
      const url = new URL(location.href); url.searchParams.set("thread", guide.threadId); history.replaceState(null, "", url);
    }
  }, [ownedWorkspace, connected, data, openThread, screen, selected, roomieOpen, matrixRoomId, matrixAgent, friendsChat, agentActivityOpen]);

  const openArtifact = (id: string, revisionId?: string) => {
    cancelNotificationRouting();
    setSource(null); setMaterialId(null); setArtifactRevision(revisionId || null); setArtifactOpenCount(count => count + 1); setArtifactId(id); setScreen("library"); setMobileDetail(true); setError("");
    const url = new URL(location.href); url.hash = ""; url.searchParams.delete("thread"); url.searchParams.delete("material"); url.searchParams.set("artifact", id); if (revisionId) url.searchParams.set("revision", revisionId); else url.searchParams.delete("revision"); history.pushState(null, "", url);
  };
  const openLibraryMaterial = (item: LibraryMaterial) => {
    if (item.type === "artifact" && item.artifactId) { openArtifact(item.artifactId); return; }
    cancelNotificationRouting();
    setArtifactId(null); setMaterialId(item.id); setMobileDetail(true); setReading(null); setError("");
    const url = new URL(location.href);
    url.hash = "";
    for (const name of ["thread", "artifact", "revision"]) url.searchParams.delete(name);
    url.searchParams.set("material", item.id);
    history.pushState(null, "", url);
  };
  const openMaterialSource = ({ threadId, messageId }: NonNullable<LibraryMaterial["source"]>) => {
    setSource(null);
    if (!messageId) { void openThread(threadId); return; }
    const request = openThread(threadId, true, true);
    const epoch = notificationEpoch.current;
    void request.then(current => {
      if (notificationEpoch.current !== epoch || !mounted.current) return;
      if (current?.messages.some(message => message.id === messageId)) {
        setNotificationFocus({ kind: "message-input", threadId, id: messageId });
      } else {
        setNotificationRouting(false);
        if (current) setNotificationNotice(translate("messenger.error.notification.messageUnavailable"));
      }
    });
  };
  const draftArtifactDiscussion = async (threadId: string, text: string, handoff: ArtifactHandoffDraft, prepareOnly = false) => {
    const original = currentId.current === threadId ? draftRef.current : drafts.read(threadId);
    if (original.artifactHandoff || original.pending) throw new Error(translate("messenger.error.chat.pendingRequest"));
    if (prepareOnly) return;
    const opened = await openThread(threadId);
    if (!opened || currentId.current !== threadId) throw new Error(translate("messenger.error.artifact.sharedVersion"));
    const current = draftRef.current;
    if (current.artifactHandoff || current.pending) throw new Error(translate("messenger.error.chat.pendingRequest"));
    persistDraft(threadId, { ...current, artifactHandoff: handoff, text: current.text ? `${current.text}\n\n${text}` : text, revision: current.revision + 1 });
    requestAnimationFrame(() => { if (currentId.current === threadId) input.current?.focus(); });
  };
  const [workJump, setWorkJump] = useState<{ threadId: string; id: string }>();
  useEffect(() => {
    if (!workJump || thread?.id !== workJump.threadId || !timeline.current) return;
    setPinJump({ id: workJump.id, threadId: workJump.threadId, timeline: timeline.current });
    setWorkJump(undefined);
  }, [workJump, thread?.id]);
  // A withdrawn or rescoped task may no longer be reachable, so read the list again before following a stale row.
  const followAgentWork = async (row: AgentWorkRow, artifactId?: string, destination: "default" | "team" | "records" = "default") => {
    if (workBusy) return;
    setWorkBusy(true);
    cancelNotificationRouting();
    try {
      const fresh = lookupAgentWorkRow(await agentWork.reload(), contacts, row.teamId);
      if (!approvalViewStillCurrent()) return;
      if (fresh.status === "unavailable") { setError(translate("messenger.error.work.unavailable")); return; }
      if (artifactId) {
        const delivery = lookupAgentWorkDelivery(fresh, artifactId);
        if (!delivery) { setError(translate("messenger.error.work.deliveryGone")); return; }
        await readTaskDelivery(delivery, approvalViewStillCurrent);
        return;
      }
      if (fresh.status !== "found") { setError(translate("messenger.error.work.taskGone")); return; }
      if (destination === "records") {
        // Use the team's existing records UI. A late response cannot reopen it after navigation.
        const id = fresh.row.teamId;
        const request = openThread(id);
        const epoch = notificationEpoch.current;
        const current = await request;
        if (!mounted.current || notificationEpoch.current !== epoch || currentId.current !== id || !current) return;
        const runId = row.card.currentRunId;
        if (current.id === id && current.taskTeam && current.memberIds?.includes("self") &&
            (!runId || current.runs.some(run => run.id === runId))) setDetails({ threadId: id, runId });
        else setError(translate("messenger.error.work.taskGone"));
        return;
      }
      const target = destination === "team" ? { threadId: fresh.row.teamId } : fresh.row.target;
      void openThread(target.threadId);
      const id = target.decisionId || target.messageId;
      if (id) setWorkJump({ threadId: target.threadId, id });
    } finally {
      setWorkBusy(false);
    }
  };
  const workActions = { busy: workBusy, onOpen: followAgentWork, onRead: followAgentWork };
  const readTaskDelivery = async (delivery: TaskCardDelivery, isCurrent = () => mounted.current) => {
    try {
      const opened = await api<{ report?: Artifact }>("/library/materials/open", { id: delivery.materialId });
      if (!isCurrent()) return;
      if (opened.report?.id !== delivery.artifactId || opened.report.runId !== delivery.runId || typeof opened.report.body !== "string") {
        throw new Error(translate("messenger.error.delivery.unopenable"));
      }
      setReading(opened.report);
      void agentWork.markSeen(delivery.artifactId);
    } catch (cause) { if (isCurrent()) reportActionError(cause); }
  };
  const handOffTaskDelivery = async (delivery: TaskCardDelivery) => {
    try {
      const promoted = await api<{ artifactId: string; revisionId: string }>("/library/materials/promote", { id: delivery.materialId });
      const detail = await api<ArtifactDetail>(`/library/artifacts/${promoted.artifactId}`);
      const versionNumber = Math.max(1, detail.revisions.findIndex(revision => revision.id === promoted.revisionId) + 1);
      setTaskHandoff({ artifactId: promoted.artifactId, revisionId: promoted.revisionId, versionNumber, title: detail.artifact.title || delivery.title });
    } catch (cause) { reportActionError(cause); }
  };

  useEffect(() => {
    mounted.current = true; refreshSafely();
    const url = new URL(location.href);
    if (url.searchParams.has("workspace")) { url.searchParams.delete("workspace"); history.replaceState(null, "", url); }
    let timer: ReturnType<typeof setTimeout> | undefined, fullTimer: ReturnType<typeof setTimeout> | undefined;
    let live = true;
    let queued: Promise<boolean> | undefined;
    // A periodic refresh or the worker's ready event must not supersede
    // a slow bootstrap, particularly the one just requested by Reconnect.
    const refreshWhenReady = () => {
      const pending = pendingBootstrap.current;
      if (!pending) return refreshSafely();
      if (queued === pending) return;
      queued = pending;
      const trailing = () => {
        if (queued !== pending) return;
        queued = undefined;
        if (live && !pendingBootstrap.current) invalidate();
      };
      void pending.then(trailing, trailing);
    };
    const invalidate = () => {
      if (timer || !live) return;
      timer = setTimeout(() => {
        timer = undefined;
        if (libraryVisible.current) refreshLibrary();
        const id = currentId.current;
        if (id && id !== "new" && Date.now() - lastFullRefresh.current < 1000) {
          void loadThread(id).catch(error => {
            if (mounted.current && currentId.current === id && !workspaceIssue(error)) reportActionError(error);
          });
          if (!fullTimer) fullTimer = setTimeout(() => {
            fullTimer = undefined;
            refreshWhenReady();
          }, Math.max(20, 1000 - (Date.now() - lastFullRefresh.current)));
        } else {
          clearTimeout(fullTimer);
          fullTimer = undefined;
          refreshWhenReady();
        }
      }, 80);
    };
    const changed = (event?: { threadId?: string; progressOnly?: boolean; friendsAccountChanged?: boolean }) => {
      // A new account must supersede reads belonging to the previous one.
      if (desktop && event?.friendsAccountChanged) {
        queued = undefined;
        if (libraryVisible.current) refreshLibrary();
        refreshSafely();
      } else if (event?.progressOnly && event.threadId) onProgress(event.threadId);
      else invalidate();
    };
    const unsubscribe = desktop?.onChanged(changed);
    const events = desktop ? null : new EventSource("/api/events");
    if (events) {
      events.addEventListener("invalidation", event => {
        try {
          const change = JSON.parse(event.data);
          changed(change);
          if (change?.agentCardInbox) refreshVisitorInbox.current(change.friendsAccountChanged === true);
        }
        catch { invalidate(); }
      });
      events.onopen = () => { invalidate(); refreshVisitorInbox.current(); };
      events.onerror = () => setIssue("offline");
    }
    const interval = desktop ? setInterval(invalidate, 10000) : undefined;
    const visible = () => {
      if (document.hidden) return;
      if (desktop) void api("/integrations/refresh", { background: true, changedOnly: true }).catch(() => {});
      invalidate();
    };
    document.addEventListener("visibilitychange", visible); window.addEventListener("focus", visible); window.addEventListener("online", invalidate);
    const offline = () => setIssue("offline");
    if (!desktop) window.addEventListener("offline", offline);
    return () => { live = false; mounted.current = false; clearTimeout(timer); clearTimeout(fullTimer); clearInterval(interval); events?.close(); unsubscribe?.(); document.removeEventListener("visibilitychange", visible); window.removeEventListener("focus", visible); window.removeEventListener("online", invalidate); window.removeEventListener("offline", offline); };
  }, [desktop, refreshSafely, loadThread, refreshLibrary, onProgress]);
  useEffect(() => {
    const navigate = () => {
      cancelNotificationRouting();
      setOwnedWorkspace(undefined);
      const params = new URL(location.href).searchParams;
      const artifact = params.get("artifact"), material = params.get("material");
      if (artifact || material) {
        setArtifactRevision(params.get("revision")); setArtifactId(artifact); setMaterialId(material); setScreen("library"); setMobileDetail(true);
        return;
      }
      const id = selectedId();
      if (id) void openThread(id, false);
      else { viewEpoch.current += 1; currentId.current = null; setSelected(null); setArtifactId(null); setMaterialId(null); setThread(null); setFriendsChat(undefined); setMobileDetail(false); }
    };
    window.addEventListener("popstate", navigate); return () => window.removeEventListener("popstate", navigate);
  }, [cancelNotificationRouting, openThread]);
  useEffect(() => {
    const command = (value: string) => {
      if (value === "connect-computer") { setConnectPending(true); return; }
      if (document.querySelector("dialog[open]")) return;
      if (value === "new") setNewChat(true);
      if (value === "search") {
        cancelNotificationRouting();
        if (screen === "approvals") clearApprovalSelection();
        setListHidden(false); setMobileDetail(false);
        requestAnimationFrame(() => (screen === "discover" || screen === "plugins" ? discoveryInput : searchInput).current?.focus());
      }
      if (value === "sidebar") toggleList();
      if (value === "settings") setPreferences(true);
    };
    const unsubscribe = desktop?.onCommand(command);
    const shortcut = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      const value = e.key.toLowerCase() === "k" ? "search" : e.key.toLowerCase() === "n" ? "new" : e.key === "," ? "settings" : e.key === "\\" ? "sidebar" : null;
      if (value) { e.preventDefault(); command(value); }
    };
    window.addEventListener("keydown", shortcut); return () => { unsubscribe?.(); window.removeEventListener("keydown", shortcut); };
  }, [cancelNotificationRouting, clearApprovalSelection, desktop, screen, toggleList]);
  useLayoutEffect(() => {
    const node = timeline.current;
    if (!node || screen !== "chats" || notificationRouting) return;
    const follow = shouldFollowTimeline(node, nearBottom.current);
    if (orderedThread) {
      const previous = seenPublication.current?.threadId === orderedThread.id ? seenPublication.current : undefined;
      const latest = latestConversationPublication(orderedRows);
      const advanced = latest && (!previous?.row ||
        (previous.row.key !== latest.key && compareConversationRows(latest, previous.row) > 0));
      if (!previous || advanced) seenPublication.current = { threadId: orderedThread.id, row: latest };
      if (previous && advanced && !follow) setNewMessages(true);
    }
    if (follow) node.scrollTop = node.scrollHeight;
  }, [readTimeline, orderedThread, orderedRows, notificationRouting, screen, mobileDetail, visiblePendingText?.clientId]);

  useEffect(() => {
    window.addEventListener("pile-plan-change", refreshSafely);
    return () => window.removeEventListener("pile-plan-change", refreshSafely);
  }, [refreshSafely]);

  // Chat cards resolve after the message layout. Keep following only while the reader is at the end.
  useLayoutEffect(() => {
    const node = readTimeline.current;
    if (!node || notificationRouting || screen !== "chats") return;
    const follow = () => {
      if (shouldFollowTimeline(node, nearBottom.current)) node.scrollTop = node.scrollHeight;
    };
    node.addEventListener("pile-plan-layout", follow);
    return () => node.removeEventListener("pile-plan-layout", follow);
  }, [readTimeline, notificationRouting, screen]);

  const startChat = async (person: Contact, propagateError = false, stillRequested = () => true) => {
    setBusy(person.id); setError("");
    try {
      if (person.id === guideContactId && guideThreadId) {
        setNewChat(false);
        await openThread(guideThreadId);
        return;
      }
      if (!canStartContactChat(person)) throw new Error(availabilityLabel(person.availability) || t("contacts.chatUnavailable"));
      const chat = await api<Thread>("/chats", { kind: "direct", memberIds: [person.id], clientId: actionRequests.current.get(`dm:${person.id}`) || (() => { const value = key(); actionRequests.current.set(`dm:${person.id}`, value); return value; })() });
      if (stillRequested()) {
        setNewChat(false); openThread(chat.id); await refresh(); requestAnimationFrame(() => input.current?.focus());
      }
    } catch (e) { if (propagateError) throw e; reportActionError(e); } finally { setBusy(""); }
  };
  const openDiscoveredContact = async (person: Contact, current: () => boolean) => {
    if (person.binding?.type !== "local" || person.added !== false) return startChat(person, true, current);
    const added = await replyChecks.verify(person.binding.localAgentId);
    const adopted = added.find(contact => contact.id === person.id);
    if (!adopted || adopted.availability !== "ready" || adopted.configurationError) throw new Error(translate("messenger.error.agent.configurationChanged"));
    if (current()) await startChat(adopted, true, current);
  };
  const openDiscoveredConnection = async (connectionId: string, current: () => boolean) => {
    const { contacts: connected } = await api<{ contacts: Contact[] }>("/contacts");
    const contact = connected.find(person => person.binding?.type === "connection" && person.binding.connectionId === connectionId);
    if (!contact) throw new Error(translate("messenger.error.connection.saved"));
    if (current()) await startChat(contact, true, current);
  };
  const attachmentUploads = useRef(new Set<string>());
  const [uploadingAttachments, setUploadingAttachments] = useState<string[]>([]);
  const externalConnectionId = thread?.id === selected && directContact?.binding?.type === "connection" ? directContact.binding.connectionId : undefined;
  const externalConnection = externalConnectionId ? data?.connections.find(connection => connection.id === externalConnectionId) : undefined;
  const externalA2A = (externalConnection?.type ?? directContact?.connectionType) === "a2a";
  const remoteProjectMaterials = Boolean(ownerDirectChat && externalConnectionId && externalA2A);
  const externalMedia = directContact?.acceptsChatFiles ?? Boolean(externalA2A &&
    !externalConnection?.nativeService && !externalConnection?.node && !directContact?.avatarService && directContact?.agentOrigin === "service");
  const mediaEnabled = Boolean(thread?.id === selected && thread?.kind && !thread.purpose &&
    (thread.kind !== "direct" || directContact) && (!externalConnectionId || externalMedia));
  const fileOptions = { mediaEnabled, remoteProjectMaterials };
  const [appendResult, setAppendResult] = useState<{ source: string; options: AppendOptions }>();
  const [appendChoice, setAppendChoice] = useState<{ scope: string; kind: "queue" | "reply" }>();
  const [appendInFlight, setAppendInFlight] = useState(false);
  const appendClaim = useRef<AppendClaim | undefined>(undefined);
  const [withdrawalEpoch, refreshWithdrawals] = useState(0);
  // Legacy local notes don't have a membership record and cannot accept task supplements.
  const appendThreadId = thread?.id === selected && thread.memberIds?.includes("self") ? thread.id : undefined;
  useEffect(() => {
    if (!appendThreadId) { setAppendResult(undefined); return; }
    let live = true;
    void api<AppendOptions>(`/threads/${appendThreadId}/append-options`)
      .then(value => { if (live) setAppendResult({ source: appendThreadId, options: value }); })
      .catch(() => { if (live) setAppendResult(undefined); });
    return () => { live = false; };
  }, [appendThreadId, thread?.updatedAt, withdrawalEpoch]);
  const appendOptions = appendResult && appendResult.source === appendThreadId ? appendResult.options : undefined;
  const appendTarget = appendOptions?.target;
  // A task in another conversation must never become the recipient merely because its options arrived.
  const appendScope = JSON.stringify([appendThreadId, appendTarget?.threadId, appendTarget?.runId]);
  const explicitMode = appendChoice?.scope === appendScope ? appendChoice.kind : undefined;
  const appendMode = appendOptions?.queue.available && (explicitMode === "queue" ||
    (!explicitMode && !draft.forwardedText && appendTarget?.threadId === appendThreadId)) ? "queue" : "reply";
  // What this draft holds that an append cannot carry to the task.
  const appendScopeText = appendScopeNote(appendScopeLimits({
    mediaAttachments: draft.attachments.some(attachment => attachment.media),
    artifactHandoff: Boolean(draft.artifactHandoff),
    workspaceFiles: Boolean(draft.workspaceFiles?.length),
    replyTo: Boolean(draft.replyTo),
  }, appendTarget?.threadId === selected));
  const needsDirectory = directoryData?.effectiveProject?.available === false &&
    (!draft.pending || draft.pending.workingDirectoryRejected) && !/^(@\S+\s+)?\/stop$/.test(composerText.trim());
  const send = async (managedOnce = false, replacement?: { clientId: string; projectId: string | null }) => {
    if (needsDirectory && !managedOnce && !replacement) return;
    const id = currentId.current;
    if (!id || attachmentUploads.current.has(id) || sendingRef.current || !connected ||
      (!replacement && (workingDirectoryPending || controlDraft)) || (id !== "new" && thread?.id !== id)) return;
    const snapshot = draftRef.current;
    const pending = snapshot.pending;
    // The native picker may have stayed open while the draft or conversation changed.
    if (replacement && (!pending?.workingDirectoryRejected || pending.body.clientId !== replacement.clientId)) return;
    const destination = replacement ? replacement.projectId : workingProjectId;
    if (pending?.workingDirectoryRejected && destination === undefined) {
      setError(translate("messenger.error.workingDirectory.confirm"));
      return;
    }
    const text = accountDraft.enabled ? composerText : snapshot.text;
    const sendingView = viewEpoch.current;
    if (snapshot.recoveryError) { setError(snapshot.recoveryError); return; }
    if (!snapshot.pending && !text.trim() && !snapshot.attachments.length) return;
    if (!snapshot.pending && text.length > 30000) { setError(translate("message.selection.tooLong")); return; }
    if (thread?.id === id && !snapshot.forwardedText && !snapshot.pending && !snapshot.artifactHandoff && !snapshot.attachments.length && !snapshot.workspaceFiles?.length) {
      const intent = friendDraftSendIntent(thread, text, snapshot.replyTo);
      if (intent) {
        const friends = getFriendsSnapshot();
        const scope = friends.error ? undefined : friendDraftScope(friends.state);
        if (!scope) { setError(translate("messenger.error.draft.friendAccount")); return; }
        cancelNotificationRouting();
        setError("");
        setFriendDraft({ scope, threadId: id, text: intent.text, send: { ...intent, revision: snapshot.revision } });
        return;
      }
    }
    const task = id === "new" || !thread?.kind;
    const delivery = !snapshot.pending && accountDraft.enabled && text ? accountDraft.captureDelivery() : undefined;
    const timelinePosition = () => ({ at: new Date().toISOString(), afterSequence: newestTimelineSequence(thread?.timelineOrder) });
    const retried = pending?.workingDirectoryRejected && destination !== undefined
      ? { ...retryWorkingDirectory(pending, destination, key(), managedOnce), timeline: timelinePosition() } : undefined;
    const handoff = snapshot.artifactHandoff;
    const steer = thread?.id === id && thread.kind === "direct" && !thread.purpose && !snapshot.forwardedText &&
      !snapshot.replyTo && !snapshot.attachments.length && !snapshot.workspaceFiles?.length && !handoff &&
      thread.runs.find(run => run.status === "running" && run.mode === "codex" && run.localAgentId === "codex");
    const request: NonNullable<Draft["pending"]> = retried || pending || { body: task
      ? { text, clientId: key(), attachments: snapshot.attachments.map(({ name, text }) => ({ name, text })), mode: snapshot.mode ?? (thread?.runs.at(-1)?.requestedMode || thread?.runs.at(-1)?.mode) ?? "local", connectionId: (snapshot.connectionId ?? thread?.runs.at(-1)?.connectionId) || undefined, memoryIds: data?.memories.map(m => m.id) || [] }
      : { text, attachments: snapshot.attachments.map(attachment => attachment.media ? { mediaId: attachment.media.id } : attachment), replyTo: snapshot.replyTo,
        memoryIds: thread?.publishedGroupAgentIds ? [] : data?.memories.map(m => m.id) || [], clientId: key(),
        ...(thread?.groupScope && { expectedGroupScope: thread.groupScope }),
        ...(steer && { steerRunId: steer.id }),
        ...(!handoff && workingProjectId !== undefined && { workingProjectId, ...(managedOnce && { managedOnce }) }),
        ...(handoff ? { artifactHandoff: { artifactId: handoff.artifactId, revisionId: handoff.revisionId, agentId: handoff.agentId } } : {}),
        ...(workspaceContact && snapshot.workspaceFiles?.length ? { workspaceFiles: snapshot.workspaceFiles } : {}) }, revision: snapshot.revision,
      ...(id === "new" ? { create: true } : {}), ...(delivery?.receipt && { accountDraft: delivery.receipt }) };
    if (delivery?.receipt) {
      syncedSubmission.current = { clientId: request.body.clientId, delivery };
    }
    const isLocalText = Boolean(localPendingText(request));
    let clearedDraftGeneration: number | undefined;
    if (retried && !persistDraft(id, { ...snapshot, pending: retried }, true)) return;
    if (!snapshot.pending) {
      const safeRecovery = isLocalText && !task && !request.create && !steer && !handoff && !retried &&
        !request.workingDirectoryRejected && !snapshot.attachments.length && !snapshot.workspaceFiles?.length;
      const queued = { ...snapshot, text: "", replyTo: undefined, attachments: [], workspaceFiles: undefined, artifactHandoff: undefined,
        pending: isLocalText ? { ...request, localTextPreview: true as const, ...(safeRecovery && { outbox: true as const }), timeline: timelinePosition() } : request };
      if (!persistDraft(id, queued, true)) return;
      pendingFiles.current = !task && snapshot.attachments.length ? {
        thread: id, clientId: request.body.clientId, files: snapshot.attachments, caption: !!text.trim(),
      } : null;
      if (accountDraft.enabled) {
        if (delivery) accountDraft.clearSent(delivery);
        else accountDraft.edit("");
        clearedDraftGeneration = accountDraft.captureDelivery().generation;
      }
      nearBottom.current = true;
    }
    const localClientId = typeof request.body.clientId === "string" ? request.body.clientId : undefined;
    if (!request.create && localClientId) markLocalThreadSend(id, localClientId);
    const attempt = { threadId: id, clientId: request.body.clientId };
    sendingRef.current = attempt; setSendingScope(attempt); setError("");
    try {
      const result = await api<Thread>(request.create ? "/threads" : `/threads/${id}/messages`, request.body);
      if (sendingRef.current !== attempt) return;
      const submitted = syncedSubmission.current;
      if (submitted && submitted.clientId === request.body.clientId) {
        accountDraft.clearSent(submitted.delivery);
        syncedSubmission.current = undefined;
      } else if (request.accountDraft) {
        accountDraft.clearSent({ receipt: request.accountDraft });
      }
      const current = currentId.current === id ? draftRef.current : drafts.read(id);
      const sentMedia = new Set((request.body.attachments as { mediaId?: string }[] | undefined)?.map(item => item.mediaId).filter(Boolean) || []);
      const remaining = current.revision === request.revision ? { ...emptyDraft(), mode: current.mode || (task ? request.body.mode as Draft["mode"] : undefined), connectionId: current.connectionId || (task ? request.body.connectionId as string : undefined) } : { ...current, attachments: current.attachments.filter(attachment => !attachment.media || !sentMedia.has(attachment.media.id)), pending: undefined };
      if (request.create) {
        const ownsView = currentId.current === id && viewEpoch.current === sendingView;
        const settled = settleCreatedDraft(current, request.revision, drafts.read(result.id), ownsView);
        persistDraft(id, settled.source);
        if (settled.target) persistDraft(result.id, { ...settled.target, mode: settled.target.mode || request.body.mode as Draft["mode"], connectionId: settled.target.connectionId ?? request.body.connectionId as string | undefined });
        if (ownsView) openThread(result.id);
      } else persistDraft(id, remaining);
      // A notification can confirm the message (and even its reply) before
      // POST returns. Never roll that view back to the queued receipt.
      if (currentId.current === result.id &&
          !(localClientId && recentThreads.current.get(result.id)?.localTextSendClientIds?.includes(localClientId))) {
        threadFetch.current++;
        setThread(result);
        rememberThread(result);
      }
      refreshSafely();
    } catch (e) {
      if (sendingRef.current !== attempt) return;
      const rejected = e instanceof RequestError && e.status >= 400 && e.status < 500 && e.status !== 408 && e.code !== "idempotency_conflict";
      const directoryRejected = rejected && e instanceof RequestError &&
        ["working_directory_changed", "working_directory_unavailable"].includes(e.code);
      if (rejected) {
        if (syncedSubmission.current?.clientId === request.body.clientId) syncedSubmission.current = undefined;
        const current = currentId.current === id ? draftRef.current : drafts.read(id);
        if (directoryRejected) {
          const marked = rejectWorkingDirectory(current, request.body.clientId);
          if (marked !== current) persistDraft(id, marked);
        } else if (current.revision === request.revision && currentId.current === id && viewEpoch.current === sendingView && (!accountDraft.enabled || clearedDraftGeneration === accountDraft.captureDelivery().generation)) {
          if (accountDraft.enabled) accountDraft.edit(typeof request.body.text === "string" ? request.body.text : "");
          persistDraft(id, { ...snapshot, text: accountDraft.enabled ? "" : snapshot.text || String(request.body.text ?? ""), pending: undefined });
        }
      }
      if (currentId.current === id && viewEpoch.current === sendingView) {
        if (rejected && e.code === "group_scope_changed") {
          void loadThread(id).catch(error => { if (currentId.current === id) reportActionError(error); });
        }
        if (currentLocalChat.current === id && directoryRejected && workingDirectoryPath) {
          workingDirectory.reload();
          setError("");
        } else reportActionError(e);
      }
    }
    finally {
      if (!request.create && localClientId) unmarkLocalThreadSend(id, localClientId);
      if (sendingRef.current === attempt) { sendingRef.current = false; setSendingScope(undefined); }
    }
  };
  const react = async (message: Message, emoji: string, active: boolean) => {
    if (!thread) return;
    const id = thread.id, signature = `${id}:${message.id}:${emoji}:${active}`;
    const clientId = actionRequests.current.get(signature) || key(); actionRequests.current.set(signature, clientId);
    setBusy(message.id); setError("");
    try { await api<Thread>(`/threads/${id}/reactions`, { messageId: message.id, emoji, active, clientId }); actionRequests.current.delete(signature); await refresh(); }
    catch (error) { reportActionError(error); } finally { setBusy(""); }
  };
  const setMessagePin = async (messageId: string, pinned: boolean) => {
    if (thread?.kind !== "group" || pinInFlight.current) return;
    const id = thread.id, epoch = viewEpoch.current;
    pinInFlight.current = true;
    setPinBusy(true);
    setError("");
    try {
      await api(`/threads/${id}/pins`, { messageId, pinned, clientId: key() });
      await refresh();
    } catch (error) {
      if (viewEpoch.current === epoch) reportActionError(error);
    } finally {
      pinInFlight.current = false;
      setPinBusy(false);
    }
  };
  // An approved tool call answers in the chat, but the Agent that asked for it stops there.
  // The owner decides when that result is handed back, so nothing runs without a click.
  // A saved failure counts too: the Agent that asked for the call is the one that
  // can decide what to do about it, and an unconfirmed outcome still cannot be passed on.
  const continueWithResult = (run: Run) => {
    if (thread?.kind !== "direct" || run.mode !== "connection" || !["completed", "failed", "blocked"].includes(run.status)) return undefined;
    const connection = data?.connections.find(item => item.id === run.connectionId);
    const contact = contacts.find(item => item.id === run.contactId);
    const receipt = run.remoteReceipt as { toolName?: unknown; protocol?: unknown } | undefined;
    const localWeb = receipt?.protocol === "web" && run.localAgentId !== "dsh";
    if ((!localWeb && connection?.type !== "mcp") || contact?.kind !== "agent" || contact.binding?.type !== "local") return undefined;
    const tool = typeof receipt?.toolName === "string" && receipt.toolName ? translate("messenger.tool.mention.name", { name: receipt.toolName.slice(0, 80) }) : "";
    const settled = run.status === "completed";
    // A blocked call with a receipt did run. Its readback either failed, or was
    // never sent because the scope changed in between.
    const blocked = run.status === "blocked" && Boolean(receipt);
    const readbackUnsent = blocked && run.phase === "readback_blocked";
    return {
      label: translate("messenger.tool.continue.label", { name: contact.name, action: settled
        ? translate("messenger.tool.continue.settled")
        : readbackUnsent ? translate("messenger.tool.continue.readbackUnsent")
        : blocked ? translate("messenger.tool.continue.blocked")
        : translate("messenger.tool.continue.failed") }),
      action: () => void (async () => {
        const id = thread.id;
        if (sendingRef.current) return;
        try {
          await api<Thread>(`/threads/${id}/messages`, { clientId: key(), text: settled
            ? translate("messenger.tool.continue.prompt.settled", { tool })
            : readbackUnsent
              ? translate("messenger.tool.continue.prompt.readbackUnsent", { tool })
              : blocked
                ? translate("messenger.tool.continue.prompt.blocked", { tool })
              : translate("messenger.tool.continue.prompt.failed", { tool }) });
          await refresh();
        } catch (cause) { reportActionError(cause); }
      })(),
    };
  };
  const mutateRun = async (run: Run, action: string, destination = workingProjectId) => {
    if (action === "connection") { setPreferences(true); return; }
    if (action === "details") { setDetails(true); return; }
    if (!thread) return;
    const id = thread.id; setBusy(run.id); setError("");
    const redirect = action === "retry-directory";
    const signature = JSON.stringify([id, run.id, action, run.status, redirect && destination]);
    const clientId = actionRequests.current.get(signature) || key(); actionRequests.current.set(signature, clientId);
    try {
      const continuing = action === "continue-chat";
      await api<Thread>(`/threads/${id}/${continuing ? "reconcile" : redirect ? "retry" : action}`, {
        clientId, runId: run.id, ...(redirect && { retryWorkingProjectId: destination }), ...(continuing ? { continueWithoutReply: true } : {}),
      });
      if (actionRequests.current.get(signature) === clientId) actionRequests.current.delete(signature);
      await refresh();
    }
    catch (e) { reportActionError(e); if (redirect) void checkDirectory(); } finally { setBusy(""); }
  };
  // A supplement says what it will do before it is sent, and never reaches an executor twice.
  const sendAppend = async () => {
    const target = appendTarget, id = currentId.current;
    const snapshot = draftRef.current;
    if (!target || !id) return;
    // One supplement waits its turn: an append already on the wire, a send in progress or an unfinished upload all stop a second one.
    if (appendBlocked({ appendInFlight: appendClaim.current !== undefined, sending: Boolean(sendingRef.current), connected,
      uploading: attachmentUploads.current.has(id), workingDirectoryPending, controlDraft })) return;
    if (snapshot.recoveryError) { setError(snapshot.recoveryError); return; }
    // An unconfirmed earlier send is retried or cleared first, so the same words are never submitted twice.
    if (snapshot.pending) { setError(translate("messenger.error.append.pendingMessage")); return; }
    if (appendMode === "queue" && !appendOptions?.queue.available) { setError(appendOptions?.queue.reason || translate("messenger.error.append.unavailable")); return; }
    // The draft's own files, handoff and reply belong to the chat they were written in; an append cannot carry them.
    const limits = appendScopeLimits({
      mediaAttachments: snapshot.attachments.some(attachment => attachment.media),
      artifactHandoff: Boolean(snapshot.artifactHandoff),
      workspaceFiles: Boolean(snapshot.workspaceFiles?.length),
      replyTo: Boolean(snapshot.replyTo),
    }, target.threadId === id);
    if (limits.length) { setError(appendScopeNote(limits) || ""); return; }
    const text = (accountDraft.enabled ? composerText : snapshot.text).trim();
    if (!text && !snapshot.attachments.length) return;
    // The claim is taken before anything leaves, so a second click cannot dispatch the same words twice.
    const claim = claimAppend(appendClaim.current, { threadId: target.threadId, clientId: key() });
    if (!claim) return;
    const delivery = accountDraft.enabled && text ? accountDraft.captureDelivery() : undefined;
    const sendingView = viewEpoch.current;
    appendClaim.current = claim;
    sendingRef.current = { threadId: id, clientId: claim.clientId }; setSendingScope(sendingRef.current); setAppendInFlight(true);
    setError("");
    try {
      await api<Thread>(`/threads/${target.threadId}/messages`, { clientId: key(), text: appendText(text, target.handler?.handle),
        ...(snapshot.attachments.length ? { attachments: snapshot.attachments.map(attachment => attachment.media ? { mediaId: attachment.media.id } : attachment) } : {}),
        ...(target.threadId === id && snapshot.replyTo ? { replyTo: snapshot.replyTo } : {}) });
      if (delivery?.receipt) accountDraft.clearSent(delivery);
      const current = currentId.current === id ? draftRef.current : drafts.read(id);
      if (current === snapshot) persistDraft(id, { ...current, text: "", forwardedText: undefined, attachments: [],
        ...(target.threadId === id ? { replyTo: undefined } : {}), revision: current.revision + 1 });
      await refresh();
    } catch (cause) {
      if (currentId.current !== id || viewEpoch.current !== sendingView) return;
      // A definite rejection delivered nothing; anything else may have, so the draft stays and the task is checked before resending.
      const rejected = cause instanceof RequestError && cause.status >= 400 && cause.status < 500;
      setError(rejected ? errorText(cause) : translate("messenger.error.append.keptDraft", { reason: errorText(cause) }));
    } finally {
      appendClaim.current = undefined; setAppendInFlight(false); sendingRef.current = false; setSendingScope(undefined);
    }
  };
  // A restored draft can be edited before bootstrap finishes. An early Enter
  // requests feedback only. Never replay a send when the connection returns.
  const [interruptedSubmit, setInterruptedSubmit] = useState(false);
  useEffect(() => { setInterruptedSubmit(false); }, [localChatId, mobileDetail, friendsChat, composerText, draft.revision]);
  const composerDisabled = sending || appendInFlight || uploadingAttachments.includes(selected || "") ||
    !connected || workingDirectoryPending || (needsDirectory && (!appendTarget || appendMode === "reply")) ||
    Boolean(draft.recoveryError) || (selected !== "new" && thread?.id !== selected) || controlDraft ||
    (!draft.pending && !composerText.trim() && !draft.attachments.length);
  const submitComposer = () => {
    if (!connected || workingDirectoryPending) {
      if (!draft.pending && (composerText.trim() || draft.attachments.length)) setInterruptedSubmit(true);
      return;
    }
    if (composerDisabled) return;
    setInterruptedSubmit(false);
    return appendTarget && appendMode !== "reply" ? sendAppend() : send();
  };
  const withdrawFeedback = useActionFeedback();
  const [withdrawingId, setWithdrawingId] = useState("");
  // Wait for the signed-in identity rather than orphaning a receipt under the local-only key.
  const withdrawalOwner = friendDraftScope(friendsState);
  const withdrawalKey = appendThreadId && (withdrawalOwner || (data?.friendsAccountReady === false && !friendsState?.auth?.signedIn && !loading))
    ? "withdraw." + JSON.stringify([withdrawalOwner, appendThreadId]) : undefined;
  const recovery = useMemo(() => withdrawalKey ? pendingWithdrawal(withdrawalKey) : undefined, [withdrawalKey, withdrawalEpoch]);
  const canRestore = !composerText && !draft.text && !draft.attachments.length && !draft.replyTo && !draft.pending &&
    !draft.recoveryError && !draft.artifactHandoff && !draft.workspaceFiles?.length && !accountDraft.changedOnAnotherDevice &&
    !sending && !appendInFlight && !uploadingAttachments.includes(appendThreadId || "");
  const editor = useRef({ withdrawalKey, canRestore, accountDraft });
  editor.current = { withdrawalKey, canRestore, accountDraft };
  const withdrawSupplement = (trigger: HTMLButtonElement, messageId?: string) => {
    const source = appendThreadId, storageKey = withdrawalKey;
    if (!source || !storageKey || withdrawingId || (recovery && (messageId || !canRestore))) return;
    const request = recovery ?? (appendTarget && messageId ? { threadId: appendTarget.threadId, messageId, clientId: key() } : undefined);
    if (!request) return;
    const snapshot = draftRef.current, epoch = viewEpoch.current, session = getFriendsSnapshot().browserAuthEpoch;
    const generation = accountDraft.captureDelivery().generation;
    const sameView = () => mounted.current && viewEpoch.current === epoch && currentId.current === source &&
      editor.current.withdrawalKey === storageKey && getFriendsSnapshot().browserAuthEpoch === session;
    const ownsReceipt = () => pendingWithdrawal(storageKey)?.clientId === request.clientId;
    void withdrawFeedback.run(async () => {
      const pending = pendingWithdrawal(storageKey);
      if (pending?.clientId !== recovery?.clientId || !sameView()) return "idle";
      if (!write(storageKey, request)) { setDraftWarning(true); return "failed"; }
      setWithdrawingId(request.messageId);
      setError("");
      try {
        const result = await api<{ withdrawn: { text: string; replyTo: string | null; attachments: { name: string; text: string }[] } }>(
          `/threads/${encodeURIComponent(request.threadId)}/withdraw`, { clientId: request.clientId, messageId: request.messageId });
        // The task may be in another thread. Its withdrawal need not change the source's updatedAt.
        setAppendResult(prev => prev?.options.target?.threadId === request.threadId ? { ...prev, options: {
          ...prev.options, withdraw: prev.options.withdraw.filter(item => item.messageId !== request.messageId),
        } } : prev);
        const current = editor.current;
        if (sameView() && ownsReceipt() && canRestore && current.canRestore && draftRef.current === snapshot &&
            !sendingRef.current && !attachmentUploads.current.has(source) &&
            generation === current.accountDraft.captureDelivery().generation) {
          const { text, replyTo, attachments } = result.withdrawn;
          const saved = persistDraft(source, { ...snapshot, text: current.accountDraft.enabled ? "" : text, attachments,
            replyTo: request.threadId === source ? replyTo ?? undefined : undefined, revision: snapshot.revision + 1 }, true);
          if (saved) {
            if (current.accountDraft.enabled) current.accountDraft.edit(text);
            write(storageKey, null);
            // Removing or disabling the trigger can leave focus on the document. Respect a move to another control.
            if (document.activeElement === trigger || document.activeElement === document.body) input.current?.focus();
          }
        }
        await refresh();
        return "done";
      } catch (cause) {
        const rejected = cause instanceof RequestError && ([400, 404, 409, 422].includes(cause.status) ||
          (cause.status === 403 && cause.code === "not_a_member"));
        if (rejected && ownsReceipt()) write(storageKey, null);
        if (sameView()) reportActionError(cause);
        return "failed";
      } finally {
        setWithdrawingId("");
      }
    }).finally(() => refreshWithdrawals(value => value + 1));
  };
  const openOriginalTask = async () => {
    const runId = appendOptions?.original.runId, target = appendTarget;
    if (!runId || !target) return;
    setError("");
    try { await api(`/threads/${target.threadId}/reconcile`, { clientId: key(), runId }); await refresh(); }
    catch (cause) { reportActionError(cause); }
  };
  const decide = async (decision: Approval | Thread["decisions"][number], choice: string, onResolved?: (message: string) => void) => {
    const signature = `${decision.id}:${decision.version}:${choice}`, clientId = actionRequests.current.get(signature) || key();
    actionRequests.current.set(signature, clientId); setBusy(decision.id); setError("");
    const command = decision.kind !== "provider_approval" && choice === "revoke" ? { action: "revoke" }
      : decision.webPermission && (choice === "web_always" || choice === "web_hour") ? { choice: "approve", grantDuration: choice }
      : decision.kind !== "provider_approval" && choice === "approve_conversation" ? { choice: "approve", grantDuration: "conversation_exact" } : { choice };
    try {
      await api(`/decisions/${decision.id}`, { ...command, version: decision.version, clientId });
    }
    catch (e) { reportActionError(e); refreshSafely(); setBusy(""); return; }
    onResolved?.(choice === "revoke" ? translate("messenger.decision.revoked") : choice === "reject" ? translate("messenger.decision.rejected") : translate("approvals.relationship.decisionRecorded"));
    try { await refresh(); }
    catch (e) { setError(translate("messenger.decision.refreshFailed", { reason: errorText(e) })); refreshSafely(); }
    finally { setBusy(""); }
  };
  const originalAction = (decision: Thread["decisions"][number]) => {
    const instanceId = decision.providerConnectionId ? serviceOpeners[decision.providerConnectionId] : undefined;
    return instanceId && desktop?.nativeIntegration ? () => {
      void desktop.nativeIntegration!({ kind: "open", instanceId }).catch(e => reportActionError(e));
    } : undefined;
  };
  const filesDisabled = !connected || !selected || uploadingAttachments.includes(selected) || Boolean(draft.pending || draft.recoveryError);
  const addFiles = async (files: File[]) => {
    const id = selected;
    if (!files.length || !id || currentId.current !== id || filesDisabled || attachmentUploads.current.has(id)) return;
    attachmentUploads.current.add(id);
    setUploadingAttachments([...attachmentUploads.current]);
    try {
      setError("");
      await prepareChatFiles(id, files, draftRef.current.attachments, fileOptions, added => {
        const current = currentId.current === id ? draftRef.current : drafts.read(id);
        persistDraft(id, { ...current, attachments: [...current.attachments, ...added], revision: current.revision + 1 });
      });
    } catch (error) {
      if (currentId.current === id) reportActionError(error);
    } finally {
      attachmentUploads.current.delete(id);
      setUploadingAttachments([...attachmentUploads.current]);
    }
  };
  const removeAttachment = (index: number) => {
    const attachment = draftRef.current.attachments[index];
    if (!attachment) return;
    const pending = draftRef.current.pending;
    editDraft({ attachments: draftRef.current.attachments.filter((_, item) => item !== index) });
    input.current?.focus();
    if (attachment.media && !pending) void api(attachmentPath(attachment.media), undefined, "DELETE").catch(() => {});
  };
  const switchScreen = useCallback((value: Screen) => { setAgentActivity(undefined); cancelNotificationRouting(); clearApprovalSelection(); setApprovalMode("pending"); setScreen(value); setMatrixRoomId(null); setMatrixAgent(undefined); setFriendsChat(undefined); setOwnedWorkspace(undefined); setMatrixProfileTrigger(null); setApprovalAgentId(null); setSearch(""); setFilter("all"); setMobileDetail(false); setListHidden(false); setError(""); }, [cancelNotificationRouting, clearApprovalSelection]);

  const openAgentActivity = (conversationId?: string) => {
    if (!matrixAccount) return;
    if (screen === "chats") cancelNotificationRouting();
    else switchScreen("chats");
    setOwnedWorkspace(undefined);
    setAgentActivity({ mxid: matrixAccount.mxid, deviceId: matrixAccount.deviceId, conversationId });
    setMobileDetail(true);
  };
  const closeAgentActivity = () => {
    setAgentActivity(undefined);
    setMobileDetail(false);
  };

  const switchRailScreen = (value: Screen) => {
    if (value === "chats" && screen === "chats" && agentActivityOpen) {
      closeAgentActivity();
      setListHidden(false);
    } else {
      switchScreen(value);
      if (value === "discover") requestAnimationFrame(() => discoveryInput.current?.focus({ preventScroll: true }));
    }
  };
  const labelFocusRequest = labels?.focusRequest;
  useEffect(() => {
    if (!labelFocusRequest) return;
    switchScreen(labelFocusRequest.agents ? "agents" : "contacts");
    setContactSelection(null);
    setProfileId(null);
    setGroupEditor(null);
    setMeOpen(false);
    setFriendsOpen(false);
    setFriendsChat(undefined);
    setFriendsContact(undefined);
  }, [labelFocusRequest, switchScreen]);
  useEffect(() => desktop?.onChanged(event => {
    if (event?.openAgentCardApprovals) switchScreen("approvals");
  }), [desktop, switchScreen]);
  const refreshContacts = async () => {
    try {
      await refreshFeedback.run(async () => {
        setBanner(current => current.refresh ? { message: "", refresh: false } : current);
        await api("/integrations/refresh", { retryAccountSync: accountState?.accountSyncFailed });
        const result = await refreshWorkspace();
        if (accountState?.accountSyncFailed) {
          await refreshFriends({ fresh: true });
          const snapshot = getFriendsSnapshot();
          if (snapshot.error || snapshot.state?.accountSyncFailed) return "failed";
        }
        return result;
      });
    } catch (e) {
      // A provider refresh timeout alone says nothing about workspace health.
      const failure = e instanceof RequestError && workspaceIssue(e);
      if (failure) setIssue(failure);
      else showRefreshError(e);
    }
  };
  const startNotes = () => { setNewChat(false); openThread("new"); requestAnimationFrame(() => input.current?.focus()); };
  const reconnect = () => void reconnecting.run(async () => {
    if (desktop) {
      try { await api("/health"); }
      catch (error) {
        // Re-read the authoritative bootstrap even when restart rejects. Its
        // recovery hint is safe to display and can change between attempts.
        const failure = workspaceIssue(error);
        // IPC rejection or a malformed reply doesn't establish a stopped worker.
        if (failure === "stopped" || failure === "offline" || failure === "credentials" || failure === "restoreFailed")
          await desktop.restart().catch(() => {});
      }
    }
    const result = await refreshWorkspace(false);
    if (result === "done" && getFriendsSnapshot().error) void refreshFriends({ fresh: true });
    return result;
  }).catch(() => {});
  const pair = agentPair(thread);
  const directTitles = useMemo(() => {
    const titles = new Map<string, string>();
    for (const chat of data?.threads ?? []) {
      const ids = agentPair(chat);
      if (ids) titles.set(chat.id, pairTitle(ids, contacts));
    }
    return titles;
  }, [data?.threads, contacts]);
  const sibling = pair && data?.threads.find(item => item.id !== thread?.id &&
    JSON.stringify(agentPair(item)) === JSON.stringify(pair));
  const chatTitle = (chat: ThreadSummary) => pair ? pairTitle(pair, contacts) : chat.kind === "direct" ? contacts.find(c => c.id !== "self" && chat.memberIds?.includes(c.id))?.name || chat.title : chat.title;
  const runningAgents = thread?.runs.filter(run => isProcessingRunStatus(run.status)).length ?? 0;
  const hasQueuedAgents = thread?.runs.some(run => run.status === "queued");
  const directPresence = directContact ? contactStatus(directContact) : undefined;
  const latestDirectRun = thread?.runs.at(-1);
  const directReplySaved = latestDirectRun?.status === "completed" &&
    thread?.messages.some(message => message.role === "assistant" && message.runId === latestDirectRun.id);
  const continuedContext = latestDirectRun?.contextDispatch?.mode === "delta" && latestDirectRun.contextDispatch.receiptState === "completed";
  const directStatus = directPresence && !runningAgents && !hasQueuedAgents && directReplySaved &&
    (directPresence.kind === "working" || directPresence.kind === "configured")
    ? continuedContext ? translate("messenger.status.context.reused") : ""
    : contactPresenceBadge(directContact?.presence?.state)?.label;
  const lastReply = !runningAgents && !hasQueuedAgents ? lastLocalReply(directContact) : "";
  const headerStatus = lastReply ? [
    directContact?.presence?.state === "attention" || continuedContext ? directStatus : "", lastReply,
  ].filter(Boolean).join(" · ") : directStatus ?? (
    thread?.kind === "group" ? (runningAgents ? translate("messenger.status.agents.participating", { count: runningAgents }) : hasQueuedAgents ? translate("runs.activity.waitingAgent.label") : "") :
    runningAgents ? translate("contacts.presence.working") : hasQueuedAgents ? translate("runs.activity.waitingAgent.label") : "");
  const matches = (value: string) => value.toLowerCase().includes(search.trim().toLowerCase());
  const guideName = contacts.find(contact => contact.id === guideContactId)?.name ?? GUIDE_NAME;
  const addressBook = savedContacts(contacts, guideContactId).sort(compareDirectoryContacts);
  const quickAgents = addressBook.filter(isPriorityAgent).slice(0, 3);
  const ownMatrixAgents = addressBook.filter(contact => {
    const runtime = contact.binding?.type === "local" ? contact.binding.localAgentId : undefined;
    return contact.kind === "agent" && !contact.systemRole && contact.availability === "ready" &&
      runtime && isCliAgentId(runtime) &&
      contact.profile?.agentId === runtime && (contact.profile.runtime?.protocol ?? "cli") === "cli" &&
      contact.execution?.agentId === runtime && (contact.execution.runtime?.protocol ?? "cli") === "cli";
  });
  const matrixCardAgents = addressBook.filter(contact => contact.kind === "agent" && !contact.systemRole &&
    !contact.externalGuest && !contact.groupLegacy && contact.federatedVisibility !== "private");
  const shareableFriendAgents = addressBook.filter(contact => {
    if (contact.kind !== "agent" || contact.systemRole || contact.availability !== "ready") return false;
    const binding = contact.binding;
    if (binding?.type === "local") return true;
    if (binding?.type !== "connection") return false;
    const connection = data?.connections.find(item => item.id === binding.connectionId);
    return Boolean(connection && !connection.node && !connection.nativeService &&
      (connection.type === "a2a" || connection.type === "mcp" && contact.chatBackend));
  });
  const shareAgent = (id: string) => {
    setProfileId(null);
    setFriendShare(null);
    setShareAgentId(id);
    setFriendsOpen(true);
  };
  const labelNames = new Map(labels?.snapshot.labels.map(label => [label.id, label.name]));
  const targetLabels = (target?: string) => target && labels?.snapshot.assignments[target]?.map(id => labelNames.get(id)).join(" ") || "";
  const withinLabels = (target?: string, synced?: string[]) => !labels || labels.matches(target, synced);
  const agentPage = screen === "agents";
  const directoryPage = agentPage || screen === "contacts";
  const openDirectory = (mode: true | "add" | "agents") => {
    cancelNotificationRouting();
    setNewChat(false); setMeOpen(false);
    setFriendsContact(undefined); setFriendsLookupCode(undefined);
    setFriendShare(null); setShareAgentId(undefined); setFriendsOpen(mode);
  };
  const newAction = () => {
    if (agentPage) setLocalPicker("local");
    else if (screen === "contacts") openDirectory("add");
    else setNewChat(true);
  };
  const newLabel = agentPage ? translate("profile.agents.add") : screen === "contacts" ? translate("chatlist.newContact") : translate("chatlist.newChat");
  const directory = directoryContacts(contacts, guideContactId);
  const people = directory.filter(c => {
    const target = contactLabelTarget(c.id);
    return c.id !== "self" && withinLabels(target) && matches(`${c.name} ${c.sourceName || ""} ${c.handle} ${c.description} ${targetLabels(target)}`) &&
      c.kind === (agentPage ? "agent" : "human");
  }).sort(compareDirectoryContacts);
  const agentNameCounts = new Map<string, number>();
  for (const c of directory) {
    if (c.kind === "agent") agentNameCounts.set(c.name, (agentNameCounts.get(c.name) || 0) + 1);
  }
  const pinnedGuide = people.find(c => c.id === guideContactId);
  const directoryPin = (c: Contact) => friendsState?.localOwnedWorkspaceId
    ? conversationOrganization.directory.get(`${c.kind === "agent" ? "directory" : "directory-person"}/${friendsState.localOwnedWorkspaceId}/${c.id}`) : undefined;
  const myAgents = people.filter(c => c.kind === "agent" && c.id !== pinnedGuide?.id);
  const pinnedPeople = people.filter(c => directoryPin(c)?.pinned);
  const directoryAgents = myAgents.filter(c => !directoryPin(c)?.pinned);
  const available = directoryAgents.filter(c => agentDirectoryGroup(c) === "ready");
  const humanContacts = people.filter(c => c.kind === "human" && !directoryPin(c)?.pinned);
  const inactive = directoryAgents.filter(c => agentDirectoryGroup(c) === "offline");
  const setup = directoryAgents.filter(c => agentDirectoryGroup(c) === "setup");
  const contactRow = (person: Contact) => <ContactDirectoryRow key={person.id} contact={person}
    pin={directoryPin(person)} organization={conversationOrganization} sourceName={localSource?.name} distinguish={(agentNameCounts.get(person.name) || 0) > 1}
    selected={contactId === person.id} onOpen={() => { setContactId(person.id); setMobileDetail(true); }} onChat={() => void startChat(person)} />;
  const showGroupedResults = Boolean(search.trim()) || hasLabelFilter || available.length === 0;
  const agentGroup = (id: "offline" | "setup", title: string, items: Contact[]) =>
    <AgentDirectoryDisclosure title={title} count={items.length} testId={`im-agent-group-${id}`}
      open={showGroupedResults || items.some(contact => contact.id === contactId)}>
      {items.map(contactRow)}
    </AgentDirectoryDisclosure>;
  const allMatrixRooms = (matrix.snapshot?.rooms ?? []).filter(room => room.id !== communityId || matchesCommunityAccount);
  const isOfficialMatrixRoom = (roomId: string) => Boolean(matchesCommunityAccount && communityId === roomId || welcomeRoom?.roomId === roomId);
  const matrixSearch = (room: MatrixRoomSummary) => `${matrixRoomName(room, true, isOfficialMatrixRoom(room.id))} ${room.title} ${room.peerMxid || ""}`;
  const matrixConversations: ConversationEntry[] = matrixAccount && screen === "chats" ? [
    ...allMatrixRooms.filter(room => room.encrypted && room.membership === "join" &&
      (room.kind !== "contact" || (room.accepted && !room.primaryContactRoomId))).map((room): ConversationEntry => ({
        id: JSON.stringify(["matrix", matrixAccount.mxid, room.id]), testId: "matrix-room-row",
        preferenceKey: room.id === communityId ? "service/community" : undefined,
        title: matrixRoomName(room, true, isOfficialMatrixRoom(room.id)), searchTerms: `${matrixSearch(room)} ${room.lastMessage || ""}`,
        kind: room.kind === "group" ? "group" : "human", contact: room.kind === "group" ? undefined : matrixPeer(room),
        updatedAt: room.updatedAt, preview: room.lastMessage, fallback: translate("chatlist.preview.empty"),
        encrypted: room.kind === "group" && room.encrypted, members: groupPortraits(room, matrixAccount.mxid),
        selected: matrixRoomId === room.id, onOpen: () => openMatrixRoom(room.id),
      })),
    ...matrix.agentConversations.map((row): ConversationEntry => {
      const room = allMatrixRooms.find(item => item.id === (row.groupRoomId ?? row.roomId));
      const peer = room ? matrixRoomName(room, true, isOfficialMatrixRoom(room.id)) : row.groupRoomId ? translate("matrixconversations.agent.groupLabel") : translate("matrixagents.chat.friendAgent");
      return {
        id: JSON.stringify(["matrix-agent", matrixAccount.mxid, row.roomId, row.targetKey, row.groupRoomId]),
        testId: "matrix-agent-chat-row", title: row.name, searchTerms: peer, kind: "agent", updatedAt: row.updatedAt,
        contact: { id: row.publicationId, kind: "agent", name: row.name, color: row.avatar?.palette ?? "teal", avatar: row.avatar },
        fallback: translate("chatlist.preview.unavailable"), selected: matrixAgent?.roomId === row.roomId && matrixAgent.targetKey === row.targetKey && matrixAgent.groupRoomId === row.groupRoomId,
        onOpen: () => openMatrixAgent(row),
      };
    }),
  ] : [];
  const friendsActorCode = friendsState?.profile?.code;
  const friendPreviews = friendsActorCode && friendsState?.origin
    ? pendingFriendPreviews(friendsActorCode, friendsState.origin) : { direct: new Map(), groups: new Map() };
  const ownedPreviews = new Map<string, string>();
  for (const row of ownedOutbox) {
    const text = row.text.trim();
    if (!text) continue;
    ownedPreviews.set(JSON.stringify([row.sourceId, row.agentId, row.threadId]), text);
  }
  void friendOutboxTick;
  const cloudActor = friendsActorCode && friendsState?.auth?.signedIn && friendsState.cloudAgents && !friendsOffline ? friendsActorCode : undefined;
  useEffect(() => { if (cloudOwner !== cloudActor) setCloudOwner(undefined); }, [cloudActor, cloudOwner]);
  const createWithAPI = () => { setNewChat(false); setLocalPicker(null); setPreferences(false); setNativeAgent("new"); };
  const draftScope = friendsError ? undefined : friendDraftScope(friendsState);
  const showFriendDraft = Boolean(friendDraft && friendDraft.scope === draftScope &&
    friendDraft.threadId === thread?.id && friendDraft.threadId === selected && screen === "chats" &&
    !friendsOpen && !friendsChat && !matrixRoomId && !matrixAgent && !preferences && !meOpen && !newChat && !localPicker);
  const closeFriendDraft = useCallback(() => setFriendDraft(undefined), []);
  useEffect(() => {
    if (friendDraft && !showFriendDraft) closeFriendDraft();
  }, [closeFriendDraft, friendDraft, showFriendDraft]);
  const matrixContacts = allMatrixRooms.filter(isEstablishedMatrixContact);
  const matrixContactScope = matrixAccount ? JSON.stringify([matrixAccount.mxid, matrixAccount.deviceId]) : undefined;
  useMatrixContactLabelNames(matrixContactScope, matrixContacts);
  useEffect(() => { setShowArchivedContacts(false); }, [matrixContactScope, friendsActorCode]);
  const matrixCardContacts = matrixContacts.filter(room => !room.contactRemovalPending).flatMap(room => {
    const card = readMatrixContactCard({ name: matrixCardText(matrixRoomName(room, false), 80), mxid: room.peerMxid });
    return card ? [{ ...card, alias: room.alias }] : [];
  });
  const acceptedFriends = new Map((friendsState?.relationships ?? [])
    .filter(item => item.state === "accepted").map(item => [item.person.code, item]));
  const officialFriends = new Map([...acceptedFriends].map(([code, item]) => [code, item.person]));
  for (const item of friendsState?.socialContacts || []) {
    if (item.canMessage) officialFriends.set(item.person.code, item.person);
  }
  const friendPreferences = new Map(friendsState?.contactPreferences?.map(value => [value.code, value]));
  const cloudBot = friendsActorCode && friendsState?.cloudBot?.id === PILE_IN_AI_ID &&
    friendsState.cloudBot.hosted ? friendsState.cloudBot : undefined;
  const cloudContact = useMemo(() => ({ code: PILE_IN_AI_ID, name: GUIDE_NAME }), []);
  const refreshBot = useCallback(() => { void refreshFriends({ fresh: true }); }, [refreshFriends]);
  const canReport = friendsActorCode && supportsFeedback(friendsState?.officialFeedback, friendsState?.origin);
  useWarmInbox();
  useWarmFeedback(canReport ? friendsActorCode : undefined);
  const sameAccount = friendsChat && friendsChat.actorCode === friendsActorCode && friendsChat.origin === friendsState?.origin;
  const activeGroupId = sameAccount ? friendsChat.groupId : undefined;
  const activeFriend = sameAccount && friendsChat.code
    ? cloudBot && friendsChat.code === cloudContact.code ? cloudContact : canReport && friendsChat.code === feedbackContact.code ? feedbackContact : officialFriends.get(friendsChat.code) ?? friendsState?.devicePeers?.find(peer => peer.code === friendsChat.code) : undefined;
  useEffect(() => {
    if (friendsChat && !activeFriend && !activeGroupId) {
      pendingReadOpen.current = undefined;
      setFriendsChat(undefined);
      setMobileDetail(false);
    }
  }, [friendsChat, activeFriend, activeGroupId]);

  const openPeer = (actorCode: string, target: { code: string } | { groupId: string }) => {
    cancelNotificationRouting();
    viewEpoch.current += 1;
    setAgentActivity(undefined);
    setMatrixRoomId(null);
    setMatrixAgent(undefined);
    setMatrixProfileTrigger(null);
    setFriendsOpen(false);
    setFriendsContact(undefined);
    setFriendsLookupCode(undefined);
    setFriendShare(null);
    setShareAgentId(undefined);
    setOwnedWorkspace(undefined);
    setError("");
    setFriendsChat({ actorCode, origin: friendsState?.origin, ...target });
    setScreen("chats");
    setMobileDetail(true);
    if (screen !== "chats" || filter === "agent") { setSearch(""); setFilter("all"); }
  };

  const openFriendGroup = (actor: string, groupId: string, ready?: () => void) => {
    releaseRestoredReads();
    pendingReadOpen.current = { key: "group/" + groupId, ready };
    openPeer(actor, { groupId });
  };

  const openFriendChat = (person: { code: string }, ready?: () => void) => {
    releaseRestoredReads();
    const device = friendsState?.devicePeers?.some(peer => peer.code === person.code);
    if (!friendsActorCode || (!device && !officialFriends.has(person.code) && !(canReport && person.code === feedbackContact.code) && !(cloudBot && person.code === cloudContact.code))) return;
    const key = `direct/${person.code}`;
    // The list supplies its own captured version. Contact entry points need the same explicit open.
    pendingReadOpen.current = device || person.code === cloudContact.code || person.code === feedbackContact.code ? undefined : { key, ready: ready ?? (activeFriend?.code !== person.code ? conversationReading.prepareOpen(key) : undefined) };
    openPeer(friendsActorCode, { code: person.code });
  };

  for (const person of officialFriends.values()) {
    const preferences = friendPreferences.get(person.code);
    if (preferences?.hidden || person.code === friendsActorCode) continue;
    const card = readMatrixContactCard({ name: matrixCardText(person.name, 80), friendCode: person.code });
    if (card) matrixCardContacts.push({ ...card, alias: preferences?.alias });
  }
  const directInbox: NonNullable<FriendsState["friendInbox"]>["direct"] = friendInbox?.direct ?? (friendsState?.socialContacts ?? []).flatMap(contact =>
    contact.canMessage && contact.lastMessageAt ? [{ code: contact.person.code, lastMessageAt: contact.lastMessageAt, unread: false }] : []);
  const indexedDirect = new Map(directInbox.map(item => [item.code, item]));
  for (const code of officialFriends.keys()) {
    const preference = conversationOrganization.preferences?.get(`direct/${code}`);
    const acceptedAt = Date.parse(acceptedFriends.get(code)?.updatedAt ?? "");
    if (!indexedDirect.has(code) && (conversationOrganization.positions.has(`direct/${code}`) || (Number.isFinite(acceptedAt) && !friendPreferences.get(code)?.hidden) ||
        preference?.pinned || preference?.archived || preference?.muted || conversationReading.read(`direct/${code}`)?.manualUnread)) {
      indexedDirect.set(code, { code, lastMessageAt: 0, unread: false });
    }
  }
  for (const code of friendPreviews.direct.keys()) {
    if (!indexedDirect.has(code) && officialFriends.has(code) && !friendPreferences.get(code)?.hidden) {
      indexedDirect.set(code, { code, lastMessageAt: 0, unread: false });
    }
  }
  const socialConversations: ConversationEntry[] = friendsActorCode && screen === "chats" ? [...indexedDirect.values()].flatMap(({ code, lastMessageAt, unread, preview }) => {
    const person = officialFriends.get(code);
    if (!person) return [];
    const title = friendPreferences.get(code)?.alias || person.name;
    const acceptedAt = Date.parse(acceptedFriends.get(code)?.updatedAt ?? "");
    const showWelcome = Number.isFinite(acceptedAt) && lastMessageAt < acceptedAt;
    const pendingPreview = friendPreviews.direct.get(code);
    const pendingAt = pendingPreview ? Date.parse(pendingPreview.createdAt) || 0 : 0;
    const updatedAt = showWelcome ? acceptedAt : lastMessageAt;
    return [{ id: JSON.stringify(["friends-social", friendsActorCode, code]), testId: `friends-social-chat-${code}`,
      preferenceKey: `direct/${code}`,
      title, searchTerms: `${person.name} ${code}`, kind: "human", updatedAt: Math.max(updatedAt, pendingAt), unread,
      contact: friendPersonPortrait(code, title),
      preview: previewLabel(pendingPreview ? { kind: "text", text: pendingPreview.text, mine: true } : preview, friendsState?.origin),
      messageAt: Math.max(lastMessageAt, pendingAt),
      selected: activeFriend?.code === code,
      onOpen: ready => openFriendChat(person, ready),
    }];
  }) : [];
  const deviceConversations: ConversationEntry[] = (friendsState?.devicePeers ?? []).flatMap(peer => {
    const pendingPreview = friendPreviews.direct.get(peer.code);
    if (peer.lastMessageAt === undefined && !peer.unread && !pendingPreview) return [];
    const pendingAt = pendingPreview ? Date.parse(pendingPreview.createdAt) || 0 : 0;
    return [{ id: peer.code, sourceId: sourceFilter.peerIds.get(peer.code), deviceOnly: true, testId: "device-chat-" + peer.code, preferenceKey: peer.preferenceKey, title: peer.name, kind: "human",
      updatedAt: Math.max(peer.lastMessageAt ?? 0, pendingAt), unreadCount: peer.unreadCount ?? (peer.unread ? 1 : 0),
      online: peer.online, portrait: <DeviceIcon kind={peer.kind} />,
      preview: pendingPreview ? previewLabel({ kind: "text", text: pendingPreview.text, mine: true }) : previewLabel(peer.preview),
      messageAt: pendingAt,
      selected: activeFriend?.code === peer.code, onOpen: () => openFriendChat(peer) }];
  });
  const botContact = contacts.find(c => c.id === guideContactId);
  const botFeedback = canReport ? () => {
    setBotTemplate(false); setProfileId(null); openFriendChat(feedbackContact);
  } : undefined;
  const showBotWelcome = selected === guideThreadId && directContact?.systemRole === "guide" &&
    thread?.messages.length === 1 && thread.messages[0]?.botWelcome && !thread.runs.length &&
    !data?.workspace?.onboardingCompleted && !pendingClientId;
  const welcomeCard = botContact && !data?.workspace?.onboardingCompleted ? <BotWelcome
    onExplore={() => setBotTemplate(true)} onConnect={() => setLocalPicker("local")}
    model={botContact.execution?.model || data?.workspace?.guide?.providerName || undefined}
    onModel={() => botContact.binding ? setContactEditor(botContact) : setNativeAgent(botContact)}
    onFeedback={botFeedback} /> : undefined;
  const serviceChats: ConversationEntry[] = [];
  if (cloudBot?.hosted) serviceChats.push({
    id: JSON.stringify(["cloud-bot", friendsActorCode]), testId: "im-cloud-bot", kind: "agent",
    title: `${GUIDE_NAME} · ${translate("webchat.hosted.label")}`, searchTerms: `Scout ${cloudBot.hosted.providerLabel}`,
    updatedAt: cloudBot.lastTurn?.at ?? 0, preview: cloudBot.lastTurn?.text ?? translate("webchat.empty.intro", { name: GUIDE_NAME }),
    unreadCount: cloudBot.unreadCount, readSequence: cloudBot.readSequence, preferenceKey: "agent/" + cloudBot.id,
    portrait: <FeedbackPortrait />, selected: activeFriend === cloudContact,
    onOpen: () => openFriendChat(cloudContact),
  });
  if (canReport && friendsState?.feedbackAt) serviceChats.push({
    id: JSON.stringify(["pip", friendsActorCode]), testId: "feedback-contact", title: feedbackContact.name, kind: "agent",
    searchTerms: "feedback 产品反馈 產品回饋 フィードバック", updatedAt: friendsState?.feedbackAt ?? 0, preview: previewLabel(friendsState?.feedbackPreview),
    preferenceKey: "service/pip", portrait: <FeedbackPortrait />, selected: activeFriend?.code === feedbackContact.code,
    onOpen: () => openFriendChat(feedbackContact),
  });
  if (communityId && friendsActorCode && desktop && !leftCommunity &&
      !allMatrixRooms.some(room => room.id === communityId && room.membership === "join" && room.encrypted)) {
    serviceChats.push({
      id: JSON.stringify(["community", friendsActorCode]), testId: "im-community", title: translate("timeline.officialGroupName"), kind: "group",
      preferenceKey: "service/community", updatedAt: 0, selected: openingGroup,
      onOpen: () => {
        openMatrixRoom(communityId);
        if (managedMatrixProfile && matrix.snapshot?.state === "signed-out") void managedMatrix.connect().catch(() => {});
      },
    });
  }
  // The navigation badge still needs remote read state outside the chat list.
  const receivedConversations: ConversationEntry[] = desktop && friendsActorCode ? receivedIndex.chats.map(item => ({
    id: JSON.stringify(["received-agent", friendsActorCode, item.conversationId]), testId: `im-received-chat-${item.conversationId}`,
    preferenceKey: `shared/${item.conversationId}`, title: item.agent.name, searchTerms: item.owner.name, kind: "agent",
    contact: sharedAgentPortrait(item.agent), preview: previewLabel(item.preview), messageAt: item.preview?.at ?? 0,
    fallback: translate(item.preview === null ? "chatlist.preview.empty" : "chatlist.preview.unavailable"), updatedAt: item.conversationUpdatedAt ?? item.createdAt, selected: false,
    readSequence: item.readSequence, unread: (conversationReading.unreadCount(`shared/${item.conversationId}`, item.readSequence, item.readBaseline) ?? 0) > 0,
    onOpen: () => {
      cancelNotificationRouting();
      const current = conversationReading.read(`shared/${item.conversationId}`);
      void desktop.openReceivedAgentCard?.({ actorCode: friendsActorCode, conversationId: item.conversationId, url: item.url,
        ...(current?.manualUnread && { openReadVersion: current.version }) })
        .catch(error => setError(error instanceof Error ? error.message : translate("messenger.error.session.unopenable")));
    },
  })) : [];
  const openOwnedWorkspace = (chat?: OwnedWorkspaceTarget) => {
    releaseRestoredReads();
    if (!ownedWorkspaceAccount) return;
    cancelNotificationRouting();
    setLocalDetail(undefined);
    setOwnedWorkspace({ account: ownedWorkspaceAccount, chat });
    if (chat) {
      setAgentActivity(undefined);
      setMatrixRoomId(null);
      setMatrixAgent(undefined);
      setMatrixProfileTrigger(null);
      setFriendsChat(undefined);
      setRoomieOpen(false);
      setError("");
      setMobileDetail(true);
    }
  };
  const remotePeople = !directoryPage || hasLabelFilter ? [] : remoteSources.flatMap(source => source.contacts.flatMap(person => {
    if (person.kind !== (agentPage ? "agent" : "human") || !matches(person.name + " " + source.name)) return [];
    const slot = conversationOrganization.directory.get(`${person.kind === "agent" ? "directory" : "directory-person"}/${source.id}/${person.id}`);
    const row = <DirectoryRow key={source.id + "/" + person.id} source={source} person={person} organization={conversationOrganization} open={() => {
      if (!ownedWorkspaceAccount) return;
      if (person.kind !== "agent" || !source.agents.includes(person.id)) {
        setSourceNotice({ account: ownedWorkspaceAccount, source: source.id, name: person.name });
        return;
      }
      const latest = ownedThreadIndex.threads.find(item => item.sourceId === source.id && item.agentId === person.id);
      setScreen("chats");
      setSearch("");
      setFilter("all");
      openOwnedWorkspace({ sourceId: source.id, sourceName: source.name, agentId: person.id, threadId: latest?.id, title: latest?.title ?? person.name });
    }} />;
    return [{ row, order: slot?.pinned ? slot.order : undefined, name: person.name, key: source.id + "/" + person.id }];
  })).sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
  const pinnedDirectory = [...pinnedPeople.map(person => ({ row: contactRow(person), order: directoryPin(person)!.order })),
    ...remotePeople.filter(item => item.order !== undefined)].sort((a, b) => a.order! - b.order!);
  const accountRows = localSource && directoryPage ? [
    ...remotePeople.filter(item => item.order === undefined),
    ...people.filter(person => !directoryPin(person)?.pinned).map(person => ({
      row: contactRow(person), name: person.name, key: localSource.id + "/" + person.id,
    })),
  ].sort((a, b) => a.name.localeCompare(b.name, "zh-CN") || a.key.localeCompare(b.key)).map(item => item.row)
    : remotePeople.filter(item => item.order === undefined).map(item => item.row);
  const ownedUnread = (item: (typeof ownedThreadIndex.threads)[number]) =>
    conversationReading.unreadCount(`workspace/${item.sourceId}/${item.id}`, item.readSequence, item.readBaseline);
  // An account conversation replaces its local execution thread in the list.
  // Count the same reply sequence in the rail, including the account-wide Scout.
  const localUnread = localThreads.reduce((sum, item) => {
    const account = localAccountThreads.get(item.id);
    const count = account ? ownedUnread(account) :
      conversationReading.unreadCount(item.conversationPreferenceKey, item.readSequence, item.readBaseline, item.unreadCount);
    return sum + (count ?? 0);
  }, 0);
  const accountTitle = (item: (typeof ownedThreadIndex.threads)[number]) =>
    item.accountKind === "scout" && item.title === "Scout" ? GUIDE_NAME : item.title;
  const ownedConversations: ConversationEntry[] = ownedWorkspaceAccount && ownedWorkspaceActor ? ownedThreadIndex.threads
    .filter(item => item.accountKind || item.sourceId !== friendsState?.localOwnedWorkspaceId)
    .map(item => {
      const pending = ownedPreviews.get(JSON.stringify([item.sourceId, item.agentId, item.id]));
      const pendingAt = pending ? Date.now() : 0;
      return {
      id: JSON.stringify(["owned-workspace", ownedWorkspaceAccount, item.sourceId, item.id]),
      testId: `im-owned-chat-${item.sourceId}-${item.id}`, preferenceKey: `workspace/${item.sourceId}/${item.id}`,
      title: accountTitle(item), searchTerms: item.sourceName,
      kind: item.accountKind === "group" || item.accountKind === "human" ? item.accountKind : "agent", updatedAt: Math.max(item.updatedAt, pendingAt),
      members: item.accountKind === "group" ? (item.sourceId === friendsState?.localOwnedWorkspaceId
        ? groupAvatarMembers(localGroups.get(item.id)?.memberIds, contacts)
        : item.avatarMembers?.map(code => friendPersonPortrait(code === ownedWorkspaceActor ? "self" : code))) : undefined,
      online: item.online, portrait: item.accountKind !== "group" && item.appearance ? <SyncedAgentAvatar name={item.title} appearance={item.appearance} actorCode={ownedWorkspaceActor}
        sourceId={item.sourceId} agentId={item.agentId} /> : undefined,
      sourceId: item.accountKind === "scout" ? undefined : item.sourceId,
      preview: pending ? previewLabel({ kind: "text", text: pending, mine: true }) : previewLabel(ownedPreview(item.preview)),
      messageAt: pending ? pendingAt : item.preview?.at ?? 0,
      fallback: translate(item.preview === null ? "chatlist.preview.empty" : "chatlist.preview.unavailable"),
      readSequence: item.readSequence, unreadCount: ownedUnread(item),
      selected: ownedWorkspaceChat?.sourceId === item.sourceId && ownedWorkspaceChat?.threadId === item.id,
      onOpen: ready => {
        pendingReadOpen.current = { key: `workspace/${item.sourceId}/${item.id}`, ready };
        openOwnedWorkspace({ sourceId: item.sourceId, sourceName: item.sourceName, agentId: item.agentId, threadId: item.id, title: accountTitle(item) });
      },
    }; }) : [];
  const routedKeys = new Set(ownedConversations.map(item => item.preferenceKey));
  const otherDesktopChats: ConversationEntry[] = ownedWorkspaceAccount ? remoteSources.flatMap(source =>
    source.chats.flatMap((row): ConversationEntry[] => {
      const key = `workspace/${source.id}/${row.id}`;
      if (routedKeys.has(key)) return [];
      return [{ id: key, preferenceKey: key, testId: `im-desktop-chat-${source.id}-${row.id}`, title: row.name,
        kind: row.kind === "group" ? "group" : row.peerKind, updatedAt: row.updatedAt, searchTerms: source.name,
        contact: row.peerKind && { name: row.name, color: "teal", kind: row.peerKind },
        sourceId: source.id, fallback: translate("chatlist.preview.unavailable"), messageAt: 0, selected: false,
        readSequence: row.readSequence, unreadCount: conversationReading.unreadCount(key, row.readSequence, row.readBaseline),
        onOpen: () => setSourceNotice({ account: ownedWorkspaceAccount, source: source.id, name: row.name }) }];
    })) : [];
  const friendsGroups: ConversationEntry[] = friendsActorCode && screen === "chats" ? (friendsState?.rooms ?? []).flatMap(room => {
    if (room.membership !== "joined") return [];
    const pendingPreview = friendPreviews.groups.get(room.id);
    const pendingAt = pendingPreview ? Date.parse(pendingPreview.createdAt) || 0 : 0;
    return [{ id: JSON.stringify(["friends-group", friendsActorCode, room.id]), testId: `im-friends-group-${room.id}`,
      preferenceKey: `group/${room.id}`, title: room.title, kind: "group", updatedAt: Math.max(room.lastMessageAt ?? 0, pendingAt),
      preview: pendingPreview ? previewLabel({ kind: "text", text: pendingPreview.text, mine: true }) : previewLabel(room.preview),
      messageAt: pendingAt,
      unread: friendInbox?.groupUnread.includes(room.id),
      members: room.avatarMembers?.map(code => friendPersonPortrait(code === friendsActorCode ? "self" : code)),
      selected: activeGroupId === room.id,
      onOpen: ready => openFriendGroup(friendsActorCode, room.id, ready),
    }];
  }) : [];
  const friendLabelsSet = friendsState?.contactLabelsSet ? new Set(friendsState.contactLabelsSet) : undefined;
  const roomsById = new Map(matrixContacts.map(room => [room.id, room]));
  const allFriends = friendDirectory([
    ...friendsActorCode ? [...officialFriends.values()].flatMap(person => {
      const preferences = friendPreferences.get(person.code);
      return preferences?.hidden ? [] : [{
        kind: "friend" as const, account: friendsActorCode, origin: friendsState?.origin,
        id: person.code, name: preferences?.alias || person.name, originalName: person.name,
        favorite: preferences?.favorite, accepted: acceptedFriends.has(person.code),
      }];
    }) : [],
    ...matrixAccount ? matrixContacts.filter(room => !room.contactRemovalPending)
      .map(room => ({
        kind: "matrix" as const, account: matrixAccount.mxid, deviceId: matrixAccount.deviceId, roomId: room.id,
        id: room.peerMxid, name: matrixRoomName(room), originalName: matrixRoomName(room, false),
        favorite: room.contactPreferences?.pinned, archived: room.contactPreferences?.archived,
      })) : [],
  ]);
  const directoryFriends = allFriends.filter(friend => !friend.archived);
  const matchingFriends = screen === "contacts" ? allFriends.filter(friend => {
    if (friend.kind === "matrix") {
      const room = roomsById.get(friend.roomId)!;
      const labels = room.contactPreferences?.labels;
      const target = labels === undefined ? matrixLabelTarget(friend.account, friend.id) : undefined;
      return withinLabels(target, labels) && matches(`${friendSearchText(friend)} ${room.title} ${labels?.join(" ") ?? targetLabels(target)}`);
    }
    const preferences = friendPreferences.get(friend.id);
    const labelsSet = hasSyncedContactLabels(preferences, friendLabelsSet?.has(friend.id));
    const target = labelsSet ? undefined : friendLabelTarget(friend.origin, friend.account, friend.id);
    return withinLabels(target, preferences?.labels) &&
      matches(`${friendSearchText(friend)} ${targetLabels(target)} ${preferences?.labels.join(" ") ?? ""}`);
  }) : [];
  const taggedMatrixAgents = new Map<string, (typeof matrix.agentConversations)[number]>();
  if (agentPage && (hasLabelFilter || search.trim()) && matrixAccount) {
    for (const agent of matrix.agentConversations) {
      const target = matrixAgentLabelTarget(matrixAccount.mxid, agent.roomId, agent.targetKey);
      if (!target || !labels?.snapshot.assignments[target]?.length ||
          !withinLabels(target) || !matches(`${agent.name} ${targetLabels(target)}`)) continue;
      const current = taggedMatrixAgents.get(target);
      if (!current || current.updatedAt < agent.updatedAt) taggedMatrixAgents.set(target, agent);
    }
  }
  const initialGroupMembers = groupEditor === "promote" && screen === "chats" && thread?.kind === "direct" ? thread.memberIds?.filter(id => id !== "self") : [];
  const activeGroup = groupEditor && typeof groupEditor !== "string" ? groupEditor : undefined;
  const editingThread = activeGroup && groupDetail?.id === activeGroup.id ? groupDetail : thread;
  const groupMemberIds = new Set(activeGroup
    ? (editingThread?.id === activeGroup.id ? editingThread.memberIds : activeGroup.memberIds)
    : initialGroupMembers);
  const groupContacts = groupEditor ? [...addressBook, ...contacts.filter(contact =>
    (groupMemberIds.has(contact.id) || (activeGroup && contact.externalGuest)) &&
    !addressBook.some(person => person.id === contact.id)
  )] : [];
  const openDirectoryChat = (friend: DirectoryFriend) => {
    if (friend.kind === "matrix") openMatrixRoom(friend.roomId);
    else openFriendChat({ code: friend.id });
  };
  const startFriendConversation = async (friends: DirectoryFriend[], title: string, clientId: string) => {
    const first = friends[0];
    if (!first || friends.some(item => item.kind !== first.kind || item.account !== first.account ||
        (friends.length > 1 && !canInvite(item)))) throw new Error(translate("messenger.error.friend.relationshipChanged"));
    if (friends.length === 1 && !canInvite(first)) openDirectoryChat(first);
    else if (first.kind === "matrix") {
      const result = await matrix.act({ action: "group-create", title, members: friends.map(f => f.id),
        expectedAccount: first.account, expectedDeviceId: first.deviceId }).catch((error: unknown) => {
        // Matrix room creation has no client id. A missing receipt can still mean success.
        throw new Error([errorText(error), translate("contacts.group.checkChats")].join(" "));
      });
      if (!result.activeRoomId) throw new Error(translate("contacts.group.checkChats"));
      openMatrixRoom(result.activeRoomId);
    } else {
      const { room } = await api<{ room: { id: string } }>("/friends", {
        action: "group-create", title, people: friends.map(f => f.id), clientId, expectedProfileCode: first.account,
      });
      openFriendGroup(first.account, room.id);
      void refreshFriends({ fresh: true });
    }
    setGroupEditor(null);
  };
  const sendGroupFriendInvite = async (friend: DirectoryFriend, text: string, clientId: string) => {
    const current = directoryFriends.find(item => canInvite(item) && friendKey(item) === friendKey(friend));
    if (!current) throw new Error(translate("messenger.error.friend.relationshipChanged"));
    if (current.kind === "matrix") {
      await matrix.act({ action: "send", roomId: current.roomId, text, transactionId: clientId, expectedAccount: current.account, expectedDeviceId: current.deviceId });
    } else {
      await api("/friends", { action: "send", code: current.id, text, clientId, expectedProfileCode: current.account });
    }
  };
  const archivedContactCount = matchingFriends.filter(friend => friend.archived).length;
  const shownFriends = matchingFriends.filter(friend => showArchivedContacts || !friend.archived);
  const selectedMatrixContact = contactSelection?.kind === "matrix" ? matrixContacts.find(room => room.peerMxid === contactSelection.id) : undefined;
  const activeMatrixRoom = allMatrixRooms.find(room => room.id === matrixRoomId);
  const matrixAgentChannel = matrixAgent && allMatrixRooms.find(room => room.id === matrixAgent.roomId &&
    room.kind === "contact" && room.encrypted && room.membership === "join" && room.accepted && room.peerMembership !== "leave");
  const matrixAgentOwner = matrixAgentChannel?.peerMxid ? {
    name: matrixRoomName(matrixContacts.find(room => room.peerMxid === matrixAgentChannel.peerMxid) ?? matrixAgentChannel),
    mxid: matrixAgentChannel.peerMxid,
  } : undefined;
  const matrixContactIds = new Set(matrixContacts.map(room => room.peerMxid));
  const matrixProfileOpen = screen === "chats" && matrixProfileTrigger && matrixProfileTrigger.roomId === activeMatrixRoom?.id;
  const matrixProfile = matrixProfileOpen && matrixProfileTrigger ?
    matrixContacts.find(room => room.peerMxid === matrixProfileTrigger.peer) : undefined;
  const matrixProfileRelationship = matrixProfileTrigger ? allMatrixRooms.filter(room => room.kind === "contact" &&
    room.peerMxid === matrixProfileTrigger.peer).find(room => isEstablishedMatrixContact(room) ||
      isMatrixInvitation(room) || isMatrixOutgoingRequest(room)) : undefined;
  const friendInvitationCount = (matrix.snapshot?.rooms.filter(isMatrixInvitation).length ?? 0) +
    (friendsState?.relationships.filter(item => item.state === "pending" && item.direction === "incoming").length ?? 0);
  const modelSwitcher = (person?: Contact) => person?.binding?.type === "local" && person.binding.localAgentId === "dsh" &&
    <button type="button" className="dsh-switch" aria-haspopup="dialog" data-testid="dsh-switch" onClick={() => setNativeAgent(person)}
      title={person.providerName} aria-label={[translate("catalog.dshModel"), person.providerName].filter(Boolean).join(" · ")}>
      <Cpu size={15} aria-hidden="true" /><span>{person.providerName || translate("catalog.dshModel")}</span>
    </button>;
  const permissions = (id: string, person?: Contact) => data?.webPermissions && person?.binding?.type === "local" &&
    <WebPermissions key={id} threadId={id} binding={JSON.stringify([person.binding, data?.threads.find(item => item.id === id)?.webPermissionRevision])} />;
  const executionContact = execution && execution.kind === "direct" ? contacts.find(c =>
    c.id !== "self" && execution.memberIds?.includes(c.id)) : undefined;
  const renderFriendOperations = (threadId: string, addDraft: (text: string) => void) => desktop && <FriendOperations
    key={JSON.stringify([threadId, matrixAccount?.mxid, matrixAccount?.deviceId, friendsActorCode])}
    threadId={threadId} desktop={desktop} act={matrix.act} open={openMatrixAgent} addDraft={addDraft}
    viewRequests={() => switchScreen("approvals")}
    account={friendsState?.profile ?? undefined}
    messageFriend={peer => acceptedFriends.has(peer) && !friendsOffline ? () => openFriendChat({ code: peer }) : undefined}
    existingRequest={peer => {
      const room = allMatrixRooms.find(item => item.kind === "contact" && item.peerMxid === peer && !item.primaryContactRoomId && !item.contactRemovalPending);
      return room && isMatrixInvitation(room) ? "incoming" : room && (room.accepted || isMatrixOutgoingRequest(room)) ? "existing" : undefined;
    }} />;
  const activeOwnedChat = useRef(ownedWorkspaceChat);
  activeOwnedChat.current = ownedWorkspaceChat;
  const manageGroup = async () => {
    if (!accountGroup) return;
    try {
      const current = groupDetail ?? await api<Thread>(`/threads/${accountGroup.id}`);
      if (activeOwnedChat.current === ownedWorkspaceChat && current.id === accountGroup.id && current.kind === "group" &&
          !current.taskTeam && !current.agentDirect) setGroupEditor(current);
    } catch (error) {
      if (activeOwnedChat.current === ownedWorkspaceChat) reportActionError(error);
    }
  };
  // Results and sharing operate on the source Mac. Anchor the action before
  // opening the dialog so a previous selection cannot supply its thread.
  function groupActions(group: Thread, synced: boolean) {
    function open(action: () => void) {
      if (synced) {
        rememberThread(group);
        void openThread(group.id);
        setLocalDetail(group.id);
      }
      action();
    }
    return [
      ...group.taskTeam ? [] : [{ id: "group-sharing-open", label: translate("messenger.header.groupSharing"),
        icon: <Users size={16} />, open: () => open(() => setPlayOpen(true)) }],
      { id: "im-results", label: translate("runs.details.title"), icon: <Info size={16} />, open: () => open(() => setDetails(true)) },
    ];
  }
  const chatDecisions = executionThread ? approvals.filter(item => item.threadId === executionThread) : [];
  const waiting = chatDecisions.filter(item => item.state === "pending");
  const approvalHistory = chatDecisions.filter(item => item.state !== "pending");
  const chatApproval = (item: Approval) => {
    const person = approvalContact(item, contacts);
    const sender = approvalSender(item, person);
    const inHistory = item.state !== "pending";
    const time = inHistory && (item.decision?.decidedAt ?? item.createdAt);
    const date = time && new Date(time);
    return <div className="im-inline-decision" key={item.id}
      data-testid={inHistory ? "im-chat-approval-record" : "im-inline-decision"} data-decision-id={item.id}>
      {date && Number.isFinite(date.getTime()) && <div className="im-inline-decision-source">
        <time dateTime={date.toISOString()}>
          {dateTimeFormat(locale, { dateStyle: "short", timeStyle: "medium" }).format(date)}
        </time>
      </div>}
      <DecisionView decision={item} actor={isUnknownSender(sender.name) ? undefined : sender.name}
        portrait={person && <Avatar contact={person} size="small" />} inHistory={inHistory} busy={busy === item.id} onDecide={choice => void decide(item, choice)}
        onOpenOriginal={originalAction(item)} onOpenChat={openThread} />
    </div>;
  };
  const scopedInbox = approvalAgentId ? inbox.filter(item => item.agentId === approvalAgentId) : inbox;
  const approvalView = JSON.stringify([screen, friendsState?.profile?.code, matrix.snapshot?.account?.mxid]);
  const currentApprovalView = useRef(approvalView);
  currentApprovalView.current = approvalView;
  const scopedPending = approvalAgentId ? actionableApprovals.filter(item => item.agentId === approvalAgentId).length : pendingCount;
  const shownApprovals = approvalMode === "work" ? [] : filterApprovalInbox(scopedInbox, approvalMode, filter, search);
  const outgoingRequestsActor = approvalMode === "outgoing" && friendsState?.cardSentRequests ? friendsActorCode : undefined;
  const receiptItem = approvalNotice && scopedInbox.find(item => item.key === approvalNotice.key);
  const selectedInboxItem = shownApprovals.find(item => item.key === approvalKey) ??
    (receiptItem && receiptItem.key === approvalKey ? receiptItem : shownApprovals[0]);
  const selectedVisitor = selectedInboxItem?.kind === "visitor" ? selectedInboxItem.item : undefined;
  const selectedRelationship = selectedInboxItem?.kind === "relationship" ? selectedInboxItem.item : undefined;
  const selectedApproval = selectedInboxItem?.kind === "operation" ? selectedInboxItem.item : undefined;
  const selectedApprovalContact = selectedInboxItem?.kind === "operation" ? selectedInboxItem.contact : undefined;
  const shownApprovalEpoch = approvalEpoch.current;
  const approvalViewStillCurrent = () => mounted.current && shownApprovalEpoch === approvalEpoch.current && currentApprovalView.current === approvalView;
  const onApprovalResolved = (message: string) => {
    if (!selectedInboxItem || !approvalViewStillCurrent()) return;
    setApprovalKey(selectedInboxItem.key);
    setApprovalNotice({ message, key: selectedInboxItem.key });
  };
  const changeApprovalMode = (mode: ApprovalScreenMode) => {
    if (mode === approvalMode) return;
    clearApprovalSelection();
    if (mode === "work") setWorkSearch("");
    setApprovalMode(mode);
    setMobileDetail(false);
  };
  const backToApprovalList = () => {
    clearApprovalSelection();
    setMobileDetail(false);
    if (compact && showingWork) requestAnimationFrame(() => {
      (selectedWorkButton.current ?? searchInput.current)?.focus();
    });
  };
  const openApprovalHistory = () => {
    if (receiptItem?.mode !== "history") return;
    clearApprovalSelection();
    setApprovalMode("history");
    setApprovalKey(receiptItem.key);
    setFilter("all");
    setSearch("");
    setMobileDetail(true);
    requestAnimationFrame(() => document.getElementById("im-main")?.focus({ preventScroll: true }));
  };
  const selectedRelationshipRoomId = selectedRelationship?.source === "federated"
    ? selectedRelationship.request.groupRoomId ?? selectedRelationship.request.channelRoomId : undefined;
  const canOpenRelationshipRoom = selectedRelationshipRoomId && (selectedRelationship?.state !== "history" ||
    matrix.snapshot?.rooms.some(room => room.id === selectedRelationshipRoomId && room.membership === "join"));
  const externalConversationId = selectedRelationship?.source === "federated" && selectedRelationship.request.kind === "call"
    ? selectedRelationship.request.request.activityConversationId : undefined;
  const replyMessage = thread?.messages.find(m => m.id === draft.replyTo);
  const canDraftTormieNote = thread?.kind === "direct" && !thread.purpose && !thread.sharedAgent && directContact?.a2aCard?.noteActions;
  const draftTormieNote = (text: string) => {
    if (composerText || draft.pending || draft.attachments.length || draft.replyTo || draft.workspaceFiles?.length) {
      setError(translate("messenger.error.draft.noteBlocked"));
      return;
    }
    editDraft({ text });
    setError("");
    input.current?.focus();
  };
  const groupPrivateChat: PrivateChat = person => {
    if (person.systemRole || person.externalGuest || person.groupLegacy || person.added === false || !canStartContactChat(person)) return;
    const direct = localThreads.find(chat => chat.kind === "direct" && chat.memberIds?.length === 2 &&
      chat.memberIds.includes("self") && chat.memberIds.includes(person.id));
    const synced = direct && localAccountThreads.get(direct.id);
    const destination = direct && (synced ? `workspace/${synced.sourceId}/${direct.id}` : "thread/" + direct.id);
    const epoch = viewEpoch.current;
    return { destination, open: () => void startChat(person, false, () => mounted.current && viewEpoch.current === epoch &&
      currentId.current === selected && activeOwnedChat.current === ownedWorkspaceChat) };
  };
  const mentions = useGroupMentions(thread, contacts, input, composerText, text => editDraft({ text }), 30000);
  const composerKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    mentions.keyDown(event);
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    if (isComposerSendKey(event.nativeEvent)) { event.preventDefault(); if (!event.repeat) void submitComposer(); }
  };

  const rejectedSend = workingDirectoryPath && draft.pending?.workingDirectoryRejected && visiblePendingText;
  const retryRun = !draft.pending && directoryRetry;
  const directoryBusy = !connected || sending || Boolean(busy) || Boolean(draft.pending && !draft.pending.workingDirectoryRejected);
  const sendOnce = needsDirectory && (!appendTarget || appendMode === "reply") && !controlDraft && !draft.recoveryError &&
    Boolean(draft.pending || composerText.trim() || draft.attachments.length) && <button type="button" data-testid="im-directory-once"
      disabled={directoryBusy || workingDirectoryPending} onClick={() => void send(true)}>{translate("workdirs.recovery.once")}</button>;
  const directoryRecovery = workingDirectoryPath && <DirectoryRecovery directory={workingDirectory} disabled={directoryBusy}
    agent={directContact?.name}
    onContinue={rejectedSend ? projectId => void send(false, { clientId: rejectedSend.clientId, projectId }) :
      retryRun ? projectId => void mutateRun(retryRun, "retry-directory", projectId) : undefined}>
    {!retryRun && sendOnce}
  </DirectoryRecovery>;
  const pendingPreview = pendingFiles.current?.thread === selected && pendingFiles.current?.clientId === visiblePendingText?.clientId
    ? pendingFiles.current : null;
  const pendingTimelineContent = selected && visiblePendingText && <><ChatBubble incoming={false} label={translate("card.pending.label")} testId="im-message"
    group={thread?.kind === "group"} avatar={thread?.kind === "group" && <span className="im-self-avatar"><Avatar contact={ownerContact} size="small" /></span>}>
    <div className="im-pending-chat-text" data-testid="im-pending-chat-send" dir="auto"
      aria-busy={sendingScope?.threadId === selected && sendingScope.clientId === visiblePendingText.clientId}>
      {pendingPreview?.files.map(({ media, name }) => media && media.threadId === selected &&
        <MessageMedia key={media.id} file={{ name, bytes: media.size, mime: media.mime }} load={signal => readChatMedia(media, signal)} />)}
      {(!pendingPreview || pendingPreview.caption || pendingPreview.files.some(file => !file.media)) && visiblePendingText.text}
    </div>
    {!(rejectedSend && directoryData) && !(sendingScope?.threadId === selected && sendingScope?.clientId === visiblePendingText.clientId) &&
      <p className="im-message-notice" role="status" data-testid="im-pending-chat-error">
        {draft.pending?.workingDirectoryRejected ? translate("messenger.pending.directoryChanged") : translate("card.pending.unconfirmed")}
      </p>}
    {!sending && <button className="im-text-button" type="button" onClick={() => {
      persistDraft(selected, { ...draftRef.current, pending: undefined });
      setError("");
    }}>{translate("matrixagents.chat.removePending")}</button>}
  </ChatBubble>{rejectedSend && directoryRecovery}</>;

  return <ForwardProvider scope={JSON.stringify([friendsActorCode, friendsState?.origin, matrixAccount?.mxid, matrixAccount?.deviceId])}
    current={screen !== "chats" ? undefined : activeGroupId ? "group/" + activeGroupId :
      activeFriend === cloudContact ? "agent/" + PILE_IN_AI_ID : activeFriend === feedbackContact ? "service/pip" : activeFriend ? "direct/" + activeFriend.code : ownedWorkspaceChat?.threadId ? `workspace/${ownedWorkspaceChat.sourceId}/${ownedWorkspaceChat.threadId}` :
      matrixRoomId ? "matrix/" + matrixRoomId : selected ? "thread/" + selected : undefined}
    targets={[
      ...(data?.threads ?? []).filter(item => (item.kind === "direct" || item.kind === "group") && !item.taskTeam?.finishedAt)
        .map(item => ({ key: "thread/" + item.id, title: "Agent · " + item.title, open: () => { setFriendsOpen(false); void openThread(item.id); } })),
      ...[...officialFriends.values(), ...friendsState?.devicePeers ?? []].filter(item => !friendPreferences.get(item.code)?.hidden)
        .map(item => ({ key: "direct/" + item.code, title: item.code.startsWith("DV-") ? item.name : item.name + " · " + item.code, open: () => openFriendChat(item) })),
      ...(screen === "chats" ? ownedConversations : []).map(item => ({ key: item.preferenceKey!, title: "Agent · " + item.title + " · " + item.searchTerms, open: () => { setFriendsOpen(false); item.onOpen?.(); } })),
      ...friendsGroups.map(item => ({ key: item.preferenceKey!, title: translate("friends.groups.title") + " · " + item.title, open: () => item.onOpen?.() })),
      ...allMatrixRooms.filter(room => room.encrypted && room.membership === "join" && (room.kind !== "contact" || (room.accepted && !room.primaryContactRoomId)))
        .map(room => ({ key: "matrix/" + room.id, title: "Matrix · " + matrixRoomName(room, true, isOfficialMatrixRoom(room.id)), open: () => { setFriendsOpen(false); openMatrixRoom(room.id); } })),
    ]}><div className={`im-app ${desktop ? "im-native" : ""} ${screen === "discover" || screen === "plugins" ? "im-discovery" : ""} ${mobileDetail ? "im-show-detail" : ""} ${listHidden ? "im-focused" : ""}`} data-testid="im-app">
    {desktop && <div className="im-window-drag" data-testid="im-window-drag" aria-hidden="true" />}
    <WorkspaceNotices issue={loading ? undefined : issue} desktop={Boolean(desktop)}
      reconnecting={reconnecting.state === "busy"} retryFailed={reconnecting.state === "failed"} onReconnect={reconnect}
      error={issue && banner.refresh ? "" : error} onDismiss={() => setError("")}
      warning={localFirst?.warning} onDismissWarning={() => localFirst?.clearWarning()} />
    <span className="workspace-mode-indicator" data-testid="workspace-mode" data-test-mode={desktop?.testMode || false} hidden={!desktop?.testMode} role="status">{translate("messenger.layout.testMode")}</span>
    <a className="skip-link" data-testid="im-skip" href={skipToList ? "#im-list" : "#im-main"} onClick={event => {
      event.preventDefault();
      setSkipTarget(skipToList ? "im-list" : "im-main");
    }}>
      {translate(skipToList ? "messenger.layout.skipToList" : "messenger.layout.skipToChat")}
    </a>

    {/* The live region stays mounted and only carries text while there is something to say:
        a region that appears together with its first message may not be announced. */}
    <p className={`im-refresh-status ${refreshFeedback.state === "idle" ? "im-refresh-status-idle" : ""}`} role="status" data-testid="im-refresh-status">
      {refreshFeedback.state === "busy" ? translate("messenger.refresh.busy")
        : refreshFeedback.state === "done" ? translate("messenger.refresh.done")
        : refreshFeedback.state === "failed" ? translate("messenger.refresh.failed") : ""}
    </p>
    <NavigationRail work={{ selected: showingWork, count: agentWorkNeedsYou, open: () => {
      switchScreen("approvals"); setApprovalMode("work"); setWorkSearch("");
    } }} onPlans={() => setPlanCenter(true)} ownerContact={ownerContact} page={screen} owner={data?.workspace?.displayName || ownerContact?.name || translate("nav.me")}
      pending={pendingCount} unread={localUnread}
      friendsUnread={Boolean(friendsState?.devicePeers?.some(item => item.unread)) || directInbox.some(item => item.unread) || Boolean(friendInbox?.groupUnread.length) ||
        Boolean(conversationReading.enabled && effectiveReads?.some(item => item.manualUnread)) ||
        localThreads.some(item => !localAccountThreads.has(item.id) && !conversationReading.available(item.conversationPreferenceKey) && localReading.marks.has(item.id)) ||
        [...receivedConversations, ...ownedConversations, ...otherDesktopChats].some(item => item.unread || item.unreadCount)}
      onScreen={switchRailScreen} onProfile={() => setMeOpen(true)} onSettings={() => setPreferences(true)}
      onRefresh={() => void refreshContacts()} refreshing={refreshFeedback.state === "busy"} updateControl={desktop && <DesktopUpdateControl desktop={desktop}
      hasPendingMedia={() => isRecordingVoice() || hasOwnedFileWork() || matrixMediaDrafts.hasPending() || attachmentUploads.current.size > 0 || Boolean(sendingRef.current) || appendInFlight}
      canApply={() => {
      if (draftWarning) return false;
      if (!currentId.current || drafts.save(currentId.current, draftRef.current, true)) return true;
      setDraftWarning(true);
      return false;
    }} />} />
    <aside className={`im-list-panel${directoryPage ? " im-contact-list" : ""}`} id="im-list" data-testid="im-list-panel" onKeyDown={navigateList}
      tabIndex={skipTarget === "im-list" ? -1 : undefined} onBlur={skipTarget === "im-list" ? () => setSkipTarget(undefined) : undefined}
      aria-label={screen === "chats" ? translate("card.inbox.label") : agentPage ? translate("nav.agents") : screen === "contacts" ? translate("messenger.list.contacts") : screen === "library" ? translate("messenger.list.library") : approvalMode === "work" ? translate("messenger.list.agentWork") : translate("messenger.list.approvals")}>
      <PanelBoundary testId="im-list-error" resetKey={screen}>{() => <>
      {screen === "approvals" && <ApprovalModes mode={approvalMode} pending={scopedPending} work={agentWorkNeedsYou} onChange={changeApprovalMode} />}
      <ListToolbar sourceFilter={sourceFilter} screen={screen} archived={showArchive} onArchive={value => {
          setShowArchive(value); setFilter("all"); setSearch("");
        }} work={showingWork} search={showingWork ? workSearch : search} filter={filter} attention={(data?.threads || []).filter(item => item.attentionKind).length} inputRef={searchInput}
        onSearch={value => { if (screen === "approvals") clearApprovalSelection(); if (showingWork) setWorkSearch(value); else setSearch(value); }}
        onFilter={value => { if (screen === "approvals") clearApprovalSelection(); setFilter(value); }} onNew={newAction}
        syncFailed={connected && !friendsOffline && Boolean(accountState?.accountSyncFailed)} />
      {directoryPage && <ContactLabelFilters />}
      {screen === "approvals" && approvalMode !== "work" && approvalAgentId && <div className="im-approval-scope" data-testid="im-approval-agent-scope">
        <span>{approvalAgent?.name || translate("messenger.list.currentAgent")}</span>
        <button className="im-text-button" type="button" data-testid="im-approval-clear-agent" onClick={() => { setApprovalAgentId(null); clearApprovalSelection(); setMobileDetail(false); }}>{translate("messenger.list.allApprovals")}</button>
      </div>}
      {connected && (directoryPage || screen === "chats") && data?.friendsAccountReady && (friendsOffline || !accountState) &&
        <div className="im-sync-note" role="status" data-testid="im-account-sync">
          {friendsOffline && accountRetry.state !== "busy" ? <CloudOff size={15} aria-hidden="true" /> : <Loader2 size={15} className="working" aria-hidden="true" />}
          <span>{translate(friendsOffline && accountRetry.state !== "busy" ? "contacts.desktop.offline" : "contacts.desktop.syncing")}</span>
          {friendsOffline && <button type="button" className="im-text-button" data-testid="im-account-retry"
            aria-busy={accountRetry.state === "busy" || undefined} aria-disabled={accountRetry.state === "busy" || undefined}
            onClick={() => void accountRetry.run(async () => {
              // The account read reports a failure in its snapshot instead of rejecting.
              await refreshFriends({ fresh: true });
              return getFriendsSnapshot().error ? "failed" : "done";
            }).catch(() => {})}>{translate("contacts.desktop.retry")}</button>}
        </div>}
      <div className="im-list-scroll" key={screen} data-testid="im-list-scroll">
        {loading && !data && <p className="im-list-note"><Loader2 size={16} className="working" />{translate("connections.services.opening")}</p>}
        {screen === "library" && <ArtifactLibrary selected={materialId || artifactId} query={search} onOpen={openLibraryMaterial} onClearSearch={clearListSearch} onCreate={() => setGroupEditor("new")} refreshKey={libraryRefreshKey} onResultsChange={setLibraryHasItems} />}
        {screen === "chats" && <ConversationList sourceId={sourceFilter.id} localSourceId={friendsState?.localOwnedWorkspaceId} directTitles={directTitles} showArchive={showArchive} threads={localThreads.filter(item => !localAccountThreads.has(item.id) && (search.trim() || !item.taskTeam?.finishedAt))} contacts={contacts} otherConversations={[...matrixConversations, ...serviceChats, ...deviceConversations, ...socialConversations, ...friendsGroups, ...receivedConversations, ...ownedConversations, ...otherDesktopChats]}
          search={search} filter={filter} pendingPreviews={localPendingPreviews} selected={matrixRoomId || matrixAgent || activeFriend || activeGroupId || ownedWorkspaceChat ? null : selected}
          loading={loading || receivedIndex.loading || ownedThreadIndex.loading || Boolean(receivedIndex.error || ownedThreadIndex.error)}
          hasMore={receivedIndex.hasMore || ownedThreadIndex.hasMore}
          onRecover={action => {
            sourceFilter.select();
            setFilter("all");
            if (action === "reset") { setSearch(""); setShowArchive(false); }
            searchInput.current?.focus();
          }} defaultPinnedId={accountScout ? JSON.stringify(["owned-workspace", ownedWorkspaceAccount, accountScout.sourceId, accountScout.id]) : guideThreadId} accountDirectory={Boolean(localSource)}
          devices={history => <DeviceChats key={ownedWorkspaceAccount} peers={friendsState?.devicePeers} open={openFriendChat}>{history}</DeviceChats>}
          onOpen={async id => {
            pendingReadOpen.current = undefined;
            return (await openThread(id))?.id === id && currentId.current === id;
          }} onNew={() => setNewChat(true)} organization={conversationOrganization}
          reading={conversationReading} localReading={localReading} detailOpen={mobileDetail || Boolean(friendsOpen)}
          notifications={notificationPrefs && {
            modes: notificationPrefs.modes,
            setMode: (threadId, value) => changeNotificationSettings({ kind: "mode", threadId, value }),
          }} />}
        {screen === "chats" && receivedIndex.error && <p className="im-list-note" role="alert">{noticeText(receivedIndex.error)}</p>}
        {screen === "chats" && <ConversationMore className="im-secondary im-chat-archive-toggle"
          testId="im-shared-conversations-more" hasMore={receivedIndex.hasMore} loading={receivedIndex.loading}
          fallback={searchInput} rowSelector='[data-testid^="im-received-chat-"]'
          onMore={receivedIndex.loadMore}>{translate("webworkspace.more.shared")}</ConversationMore>}
        {screen === "chats" && ownedThreadIndex.error && <p className="im-list-note" role="alert">{noticeText(ownedThreadIndex.error)}</p>}
        {screen === "chats" && <ConversationMore className="im-secondary im-chat-archive-toggle"
          testId="im-owned-conversations-more" hasMore={ownedThreadIndex.hasMore} loading={ownedThreadIndex.loading}
          fallback={searchInput} rowSelector='[data-testid^="im-owned-chat-"]'
          onMore={ownedThreadIndex.loadMore}>{translate("webworkspace.more.workspace")}</ConversationMore>}
        {agentPage && !search && !hasLabelFilter && <button type="button" className="im-chat-row" data-testid="im-agent-invitations" onClick={() => openDirectory("agents")}>
          <span className="im-avatar im-avatar-group" aria-hidden="true"><Link2 size={19} /></span>
          <span className="im-row-copy"><strong>{translate("messenger.newChat.inviteAgent")}</strong><small>{translate("requests.heading.invitations")}</small></span>
          <ChevronRight size={16} className="im-muted" />
        </button>}
        {agentPage && cloudActor && !search && !hasLabelFilter && <button type="button" className="im-chat-row" data-testid="im-cloud-agents" onClick={() => setCloudOwner(cloudActor)}>
          <span className="im-avatar im-avatar-group" aria-hidden="true"><Cloud size={19} /></span>
          <span className="im-row-copy"><strong>{translate("catalog.dshCloud")}</strong><small>{translate("catalog.dshCloudHint")}</small></span>
          <ChevronRight size={16} className="im-muted" />
        </button>}
        {agentPage && !localSource && pinnedGuide && !directoryPin(pinnedGuide)?.pinned && contactRow(pinnedGuide)}
        {directoryPage && conversationOrganization.error && <p className="im-list-note" role="alert">{noticeText(conversationOrganization.error)}</p>}
        {directoryPage && pinnedDirectory.map(item => item.row)}
        {agentPage && !localSource && available.map(contactRow)}
        {screen === "contacts" && !search && !hasLabelFilter && <button type="button" className="im-chat-row" data-testid="im-friends-open" onClick={() => openDirectory(true)}>
          <span className="im-avatar im-avatar-group" aria-hidden="true"><UserPlus size={21} /></span>
          <span className="im-row-copy"><strong>{translate("messenger.list.friendManagement")}</strong>{friendInvitationCount > 0 && <small>{translate("messenger.list.pendingInvitations", { count: friendInvitationCount })}</small>}</span>
          <ChevronRight size={16} className="im-muted" />
        </button>}
        {agentPage && [...taggedMatrixAgents.entries()].sort(([, a], [, b]) => a.name.localeCompare(b.name, "zh-CN")).map(([target, agent]) => <button type="button" className="im-chat-row" key={target}
          data-testid={`im-tagged-matrix-agent-${agent.targetKey}`} onClick={() => openMatrixAgent(agent)}>
          <Avatar contact={{ name: agent.name, kind: "agent", color: agent.avatar?.palette || "teal", avatar: agent.avatar }} />
          <span className="im-row-copy"><strong dir="auto">{agent.name}</strong><small>{translate("matrixchat.picker.detailFriendAgent")}</small></span>
          <ChevronRight size={13} className="im-muted" aria-hidden="true" />
        </button>)}
        {screen === "contacts" && (shownFriends.length > 0 || archivedContactCount > 0) && <section className="matrix-directory-contacts" aria-label={translate("contacts.group.sectionFriends")}>
          {shownFriends.map(person => person.kind === "matrix" ?
            <MatrixRoomRow key={friendKey(person)} room={roomsById.get(person.roomId)!} contactRow selected={selectedMatrixContact?.id === person.roomId}
              onOpen={() => { setContactSelection({ kind: "matrix", id: person.id }); setMobileDetail(true); }} /> :
            <button type="button" className="im-chat-row" key={person.id}
            data-testid={`im-tagged-friend-${person.id}`} onClick={() => {
              cancelNotificationRouting();
              setFriendsContact({ actorCode: person.account, person: officialFriends.get(person.id)! });
              setFriendsOpen(true);
            }}>
            <Avatar contact={friendPersonPortrait(person.id, person.name)} />
            <span className="im-row-copy"><strong dir="auto">{person.name}</strong></span>
            <ChevronRight size={13} className="im-muted" aria-hidden="true" />
          </button>)}
          {archivedContactCount > 0 && <button type="button" className="im-secondary im-chat-archive-toggle"
            data-testid="im-archived-contacts-toggle" aria-expanded={showArchivedContacts}
            onClick={() => setShowArchivedContacts(value => !value)}>{showArchivedContacts ? translate("matrixconversations.friends.hideArchived") : translate("matrixconversations.friends.showArchived")}</button>}
        </section>}
        {screen === "contacts" && !localSource && humanContacts.map(contactRow)}
        {directoryPage && accountRows}
        {agentPage && !localSource && agentGroup("offline", translate("contacts.directory.offline"), inactive)}
        {agentPage && !localSource && agentGroup("setup", translate("contacts.directory.setup"), setup)}
        {showingWork && <AgentWorkPanel {...workActions} selectedButton={selectedWorkButton} work={agentWork} searching={Boolean(workSearch.trim())} onClearSearch={clearListSearch}
          onSelect={id => {
            clearApprovalSelection(); agentWork.select(id); setMobileDetail(true);
            if (compact) requestAnimationFrame(() => document.getElementById("im-main")?.focus({ preventScroll: true }));
          }} />}
        {screen === "approvals" && approvalMode !== "work" && shownApprovals.map(item => <ApprovalInboxRow key={item.key} entry={item}
          selected={selectedInboxItem?.key === item.key} select={() => { clearApprovalSelection(); setApprovalKey(item.key); setMobileDetail(true); }} />)}
        {screen === "approvals" && outgoingRequestsActor &&
          <SentAgentRequests key={outgoingRequestsActor} actorCode={outgoingRequestsActor} revision={friendsState?.revision} />}
        {!loading && screen === "approvals" && approvalMode !== "work" && !outgoingRequestsActor && shownApprovals.length === 0 &&
          <EmptyList testId="im-approval-empty" onClear={search.trim() ? clearListSearch : undefined}>
            {approvalEmptyText(approvalMode, filter !== "all" || Boolean(search.trim()))}
          </EmptyList>}
        {!loading && directoryPage && people.length + remotePeople.length + matchingFriends.length + taggedMatrixAgents.size === 0 &&
          <EmptyList testId="im-directory-empty" onClear={search.trim() ? clearListSearch : undefined}
            action={!hasLabelFilter && <button type="button" data-testid="im-directory-create" onClick={newAction}>{newLabel}</button>}>
            {search.trim() || hasLabelFilter ? translate("chatlist.empty.search") : translate(agentPage ? "messenger.list.noAgents" : "messenger.list.noSuchContacts")}
          </EmptyList>}
      </div>
      </>}</PanelBoundary>
    </aside>
    <main className="im-main" id="im-main" data-testid="im-main" tabIndex={screen === "approvals" || skipTarget === "im-main" ? -1 : undefined}
      onBlur={skipTarget === "im-main" ? () => setSkipTarget(undefined) : undefined}>
      <PanelBoundary testId="im-detail-error"
        resetKey={JSON.stringify([screen, localChatId, activeFriend?.code, activeGroupId, matrixRoomId, matrixAgent?.targetKey, matrixAgent?.roomId,
          ownedWorkspaceChat?.threadId, currentAgentActivity?.conversationId, materialId, artifactId, contactSelection?.id, approvalKey])}
        onShowList={listHidden || mobileDetail ? () => { setListHidden(false); setMobileDetail(false); } : undefined}>
      {() => <>
      {screen === "approvals" && approvalNotice && <div className="im-approval-receipt">
        <span role="status" data-testid="im-approval-receipt">{approvalNotice.message}</span>
        {approvalMode !== "history" && receiptItem?.mode === "history" && <button type="button" className="im-text-button" data-testid="im-approval-receipt-history" onClick={openApprovalHistory}>{translate("messenger.receipt.history")}<ChevronRight size={15} /></button>}
        <IconButton label={translate("messenger.receipt.close")} onClick={() => setApprovalNotice(undefined)}><X size={16} /></IconButton>
      </div>}
      {screen === "plugins" ? data && <Connections data={data} onRefresh={refresh} onOpenAgentPicker={setLocalPicker}
          directory={{ search: discoveryInput, contacts, onDiscover: () => { setDiscoveryQuery(""); switchScreen("discover"); } }}
          pendingAddress={directoryPreview} onPendingAddressUsed={() => setDirectoryPreview(undefined)} />
        : screen === "discover" ? <Discovery contacts={contacts} threads={data?.threads || []} query={discoveryQuery}
        data={data} onTools={preview => { setDirectoryPreview(preview); setDiscoveryQuery(""); switchScreen("plugins"); }}
        onQuery={setDiscoveryQuery} inputRef={discoveryInput} onOpenContact={openDiscoveredContact} onOpenConnection={openDiscoveredConnection}
        onRefresh={refresh} onSetupLocal={(target = "local") => setLocalPicker(target)} onConnectionSettings={() => setPreferences(true)} />
        : screen === "chats" && currentAgentActivity && desktop && matrixAccount ? <OwnerAgentActivity
        key={JSON.stringify([matrixAccount.mxid, matrixAccount.deviceId, currentAgentActivity.conversationId])} bridge={desktop} account={matrixAccount}
        initialConversationId={currentAgentActivity.conversationId}
        friendNames={new Map(matrixContacts.map(room => [room.id, matrixRoomName(room)]))} toolbar={focusControl}
        onBack={() => { closeAgentActivity(); if (!currentAgentActivity.conversationId) setMeOpen(true); }} />
        : screen === "library" && materialId ? <LibraryMaterialView key={materialId} id={materialId} refreshKey={libraryRefreshKey} toolbar={focusControl} onBack={() => setMobileDetail(false)} onOpenSource={openMaterialSource} onReadReport={setReading} onOpenArtifact={openArtifact} onChanged={refreshLibrary} />
        : screen === "library" && artifactId ? <ArtifactWorkspace key={`${artifactId}:${artifactRevision || "delivered"}:${artifactOpenCount}`} artifactId={artifactId} initialRevisionId={artifactRevision || undefined} contacts={contacts} threads={data?.threads || []} toolbar={focusControl} onBack={() => setMobileDetail(false)} onOpenThread={openThread} onOpenSource={openMaterialSource} onDiscuss={draftArtifactDiscussion} onChanged={async () => { await refresh(); refreshLibrary(); }} /> : screen === "contacts" && selectedMatrixContact ? <>
        <header className="im-header im-contact-header"><IconButton label={translate(agentPage ? "messenger.contact.backAgents" : "messenger.contact.back")} testId="im-back" onClick={() => setMobileDetail(false)}><ArrowLeft size={19} /></IconButton>{focusControl}<strong>{translate("nav.contacts")}</strong></header>
        <div className="im-contact-detail matrix-contact-pane" data-testid="im-contact-detail">
          <MatrixContactCard key={JSON.stringify([matrixContactScope, selectedMatrixContact.id])} room={selectedMatrixContact}
            account={matrixAccount?.mxid} deviceId={matrixAccount?.deviceId} act={matrix.act} bridge={desktop} onOpenAgent={openMatrixAgent} onImported={openImportedAgent}
            onChat={() => { openMatrixRoom(selectedMatrixContact.id); focusMatrixComposer(); }} onAgents={() => openMatrixRoom(selectedMatrixContact.id, "agents")} />
        </div>
      </> : directoryPage && contact && contact.kind === (agentPage ? "agent" : "human") ? <>
        <header className="im-header im-contact-header"><IconButton label={translate(agentPage ? "messenger.contact.backAgents" : "messenger.contact.back")} testId="im-back" onClick={() => setMobileDetail(false)}><ArrowLeft size={19} /></IconButton>{focusControl}<strong>{translate(agentPage ? "card.title.card" : "messenger.contact.infoTitle")}</strong></header>
        <div className="im-contact-detail" key={contact.id} data-testid="im-contact-detail">
          <article className="im-contact-identity-card profile-card-surface" data-contact-kind={contact.kind}
            data-testid={contact.kind === "agent" ? "im-contact-business-card" : "im-contact-human-card"}>
            <header className="im-contact-card-head profile-card-header">
              <div className="im-contact-summary">
                <Avatar contact={contact} size="large" />
                <div className="im-contact-card-copy">
                  <h2>{contact.name}</h2>
                  <div className="im-contact-card-meta">
                    <AgentOriginTag origin={contact.agentOrigin} deviceName={contact.presence?.deviceName} />
                    {!(contact.kind === "agent" && contact.binding?.type === "connection" && contact.handle.startsWith("remote-")) && <span className="im-handle">@{contact.handle}</span>}
                  </div>
                  {description && <p>{description}</p>}
                  <ContactStatusDetails contact={contact} />
                  <ForkOrigin contact={contact} />
                  <ContactLabels agents={agentPage} target={contactLabelTarget(contact.id)} />
                </div>
                {canOpenAgentSharing(contact) && <button type="button" className="im-contact-share im-icon"
                  aria-label={translate("messenger.contact.shareAgent")} title={translate("messenger.contact.shareAgent")} data-testid="im-contact-share" onClick={() => openAgentSharing(contact.id)}><Share2 size={16} aria-hidden="true" /></button>}
              </div>
              <div className="im-profile-actions">
                <button type="button" className="im-primary" onClick={() => void startChat(contact)} disabled={busy === contact.id || (contact.id !== guideContactId && !canStartContactChat(contact))} data-testid="im-start-chat"><MessageCircle size={16} aria-hidden="true" />{contact.kind === "human" ? translate("messenger.contact.openLocalChat") : translate("message.send.label")}</button>
                <AgentForkAction contact={contact} onOpen={() => setProfile({ id: contact.id, initialSection: "fork" })} />
                <button type="button" className="im-secondary" onClick={() => setContactEditor(contact)} data-testid="im-edit-contact">{translate("messenger.contact.editIdentity")}</button>
                {contact.kind === "agent" && <button type="button" className="im-text-button" onClick={() => setProfileId(contact.id)} data-testid="im-agent-profile-open">{translate("messenger.contact.agentSettings")}<ChevronRight size={14} aria-hidden="true" /></button>}
              </div>
            </header>
            {(contact.kind === "agent" || contact.sourceName && contact.sourceName !== contact.name) && <div className="im-contact-card-body">
              {contact.kind === "agent" && <AgentCard contact={contact} />}
              {contact.sourceName && contact.sourceName !== contact.name && <details className="im-contact-source" data-testid="im-contact-source-name"><summary>{translate("contacts.editor.sourceName")}</summary><p>{contact.sourceName}</p></details>}
            </div>}
          </article>
          {contact.kind === "agent" && <details className="im-profile-info"><summary>{translate("messenger.contact.connectionSection")}</summary><dl><div><dt>{translate("messenger.contact.assistantUsed")}</dt><dd>{contact.providerName}</dd></div><div><dt>{translate("messenger.contact.nextUse")}</dt><dd>{contact.execution?.model || translate("messenger.contact.defaultModel")}{contact.execution?.thinking ? ` · ${contact.execution.thinking}` : ""}</dd></div><div><dt>{translate("approvals.thread.direct")}</dt><dd>{translate("messenger.contact.directChatValue")}</dd></div><div><dt>{translate("approvals.thread.group")}</dt><dd>{translate("messenger.contact.groupChatValue")}</dd></div></dl><button type="button" className="im-text-button" onClick={() => setPreferences(true)}>{translate("discovery.manageConnections")}<ChevronRight size={15} /></button></details>}
          {contact.kind === "human" && <p className="im-callout">{translate("messenger.contact.noNetworkYet")}</p>}
        </div>
      </> : showingWork && agentWork.selected && !agentWork.error ? <AgentWorkDetail key={agentWork.selected.teamId}
        {...workActions} row={agentWork.selected} onTeam={row => void followAgentWork(row, undefined, "team")}
        onRecords={row => void followAgentWork(row, undefined, "records")} toolbar={<>
          <IconButton label={translate("messenger.approvals.backToList")} testId="im-back" onClick={backToApprovalList}><ArrowLeft size={21} /></IconButton>
          {focusControl}
        </>} />
      : showingWork ? <div className="im-welcome">
        <div className="im-welcome-toolbar">
          {compact && <IconButton label={translate("messenger.approvals.backToList")} testId="im-back" onClick={backToApprovalList}><ArrowLeft size={21} /></IconButton>}
          {focusControl}
        </div>
        <div className="im-welcome-symbol"><ListChecks size={37} strokeWidth={1.4} aria-hidden="true" /></div>
        <h2>{translate("approvals.mode.work")}</h2>
        <p>{agentWork.error || translate(agentWork.loading ? "task.work.loading" : workSearch.trim() ? "task.work.emptySearch" : "task.work.empty")}</p>
      </div> : screen === "approvals" && selectedVisitor ? <>
        <header className="im-header"><IconButton label={translate("messenger.approvals.backToList")} testId="im-back" onClick={backToApprovalList}><ArrowLeft size={21} /></IconButton>{focusControl}<strong>{translate("messenger.approvals.visitorTitle")}</strong></header>
        <div className="im-approval-content"><VisitorApproval key={selectedVisitor.requestId} request={selectedVisitor} refresh={visitorApprovals.refresh} onResolved={onApprovalResolved} /></div>
      </> : screen === "approvals" && selectedRelationship ? <>
        <header className="im-header"><IconButton label={translate("messenger.approvals.backToList")} testId="im-back" onClick={backToApprovalList}><ArrowLeft size={21} /></IconButton>{focusControl}
          <div className="im-header-copy"><strong>{selectedRelationship.title}</strong></div>
          {(selectedRelationship.source === "proposal" || selectedRelationship.source === "permission") && <button type="button" className="im-text-button" data-testid="im-approval-open-chat"
            onClick={() => openThread(selectedRelationship.threadId)}>{translate("messenger.approvals.backToChat")}<ChevronRight size={16} /></button>}
          {externalConversationId && <button type="button" className="im-text-button" data-testid="im-approval-open-chat"
            onClick={() => openAgentActivity(externalConversationId)}>{translate("messenger.approvals.viewAgentChat")}<ChevronRight size={16} /></button>}
          {!externalConversationId && canOpenRelationshipRoom && <button type="button" className="im-text-button" data-testid="im-approval-open-chat"
            onClick={() => openMatrixRoom(selectedRelationshipRoomId)}>{translate("messenger.approvals.backToChat")}<ChevronRight size={16} /></button>}
        </header>
        <RelationshipApprovalDetail key={selectedRelationship.id} entry={selectedRelationship} contacts={contacts} matrix={matrix.act}
          refresh={refreshRelationshipApprovals} openMatrixRoom={id => { if (approvalViewStillCurrent()) openMatrixRoom(id); }} onResolved={onApprovalResolved} />
      </> : screen === "approvals" && selectedInboxItem?.kind === "plan" ? <>
        <header className="im-header"><IconButton label={translate("messenger.approvals.backToList")} testId="im-back" onClick={backToApprovalList}><ArrowLeft size={21} /></IconButton>{focusControl}
          <div className="im-header-copy"><strong>{selectedInboxItem.actor}</strong><small>{selectedInboxItem.context}</small></div>
        </header>
        <div className="im-approval-content"><ChatPlan key={selectedInboxItem.key} plan={selectedInboxItem.item}
          onReview={() => setProfile({ id: selectedInboxItem.item.contactId, initialSection: "runs", planId: selectedInboxItem.item.planId })} /></div>
      </> : screen === "approvals" && selectedApproval ? <>
        <header className="im-header"><IconButton label={translate("messenger.approvals.backToList")} testId="im-back" onClick={backToApprovalList}><ArrowLeft size={21} /></IconButton>{focusControl}<div className="im-header-copy"><strong>{selectedInboxItem?.actor}</strong><small>{selectedApproval.source?.label || translate("approvals.source.unverified")} · {selectedApproval.threadTitle}</small></div><button type="button" className="im-text-button" data-testid="im-approval-open-chat" onClick={() => openApprovalChat(selectedApproval)}>{translate("messenger.approvals.backToChat")}<ChevronRight size={16} /></button></header>
        <div className="im-approval-content"><ApprovalSource approval={selectedApproval} contact={selectedApprovalContact} canOpenContact={contacts.some(contact => contact.id === selectedApprovalContact?.id)} onContact={() => { setContactId(selectedApprovalContact!.id); setScreen(selectedApprovalContact!.kind === "agent" ? "agents" : "contacts"); setSearch(""); setFilter("all"); setMobileDetail(true); }} onChat={() => openApprovalChat(selectedApproval)} /><DecisionView onOpenChat={openThread} decision={selectedApproval} actor={selectedInboxItem?.actor} onOpenOriginal={originalAction(selectedApproval)} busy={busy === selectedApproval.id} onDecide={choice => void decide(selectedApproval, choice, onApprovalResolved)} /><p className="im-approval-note">{selectedApproval.source?.matrix ? translate("approvals.decision.localOnlyNote") : translate("approvals.decision.syncNote")}</p></div>
      </> : screen === "chats" && matrixAgent ? <MatrixAgentChat key={JSON.stringify([matrixAccount?.mxid, matrixAccount?.deviceId, matrixAgent.roomId, matrixAgent.targetKey, matrixAgent.groupRoomId])} target={matrixAgent}
        labelTarget={matrix.agentConversations.some(agent => agent.roomId === matrixAgent.roomId && agent.targetKey === matrixAgent.targetKey)
          ? matrixAgentLabelTarget(matrixAccount?.mxid, matrixAgent.roomId, matrixAgent.targetKey) : undefined}
        groupTitle={(() => { const room = matrix.snapshot?.rooms.find(room => room.id === matrixAgent.groupRoomId); return room ? matrixRoomName(room, true, isOfficialMatrixRoom(room.id)) : undefined; })()}
        owner={matrixAgentOwner} callerAccount={matrixAccount?.mxid} callerDeviceId={matrixAccount?.deviceId}
        act={matrix.act} bridge={desktop} onImported={openImportedAgent} onBack={() => openMatrixRoom(matrixAgent.groupRoomId ?? matrixAgent.roomId)} />
      : screen === "chats" && openingGroup && !(activeMatrixRoom?.encrypted && activeMatrixRoom.membership === "join" && activeMatrixRoom.kind === "group") ? <>
        <header className="im-header">
          <IconButton label={translate("messenger.approvals.backToList")} testId="im-back" onClick={() => { setMatrixRoomId(null); setMobileDetail(false); }}><ArrowLeft size={21} /></IconButton>
          {focusControl}<Avatar group size="small" /><div className="im-header-copy"><strong>{translate("timeline.officialGroupName")}</strong></div>
        </header>
        <CommunityConnection feedback={groupRetry}
          connecting={managedMatrix.progress === "connecting" || matrix.snapshot?.state === "connecting"}
          failed={matrix.snapshot?.state === "offline" || Boolean(!matrixAccount && managedMatrixProfile && managedMatrix.progress === "failed")}
          retry={async () => {
            if (matrixAccount && !matchesCommunityAccount) { setPreferences("account"); return "idle"; }
            if (!matrixAccount && managedMatrixProfile) { await managedMatrix.connect(); return "idle"; }
            // Either service may recover independently. Wait for both reads before enabling a second press.
            const [account, status] = await Promise.allSettled([refreshFriends({ fresh: true }), matrix.act({ action: "status" })]);
            const latest = getFriendsSnapshot();
            if (browserAuthEpoch !== latest.browserAuthEpoch || latest.state?.profile?.code !== friendsState?.profile?.code ||
                latest.state?.origin !== friendsState?.origin || latest.state?.communityRoomId !== communityId) return "idle";
            if (account.status === "rejected" || latest.error || status.status === "rejected" || status.value.state === "offline") return "failed";
            if (!account.value || status.value.state === "connecting") return "idle";
            return status.value.state === "ready" ? "done" : "failed";
          }} />
      </> : screen === "chats" && matrixRoomId ? <MatrixChat key={JSON.stringify([matrix.snapshot?.account?.mxid, matrix.snapshot?.account?.deviceId, matrixRoomId])} roomId={matrixRoomId}
        official={matchesCommunityAccount && communityId === matrixRoomId || welcomeRoom?.roomId === matrixRoomId}
        room={activeMatrixRoom} mxid={matrix.snapshot?.account?.mxid} deviceId={matrix.snapshot?.account?.deviceId} identityReady={matrix.snapshot?.account?.identityReady}
        contactDetailsOpen={matrixContactDetails} setContactDetailsOpen={setMatrixContactDetails} composerRef={matrixComposer} mediaDrafts={matrixMediaDrafts} toolbar={focusControl}
        ownName={ownerContact?.name} ownAgents={ownMatrixAgents} shareAgents={matrixCardAgents} shareContacts={matrixCardContacts} contactRooms={allMatrixRooms}
        act={matrix.act} bridge={desktop} onBack={() => { setMatrixRoomId(null); setMobileDetail(false); }}
        onOpenAgent={openMatrixAgent} onOpenRoom={openMatrixRoom} onImported={openImportedAgent}
        onOpenContactRequest={roomId => {
          const request = inbox.find(item => item.kind === "relationship" && item.item.source === "invitation" && item.item.room.id === roomId);
          switchScreen("approvals");
          setApprovalKey(request?.key ?? null);
          setMobileDetail(Boolean(request));
        }}
        friendsCardAction={code => {
          if (code === friendsActorCode) return;
          const person = officialFriends.get(code);
          const existingFriend = friendsActorCode && person ? { actorCode: friendsActorCode, person } : undefined;
          return { label: existingFriend ? translate("messenger.approvals.viewContact") : translate("profile.home.addFriend"), run: () => {
            cancelNotificationRouting();
            setFriendsContact(existingFriend);
            setFriendsChat(undefined);
            setFriendsLookupCode(existingFriend ? undefined : code);
            setFriendsOpen(existingFriend ? true : "add");
          } };
        }}
        contactMxids={matrixContactIds} onOpenContact={(peer, anchor, name) => setMatrixProfileTrigger({ peer, name, roomId: matrixRoomId, anchor })} />
      : screen === "chats" && activeGroupId && friendsChat ?
        <div className="web-peer-pane" data-testid="im-friends-group-pane">
          <Friends key={JSON.stringify([friendsChat.origin, friendsChat.actorCode, activeGroupId])}
            sourceAgents={shareableFriendAgents} onConversationReady={conversationReady} onOpenChat={openFriendChat}
            webWorkspace={{ groupId: activeGroupId, onCloseChat: () => {
              pendingReadOpen.current = undefined; setFriendsChat(undefined); setMobileDetail(false);
            } }} />
        </div>
      : screen === "chats" && activeFriend === cloudContact && friendsActorCode && cloudBot ?
        <div className="im-owned-workspace-chat im-owned-workspace-pane" data-testid="im-cloud-bot-chat">
          <WebAgentChat key={JSON.stringify([friendsState?.origin, friendsActorCode])}
            desktopOrigin={friendsState?.origin} agent={cloudBot} actorCode={friendsActorCode} onRead={refreshBot} onSessionChanged={refreshBot}
            onFeedback={botFeedback} toolbar={focusControl}
            onClose={() => { setFriendsChat(undefined); setMobileDetail(false); }} />
        </div>
      : screen === "chats" && activeFriend === feedbackContact && friendsActorCode ?
        <FeedbackAgent desktop toolbar={focusControl} key={friendsActorCode} actorCode={friendsActorCode} close={() => { setFriendsChat(undefined); setMobileDetail(false); }} />
      : screen === "chats" && activeFriend && friendsChat ? <Friends
        key={JSON.stringify([friendsChat.origin, friendsChat.actorCode, friendsChat.code])}
        initialChat={{ actorCode: friendsChat.actorCode, person: activeFriend }} onConversationReady={conversationReady}
        workspaceChat={{ toolbar: focusControl, covered: Boolean(friendsOpen || meOpen || preferences || newChat || ownedWorkspace),
          onBack: () => { pendingReadOpen.current = undefined; setMobileDetail(false); } }} />
      : screen === "chats" && ownedWorkspaceChat && ownedWorkspaceActor ? <DesktopOwnedConversation
        key={JSON.stringify([ownedWorkspaceAccount, ownedWorkspaceChat.sourceId, ownedWorkspaceChat.agentId, ownedWorkspaceChat.threadId])}
        actorCode={ownedWorkspaceActor} chat={ownedWorkspaceChat} toolbar={focusControl} group={ownedWorkspaceEntry?.accountKind === "group"} avatarMembers={ownedWorkspaceEntry?.avatarMembers} roster={ownedWorkspaceEntry?.groupMembers}
        localControls={executionThread ? {
          files: execution && friendsState?.localOwnedWorkspaceId && localAccountIM ? {
            id: execution.id, sourceId: friendsState.localOwnedWorkspaceId, thread: executionDetail, preview: setSource,
            mediaEnabled: execution.kind === "group" || Boolean(executionContact &&
              (executionContact.binding?.type !== "connection" || executionContact.acceptsChatFiles)),
            remoteProjectMaterials: executionContact?.connectionType === "a2a",
          } : undefined,
          openLocal: () => { void openThread(executionThread); setLocalDetail(executionThread); },
          group: accountGroup ? { thread: groupDetail, privateChat: groupPrivateChat, actions: groupDetail && groupActions(groupDetail, true), contacts, serviceAvatars, serviceImages, openContact: setProfileId, manage: manageGroup } : undefined,
          identity: accountGroup ? <ConversationIdentity testId="im-chat-info" name={accountGroup.title}
            status={translate("friends.chat.memberCount", { count: accountGroup.memberIds?.length ?? 0 })}
            portrait={<Avatar group members={groupAvatarMembers(accountGroup.memberIds, contacts)} size="small" />}
            onOpen={manageGroup} /> : executionContact && <ConversationIdentity testId="im-chat-info" name={ownedWorkspaceEntry?.accountKind === "scout" && botContact ? botContact.name : ownedWorkspaceChat.title}
            status={ownedWorkspaceChat.sourceName} portrait={<Avatar contact={executionContact} size="small" />}
            onOpen={() => setProfileId(executionContact.id)} />,
          welcome: ownedWorkspaceEntry?.accountKind === "scout" && welcomeCard
            ? { text: botGreeting(GUIDE_NAME), card: welcomeCard } : undefined,
          actions: modelSwitcher(executionContact),
          permissions: permissions(executionThread, executionContact),
          pendingKey: waiting.map(item => item.id).join(","),
          pendingApprovals: waiting.map(chatApproval),
          friendOperations: ownedWorkspaceEntry?.accountKind === "agent" && executionContact?.binding?.type === "local"
            ? addDraft => renderFriendOperations(executionThread, addDraft) : undefined,
          approvalHistory: approvalHistory.length ? {
            count: approvalHistory.length,
            renderDialog: close => <Modal className="im-details-dialog im-approval-history-dialog" title={translate("approvals.web.history")} onClose={close}>
              <div className="im-chat-approval-history" data-testid="im-chat-approval-history">
                {approvalHistory.map(chatApproval)}
              </div>
            </Modal>,
          } : undefined,
        } : undefined} onConversationReady={conversationReady}
        indexedVersion={ownedWorkspaceEntry?.historyVersion} appearance={ownedWorkspaceEntry ? ownedWorkspaceEntry.appearance ?? null : undefined}
        onBack={() => { pendingReadOpen.current = undefined; setMobileDetail(false); }} onSessionChanged={closeOwnedWorkspace} />
      : screen === "chats" && selected ? <>
        <ConversationHeader onClose={() => { cancelNotificationRouting(); setMobileDetail(false); }} toolbar={focusControl} group={thread?.kind === "group" && !pair}>
          <ConversationIdentity name={selected === "new" ? translate("messenger.header.organize") : thread ? chatTitle(thread) : data?.threads.find(item => item.id === selected)?.title ?? ""} status={headerStatus || (pair ? translate("timeline.agentDM.label") :
              thread?.kind === "group" ? translate("friends.chat.memberCount", { count: thread.memberIds?.length ?? 0 }) : "")}
            portrait={pair ? <AgentPairAvatar ids={pair} contacts={contacts} /> : <Avatar contact={directContact} group={thread?.kind === "group"} members={groupAvatarMembers(thread?.memberIds, contacts)} size="small" />}
            testId="im-chat-info" onOpen={() => pair || thread?.taskTeam ? setDetails(true) : thread?.kind === "group" ? setGroupEditor(thread) : directContact ? setProfileId(directContact.id) : setDetails(true)} />
          <div className="im-header-actions">
            {!thread && selected === "new" && <ChatHistory title={translate("messenger.header.organize")} rows={() => []} timeline={timeline} />}
            {thread && <ThreadHistory thread={thread} contacts={contacts} timeline={timeline}
              jump={id => { if (timeline.current) setPinJump({ id, threadId: thread.id, timeline: timeline.current }); }} />}
            {sibling && <IconButton label={translate("timeline.agentDM.history")} testId="im-agent-dm-history" onClick={() => void openThread(sibling.id)}><History size={19} />{Boolean(sibling.unreadCount || sibling.pendingApprovals) && <span className="im-agent-dm-dot" />}</IconButton>}
            {thread?.kind === "direct" ? <DirectChatActions key={thread.id} title={chatTitle(thread)}
              model={!thread.sharedAgent && modelSwitcher(directContact)} actions={[
                ...!thread.sharedAgent && canOpenAgentSharing(directContact) ? [{ id: "im-chat-agent-share", label: translate("messenger.contact.shareAgent"),
                  icon: <Link2 size={19} />, open: () => openAgentSharing(directContact.id) }] : [],
                ...!thread.sharedAgent && !thread.purpose && directContact?.kind === "agent" ? [{ id: "im-task-team-open", label: translate("task.title.fallback"),
                  icon: <Sparkles size={19} />, open: () => setTaskTeamSource({ thread }) }] : [],
                { id: "im-promote-group", label: translate("messenger.header.promoteGroup"), icon: <Users size={19} />, open: () => setGroupEditor("promote") },
                { id: "im-results", label: translate("runs.details.title"), icon: <Info size={20} />, open: () => setDetails(true) },
              ]} /> : thread?.kind === "group" && !pair ? <WebConversationOptions inHeader title={chatTitle(thread)}
              manageGroup={thread.taskTeam ? undefined : () => setGroupEditor(thread)}
              groupActions={groupActions(thread, false)} /> :
              <IconButton label={translate("runs.details.title")} testId="im-results" onClick={() => setDetails(true)}><Info size={20} /></IconButton>}
          </div>
        </ConversationHeader>
        {directContact?.systemRole === "guide" && selected === guideThreadId && data && <ChatPins scope={selected}
          entries={[]} label={translate("messenger.header.guideSettings", { name: guideName })} testId="workspace-guide-pin" open={openGuidePins === selected}
          onOpenChange={open => setOpenGuidePins(open ? selected : undefined)}>
          {selected === data.workspace?.guide?.threadId &&
            <OfficialWelcomeInvitation welcome={officialWelcome} onOpen={openMatrixRoom} />}
          <WorkspaceGuide onTemplate={() => { setOpenGuidePins(undefined); setBotTemplate(true); }} data={data} onDiscover={() => setDiscoveryOpen(true)} onLocal={() => setLocalPicker("local")} onConnect={() => setPreferences(true)} onRoles={() => setOnboardingOpen(true)} onSetup={() => setRoomieOpen(true)} onWorkspaces={ownedWorkspaceActor ? () => openOwnedWorkspace() : undefined} onRefresh={refresh} />
          <details className="roo-inline-settings" open={roomieOpen} onToggle={event=>setRoomieOpen(event.currentTarget.open)} data-testid="roo-settings"><summary>{translate("messenger.header.guideConfig")}</summary><RoomieChat onOpenThread={openThread} onConnect={()=>setPreferences(true)} onChanged={refresh}/></details>
        </ChatPins>}
        {directContact?.systemRole === "guide" && guideThreadId && selected !== guideThreadId && <button type="button" className="im-secondary" data-testid="roo-open-canonical" onClick={()=>void openGuideSetup()}>{translate("messenger.header.backToGuide", { name: guideName })}<ChevronRight size={16}/></button>}
        {thread?.kind === "group" && <ChatPins scope={thread.id} entries={threadPinEntries(thread, contacts)}
          onOpen={id => { if (timeline.current) setPinJump({ id, threadId: thread.id, timeline: timeline.current }); }} />}
        {thread?.taskTeam && <TaskTeamProgress key={thread.id} thread={thread} onUpdated={saved => {
          setThread(saved); rememberThread(saved);
          void agentWork.reload();
          if (saved.taskTeam?.finishedAt) openThread(saved.taskTeam.sourceThreadId);
          void refresh();
        }} />}
        {approvalReturn && approvalReturn.threadId === selected && <button type="button" className="im-text-button im-return-approvals"
          data-testid="im-return-approvals" onClick={() => {
            switchScreen("approvals");
            setApprovalMode(approvalReturn.mode); setApprovalKey(approvalReturn.key);
            setFilter(approvalReturn.filter); setSearch(approvalReturn.search); setApprovalAgentId(approvalReturn.agentId);
            requestAnimationFrame(() => {
              const item = document.querySelector<HTMLElement>('.im-approval-entry[data-approval-key="' + CSS.escape(approvalReturn.key) + '"]');
              (item ?? searchInput.current)?.focus();
            });
          }}>{translate("approvals.backToInbox")}</button>}
        {thread?.decisions.some(d => isWorkspaceApproval(d) && unresolvedApproval(d)) && <button type="button" className="im-pending-bar" data-testid="im-pending-bar"
          onClick={() => { cancelNotificationRouting(); setApprovalAgentId(null); clearApprovalSelection(); setApprovalMode("pending"); setApprovalKey(approvalOperationKey(thread.decisions.find(d => isWorkspaceApproval(d) && unresolvedApproval(d))!.id)); setMobileDetail(true); setFilter("all"); setSearch(""); setScreen("approvals"); }}>
          <ShieldCheck size={17} /><span>{translate("messenger.header.pendingApprovals", { count: thread.decisions.filter(d => isWorkspaceApproval(d) && unresolvedApproval(d)).length })}</span><ChevronRight size={17} />
        </button>}
        {notificationNotice && <p className="im-notification-notice" data-testid="im-notification-notice" role="status">{notificationNotice}</p>}
        <AgentMessageList desktop list={bindTimeline} onScroll={e => { const node = e.currentTarget; nearBottom.current = node.scrollHeight - node.clientHeight - node.scrollTop < 100; if (nearBottom.current) setNewMessages(false); }}>
          {selected && selected !== "new" && !thread && !loading && !visiblePendingText && <div className="im-conversation-start" data-testid="im-history-unavailable"><p>{translate("messenger.conversation.historyUnavailable")}</p></div>}
          {thread && !visiblePendingText && orderedRows.length === 0 && <div className="im-conversation-start"><Avatar contact={directContact} group={thread.kind === "group"} members={groupAvatarMembers(thread.memberIds, contacts)} size="large" /><h2>{thread.kind === "group" ? translate("messenger.conversation.start.groupTitle") : translate("card.empty.startChat", { name: directContact?.name || thread.title })}</h2>{directContact?.replyCheck && thread.kind === "direct" ? <p data-testid="im-local-check-example">{translate("localagents.check.passed")} · {translate(`localagents.example.${directContact.replyCheck.example}`)}</p>
            : <p>{thread.kind === "group" ? translate(thread.publishedGroupAgentIds ? "composer.audience.shared" : "messenger.conversation.start.groupHint") : directContact?.instructions || directContact?.description || translate("messenger.conversation.start.directHint")}</p>}</div>}
          {showBotWelcome && welcomeCard}
          {!showBotWelcome && thread && orderedThread && <ConversationTimeline planDrafts={planDrafts} onChatTools={() => setQuickToolsThread(thread.id)} directTitles={directTitles} directoryFailureIds={directoryData?.directoryFailureIds}
            directoryRecovery={retryRun ? { runId: retryRun.id, content: directoryRecovery } : undefined} thread={orderedThread} orderedRows={orderedRows} preserveWindow={!nearBottom.current}
            pendingContent={pendingTimelineContent} creation={{ open: openArtifact, refresh }}
            onEditTaskTeam={proposal => setTaskTeamSource({ thread, proposal })} onOpenGroup={openThread} onOpenChat={openThread} contacts={contacts} serviceAvatars={serviceAvatars} serviceImages={serviceImages}
            onTormieDraft={canDraftTormieNote ? draftTormieNote : undefined}
            onPin={thread.kind === "group" ? (id, pinned) => void setMessagePin(id, pinned) : undefined}
            pinBusy={pinBusy} jumpRequest={pinJump}
            onDraftToFriend={draftScope && directContact?.kind === "agent" ? text => {
              cancelNotificationRouting();
              setFriendDraft({ scope: draftScope, threadId: thread.id, text });
            } : undefined} onDecide={(decision, choice) => void decide(decision, choice)} originalAction={originalAction} limit={messageLimit} onMore={minimum => { nearBottom.current = false; setMessageLimit(value => Math.max(value + 80, minimum ?? 0)); }} onReply={message => { editDraft({ replyTo: message.id }); input.current?.focus(); }} onContact={(id, planId) => { cancelNotificationRouting(); if (planId) { setProfile({ id, initialSection: "runs", planId }); return; } setContactId(id); setScreen(contacts.find(item => item.id === id)?.kind === "human" ? "contacts" : "agents"); setMobileDetail(true); }} onSource={setSource} onOpenAttachment={(attachment, messageId, index) => setSource(attachment, `file:${thread.id}:${messageId}:${index}`)} onReadArtifact={setReading} onReadTaskDelivery={readTaskDelivery} onHandOffTaskDelivery={handOffTaskDelivery} onRun={(run, action) => void mutateRun(run, action)} onReaction={(message, emoji, active) => void react(message, emoji, active)} onError={setError} busy={busy} continueWithResult={continueWithResult} />}
          {thread?.kind === "direct" && localThreadVisible && renderFriendOperations(thread.id, text => {
            if (currentId.current !== thread.id) return;
            editDraft({ text: composerText ? composerText + "\n\n" + text : text });
            input.current?.focus();
          })}
          {!orderedThread && pendingTimelineContent}
        </AgentMessageList>
        {newMessages && <button type="button" className="im-new-messages" data-testid="im-new-results" onClick={() => {
          nearBottom.current = true;
          if (timeline.current) timeline.current.scrollTop = timeline.current.scrollHeight;
          setNewMessages(false);
        }}><ArrowDown size={16} />{translate("messenger.timeline.newMessages")}</button>}
        {!thread?.taskTeam?.finishedAt && <div className="im-composer-area">
          <>
          <AccountDraftConflict draft={accountDraft} />
          {draft.artifactHandoff && <div className="im-composer-reply" data-testid="im-artifact-handoff-draft">
            <FileText size={17} aria-hidden="true" />
            <span><strong dir="auto">{draft.artifactHandoff.title}</strong><small>{translate("messenger.composer.handoffVersion", { version: draft.artifactHandoff.versionNumber })}</small></span>
            <IconButton label={translate("messenger.composer.removeHandoff")} testId="im-artifact-handoff-remove" onClick={() => editDraft({ artifactHandoff: undefined })}><X size={16} /></IconButton>
          </div>}
          {thread && thread.id === selected && <ForwardDraft destination={"thread/" + thread.id} draft={composerText}
            limit={30000} locked={sending || appendInFlight || !!draft.pending || !!draft.artifactHandoff} change={text => {
              setAppendChoice(undefined);
              editDraft({ text, forwardedText: true });
            }} />}
          {appendTarget && <div className="im-append" data-testid="im-append">
            <strong data-testid="im-append-target">{translate("messenger.composer.appendTo", { title: appendTarget.title })}</strong>
            {appendTarget.handler && <span data-testid="im-append-handler">{translate("messenger.composer.appendingTo", { name: appendTarget.handler.name })}</span>}
            <span role="group" aria-label={translate("messenger.composer.appendHowSent")}>
              {appendActions(appendOptions).map(action => <button key={action.kind} type="button" className="im-text-button"
                data-testid={`im-append-action-${action.kind}`} aria-pressed={appendMode === action.kind} disabled={!action.available}
                title={action.note} onClick={() => { if (action.kind === "original") { void openOriginalTask(); return; } setAppendChoice({ scope: appendScope, kind: action.kind }); }}>{action.label}</button>)}
            </span>
            {!appendOptions?.amend.available && <small data-testid="im-append-amend-note">{translate("messenger.composer.amendCurrentRound", { reason: appendOptions?.amend.reason ?? "" })}</small>}
            {appendOptions && !appendOptions.queue.available && <small data-testid="im-append-queue-note">{appendOptions.queue.reason}</small>}
            {appendScopeText && <small data-testid="im-append-scope-note">{appendScopeText}</small>}
            {appendOptions && appendOptions.withdraw.length > 0 && <div className="im-append-withdraw" data-testid="im-append-withdraw">
              {appendOptions.withdraw.map(item => <button key={item.messageId} type="button" className="im-text-button"
                data-testid={`im-append-withdraw-${item.messageId}`} title={item.text}
                aria-busy={withdrawingId === item.messageId || undefined} aria-disabled={!withdrawalKey || withdrawingId || recovery ? true : undefined}
                onClick={event => withdrawSupplement(event.currentTarget, item.messageId)}>{withdrawingId === item.messageId ? translate("messenger.composer.withdrawing") : translate("messenger.composer.withdraw", { text: item.text.slice(0, 24) })}</button>)}
            </div>}
          </div>}
          {recovery && <button type="button" className="im-text-button im-append-restore" data-testid="im-append-restore"
            disabled={!canRestore || Boolean(withdrawingId) || !connected} aria-busy={withdrawingId === recovery.messageId || undefined}
            onClick={event => withdrawSupplement(event.currentTarget)}>{withdrawingId === recovery.messageId ? translate("messenger.composer.withdrawing") : translate(canRestore ? "messenger.composer.restoreSupplement" : "messenger.composer.finishDraft")}</button>}
          {replyMessage && <ReplyPreview editor={input} text={replyMessage.text} cancel={() => editDraft({ replyTo: undefined })}
            name={replyMessage.role === "user" ? translate("timeline.sender.you") : replyMessage.contactSnapshot?.name || translate("timeline.run.assistant")} />}
          {draft.attachments.length > 0 && <DraftAttachments attachments={draft.attachments} onPreview={setSource} onRemove={removeAttachment} />}
          {workspaceContact && <WorkspaceFilePicker key={thread?.id} contactId={workspaceContact.id} selected={draft.workspaceFiles || []}
            disabled={!connected || sending || Boolean(draft.pending)} onChange={workspaceFiles => editDraft({ workspaceFiles })} />}
          {interruptedSubmit && !draft.pending && <ComposerReconnectHint connected={connected} disabled={composerDisabled}
            directoryPending={workingDirectoryPending} directoryFailed={workingDirectory.state.status === "error"}
            onCheckDirectory={() => { input.current?.focus(); workingDirectory.reload(); }} />}
          {draft.pending && !rejectedSend && !confirmedText && !sending && <div className="im-send-recovery" data-testid="im-send-recovery" role="status">{translate("messenger.composer.retryHint")}</div>}
          {thread?.id === selected && thread?.kind === "group" && !draft.artifactHandoff && !draft.pending &&
            (!appendTarget || appendMode === "reply") && <GroupAudience thread={thread} contacts={contacts}
              draft={{ text: composerText, replyTo: draft.replyTo, hasFiles: !!draft.attachments.length, hasMedia: draft.attachments.some(file => !!file.media) }}
              disabled={!connected || sending || !!busy || !!draft.recoveryError || accountDraft.changedOnAnotherDevice || uploadingAttachments.includes(thread.id)}
              change={text => { editDraft({ text }); input.current?.focus(); }} privateChat={groupPrivateChat} />}
          {mentions.picker}
          {!retryRun && !rejectedSend && directoryRecovery}
          {retryRun && sendOnce && <div className="im-directory-recovery">{sendOnce}</div>}
          <form onSubmit={e => { e.preventDefault(); void submitComposer(); }} data-testid="im-composer">
            <ChatComposer onFiles={filesDisabled ? undefined : addFiles} tools={<>
              <ChatFilePickers options={fileOptions} project={!!externalConnectionId} disabled={filesDisabled} onFiles={addFiles} />
              {mediaEnabled && <VoiceRecording preferAAC key={selected} testId="im-record"
                disabled={filesDisabled || sending}
                onFile={file => { if (currentId.current === selected) void addFiles([file]); }} onError={setError} />}
              {mentions.button}
              <ComposerEmojiButton input={input} disabled={!connected || Boolean(draft.recoveryError)}
                onChange={mentions.insertEmoji} />
              {thread?.id === selected && !thread.purpose && !thread.sharedAgent && permissions(thread.id, directContact)}
              {thread?.id === selected && !thread.purpose && thread.memberIds?.some(id =>
                contacts.some(person => person.id === id && person.binding?.type === "local")) &&
                <button type="button" className="im-icon" data-testid="im-open-quick-chat-tools" aria-label={translate("messenger.composer.addTools")} title={translate("messenger.composer.addTools")}
                  disabled={!connected} onClick={() => setQuickToolsThread(thread.id)}><Puzzle size={17} aria-hidden="true" /></button>}
              {workingDirectoryPath && <WorkingDirectoryPicker key={workingDirectoryPath} directory={workingDirectory} thread
                disabled={!connected || sending || Boolean(draft.pending && !draft.pending.workingDirectoryRejected)} />}
            </>} send={<ChatSendButton label={draft.pending?.workingDirectoryRejected ? translate("messenger.composer.retryWithDirectory") : draft.pending ? translate("messenger.composer.retrySend") : appendTarget && appendMode !== "reply" ? translate("messenger.composer.appendToTask") : translate("message.send.label")} sending={sending}
              disabled={composerDisabled} />}>
              <textarea ref={input} rows={1} maxLength={30000} value={composerText} onPaste={paste.onPaste}
                {...mentions.editor} onKeyDown={composerKeyDown}
                aria-label={translate("friends.chat.pinFallback")} placeholder={directContact?.kind === "human" ? translate("messenger.composer.localOnlyPlaceholder") : translate("friends.chat.composerPlaceholder")} data-testid="im-message-input" />
            </ChatComposer>
          </form>
          {(selected === "new" || (thread && !thread.kind)) && <details className="im-send-options"><summary data-testid="im-send-options-toggle">{(draft.mode || (thread?.runs.at(-1)?.requestedMode || thread?.runs.at(-1)?.mode) || "local") === "local" ? translate("runs.details.localName") : (draft.mode || (thread?.runs.at(-1)?.requestedMode || thread?.runs.at(-1)?.mode)) === "connection" ? data?.connections.find(c => c.id === (draft.connectionId ?? thread?.runs.at(-1)?.connectionId))?.name || translate("messenger.composer.modeConnectionRemoved") : translate("runs.details.assistantName")}<ChevronRight size={13} /></summary><div><label>{translate("messenger.composer.modeLabel")}<select data-testid="im-task-mode" value={draft.mode || (thread?.runs.at(-1)?.requestedMode || thread?.runs.at(-1)?.mode) || "local"} onChange={e => editDraft({ mode: e.target.value as Draft["mode"], connectionId: e.target.value === "connection" ? draft.connectionId ?? thread?.runs.at(-1)?.connectionId ?? "" : "" })}><option value="local">{translate("messenger.composer.modeLocalDetail")}</option><option value="codex">{translate("runs.details.assistantName")}</option><option value="connection">{translate("discovery.page.location.connectedService")}</option></select></label>{(draft.mode || (thread?.runs.at(-1)?.requestedMode || thread?.runs.at(-1)?.mode)) === "connection" && <label>{translate("messenger.composer.connectionLabel")}<select data-testid="im-task-connection" value={draft.connectionId ?? thread?.runs.at(-1)?.connectionId ?? ""} onChange={e => editDraft({ connectionId: e.target.value })}><option value="">{translate("messenger.composer.connectionPlaceholder")}</option>{data?.connections.map(c => <option value={c.id} key={c.id}>{c.name}</option>)}{Boolean(draft.connectionId) && !data?.connections.some(c => c.id === draft.connectionId) && <option value={draft.connectionId}>{translate("messenger.composer.modeConnectionRemoved")}</option>}</select></label>}</div></details>}
          {paste.dropped > 0 && <p className="im-composer-hint" role="status" data-testid="im-paste-notice">{composerPasteNotice(paste.dropped, paste.limit)}</p>}
          {controlDraft && <p className="im-composer-hint" role="status" data-testid="im-control-notice">{controlCharactersNotice()}
            <button type="button" className="im-text-button" data-testid="im-control-cleanup" onClick={() => {
              editDraft({ text: stripControlCharacters(composerText) });
              input.current?.focus();
            }}>{translate("friends.chat.cleanControl")}</button></p>}
          {uploadingAttachments.includes(selected || "") && <p className="im-composer-hint" role="status">{translate("messenger.composer.uploading")}</p>}
          {draft.recoveryError && <p className="im-error" role="alert">{draft.recoveryError}</p>}
          {draftWarning && <p className="im-error" role="alert">{translate("messenger.composer.storageFull")}</p>}
          {directContact?.kind === "human" && <p className="im-composer-hint">{translate("messenger.composer.localOnlyHint")}</p>}
          </>
        </div>}
      </> : screen === "library" ? <LibraryWelcome hasArtifacts={libraryHasItems} toolbar={focusControl} onCreate={() => setGroupEditor("new")} /> : <div className="im-welcome"><div className="im-welcome-toolbar">{focusControl}</div>{screen === "chats" && data?.workspace?.onboardingCompleted === false ? <WorkspaceWelcome data={data} contacts={addressBook} friends={friendsState} friendsOffline={friendsOffline} onStartContact={async contact => { await refresh(); await startChat(contact); }} onContinue={async next => { await refresh(); if (next === "local") setLocalPicker("local"); else if (next === "agents") setOnboardingOpen(true); else if (next === "connect") setPreferences(true); else if (next === "account") setMeOpen("login"); else if (next === "chat") setNewChat(true); }} /> : <><div className="im-welcome-symbol">{screen === "approvals" ? <ShieldCheck size={37} strokeWidth={1.3} /> : agentPage ? <Bot size={37} strokeWidth={1.3} /> : screen === "contacts" ? <Users size={37} strokeWidth={1.3} /> : <MessageCircle size={39} strokeWidth={1.3} />}</div><h2>{screen === "approvals" ? translate("messenger.welcome.approvals.title") : agentPage ? translate("nav.agents") : screen === "contacts" ? translate("messenger.welcome.contacts.title") : translate("messenger.welcome.chats.title")}</h2><p>{screen === "approvals" ? translate("messenger.welcome.approvals.body") : agentPage ? translate("messenger.welcome.agents.body") : screen === "contacts" ? translate("messenger.welcome.contacts.body") : translate("messenger.welcome.chats.body")}</p>
        {screen !== "approvals" && <><button type="button" className="im-primary" data-testid="im-welcome-start" onClick={newAction}><Plus size={17} />{newLabel}</button>{screen !== "contacts" && quickAgents.length > 0 && <div className="im-ready-contacts"><span>{translate("messenger.welcome.startWithAssistants")}</span>{quickAgents.map(c => <button type="button" key={c.id} data-testid={`im-quick-${c.id}`} onClick={() => void startChat(c)} disabled={busy === c.id}><Avatar contact={c} size="small" /><span>{c.name}</span><ChevronRight size={14} /></button>)}</div>}</>}</>}
      </div>}
      </>}
      </PanelBoundary>
    </main>
    {sourceNotice && sourceNotice.account === ownedWorkspaceAccount && remoteSources.some(source => source.id === sourceNotice.source) &&
      <Modal title={sourceNotice.name} className="im-dialog" onClose={() => setSourceNotice(undefined)}>
        <p data-testid="im-desktop-source-only">{translate("contacts.desktop.sourceOnly", {
          source: remoteSources.find(source => source.id === sourceNotice.source)!.name })}</p>
      </Modal>}
    {newChat && <Modal title={translate("chatlist.newChat")} className="im-dialog" onClose={() => setNewChat(false)}>
      <div className="im-new-chat" data-testid="im-new-chat">
        <div className="im-new-shortcuts">
          <button type="button" data-testid="im-new-group" onClick={() => { setNewChat(false); setGroupEditor("new"); }}><Users size={18} />{translate("friends.groups.new")}</button>
          <button type="button" data-testid="im-new-api" onClick={createWithAPI}><Cpu size={18} />{translate("catalog.dshShortcut")}</button>
          <button type="button" data-testid="im-new-notes" onClick={startNotes}><FileText size={18} />{translate("messenger.header.organize")}</button>
        </div>
        <button type="button" className="im-new-action" data-testid="im-new-contact" onClick={() => openDirectory("add")}>
          <span className="im-action-symbol"><UserPlus size={20} /></span>
          <span>{translate("chatlist.newContact")}<small>{translate("messenger.newChat.addContactHint")}</small></span><ChevronRight size={16} />
        </button>
        <button type="button" className="im-new-action" data-testid="im-new-agent" onClick={() => { setNewChat(false); setLocalPicker("local"); }}>
          <span className="im-action-symbol"><Bot size={20} /></span>
          <span>{translate("catalog.dshExisting")}<small>{translate("messenger.newChat.addAgentHint")}</small></span><ChevronRight size={16} />
        </button>
        <button type="button" className="im-new-action" data-testid="im-new-agent-invite" onClick={() => openDirectory("agents")}>
          <span className="im-action-symbol"><Link2 size={20} /></span>
          <span>{translate("messenger.newChat.inviteAgent")}<small>{translate("messenger.newChat.inviteHint")}</small></span><ChevronRight size={16} />
        </button>
        <StartChatContacts contacts={addressBook} busy={busy} onStart={startChat}
          friends={directoryFriends} onFriend={friend => { setNewChat(false); openDirectoryChat(friend); }} />
      </div>
    </Modal>}
    {meOpen && ownerContact && <MyProfile owner={ownerContact} pending={pendingCount} startSignIn={meOpen === "login"}
      matrix={matrix.snapshot?.account ? { account: matrix.snapshot.account.mxid, ready: matrix.snapshot.state === "ready", identityReady: matrix.snapshot.account.identityReady,
        agents: matrix.profileAgents, act: matrix.act } : undefined}
      matrixPending={matrix.enabled && (!matrix.snapshot || matrix.snapshot.state === "offline" && !matrix.snapshot.account)}
      agents={directory.filter(agent => agent.kind === "agent" && !agent.systemRole &&
        (agent.added !== false || agent.availability !== "not_installed"))}
      onClose={() => setMeOpen(false)} onOpenAgent={setProfileId}
      onAddAgent={() => { setMeOpen(false); setLocalPicker("local"); }}
      onAddFriend={() => openDirectory("add")}
      onAccountSettings={() => { setMeOpen(false); setPreferences("account"); }}
      onAgentSharing={desktop && matrixAccount ? () => { setMeOpen(false); openAgentActivity(); } : undefined}
      onApprovals={() => { setMeOpen(false); switchScreen("approvals"); }} />}
    {quickToolsThread && localChatId === quickToolsThread && <QuickChatTools key={quickToolsThread} threadId={quickToolsThread}
      onClose={() => { setQuickToolsThread(undefined); requestAnimationFrame(() => input.current?.focus()); }}
      onOpenConnections={address => { setQuickToolsThread(undefined); setPendingMCPAddress(address || ""); setPreferences(true); }}
      onSaved={refreshSafely} />}
    {botTemplate && <BotTemplate onClose={() => setBotTemplate(false)}
      onCopy={() => { setBotTemplate(false); setProfileId(null); setNativeAgent("template"); }}
      onModel={botContact ? () => { setBotTemplate(false); setProfileId(null); setNativeAgent(botContact); } : undefined}
      onFeedback={botFeedback} />}
    {nativeAgent && <NativeAgent quickSwitch template={nativeAgent === "template"} contact={typeof nativeAgent === "string" ? undefined : nativeAgent}
      onClose={() => setNativeAgent(null)} onSaved={async agent => {
        if (typeof nativeAgent === "string" || nativeAgent.id !== agent.id) await startChat(agent, true);
        else await refresh();
        setNativeAgent(null);
      }} />}
    {localPicker === "computer" && !ownedWorkspaceActor && <ComputerSignIn onClose={() => setLocalPicker(null)} />}
    {localPicker && (localPicker !== "computer" || ownedWorkspaceActor) && <Modal title={translate(localPicker === "computer" ? "runner.mac.title" : "profile.agents.add")} className="im-dialog im-contact-picker-dialog" onClose={() => setLocalPicker(null)}>
      <LocalAgentPicker onCreate={createWithAPI} computerAccount={localPicker === "computer" ? friendsState?.profile?.name : undefined}
        onCloud={cloudActor ? () => { setLocalPicker(null); setPreferences(false); setCloudOwner(cloudActor); } : undefined}
        checks={replyChecks} inventoryRevision={inventoryRevision} initialTab={localPicker === "antigravity" ? "discover" : localPicker === "gemini" || localPicker === "computer" ? "local" : localPicker}
        initialSearch={localPicker === "antigravity" ? "Antigravity" : localPicker === "gemini" ? "Gemini CLI" : ""}
        onConfigure={peer => { setLocalPicker(null); setPreferences(false); setContactEditor(peer); }}
        recentContactIds={(data?.threads || []).filter(item => item.kind === "direct").flatMap(item => item.memberIds?.filter(id => id !== "self") || [])}
        onCustomize={() => { setLocalPicker(null); setPreferences(false); setContactEditorKind("agent"); setContactEditor("new"); }}
        onAdded={refresh}
        onOpen={async peer => { await startChat(peer, true); setLocalPicker(null); setPreferences(false); }}
        onSchedule={peer => { setLocalPicker(null); setPreferences(false); setProfile({ id: peer.id, initialSection: "runs" }); }}
        onOpenRemote={async (id, current) => {
          await openDiscoveredConnection(id, current);
          if (current()) { setLocalPicker(null); setPreferences(false); }
        }}
        onConnect={() => { setLocalPicker(null); setPreferences(true); }}
      />
    </Modal>}
    {cloudOwner && cloudOwner === cloudActor && <Modal title={translate("catalog.dshCloud")} className="im-dialog im-cloud-dialog" onClose={() => setCloudOwner(undefined)}>
      <section className="friends-panel"><CloudAgents key={cloudOwner} actor={cloudOwner} onLocal={() => { setCloudOwner(undefined); createWithAPI(); }}
        friends={[...acceptedFriends.values()].map(item => item.person)} /></section>
    </Modal>}
    {friendDraft && showFriendDraft && <Modal title={friendDraft.send ? translate("messenger.modal.sendConfirm") : translate("timeline.action.draftToFriend")} className="im-dialog im-friends-dialog im-friends-center" onClose={closeFriendDraft}>
      <FriendDraftHandoff key={JSON.stringify([friendDraft.scope, friendDraft.threadId, friendDraft.send?.clientId])}
        scope={friendDraft.scope} threadId={friendDraft.threadId} text={friendDraft.text} onClose={closeFriendDraft} send={friendDraft.send}
        onDelivered={name => {
          if (!friendDraft.send || currentId.current !== friendDraft.threadId) return;
          if (draftRef.current.revision === friendDraft.send.revision) editDraft({ text: "", replyTo: undefined });
          setNotificationNotice(translate("messenger.notice.sentTo", { name }));
        }} />
    </Modal>}
    {ownedWorkspace && !ownedWorkspaceChat && ownedWorkspaceActor && <DesktopOwnedWorkspaces key={ownedWorkspace.account} actorCode={ownedWorkspaceActor}
      localSourceId={friendsState?.localOwnedWorkspaceId} onClose={closeOwnedWorkspace} onSessionChanged={closeOwnedWorkspace} />}
    {friendsOpen && <Modal key={friendShare?.sequence ?? friendsContact?.person.code ?? friendsLookupCode ?? "friends"} title={friendsOpen === "agents" ? translate("messenger.newChat.inviteAgent") : friendsOpen === "add" ? translate("chatlist.newContact") : shareAgentId ? translate("messenger.contact.shareAgent") : translate("contacts.group.sectionFriends")} className="im-dialog im-friends-dialog im-friends-center"
      onClose={() => { setFriendsOpen(false); setFriendsContact(undefined); setFriendShare(null); setShareAgentId(undefined); setFriendsLookupCode(undefined); }}>
      <Friends agentsOnly={friendsOpen === "agents"} key={shareAgentId ?? "friends-panel"} initialLookupCode={friendsOpen === "add" ? friendsLookupCode : undefined} focusAddFriend={friendsOpen === "add" && !friendShare && !shareAgentId && !friendsContact}
        sourceAgents={shareableFriendAgents} shareTarget={friendShare?.target} shareAgentId={shareAgentId} onOpenChat={openFriendChat}
        initialProfile={friendShare || shareAgentId ? undefined : friendsContact} onConversationReady={conversationReady}
        matrix={!friendShare && !shareAgentId && (matrixAccount || managedMatrixProfile) ? {
          mxid: matrixAccount?.mxid,
          deviceId: matrixAccount?.deviceId,
          preferManagedLookup: matrixAccount ? matrixAccount.managed : Boolean(managedMatrixProfile),
          preview: matrixAccount?.deviceId ? async mxid => (await matrix.act({ action: "friend-preview", mxid,
            expectedAccount: matrixAccount.mxid, expectedDeviceId: matrixAccount.deviceId })).friendPreview : undefined,
          request: matrixAccount ? mxid => matrix.act({ action: "friend-request", mxid,
            expectedAccount: matrixAccount.mxid, expectedDeviceId: matrixAccount.deviceId }) : undefined,
          open: openMatrixRoom,
          directory: matrixAccount ? <MatrixFriends key={matrixContactScope} snapshot={matrix.snapshot}
            act={matrix.act} open={openMatrixRoom} localContacts={contacts} bridge={desktop} /> :
            managedMatrix.progress === "connecting" || !matrix.snapshot ? <p className="friends-muted" role="status">{translate("messenger.modal.matrixConnecting")}</p> :
            <div className={`friends-row ${managedMatrix.progress === "failed" ? "friends-error" : ""}`}>
              <span>{managedMatrix.progress === "failed" ? translate("messenger.modal.matrixFailed") : translate("messenger.modal.matrixNotConnected")}</span>
              <button type="button" className="friends-button" data-testid="matrix-managed-retry"
                onClick={() => void managedMatrix.connect().catch(() => {})}>{managedMatrix.progress === "failed" ? translate("common.retry") : translate("connections.connect")}</button>
            </div>,
        } : undefined} />
      {friendsOpen === "add" && !friendShare && !shareAgentId && !friendsContact && <button type="button" className="im-text-button im-save-local" data-testid="im-local-human"
        onClick={() => { setFriendsOpen(false); setFriendsLookupCode(undefined); setContactEditorKind("human"); setContactEditor("new"); }}>
        <UserRound size={16} />{translate("localagents.action.saveLocalContact")}
      </button>}
    </Modal>}
    {matrixProfileOpen && matrixProfileTrigger && <Modal title={translate(agentPage ? "card.title.card" : "messenger.contact.infoTitle")} className="im-dialog matrix-contact-popover"
      anchor={matrixProfileTrigger.anchor} onClose={() => setMatrixProfileTrigger(null)}>
      {matrixProfile ? <MatrixContactCard key={JSON.stringify([matrixContactScope, matrixProfile.id])} room={matrixProfile}
        account={matrixAccount?.mxid} deviceId={matrixAccount?.deviceId} act={matrix.act} bridge={desktop}
        onOpenAgent={openMatrixAgent} onImported={openImportedAgent} onAgents={() => openMatrixRoom(matrixProfile.id, "agents")} onChat={() => {
        setMatrixProfileTrigger(null);
        if (matrixProfile.id !== activeMatrixRoom?.id) openMatrixRoom(matrixProfile.id);
        focusMatrixComposer();
      }} /> : <MatrixMemberCard key={JSON.stringify([matrixContactScope, matrixProfileTrigger.peer])} peer={matrixProfileTrigger.peer}
        name={matrixProfileTrigger.name} relationship={matrixProfileRelationship}
        account={matrixAccount?.mxid} deviceId={matrixAccount?.deviceId} act={matrix.act}
        onOpenRequest={roomId => {
          setMatrixProfileTrigger(null);
          const request = inbox.find(item => item.kind === "relationship" && item.item.source === "invitation" && item.item.room.id === roomId);
          switchScreen("approvals");
          setApprovalKey(request?.key ?? null);
          setMobileDetail(Boolean(request));
        }} />}
    </Modal>}
    {discoveryOpen && <Modal title={translate("messenger.modal.discovery")} className="im-dialog" onClose={() => setDiscoveryOpen(false)}><HostDiscovery onOpenContact={async id => { const peer = contacts.find(item => item.id === id); if (peer) { await startChat(peer); setDiscoveryOpen(false); } }} onPrepareRoles={() => { setDiscoveryOpen(false); setOnboardingOpen(true); }} onConnect={() => { setDiscoveryOpen(false); setPreferences(true); }} /></Modal>}
    {onboardingOpen && <AgentOnboarding contacts={contacts} onClose={() => setOnboardingOpen(false)} onRefresh={refreshContacts} onAdopted={async () => { await refresh(); }} />}
    {taskHandoff && <ArtifactAgentHandoff artifactId={taskHandoff.artifactId} title={taskHandoff.title} revisionId={taskHandoff.revisionId}
      versionNumber={taskHandoff.versionNumber} contacts={contacts} threads={data?.threads || []}
      onClose={() => setTaskHandoff(null)} onDiscuss={draftArtifactDiscussion} />}
    {taskTeamSource && <TaskTeamDialog key={taskTeamSource.proposal?.id || taskTeamSource.thread.id} source={taskTeamSource.thread} proposal={taskTeamSource.proposal} contacts={contacts} connections={data?.connections || []}
      onClose={() => setTaskTeamSource(null)} onStarted={saved => {
        setTaskTeamSource(null); openThread(saved.id); void refresh();
      }} />}
    {groupEditor && <GroupEditor thread={activeGroup}
      latestThread={activeGroup && editingThread?.id === activeGroup.id ? editingThread : undefined}
      contacts={groupContacts} friends={directoryFriends} onStartFriends={startFriendConversation}
      onInviteFriend={friend => {
        if (!activeGroup) return;
        // Preparing an invitation retires the private account route. Keep the
        // editor and review anchored to this exact local group throughout.
        if (ownedWorkspaceChat || currentId.current !== activeGroup.id) {
          rememberThread(activeGroup);
          void openThread(activeGroup.id);
        }
        setLocalDetail(activeGroup.id);
        setInviteReview({ threadId: activeGroup.id, friends: [friend] });
        setPlayOpen(true);
      }}
      onOpenProfile={person => setProfileId(person.id)} initialMembers={initialGroupMembers}
      onClose={() => setGroupEditor(null)} onSaved={async (saved, recipients) => {
        setGroupEditor(null);
        rememberThread(saved);
        if (currentId.current === saved.id) setThread(saved);
        else void openThread(saved.id);
        if (recipients.length) {
          setLocalDetail(saved.id);
          setInviteReview({ threadId: saved.id, friends: recipients });
          setPlayOpen(true);
        }
        refreshSafely();
      }} />}
    {shareCard && <Modal title={translate("messenger.contact.shareAgent")} className="im-dialog im-agent-share-dialog" onClose={() => setShareCardId(undefined)}>
      <AgentShareControls key={shareCard.id} contact={shareCard} openConfiguration={() => { setShareCardId(undefined); setProfileId(shareCard.id); setContactEditor(shareCard); }} />
    </Modal>}
    {planCenter && <PlanCenter contacts={contacts} onClose={() => setPlanCenter(false)}
      onOpen={(id, planId) => setProfile({ id, initialSection: "runs", planId })} />}
    {profileContact && <AgentProfile onTemplate={() => setBotTemplate(true)} initialFork={profile?.initialSection === "fork"} onForked={id => { setProfileId(null); openImportedAgent(id); }} key={`${profileContact.id}-${profile?.initialSection ?? "summary"}`} contact={profileContact} initialPlanId={profile?.planId} initialRunsOpen={profile?.initialSection === "runs"} onClose={() => setProfileId(null)} onEdit={() => setContactEditor(profileContact)} onChanged={refresh}
      onWorkingDirectoryChanged={workingDirectory.reload}
      onAntigravity={() => { setProfileId(null); setLocalPicker("antigravity"); }}
      onShare={canOpenAgentSharing(profileContact) ? () => openAgentSharing(profileContact.id) : undefined}
      onGroupShare={shareableFriendAgents.some(agent => agent.id === profileContact.id) ? () => shareAgent(profileContact.id) : undefined}
      pendingApprovals={actionableApprovals.filter(item => item.agentId === profileContact.id).length}
      onApprovals={() => { setProfileId(null); setGroupEditor(null); setMeOpen(false); switchScreen("approvals"); setApprovalAgentId(profileContact.id); }}
      onOpenThread={id => { setPlanCenter(false); setProfileId(null); setGroupEditor(null); setMeOpen(false); openThread(id); }} />}
    {contactEditor && contactEditor !== "new" && contactEditor.binding?.type === "local" && contactEditor.binding.localAgentId === "dsh" ?
      <NativeAgent contact={contactEditor} onClose={() => setContactEditor(null)} onSaved={async agent => {
        if (agent.id === contactEditor.id) await refresh();
        else { await startChat(agent, true); setProfileId(null); }
        setContactEditor(null);
      }}/> :
      contactEditor && <ContactEditor onDsh={contactEditor === "new" ? undefined : () => { setContactEditor(null); setProfileId(null); setNativeAgent(contactEditor); }} contact={contactEditor === "new" ? undefined : contactEditor} initialKind={contactEditorKind} contacts={contacts} onRefresh={refresh} onClose={() => setContactEditor(null)} onSaved={async saved => { setContactEditor(null); await refresh(); if (profileId === saved.id) return; setContactId(saved.id); setScreen(saved.kind === "agent" ? "agents" : "contacts"); setMobileDetail(true); }} />}
    {details && thread && (details === true || details.threadId === thread.id) && <ConversationDetails
      initialDecisionId={details === true ? undefined : details.decisionId} initialRunId={details === true ? undefined : details.runId} directoryFailureIds={directoryData?.directoryFailureIds} thread={thread} contacts={contacts} connections={data?.connections || []} busy={busy} onClose={() => setDetails(false)} onRead={setReading} onRun={(run, action) => void mutateRun(run, action)} onDecide={(decision, choice) => void decide(decision, choice)} />}
    {playOpen && thread?.kind === "group" && (!inviteReview || inviteReview.threadId === thread.id) && <GroupCollaboration key={thread.id} contacts={contacts} owner={data?.workspace?.displayName || contacts.find(c => c.id === 'self')?.name || translate("messenger.group.ownerFallback")} thread={thread}
      recipients={inviteReview?.friends}
      onSendInvite={sendGroupFriendInvite} onChanged={refresh} onClose={() => { setPlayOpen(false); setInviteReview(undefined); }} />}
    {preferences && data && <Preferences initialTab={preferences === "account" ? "account" : undefined} data={data} runs={screen === "chats" && thread?.id === selected ? thread.runs : undefined} onRefresh={refresh} onOpenAgentPicker={setLocalPicker}
      pendingAddress={pendingMCPAddress} onPendingAddressUsed={() => setPendingMCPAddress("")}
      notificationSettings={notificationPrefs && <NotificationSettings preferences={notificationPrefs} change={changeNotificationSettings} />}
      matrixSettings={matrix.enabled && <MatrixConnectionSettings snapshot={matrix.snapshot} act={command => {
        if (command.action === "logout") managedMatrix.pauseAutoConnect();
        return matrix.act(command);
      }}
        managedAvailable={Boolean(managedMatrixProfile)} connectManaged={managedMatrix.connect} />}
      onWelcome={() => { setAgentActivity(undefined); setPreferences(false); currentId.current = null; setSelected(null); setFriendsChat(undefined); setOwnedWorkspace(undefined); setThread(null); setScreen("chats"); setMobileDetail(true); const url = new URL(location.href); url.searchParams.delete("thread"); url.searchParams.delete("artifact"); url.searchParams.delete("revision"); url.searchParams.delete("material"); url.hash = ""; history.replaceState(null, "", url); if (guideThreadId) { openThread(guideThreadId, false); setOpenGuidePins(guideThreadId); } }} onClose={() => { setPreferences(false); refreshSafely(); }} />}
    {reading && <Reader key={reading.id} artifact={reading} sources={thread?.artifacts.some(item => item.id === reading.id) ? thread.messages.flatMap(m => m.attachments || []) : []} onClose={() => setReading(null)} />}
    {source && <Modal title={source.name} className="reader-modal" onClose={() => setSource(null)}>{sourcePreview?.materialId && <div className="library-preview-toolbar"><CommittedMaterialActions key={sourcePreview.materialId} id={sourcePreview.materialId} onOpenArtifact={openArtifact} onChanged={refreshLibrary} /></div>}<div className="reader-scroll">{source.media ? <ChatAttachmentContent key={source.media.id} attachment={{ ...source, media: source.media }} /> : <RichText text={source.text} reading />}</div></Modal>}
  </div></ForwardProvider>;
}
