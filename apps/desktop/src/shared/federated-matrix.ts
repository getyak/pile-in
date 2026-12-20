import { readMatrixGroupTargets, type MatrixGroupReply, type MatrixGroupRunScope, type MatrixGroupTrigger } from "../../../personal/src/matrix-group-contract";
import { matrixQuestionFromDisplayMentions, readMatrixDisplayMentions } from "../../../personal/src/matrix-mentions";
import { isMatrixMessageId } from "./matrix-pins";
import type { MatrixOwnAgentScope } from "../main/personal-host";
import { matrixAgentCardBody, matrixContactCardBody, matrixMediaLimit, matrixReactionEmoji, matrixVoiceMaxMs, readMatrixAgentCard, readMatrixContactCard, type MatrixAgentCommand, type MatrixCommand, type MatrixFriendAgentMessage, type MatrixMediaData, type MatrixOwnAgentPresentation, type MatrixRoomSummary, type MatrixSnapshot } from "../../../personal/src/matrix-contract";
import type { FederatedSourceOwner, MatrixAgentAuthority } from "./matrix-agent-authority";
import { readMatrixContactPreferenceChange } from "../../../personal/src/matrix-contact-preference";
import { identityPath, readAgentIdentityProposal, type AgentDeviceAck, type AgentDeviceIncoming, type AgentDeviceReceipt, type AgentDeviceScope, type AgentDeviceSend } from "./matrix-agent-device";
import { matrixFriendAgentQuestionLimit, type AgentTemplateImport, type FederatedAgentSelection, type FederatedInvitationSelection } from "../../../personal/src/federated-agent-contract";
import type { OfficialWelcomeRoom } from "./official-welcome";
import { t } from "./locale";
import { isLoopbackHost } from "../../../personal/src/loopback.mjs";
import { isCliAgentId } from "../../../personal/server/local-agent-ids.mjs";

export { isMatrixMessageId } from "./matrix-pins";

export function sameMatrixOwnAgentScope(a: MatrixOwnAgentScope, b: MatrixOwnAgentScope) {
  return a.roomId === b.roomId && a.ownerMxid === b.ownerMxid && a.peerMxid === b.peerMxid &&
    a.deviceId === b.deviceId && a.membership === b.membership;
}

export type MatrixOwnAgentReceipt = {
  eventId: string;
  ownerName: string;
  peerName: string;
  history: { id: string; speaker: "owner" | "peer"; text: string; agentName?: string }[];
};

export const MATRIX_CONTACT_TYPE = "com.agentstudio.contact.v1";
export const MATRIX_CONTACT_ACCEPT = "com.agentstudio.contact.accept.v1";
export const MATRIX_CONTACT_ACCOUNT_DATA = "com.agentstudio.contact.receipt.v1";
export const MATRIX_CONTACT_AGENT_PREVIEW = "com.agentstudio.contact.agent-preview.v1";
export const matrixKeyFileLimit = 16 * 1024 * 1024;
export const MATRIX_IPC = {
  action: "agentstudio:personal:matrix",
  changed: "agentstudio:personal:matrix-changed",
  command: "agentstudio:matrix:command",
  result: "agentstudio:matrix:result",
  signal: "agentstudio:matrix:signal",
  authorityChanged: "agentstudio:matrix:authority-changed",
  deviceInboxChanged: "agentstudio:matrix:agent-device-inbox",
  cancel: "agentstudio:matrix:cancel",
  locale: "agentstudio:matrix:locale",
  localeChanged: "agentstudio:matrix:locale-changed",
} as const;

export interface MatrixCryptoSession {
  homeserver: string;
  userId: string;
  deviceId: string;
  storagePassword: string;
}

export type MatrixSessionRecord = MatrixCryptoSession & { accessToken: string };

export interface ManagedMatrixAccount {
  accountKey: string | null;
}

export type ManagedMatrixSession = Omit<MatrixSessionRecord, "storagePassword"> & { accountKey: string };

export const isManagedMatrixAccountKey = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

export type MatrixFriendAgentRoomScope = AgentDeviceScope & { owner: FederatedSourceOwner; peerMxid: string };

export type MatrixRuntimeCommand =
  | Exclude<MatrixCommand, MatrixAgentCommand | { action: "login" | "register" | "connect-managed" | "keys-import" | "group-public-agent-set" | "group-agent-view" | "own-agent-ask" | "profile-agent-set" | "owner-agent-activity" }>
  | (Extract<MatrixCommand, { action: "login" | "register" }> & { storagePassword: string; welcomeRoom?: OfficialWelcomeRoom })
  | { action: "restore"; session: MatrixSessionRecord; previousCrypto?: MatrixCryptoSession; welcomeRoom?: OfficialWelcomeRoom }
  | { action: "keys-import"; passphrase: string; encryptedKeys: string }
  | (Extract<MatrixCommand, { action: "group-public-agent-set" }> & { name?: string; grantId?: string })
  | { action: "matrix-group-scan" }
  | { action: "matrix-group-before-dispatch"; scope: MatrixGroupRunScope }
  | { action: "matrix-group-ack"; eventIds: string[] }
  | { action: "matrix-group-publish"; reply: MatrixGroupReply; transactionId: string }
  | { action: "own-agent-context"; roomId: string }
  | { action: "own-agent-confirm"; scope: MatrixOwnAgentScope; transactionId: string; humanTextHash: string }
  | { action: "own-agent-message"; scope: MatrixOwnAgentScope; text: string; transactionId: string; agent?: MatrixOwnAgentPresentation; mentionName?: string }
  | { action: "friend-agent-room-question"; scope: MatrixFriendAgentRoomScope; name: string; publicationId: string; text: string; transactionId: string; replyTo?: string; message?: MatrixFriendAgentMessage }
  | { action: "agent-authority" }
  | { action: "agent-device-receipt"; receipt: AgentDeviceReceipt }
  | { action: "agent-device-send"; delivery: AgentDeviceSend }
  | { action: "agent-directory-fence" }
  | { action: "agent-device-ack"; inboxIds: string[] }
  | { action: "agent-share-draft-ack"; roomId: string; receiptId: string; draftId?: string };

export type MatrixShareDraft = { roomId: string; peerMxid: string; invitationId?: string; receiptId?: string; draftId?: string; preview?: true; showAllFriendProfiles?: true; selections: FederatedInvitationSelection[] };

export type MatrixRuntimeResult = { snapshot: MatrixSnapshot; session?: MatrixSessionRecord; mediaData?: MatrixMediaData; agentAuthority?: MatrixAgentAuthority; encryptedKeys?: string;
  groupTriggers?: MatrixGroupTrigger[];
  groupScanPending?: boolean;
  groupDispatchApproved?: boolean;
  groupReplyStatus?: "sent" | "discarded" | "wait";
  ownAgentScope?: MatrixOwnAgentScope | null;
  ownAgentReceipt?: MatrixOwnAgentReceipt;
  friendAgentRoomEventId?: string;
  agentPackets?: Array<{ inboxId: string; packet: AgentDeviceIncoming }>; deviceAck?: AgentDeviceAck; shareDrafts?: MatrixShareDraft[]; shareDraft?: MatrixShareDraft };

export interface ContactMembership {
  initiatorJoin: string;
  recipientJoin: string;
  invitation: string;
}

function field(value: unknown, name: Parameters<typeof t>[0], maxBytes: number, trim = true): string {
  const text = typeof value === "string" ? (trim ? value.trim() : value) : "";
  if (!text.trim() || new TextEncoder().encode(text).length > maxBytes || text.includes("\0")) throw new Error(t("matrixsetup.field.invalid", { name: t(name) }));
  return text;
}

export function matrixProfileName(value: unknown): string {
  if (typeof value !== "string" || /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(value)) throw new Error(t("matrixsetup.error.nameSingleLine"));
  const name = field(value, "connections.form.name", 320);
  if ([...name].length > 80) throw new Error(t("matrixsetup.error.nameTooLong"));
  return name;
}

export function readContactAgentPreview(content: Record<string, unknown>, receiptId: string, recipient: string): string[] | undefined {
  if (content.version !== 1 || content.receiptId !== receiptId || content.addressedTo !== recipient ||
      !Array.isArray(content.names) || content.names.length > 30) return;
  const relation = content["m.relates_to"] as { event_id?: unknown; rel_type?: unknown } | undefined;
  if (relation?.event_id !== receiptId || relation.rel_type !== MATRIX_CONTACT_AGENT_PREVIEW) return;
  try { return [...new Set(content.names.map(matrixProfileName))]; }
  catch { return; }
}

export function readMatrixHome(value: unknown): string {
  let url: URL;
  try { url = new URL(field(value, "matrixsetup.field.homeserver", 2048)); }
  catch { throw new Error(t("matrixsetup.error.homeserverRequired")); }
  const loopback = isLoopbackHost(url.hostname);
  if ((url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) ||
      url.username || url.password || url.search || url.hash || url.pathname !== "/") throw new Error(t("matrixsetup.error.httpsRequired"));
  return url.origin;
}

export function readMxid(value: unknown): string {
  const mxid = field(value, "approvals.relationship.matrixAccount", 255);
  if (!/^@[^:\s/?#]+:[^\s/?#]+$/u.test(mxid)) throw new Error(t("matrixsetup.error.mxidRequired"));
  return mxid;
}

function readRoomId(value: unknown): string {
  const id = field(value, "matrixsetup.field.room", 255);
  if (!/^![^\s/?#]+$/u.test(id)) throw new Error(t("matrixsetup.error.invalidRoom"));
  return id;
}

function readAgentConversation(value: Record<string, unknown>) {
  const roomId = readRoomId(value.roomId);
  if (value.groupRoomId === undefined) return { roomId };
  const groupRoomId = readRoomId(value.groupRoomId);
  if (groupRoomId === roomId) throw new Error(t("matrixsetup.error.independentGroupRequired"));
  return { roomId, groupRoomId };
}

function verificationId(value: unknown): string {
  const id = field(value, "matrixsetup.field.verificationId", 64);
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error(t("matrixsetup.error.invalidVerificationId"));
  return id;
}

function agentIdentifier(value: unknown): string {
  const id = field(value, "matrixsetup.field.agentId", 160, false);
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error(t("matrixsetup.error.invalidAgentId"));
  return id;
}

function revision(value: unknown, minimum: number): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < minimum) throw new Error(t("matrixsetup.error.refreshAgentState"));
  return value;
}

function readAgentSelections(value: unknown): FederatedAgentSelection[] {
  if (!Array.isArray(value) || value.length > 30) throw new Error(t("matrixsetup.error.invalidAgentSelections"));
  return value.map((entry: unknown) => {
    const selection = entry as { agentId?: unknown; skillIds?: unknown; identityFiles?: unknown; allowTemplateImport?: unknown } | undefined;
    if (!selection || Object.keys(selection).some(key => !["agentId", "skillIds", "identityFiles", "allowTemplateImport"].includes(key)) ||
        (selection.allowTemplateImport !== undefined && typeof selection.allowTemplateImport !== "boolean") ||
        !Array.isArray(selection.skillIds) || selection.skillIds.length > 20) throw new Error(t("matrixsetup.error.invalidAgentSelections"));
    const files = selection.identityFiles;
    if (files !== undefined && (!Array.isArray(files) || files.length > 3)) throw new Error(t("matrixsetup.error.invalidAgentIdentitySelection"));
    const identityFiles = files?.map(file => {
      if (!file || Object.keys(file).length !== 2 || !identityPath(file.path)) throw new Error(t("matrixsetup.error.invalidAgentIdentitySelection"));
      return { path: file.path, revision: revision(file.revision, 1) };
    });
    if (selection.allowTemplateImport && !identityFiles?.length) throw new Error(t("matrixsetup.error.identityVersionRequired"));
    return { agentId: agentIdentifier(selection.agentId), skillIds: selection.skillIds.map(agentIdentifier), ...(identityFiles ? { identityFiles } : {}),
      ...(selection.allowTemplateImport ? { allowTemplateImport: true } : {}) };
  });
}

function readAgentTargetKey(value: unknown): string {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) throw new Error(t("matrixsetup.error.reselectAgentSourceDevice"));
  return value;
}

function readTemplateImport(value: unknown): AgentTemplateImport {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== (Object.hasOwn(value, "workingProjectId") ? 8 : 7)) throw new Error(t("matrixsetup.error.invalidTemplateSelection"));
  const project = (value as Record<string, unknown>).workingProjectId;
  if (Object.hasOwn(value, "workingProjectId") && (typeof project !== "string" || !/^project_[a-f0-9-]{36}$/.test(project))) throw new Error(t("matrixsetup.error.invalidWorkingDirectory"));
  const { name, requestId, publicationId, targetKey, templateKey, localAgentId, files } = value as Record<string, unknown>;
  if (typeof localAgentId !== "string" || !(isCliAgentId(localAgentId) || /^model_[a-f0-9-]{36}$/.test(localAgentId))) throw new Error(t("matrixsetup.error.localRunnerRequired"));
  if (project !== undefined && localAgentId.startsWith("model_")) throw new Error(t("matrixsetup.error.invalidWorkingDirectory"));
  if (!Array.isArray(files) || !files.length || files.length > 3) throw new Error(t("matrixsetup.error.importFileVersionRequired"));
  const refs = files.map(file => {
    if (!file || Object.keys(file).length !== 3 || !identityPath(file.path)) throw new Error(t("matrixsetup.error.invalidTemplateFile"));
    return { path: file.path, revision: revision(file.revision, 1), shareId: verificationId(file.shareId) };
  });
  if (new Set(refs.map(file => file.path)).size !== refs.length) throw new Error(t("matrixsetup.error.duplicateTemplateFile"));
  return { requestId: verificationId(requestId), publicationId: agentIdentifier(publicationId), targetKey: readAgentTargetKey(targetKey), templateKey: readAgentTargetKey(templateKey),
    name: field(name, "matrixsetup.field.localAgentName", 320), localAgentId: localAgentId as AgentTemplateImport["localAgentId"], files: refs, ...(typeof project === "string" && { workingProjectId: project }) };
}

function readWorkspaceReferences(value: unknown) {
  if (!Array.isArray(value) || value.length > 20) throw new Error(t("matrixsetup.error.workspaceFilesLimit"));
  const refs = value.map(item => {
    if (!item || Object.keys(item).length !== 2 || typeof item.path !== "string" || item.path.length > 200) throw new Error(t("matrixsetup.error.invalidWorkspaceFile"));
    return { path: field(item.path, "matrixsetup.field.filePath", 800, false), revision: revision(item.revision, 1) };
  });
  if (new Set(refs.map(item => item.path)).size !== refs.length) throw new Error(t("matrixsetup.error.oneRevisionPerFile"));
  return refs;
}

function readInvitationSelections(value: unknown): FederatedInvitationSelection[] {
  if (!Array.isArray(value) || value.length > 30) throw new Error(t("matrixsetup.error.invalidAgentSelections"));
  return value.map((entry: unknown) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new Error(t("matrixsetup.error.invalidAgentSelections"));
    const { visibilityVersion, ...selection } = entry as Record<string, unknown>;
    if (selection.identityFiles !== undefined) throw new Error(t("matrixsetup.error.shareIdentityInFriendChat"));
    return { ...readAgentSelections([selection])[0]!, visibilityVersion: revision(visibilityVersion, 1) };
  });
}

export function isMatrixAgentCommand(command: MatrixCommand): command is MatrixAgentCommand { return command.action.startsWith("agent-"); }

function readMessageMentions(input: Record<string, unknown>, body: string) {
  if (input.mentionMxids !== undefined && (!Array.isArray(input.mentionMxids) || !input.mentionMxids.length || input.mentionMxids.length > 10)) {
    throw new Error(t("matrixsetup.error.invalidMention"));
  }
  const mentionMxids = Array.isArray(input.mentionMxids) ? input.mentionMxids.map(readMxid) : undefined;
  if (mentionMxids && new Set(mentionMxids).size !== mentionMxids.length) throw new Error(t("matrixsetup.error.duplicateMention"));
  const displayMentions = input.displayMentions === undefined ? undefined : readMatrixDisplayMentions(input.displayMentions, body);
  if (input.displayMentions !== undefined && (!displayMentions ||
      displayMentions.some(mention => mention.kind === "person" && (!mention.card.mxid || !mentionMxids?.includes(mention.card.mxid))))) {
    throw new Error(t("matrixclient.message.mentionsInvalid"));
  }
  return { ...(mentionMxids && { mentionMxids }), ...(displayMentions?.length && { displayMentions }) };
}

function readFriendAgentMessage(value: unknown, question: string): MatrixFriendAgentMessage | undefined {
  if (value === undefined) return;
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(t("matrixsetup.error.invalidAgentMessage"));
  const input = value as Record<string, unknown>;
  if (Object.keys(input).some(key => !["body", "displayMentions", "mentionMxids"].includes(key))) throw new Error(t("matrixsetup.error.invalidAgentMessageField"));
  const body = field(input.body, "friends.chat.pinFallback", 32768, false);
  const mentions = readMessageMentions(input, body);
  if (matrixQuestionFromDisplayMentions(body, mentions.displayMentions) !== question) throw new Error(t("matrixclient.error.agentQuestionMismatch"));
  return { body, ...mentions };
}

export function readMatrixCommand(value: unknown): MatrixCommand {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(t("matrixsetup.error.invalidAction"));
  const raw = value as Record<string, unknown>;
  const action = raw.action;
  const checkKeys = (...keys: string[]) => {
    if (Object.keys(raw).some(key => key !== "action" && !keys.includes(key))) throw new Error(t("matrixsetup.error.invalidActionField"));
  };
  switch (action) {
    case "status":
    case "connect-managed":
    case "logout":
      checkKeys();
      return { action };
    case "welcome-join":
      checkKeys("retry");
      if (raw.retry !== undefined && raw.retry !== true) throw new Error(t("matrixsetup.error.invalidWelcomeRequest"));
      return { action, ...(raw.retry && { retry: true }) };
    case "owner-agent-activity": {
      checkKeys("conversationId", "beforeId");
      const { conversationId, beforeId } = raw;
      if (conversationId === undefined && beforeId === undefined) return { action };
      if (typeof conversationId !== "string" || !/^[a-f0-9]{64}$/.test(conversationId) ||
          (beforeId !== undefined && (typeof beforeId !== "string" || !/^[a-f0-9]{64}$/.test(beforeId)))) throw new Error(t("matrixsetup.error.invalidAgentShareChat"));
      return { action, conversationId, beforeId };
    }
    case "profile-agent-set":
      checkKeys("agentId", "visible");
      if (typeof raw.visible !== "boolean") throw new Error(t("matrixsetup.error.cardVisibilityRequired"));
      return { action, agentId: agentIdentifier(raw.agentId), visible: raw.visible };
    case "profile-name-set":
      checkKeys("name");
      return { action, name: matrixProfileName(raw.name) };
    case "presence-share-set":
      checkKeys("enabled");
      if (typeof raw.enabled !== "boolean") throw new Error(t("matrixsetup.error.invalidPresenceSetting"));
      return { action, enabled: raw.enabled };
    case "contact-alias-set":
      checkKeys("roomId", "name");
      return { action, roomId: readRoomId(raw.roomId), name: raw.name === "" ? "" : matrixProfileName(raw.name) };
    case "contact-preference-set":
      checkKeys("roomId", "peerMxid", "change");
      return { action, roomId: readRoomId(raw.roomId), peerMxid: readMxid(raw.peerMxid), change: readMatrixContactPreferenceChange(raw.change) };
    case "contact-preview-view":
      checkKeys("roomId");
      return { action, roomId: readRoomId(raw.roomId) };
    case "contact-preview-share": {
      checkKeys("roomId", "entries");
      if (!Array.isArray(raw.entries) || raw.entries.length > 30) throw new Error(t("matrixsetup.error.invalidAgentPreview"));
      const entries = raw.entries.map((value: unknown) => {
        if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== 3) throw new Error(t("matrixsetup.error.invalidAgentPreview"));
        const entry = value as Record<string, unknown>;
        return { agentId: agentIdentifier(entry.agentId), name: matrixProfileName(entry.name), visibilityVersion: revision(entry.visibilityVersion, 1) };
      });
      if (new Set(entries.map(entry => entry.agentId)).size !== entries.length) throw new Error(t("matrixsetup.error.duplicateAgentPreview"));
      return { action, roomId: readRoomId(raw.roomId), entries };
    }
    case "login":
    case "register": {
      checkKeys("homeserver", "username", "password");
      const username = field(raw.username, "preferences.tabs.account", 255);
      if (action === "register" && !/^[a-z0-9._=/-]+$/.test(username)) throw new Error(t("matrixsetup.error.lowercaseUsername"));
      return { action, homeserver: readMatrixHome(raw.homeserver), username, password: field(raw.password, "matrixconversations.settings.password", 4096, false) };
    }
    case "keys-export":
    case "keys-import": {
      checkKeys("passphrase");
      const passphrase = field(raw.passphrase, "matrixconversations.keys.filePassword", 1024, false);
      if (action === "keys-export" && [...passphrase].length < 12) throw new Error(t("matrixsetup.error.passphraseTooShort"));
      return { action, passphrase };
    }
    case "friend-preview":
      checkKeys("mxid");
      return { action, mxid: readMxid(raw.mxid) };
    case "friend-request":
      checkKeys("mxid", "note");
      return { action, mxid: readMxid(raw.mxid), ...(raw.note === undefined ? {} : { note: field(raw.note, "matrixsetup.field.requestNote", 512) }) };
    case "group-create": {
      checkKeys("title", "members");
      if (!Array.isArray(raw.members) || raw.members.length < 1 || raw.members.length > 30) throw new Error(t("matrixsetup.error.groupMembersRequired"));
      const members = raw.members.map(readMxid);
      if (new Set(members).size !== members.length) throw new Error(t("matrixsetup.error.duplicateGroupMember"));
      return { action, title: field(raw.title, "contacts.group.nameLabel", 240), members };
    }
    case "group-invite":
      checkKeys("roomId", "mxid", "requestId");
      if (raw.requestId !== undefined && !isMatrixMessageId(raw.requestId)) throw new Error(t("matrixsetup.error.invalidInvitationState"));
      return { action, roomId: readRoomId(raw.roomId), mxid: readMxid(raw.mxid), ...(raw.requestId && { requestId: raw.requestId }) };
    case "timeline":
      checkKeys("roomId", "history");
      if (raw.history !== undefined && raw.history !== "older" && raw.history !== "expanded") throw new Error(t("matrixsetup.error.unknownAction"));
      return { action, roomId: readRoomId(raw.roomId), ...(raw.history && { history: raw.history }) };
    case "group-agent-view":
      checkKeys("roomId");
      return { action, roomId: readRoomId(raw.roomId) };
    case "group-public-agents-setup":
      checkKeys("roomId");
      return { action, roomId: readRoomId(raw.roomId) };
    case "group-participation-set":
      checkKeys("roomId", "enabled");
      if (typeof raw.enabled !== "boolean") throw new Error(t("matrixsetup.error.groupParticipationRequired"));
      return { action, roomId: readRoomId(raw.roomId), enabled: raw.enabled };
    case "group-public-agent-set":
      checkKeys("roomId", "agentId", "enabled", "proactive");
      if (typeof raw.enabled !== "boolean" || (raw.proactive !== undefined && typeof raw.proactive !== "boolean") ||
          (raw.proactive && !raw.enabled)) throw new Error(t("matrixsetup.error.groupAgentModeRequired"));
      return { action, roomId: readRoomId(raw.roomId), agentId: agentIdentifier(raw.agentId), enabled: raw.enabled,
        ...(raw.proactive !== undefined && { proactive: raw.proactive }) };
    case "group-agent-set":
      checkKeys("roomId", "agentId", "enabled");
      if (typeof raw.enabled !== "boolean") throw new Error(t("matrixsetup.error.groupDisplayStateRequired"));
      return { action, roomId: readRoomId(raw.roomId), agentId: agentIdentifier(raw.agentId), enabled: raw.enabled };
    case "agent-view":
      checkKeys("roomId", "targetKey", "groupRoomId");
      return { action, ...readAgentConversation(raw), ...(raw.targetKey === undefined ? {} : { targetKey: readAgentTargetKey(raw.targetKey) }) };
    case "agent-share": {
      checkKeys("roomId", "expectedVersion", "selections", "showAllFriendProfiles");
      const { showAllFriendProfiles } = raw;
      if ((showAllFriendProfiles !== undefined && typeof showAllFriendProfiles !== "boolean") ||
          (showAllFriendProfiles === undefined && raw.selections === undefined)) throw new Error(t("matrixsetup.error.visibleAgentScopeRequired"));
      return { action, roomId: readRoomId(raw.roomId), expectedVersion: revision(raw.expectedVersion, 0),
        ...(raw.selections !== undefined && { selections: readAgentSelections(raw.selections) }),
        ...(showAllFriendProfiles !== undefined && { showAllFriendProfiles }) };
    }
    case "agent-share-one": {
      checkKeys("roomId", "expectedVersion", "agentId", "enabled");
      if (typeof raw.enabled !== "boolean") throw new Error(t("matrixsetup.error.sharingStateRequired"));
      return { action, roomId: readRoomId(raw.roomId), expectedVersion: revision(raw.expectedVersion, 0),
        agentId: agentIdentifier(raw.agentId), enabled: raw.enabled };
    }
    case "agent-template-import":
      checkKeys("roomId", "input");
      return { action, roomId: readRoomId(raw.roomId), input: readTemplateImport(raw.input) };
    case "agent-call": {
      checkKeys("roomId", "requestId", "publicationId", "targetKey", "purpose", "groupRoomId", "ownerReadable", "folderProjectId");
      const folder = raw.folderProjectId;
      if (folder !== undefined && (typeof folder !== "string" || !/^project_[a-f0-9-]{36}$/.test(folder) ||
          raw.ownerReadable !== true || raw.groupRoomId !== undefined)) throw new Error(t("matrixsetup.error.directoryNeedsVerifiedChat"));
      if (raw.ownerReadable !== undefined && (raw.ownerReadable !== true || raw.groupRoomId !== undefined)) throw new Error(t("matrixsetup.error.invalidHistoryConsent"));
      const requestId = agentIdentifier(raw.requestId), purpose = field(raw.purpose, "matrixsetup.field.callPurpose", 8000);
      if (requestId.length < 16 || requestId.length > 64 || purpose.length > matrixFriendAgentQuestionLimit || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(purpose)) throw new Error(t("matrixsetup.error.invalidAgentCall"));
      return { action, ...readAgentConversation(raw), requestId, publicationId: agentIdentifier(raw.publicationId), targetKey: readAgentTargetKey(raw.targetKey), purpose, ...(typeof folder === "string" && { folderProjectId: folder }), ...(raw.ownerReadable === true ? { ownerReadable: true } : {}) };
    }
    case "agent-ask-in-room": {
      checkKeys("roomId", "publicationId", "targetKey", "text", "transactionId", "replyTo", "message");
      const text = field(raw.text, "matrixsetup.field.callPurpose", 8000), transactionId = agentIdentifier(raw.transactionId);
      const { replyTo } = raw;
      if (text.length > matrixFriendAgentQuestionLimit || transactionId.length < 16 || transactionId.length > 64 ||
          /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(text) ||
          (replyTo !== undefined && !isMatrixMessageId(replyTo))) throw new Error(t("matrixsetup.error.invalidAgentCall"));
      const message = readFriendAgentMessage(raw.message, text);
      return { action, roomId: readRoomId(raw.roomId), publicationId: agentIdentifier(raw.publicationId),
        targetKey: readAgentTargetKey(raw.targetKey), text, transactionId, ...(replyTo && { replyTo }), ...(message && { message }) };
    }
    case "agent-folder-review": {
      checkKeys("roomId", "requestId", "targetKey", "choice", "draftId");
      const { choice, draftId } = raw;
      if ((choice !== "apply" && choice !== "dismiss" && choice !== "stop") ||
        (choice === "stop" ? draftId !== undefined : typeof draftId !== "string" || !/^[a-f0-9-]{36}$/.test(draftId))) throw new Error(t("matrixsetup.error.invalidEditProposal"));
      return { action, roomId: readRoomId(raw.roomId), requestId: agentIdentifier(raw.requestId), targetKey: readAgentTargetKey(raw.targetKey),
        choice, ...(typeof draftId === "string" && { draftId }) };
    }
    case "agent-project-save":
      checkKeys("roomId", "requestId", "targetKey");
      return { action, roomId: readRoomId(raw.roomId), requestId: agentIdentifier(raw.requestId), targetKey: readAgentTargetKey(raw.targetKey) };
    case "agent-identity-propose": {
      checkKeys("roomId", "targetKey", "proposal");
      const proposal = readAgentIdentityProposal(raw.proposal);
      if (!proposal) throw new Error(t("matrixsetup.error.identityProposalTooLarge"));
      return { action, roomId: readRoomId(raw.roomId), targetKey: readAgentTargetKey(raw.targetKey), proposal };
    }
    case "agent-identity-review": {
      checkKeys("roomId", "proposalId", "version", "choice");
      if (typeof raw.proposalId !== "string" || !/^[a-f0-9]{64}$/.test(raw.proposalId) || (raw.choice !== "approve" && raw.choice !== "reject")) throw new Error(t("matrixsetup.error.invalidIdentityReview"));
      return { action, roomId: readRoomId(raw.roomId), proposalId: raw.proposalId, version: revision(raw.version, 1), choice: raw.choice };
    }
    case "agent-decide": {
      checkKeys("roomId", "groupRoomId", "requestKey", "version", "decision", "workspaceFiles");
      const { decision } = raw;
      if (decision !== "deny" && decision !== "once" && decision !== "day" && decision !== "week" && decision !== "month" && decision !== "long-lived") throw new Error(t("matrixsetup.error.invalidGrantDuration"));
      if (decision === "deny" && raw.workspaceFiles !== undefined) throw new Error(t("matrixsetup.error.noFilesWhenDenied"));
      return { action, ...readAgentConversation(raw), requestKey: agentIdentifier(raw.requestKey), version: revision(raw.version, 1), decision,
        ...(raw.workspaceFiles === undefined ? {} : { workspaceFiles: readWorkspaceReferences(raw.workspaceFiles) }) };
    }
    case "agent-revoke":
      checkKeys("roomId", "groupRoomId", "grantId", "version");
      return { action, ...readAgentConversation(raw), grantId: agentIdentifier(raw.grantId), version: revision(raw.version, 1) };
    case "agent-artifact-review": {
      checkKeys("roomId", "groupRoomId", "draftId", "version", "decision");
      if (raw.decision !== "save" && raw.decision !== "dismiss") throw new Error(t("matrixsetup.error.invalidArtifactReview"));
      return { action, ...readAgentConversation(raw), draftId: agentIdentifier(raw.draftId), version: revision(raw.version, 1), decision: raw.decision };
    }
    case "agent-workspace-edit-preview":
      checkKeys("roomId", "groupRoomId", "draftId");
      return { action, ...readAgentConversation(raw), draftId: agentIdentifier(raw.draftId) };
    case "agent-workspace-edit-review": {
      checkKeys("roomId", "groupRoomId", "draftId", "version", "decision");
      if (raw.decision !== "apply" && raw.decision !== "dismiss") throw new Error(t("matrixsetup.error.editDraftDecisionRequired"));
      return { action, ...readAgentConversation(raw), draftId: agentIdentifier(raw.draftId), version: revision(raw.version, 1), decision: raw.decision };
    }
    case "own-agent-ask": {
      checkKeys("roomId", "agentId", "text", "transactionId", "includeHistory");
      if (raw.includeHistory !== undefined && typeof raw.includeHistory !== "boolean") throw new Error(t("matrixsetup.error.invalidChatContext"));
      const transactionId = agentIdentifier(raw.transactionId);
      if (transactionId.length < 16 || transactionId.length > 64) throw new Error(t("matrixsetup.error.invalidTransactionId"));
      const text = field(raw.text, "matrixsetup.field.question", 8000);
      return { action, roomId: readRoomId(raw.roomId), agentId: agentIdentifier(raw.agentId), text, transactionId, ...(raw.includeHistory && { includeHistory: true }) };
    }
    case "send": {
      checkKeys("roomId", "text", "transactionId", "replyTo", "agentCard", "contactCard", "mentionMxids", "displayMentions", "groupAgentTargets");
      const groupAgentTargets = raw.groupAgentTargets === undefined ? undefined : readMatrixGroupTargets(raw.groupAgentTargets);
      if (raw.groupAgentTargets !== undefined && (!groupAgentTargets || raw.agentCard !== undefined || raw.contactCard !== undefined))
        throw new Error(t("matrixsetup.error.invalidGroupAgentMention"));
      const transactionId = field(raw.transactionId, "matrixsetup.field.transactionId", 128);
      if (!/^[A-Za-z0-9_-]+$/.test(transactionId)) throw new Error(t("matrixsetup.error.invalidTransactionId"));
      const replyTo = raw.replyTo === undefined ? undefined : field(raw.replyTo, "matrixsetup.field.replyTo", 255, false);
      if (replyTo !== undefined && !isMatrixMessageId(replyTo)) throw new Error(t("matrixsetup.error.invalidMessageId"));
      const agentCard = readMatrixAgentCard(raw.agentCard);
      const contactCard = readMatrixContactCard(raw.contactCard);
      if (raw.agentCard !== undefined && (!agentCard || raw.contactCard !== undefined)) throw new Error(t("matrixclient.message.agentCardInvalid"));
      if (raw.contactCard !== undefined && !contactCard) throw new Error(t("matrixclient.message.contactCardInvalid"));
      if (typeof raw.text !== "string" || raw.text.length > 32768 || raw.text.includes("\0")) throw new Error(t("matrixsetup.error.invalidMessage"));
      field(agentCard ? matrixAgentCardBody(agentCard, raw.text) : contactCard ? matrixContactCardBody(contactCard, raw.text) : raw.text, "friends.chat.pinFallback", 32768, false);
      return { action, roomId: readRoomId(raw.roomId), text: raw.text, transactionId, ...(groupAgentTargets && { groupAgentTargets }),
        ...(replyTo && { replyTo }), ...(agentCard && { agentCard }), ...(contactCard && { contactCard }),
        ...readMessageMentions(raw, raw.text) };
    }
    case "media-send": {
      checkKeys("roomId", "media", "transactionId");
      const transactionId = verificationId(raw.transactionId);
      if (!raw.media || typeof raw.media !== "object" || Array.isArray(raw.media)) throw new Error(t("matrixsetup.error.attachmentRequired"));
      const { kind, name, mime, bytes, duration, ...extra } = raw.media as Record<string, unknown>;
      if (Object.keys(extra).length || (kind !== "image" && kind !== "audio" && kind !== "file") ||
          !(bytes instanceof ArrayBuffer) || bytes.byteLength > matrixMediaLimit || (kind !== "file" && !bytes.byteLength) ||
          typeof mime !== "string" || mime.length > 128 ||
          (duration !== undefined && (kind !== "audio" || typeof duration !== "number" ||
            !Number.isSafeInteger(duration) || duration < 0 || duration > matrixVoiceMaxMs))) throw new Error(t("matrixsetup.error.invalidAttachment"));
      return { action, roomId: readRoomId(raw.roomId), transactionId, media: { kind, name: field(name, "matrixsetup.field.fileName", 768), mime, bytes, duration } };
    }
    case "media-preview":
    case "media-save": {
      checkKeys("roomId", "eventId");
      if (!isMatrixMessageId(raw.eventId)) throw new Error(t("matrixsetup.error.invalidMessageId"));
      return { action, roomId: readRoomId(raw.roomId), eventId: raw.eventId };
    }
    case "pin-open":
    case "pin-set": {
      checkKeys("roomId", "eventId", ...(action === "pin-set" ? ["active"] : []));
      if (!isMatrixMessageId(raw.eventId)) throw new Error(t("matrixsetup.error.invalidMessageId"));
      const roomId = readRoomId(raw.roomId), eventId = raw.eventId;
      if (action === "pin-open") return { action, roomId, eventId };
      if (typeof raw.active !== "boolean") throw new Error(t("matrixsetup.error.pinStateRequired"));
      return { action, roomId, eventId, active: raw.active };
    }
    case "react": {
      checkKeys("roomId", "eventId", "emoji");
      const eventId = field(raw.eventId, "matrixsetup.field.eventId", 255, false);
      if (!isMatrixMessageId(eventId)) throw new Error(t("matrixsetup.error.invalidMessageId"));
      const emoji = raw.emoji === null ? null : matrixReactionEmoji(raw.emoji);
      if (emoji === undefined) throw new Error(t("matrixsetup.error.unsupportedReaction"));
      return { action, roomId: readRoomId(raw.roomId), eventId, emoji };
    }
    case "verify-reply":
      checkKeys("roomId", "flowId", "comparisonId", "matches");
      if (typeof raw.matches !== "boolean") throw new Error(t("matrixsetup.error.verificationMatchRequired"));
      return { action, roomId: readRoomId(raw.roomId), flowId: verificationId(raw.flowId),
        comparisonId: verificationId(raw.comparisonId), matches: raw.matches };
    case "verify-accept":
    case "verify-cancel":
      checkKeys("roomId", "flowId");
      return { action, roomId: readRoomId(raw.roomId), flowId: verificationId(raw.flowId) };
    case "accept":
      checkKeys("roomId", "agentSelections", "agentSelectionsEdited");
      if (raw.agentSelectionsEdited !== undefined && (raw.agentSelectionsEdited !== true || raw.agentSelections === undefined)) throw new Error(t("matrixsetup.error.invalidAgentSelections"));
      return { action, roomId: readRoomId(raw.roomId), ...(raw.agentSelections === undefined ? {} : { agentSelections: readInvitationSelections(raw.agentSelections) }),
        ...(raw.agentSelectionsEdited === true ? { agentSelectionsEdited: true } : {}) };
    case "reject":
    case "leave":
      checkKeys("roomId", "approvalMembership");
      if (raw.approvalMembership !== undefined && raw.approvalMembership !== "invite" && raw.approvalMembership !== "join") throw new Error(t("matrixsetup.error.invalidInvitationState"));
      return { action, roomId: readRoomId(raw.roomId), ...(raw.approvalMembership && { approvalMembership: raw.approvalMembership }) };
    case "verify-start":
    case "verify-setup":
    case "friend-remove":
      checkKeys("roomId");
      return { action, roomId: readRoomId(raw.roomId) };
    default:
      throw new Error(t("matrixsetup.error.unknownAction"));
  }
}

export function matchesPriorContactInvite(unsigned: Record<string, unknown>, invitationId: string, initiator: string): boolean {
  if (!invitationId.startsWith("$") || unsigned.replaces_state !== invitationId || unsigned.prev_sender !== initiator) return false;
  const previous = unsigned.prev_content;
  return Boolean(previous && typeof previous === "object" && "membership" in previous && previous.membership === "invite");
}

export function contactAccepted(
  room: { roomId: string; initiator: string; recipient: string; joined: readonly string[]; membership: ContactMembership },
  receipt: { roomId: string; sender: string; initiator: string; recipient: string; encrypted: boolean; membership: ContactMembership } | undefined,
): boolean {
  return Boolean(receipt?.encrypted && room.initiator !== room.recipient && room.joined.length === 2 &&
    room.joined.includes(room.initiator) && room.joined.includes(room.recipient) &&
    receipt.roomId === room.roomId && receipt.sender === room.recipient &&
    receipt.recipient === room.recipient && receipt.initiator === room.initiator &&
    receipt.membership.initiatorJoin === room.membership.initiatorJoin &&
    receipt.membership.recipientJoin === room.membership.recipientJoin &&
    receipt.membership.invitation === room.membership.invitation);
}

export function canSendMatrixText(room: Pick<MatrixRoomSummary, "kind" | "encrypted" | "membership" | "accepted">): boolean {
  return room.encrypted && room.membership === "join" && (room.kind !== "contact" || room.accepted === true);
}

export function organizeMatrixContactRooms(rooms: MatrixRoomSummary[]): MatrixRoomSummary[] {
  const primary = new Map<string, string>();
  for (const room of rooms) {
    if (room.kind !== "contact" || !room.peerMxid || !canSendMatrixText(room)) continue;
    const candidate = primary.get(room.peerMxid);
    // Room IDs are stable on both homeservers. Activity and sync order are local.
    if (!candidate || room.id < candidate) primary.set(room.peerMxid, room.id);
  }
  return rooms.map(room => {
    const main = room.kind === "contact" && room.peerMxid ? primary.get(room.peerMxid) : undefined;
    return main && main !== room.id ? { ...room, primaryContactRoomId: main } : room;
  });
}
