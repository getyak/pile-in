import { t } from "../../shared/locale";
import { EventStatus, EventType, KnownMembership, MatrixError, MatrixEvent, Method, MsgType, RelationType, type MatrixClient, type Room } from "matrix-js-sdk";
import {
  MATRIX_GROUP_AGENT_PROFILE, MATRIX_GROUP_PARTICIPATION, MATRIX_GROUP_PUBLIC_AGENT, MATRIX_GROUP_TURN,
  chooseMatrixGroupProactiveAgent, isGroupAgentId, isGroupDeviceId, isGroupEventId, isGroupMxid, matrixGroupTargetKey, matrixGroupWindowMs, matrixGroupProactiveQuietMs, matrixGroupMemberLimit, isMatrixGroupGrantId,
  readMatrixGroupTurn, sameMatrixGroupAudience, type MatrixGroupAuthorityProof, type MatrixGroupParticipation, type MatrixGroupRunScope,
  type MatrixGroupTrigger, type MatrixGroupTurn, type MatrixRoomAgentTarget,
} from "../../../../personal/src/matrix-group-contract";
import { matrixAgentCardKey, matrixContactCardKey } from "../../../../personal/src/matrix-contract";
import { eventForTransaction, matrixDisplayName, withScopedMatrixRecipients } from "./messages";

declare module "matrix-js-sdk/lib/@types/event" {
  interface StateEvents {
    [MATRIX_GROUP_PARTICIPATION]: { version: 1; enabled: boolean };
    [MATRIX_GROUP_PUBLIC_AGENT]: { version: 1; ownerMembershipEventId: string; agents: GroupPublicationEntry[] };
  }
  interface TimelineEvents {
    [MATRIX_GROUP_AGENT_PROFILE]: { version: 1; agentId: string; name: string };
  }
}

const ownAgentKey = "com.agentstudio.own_agent.v1";
const maxTriggers = 96;
const emptyProactiveRosterLifetime = 750;
const humanPrompt = (text: string) => /[\p{L}\p{N}]/u.test(text) && new TextEncoder().encode(text).length <= 8_000;
const usableName = (value: unknown): value is string =>
  typeof value === "string" && value.trim() === value && value.length > 0 && value.length <= 80 && !/[\p{Cc}\p{Cf}]/u.test(value);

type GroupPublicationEntry = { agentId: string; sourceDeviceId: string; grantId: string; proactive: boolean; profileEventId: string };
type Publication = MatrixRoomAgentTarget & GroupPublicationEntry;
const maxPublicAgentsPerOwner = 12;

function ownerPublications(content: { version?: number; ownerMembershipEventId?: unknown; agents?: unknown }, currentMembership?: string): GroupPublicationEntry[] {
  if (content.version !== 1 || !isGroupEventId(currentMembership) || content.ownerMembershipEventId !== currentMembership ||
      Object.keys(content).length !== 3 || !Array.isArray(content.agents) ||
      content.agents.length > maxPublicAgentsPerOwner) return [];
  const seen = new Set<string>();
  const agents: GroupPublicationEntry[] = [];
  for (const entry of content.agents) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry) || Object.keys(entry).length !== 5) return [];
    const { agentId, sourceDeviceId, grantId, proactive, profileEventId } = entry;
    if (!isGroupAgentId(agentId) || !isGroupDeviceId(sourceDeviceId) || !isMatrixGroupGrantId(grantId) || typeof proactive !== "boolean" ||
        !isGroupEventId(profileEventId) || seen.has(agentId)) return [];
    seen.add(agentId);
    agents.push({ agentId, sourceDeviceId, grantId, proactive, profileEventId });
  }
  return agents;
}

function enabledPolicy(event: MatrixEvent | null | undefined) {
  const eventId = event?.getId();
  const content = event?.getContent();
  return event && !event.isRedacted() && isGroupEventId(eventId) &&
    content?.version === 1 && content.enabled === true && Object.keys(content).length === 2 ? eventId : undefined;
}

function policy(room: Room) {
  return enabledPolicy(room.currentState.getStateEvents(MATRIX_GROUP_PARTICIPATION, ""));
}

function roomPublications(events: readonly MatrixEvent[], joined: Record<string, string>) {
  return events.flatMap(event => {
    const ownerMxid = event.getSender(), enableEventId = event.getId();
    if (event.isRedacted() || !isGroupMxid(ownerMxid) || !isGroupEventId(enableEventId) ||
        event.getStateKey() !== ownerMxid || !Object.hasOwn(joined, ownerMxid)) return [];
    return ownerPublications(event.getContent(), joined[ownerMxid]).map(entry => ({ ...entry, ownerMxid, enableEventId }));
  }).sort((left, right) => matrixGroupTargetKey(left).localeCompare(matrixGroupTargetKey(right), "en")).slice(0, 100);
}

function publications(room: Room): Publication[] {
  const members = room.getJoinedMembers();
  if (members.length > matrixGroupMemberLimit) return [];
  const joined = Object.fromEntries(members.flatMap(member => {
    const id = member.events.member?.getId();
    return id ? [[member.userId, id]] : [];
  }));
  return roomPublications(room.currentState.getStateEvents(MATRIX_GROUP_PUBLIC_AGENT), joined);
}

function joinedAudience(room: Room, minimum = 2) {
  const members = room.getJoinedMembers();
  if (members.length < minimum || members.length > matrixGroupMemberLimit) return;
  const entries = [];
  for (const member of members) {
    const event = member.events.member;
    const eventId = event?.getId();
    if (!event || event.isRedacted() || event.getContent().membership !== KnownMembership.Join ||
        event.getSender() !== member.userId || !isGroupMxid(member.userId) || !isGroupEventId(eventId)) return;
    entries.push([member.userId, eventId]);
  }
  return Object.fromEntries(entries) as Record<string, string>;
}

function acceptedTargets(state: Publication[], targets: readonly MatrixRoomAgentTarget[]) {
  return targets.every(target => state.some(item =>
    item.ownerMxid === target.ownerMxid && item.agentId === target.agentId && item.enableEventId === target.enableEventId));
}

function committed(event: MatrixEvent) {
  return isGroupEventId(event.getId()) && (event.status === null || event.status === EventStatus.SENT) &&
    !event.isRedacted() && !event.isDecryptionFailure() && event.getWireType() === EventType.RoomMessageEncrypted &&
    event.messageVisibility().visible;
}

function originalHumanTurn(event: MatrixEvent) {
  if (!committed(event) || event.getType() !== EventType.RoomMessage) return;
  const content = event.getOriginalContent();
  const relation = content["m.relates_to"];
  if (content.msgtype !== MsgType.Text || typeof content.body !== "string" || !humanPrompt(content.body) ||
      relation?.rel_type === RelationType.Replace || event.getWireContent()["m.relates_to"]?.rel_type === RelationType.Replace ||
      Object.hasOwn(content, ownAgentKey) || Object.hasOwn(content, matrixAgentCardKey) || Object.hasOwn(content, matrixContactCardKey)) return;
  const turn = readMatrixGroupTurn(content[MATRIX_GROUP_TURN]);
  if (turn && (!turn.proactive || !relation)) return { turn, text: content.body };
}

function humanContinued(room: Room, eventId: string) {
  const events = room.getLiveTimeline().getEvents();
  const index = events.findIndex(event => event.getId() === eventId);
  if (index < 0) return true;
  return events.slice(index + 1).some(event => {
    if (event.isRedacted() || !isGroupEventId(event.getId()) || (event.status !== null && event.status !== EventStatus.SENT) ||
        event.getWireType() !== EventType.RoomMessageEncrypted) return false;
    if (event.isDecryptionFailure() || event.getType() === EventType.RoomMessageEncrypted) return true;
    const content = event.getOriginalContent();
    return event.getType() === EventType.RoomMessage && content.msgtype === MsgType.Text &&
      !Object.hasOwn(content, ownAgentKey) && content["m.relates_to"]?.rel_type !== RelationType.Replace;
  });
}

async function groupConsentPath(ownerMxid: string, roomId: string, agentId: string) {
  const bytes = new TextEncoder().encode(JSON.stringify([roomId, agentId]));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const key = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  // This independent key is writable only by the Matrix account, without widening room power.
  return `/user/${encodeURIComponent(ownerMxid)}/account_data/com.agentstudio.group.agent_consent.v1.${key}`;
}

export class MatrixGroupParticipationRuntime {
  private readonly observed = new Map<string, { room: Room; event: MatrixEvent; expiresAt: number; explicitOnly: boolean }>();
  private readonly recovery = new Map<string, { turn?: MatrixGroupTurn; at: number }>();
  private readonly roster = new Map<string, { event: MatrixEvent; room: Room }>();
  private readonly emptyProactiveRosters = new Map<string, { at: number; policyEventId: string; audience: Record<string, string> }>();

  constructor(private readonly groupAllowed: (room: Room) => boolean,
    private readonly synced: (client: MatrixClient) => boolean) {}

  reset() {
    this.observed.clear();
    this.recovery.clear();
    this.roster.clear();
    this.emptyProactiveRosters.clear();
  }

  invalidateRoster(room: Room) {
    for (const [key, entry] of this.roster) if (entry.room === room) this.roster.delete(key);
  }

  private readName(room: Room, event: MatrixEvent, publication: Publication) {
    if (!committed(event) || event.getRoomId() !== room.roomId || event.getId() !== publication.profileEventId ||
        event.getSender() !== publication.ownerMxid || event.getType() !== MATRIX_GROUP_AGENT_PROFILE) return;
    const { version, agentId, name } = event.getOriginalContent();
    return version === 1 && agentId === publication.agentId && usableName(name) ? name : undefined;
  }

  private async publicationName(client: MatrixClient, room: Room, publication: Publication) {
    const key = JSON.stringify([room.roomId, publication.profileEventId]);
    const cached = this.roster.get(key);
    const stored = room.findEventById(publication.profileEventId) ?? (cached?.room === room ? cached.event : undefined);
    if (stored) return this.readName(room, stored, publication);
    try {
      const event = new MatrixEvent(await client.fetchRoomEvent(room.roomId, publication.profileEventId));
      if (event.getRoomId() !== room.roomId || event.getSender() !== publication.ownerMxid || event.getId() !== publication.profileEventId ||
          event.getWireType() !== EventType.RoomMessageEncrypted) return;
      await client.decryptEventIfNeeded(event);
      const name = this.readName(room, event, publication);
      if (name && this.synced(client)) {
        if (this.roster.size >= 120) this.roster.clear();
        this.roster.set(key, { event, room });
      }
      return name;
    } catch { return undefined; }
  }

  authority(room: Room): MatrixGroupAuthorityProof | undefined {
    const audience = joinedAudience(room);
    const agents = publications(room).map(({ ownerMxid, agentId, enableEventId, sourceDeviceId, grantId, proactive }) =>
      ({ ownerMxid, agentId, enableEventId, sourceDeviceId, grantId, proactive }));
    return audience && agents.length ? { audience, agents, policyEventId: policy(room) } : undefined;
  }

  async view(client: MatrixClient, room: Room): Promise<MatrixGroupParticipation | undefined> {
    const own = client.getUserId();
    if (!own || !this.groupAllowed(room)) return;
    const active = publications(room);
    const agents = await Promise.all(active.map(async publication => {
      const { ownerMxid, agentId, enableEventId, proactive } = publication;
      const name = await this.publicationName(client, room, publication);
      return { ownerMxid, agentId, enableEventId, proactive, name: name ?? matrixDisplayName(ownerMxid, room.getMember(ownerMxid)?.name) + " · Agent" };
    }));
    if (!this.groupAllowed(room) || client.getRoom(room.roomId) !== room) return;
    const current = publications(room);
    const memberAgentsEnabled = room.currentState.getStateEvents(EventType.RoomPowerLevels, "")?.getContent().events?.[MATRIX_GROUP_PUBLIC_AGENT] === 0;
    return { proactive: Boolean(policy(room)), canManage: room.currentState.maySendStateEvent(MATRIX_GROUP_PARTICIPATION, own),
      canManageAgents: room.getJoinedMembers().length <= matrixGroupMemberLimit &&
        room.currentState.maySendStateEvent(MATRIX_GROUP_PUBLIC_AGENT, own), memberAgentsEnabled,
      canSetupMemberAgents: !memberAgentsEnabled && room.currentState.maySendStateEvent(EventType.RoomPowerLevels, own),
      agents: agents.filter(item => acceptedTargets(current, [item])) };
  }

  async setupMemberAgents(client: MatrixClient, roomId: string, assertAllowed: () => boolean, signal: AbortSignal) {
    const generated = await client.getStateEvent(roomId, EventType.RoomPowerLevels, "");
    signal.throwIfAborted();
    if (!assertAllowed()) throw new Error(t("matrixclient.error.needRoomAdmin"));
    if (generated.events?.[MATRIX_GROUP_PUBLIC_AGENT] === 0) return;
    // Preserve homeserver and room-version defaults, including every other event's power.
    await client.sendStateEvent(roomId, EventType.RoomPowerLevels, {
      ...generated, events: { ...generated.events, [MATRIX_GROUP_PUBLIC_AGENT]: 0 },
    }, "");
  }

  async setPolicy(client: MatrixClient, room: Room, enabled: boolean, signal: AbortSignal) {
    const own = client.getUserId();
    if (!own || !this.synced(client) || !this.groupAllowed(room) || !room.currentState.maySendStateEvent(MATRIX_GROUP_PARTICIPATION, own)) {
      throw new Error(t("matrixclient.group.needSettingsRights"));
    }
    signal.throwIfAborted();
    await client.sendStateEvent(room.roomId, MATRIX_GROUP_PARTICIPATION, { version: 1, enabled }, "");
  }

  async setAgent(client: MatrixClient, room: Room, input: { agentId: string; enabled: boolean; proactive?: boolean; name?: string; grantId?: string }, signal: AbortSignal) {
    const own = client.getUserId(), device = client.getDeviceId();
    const { agentId, enabled, name, grantId } = input;
    const membership = own ? room.getMember(own)?.events.member : undefined;
    const ownerMembershipEventId = membership?.getId();
    const assertCurrent = () => {
      signal.throwIfAborted();
      if (!own || !device || !isGroupEventId(ownerMembershipEventId) || !this.synced(client) || !this.groupAllowed(room) ||
          room.getMember(own)?.events.member?.getId() !== ownerMembershipEventId ||
          !room.currentState.maySendStateEvent(MATRIX_GROUP_PUBLIC_AGENT, own)) throw new Error(t("matrixclient.group.needRights"));
    };
    assertCurrent();
    if (!own || !device || !isGroupEventId(ownerMembershipEventId) || (enabled && (!usableName(name) || !isMatrixGroupGrantId(grantId))))
      throw new Error(t("matrixclient.group.agentUnavailable"));
    const lookup = async () => {
      try { return ownerPublications(await client.getStateEvent(room.roomId, MATRIX_GROUP_PUBLIC_AGENT, own), ownerMembershipEventId); }
      catch (error) {
        if (error instanceof MatrixError && error.errcode === "M_NOT_FOUND") return [];
        throw error;
      }
    };
    const previous = await lookup();
    const existing = previous.find(agent => agent.agentId === agentId);
    if (enabled && !existing && previous.length >= maxPublicAgentsPerOwner) throw new Error(t("matrixclient.group.agentLimitReached"));
    assertCurrent();
    const audience = enabled && joinedAudience(room, 1);
    if (enabled && !audience) throw new Error(t("matrixclient.group.membersSyncing"));
    const profile = audience && typeof name === "string" ?
      await withScopedMatrixRecipients(room, members => {
        assertCurrent();
        const current = joinedAudience(room, 1);
        return Boolean(current && sameMatrixGroupAudience(current, audience)) &&
          members.length === Object.keys(audience).length && members.every(({ userId }) => Object.hasOwn(audience, userId));
      }, () => client.sendEvent(room.roomId, MATRIX_GROUP_AGENT_PROFILE, { version: 1, agentId, name })) : undefined;
    const consentPath = await groupConsentPath(own, room.roomId, agentId);
    assertCurrent();
    // One account-owned slot per Agent is independent of stale read/modify/write room rosters.
    await client.http.authedRequest(Method.Put, consentPath, undefined,
      enabled && grantId ? { grantId, proactive: input.proactive === true } : { revoked: true }, { abortSignal: signal });
    const agents = (await lookup()).filter(agent => agent.agentId !== agentId);
    assertCurrent();
    if (profile && grantId) {
      if (agents.length >= maxPublicAgentsPerOwner) throw new Error(t("matrixclient.group.agentLimitReached"));
      agents.push({ agentId, sourceDeviceId: device, grantId, proactive: input.proactive === true, profileEventId: profile.event_id });
    }
    // Matrix v11/v12 state authorization binds an @-prefixed state key to its exact sender.
    await client.sendStateEvent(room.roomId, MATRIX_GROUP_PUBLIC_AGENT, { version: 1, ownerMembershipEventId, agents }, own);
  }

  private async freshProactivePublications(client: MatrixClient, room: Room, policyEventId: string,
    audience: Record<string, string>, signal: AbortSignal) {
    const empty = this.emptyProactiveRosters.get(room.roomId);
    if (empty && Date.now() - empty.at < emptyProactiveRosterLifetime && empty.policyEventId === policyEventId &&
        sameMatrixGroupAudience(empty.audience, audience)) return [];
    try {
      // The SDK can briefly project older state. Consult the homeserver without depending on an open roster view.
      const raw = await client.http.authedRequest<Awaited<ReturnType<MatrixClient["roomState"]>>>(Method.Get,
        `/rooms/${encodeURIComponent(room.roomId)}/state`, undefined, undefined,
        { abortSignal: AbortSignal.any([signal, AbortSignal.timeout(1500)]) });
      if (!Array.isArray(raw) || raw.length > 1000 || signal.aborted || !this.synced(client) || !this.groupAllowed(room) ||
          client.getRoom(room.roomId) !== room) return [];
      const events = raw.map(event => new MatrixEvent(event));
      const currentRules = (type: string) => events.find(event => event.getType() === type && event.getStateKey() === "");
      if (currentRules(EventType.RoomEncryption)?.getContent().algorithm !== "m.megolm.v1.aes-sha2" ||
          currentRules(EventType.RoomJoinRules)?.getContent().join_rule !== "invite" ||
          currentRules(EventType.RoomHistoryVisibility)?.getContent().history_visibility !== "joined" ||
          enabledPolicy(currentRules(MATRIX_GROUP_PARTICIPATION)) !== policyEventId) return [];
      const currentJoined = events.filter(event => event.getType() === EventType.RoomMember && event.getContent().membership === KnownMembership.Join);
      if (currentJoined.length !== Object.keys(audience).length ||
          new Set(currentJoined.map(event => event.getStateKey())).size !== currentJoined.length || currentJoined.some(event => {
        const sender = event.getSender();
        return !sender || sender !== event.getStateKey() || event.isRedacted() || audience[sender] !== event.getId();
      })) return [];
      const local = joinedAudience(room);
      if (!local || !sameMatrixGroupAudience(local, audience) || policy(room) !== policyEventId) return [];
      const fresh = roomPublications(events.filter(event => event.getType() === MATRIX_GROUP_PUBLIC_AGENT), audience);
      if (fresh.some(agent => agent.proactive)) this.emptyProactiveRosters.delete(room.roomId);
      else {
        if (this.emptyProactiveRosters.size >= 120) this.emptyProactiveRosters.clear();
        this.emptyProactiveRosters.set(room.roomId, { at: Date.now(), policyEventId, audience });
      }
      return fresh;
    } catch { return []; }
  }

  async pinTurn(client: MatrixClient, room: Room, transactionId: string, text: string,
    targets: MatrixRoomAgentTarget[] | undefined, allowProactive: boolean, signal: AbortSignal) {
    const key = JSON.stringify([room.roomId, transactionId]);
    const cached = this.recovery.get(key);
    const previous = eventForTransaction(room, client.getUserId(), transactionId);
    if (previous && (previous.isDecryptionFailure() || previous.getType() === EventType.RoomMessageEncrypted)) {
      throw new Error(t("matrixclient.message.awaitingDecryption"));
    }
    if (cached && cached.at + matrixGroupWindowMs > Date.now() || previous) {
      const turn = previous ? readMatrixGroupTurn(previous.getOriginalContent()[MATRIX_GROUP_TURN]) : cached?.turn;
      const expected = turn && !turn.proactive ? turn.targets : undefined;
      if (JSON.stringify(expected) !== JSON.stringify(targets)) throw new Error(t("matrixclient.group.transactionMismatch"));
      return turn;
    }
    if (!this.groupAllowed(room) || !this.synced(client) || !humanPrompt(text)) {
      if (targets) throw new Error(t("matrixclient.group.mentionPendingSync"));
      return;
    }
    const roster = publications(room);
    const audience = joinedAudience(room);
    let turn: MatrixGroupTurn | undefined;
    if (targets) {
      if (!audience || !acceptedTargets(roster, targets)) throw new Error(t("matrixclient.group.targetsChanged"));
      turn = readMatrixGroupTurn({ targets, audience });
      if (!turn) throw new Error(t("matrixclient.group.targetsChanged"));
    } else {
      const policyEventId = allowProactive && policy(room);
      const candidate = policyEventId && audience && (chooseMatrixGroupProactiveAgent(transactionId, roster) ??
        chooseMatrixGroupProactiveAgent(transactionId, await this.freshProactivePublications(client, room, policyEventId, audience, signal)));
      if (candidate) {
        const { ownerMxid, agentId, enableEventId } = candidate;
        turn = readMatrixGroupTurn({ targets: [{ ownerMxid, agentId, enableEventId }], audience, proactive: true, policyEventId });
      }
    }
    if (this.recovery.size >= 320) this.recovery.delete(this.recovery.keys().next().value!);
    this.recovery.set(key, { at: Date.now(), turn });
    return turn;
  }

  turnAlreadyCommitted(client: MatrixClient, room: Room, transactionId: string) {
    const event = eventForTransaction(room, client.getUserId(), transactionId);
    return Boolean(event && committed(event));
  }

  canSendTurn(client: MatrixClient, room: Room, turn: MatrixGroupTurn, recipients: readonly { userId: string }[]) {
    const audience = joinedAudience(room), roster = publications(room);
    return this.synced(client) && this.groupAllowed(room) && Boolean(audience && sameMatrixGroupAudience(audience, turn.audience)) &&
      acceptedTargets(roster, turn.targets) && (!turn.proactive || policy(room) === turn.policyEventId) &&
      recipients.length === Object.keys(turn.audience).length && recipients.every(({ userId }) => Object.hasOwn(turn.audience, userId));
  }

  catchUp(client: MatrixClient) {
    if (!this.synced(client)) return;
    for (const room of client.getRooms()) {
      if (!this.groupAllowed(room)) continue;
      for (const event of room.getLiveTimeline().getEvents().slice(-24)) this.observe(client, room, event, true);
    }
  }

  observe(client: MatrixClient, room: Room | undefined, event: MatrixEvent, explicitOnly = false) {
    const id = event.getId(), time = Date.now(), eventTime = event.getTs();
    if (!room || !this.synced(client) || !this.groupAllowed(room) || !isGroupEventId(id) ||
        (event.status !== null && event.status !== EventStatus.SENT) || event.getWireType() !== EventType.RoomMessageEncrypted ||
        !Number.isFinite(eventTime) || eventTime < time - matrixGroupWindowMs || eventTime > time + 10_000) return;
    if (event.getType() !== EventType.RoomMessageEncrypted && !event.isDecryptionFailure() && !originalHumanTurn(event)) return;
    if (this.observed.size >= maxTriggers && !this.observed.has(id)) this.observed.delete(this.observed.keys().next().value!);
    if (!this.observed.has(id)) this.observed.set(id, { event, room, explicitOnly, expiresAt: Math.min(time, eventTime) + matrixGroupWindowMs });
  }

  async currentSourceConsent(client: MatrixClient, scope: MatrixGroupRunScope, signal: AbortSignal): Promise<"current" | "revoked" | "wait"> {
    if (!this.synced(client) || client.getUserId() !== scope.target.ownerMxid || client.getDeviceId() !== scope.sourceDeviceId) return "wait";
    try {
      const path = await groupConsentPath(scope.target.ownerMxid, scope.roomId, scope.target.agentId);
      const content = await client.http.authedRequest<{ grantId?: string; proactive?: boolean }>(Method.Get, path, undefined, undefined,
        { abortSignal: AbortSignal.any([signal, AbortSignal.timeout(4000)]) });
      if (!this.synced(client) || signal.aborted) return "wait";
      return content?.grantId === scope.grantId && (!scope.turn.proactive || content.proactive === true) ? "current" : "revoked";
    } catch (error) {
      return error instanceof MatrixError && error.errcode === "M_NOT_FOUND" ? "revoked" : "wait";
    }
  }

  private scopeCurrent(room: Room, scope: MatrixGroupRunScope) {
    const { target, senderMxid, sourceDeviceId, turn } = scope;
    const audience = joinedAudience(room);
    if (!this.groupAllowed(room) || !audience?.[senderMxid] || !sameMatrixGroupAudience(audience, turn.audience) ||
        !publications(room).some(item => item.ownerMxid === target.ownerMxid && item.agentId === target.agentId &&
          item.enableEventId === target.enableEventId && item.sourceDeviceId === sourceDeviceId && item.grantId === scope.grantId &&
          (!turn.proactive || item.proactive && policy(room) === turn.policyEventId))) return false;
    return true;
  }

  scan(client: MatrixClient): { triggers: MatrixGroupTrigger[]; pending: boolean } {
    const triggers: MatrixGroupTrigger[] = [];
    let pending = false;
    const ownerMxid = client.getUserId(), sourceDeviceId = client.getDeviceId(), now = Date.now();
    if (!ownerMxid || !sourceDeviceId || !this.synced(client)) return { triggers, pending };
    for (const [eventId, { room, event, expiresAt, explicitOnly }] of this.observed) {
      if (expiresAt <= now || event.isRedacted() || client.getRoom(room.roomId) !== room) { this.observed.delete(eventId); continue; }
      const original = originalHumanTurn(event), senderMxid = event.getSender();
      if (!original || !isGroupMxid(senderMxid)) {
        if (!event.isDecryptionFailure() && event.getType() !== EventType.RoomMessageEncrypted) this.observed.delete(eventId);
        continue;
      }
      if (original.turn.proactive && (explicitOnly || humanContinued(room, eventId))) {
        this.observed.delete(eventId);
        continue;
      }
      for (const target of original.turn.targets) {
        if (target.ownerMxid !== ownerMxid) continue;
        const publication = publications(room).find(item => item.ownerMxid === ownerMxid && item.agentId === target.agentId);
        if (!publication) continue;
        const scope = { eventId, roomId: room.roomId, senderMxid, sourceDeviceId, grantId: publication.grantId, target, turn: original.turn };
        if (!this.scopeCurrent(room, scope)) continue;
        if (original.turn.proactive && now - event.getTs() < matrixGroupProactiveQuietMs) {
          pending = true;
          continue;
        }
        triggers.push({ scope, text: original.text, senderName: matrixDisplayName(senderMxid, room.getMember(senderMxid)?.name) });
      }
      if (triggers.length >= 12) { pending = true; break; }
    }
    return { triggers, pending };
  }

  acknowledge(ids: string[]) {
    for (const id of ids) this.observed.delete(id);
  }

  canReply(client: MatrixClient, room: Room, scope: MatrixGroupRunScope, recipients?: readonly { userId: string }[]) {
    if (!this.synced(client) || client.getRoom(room.roomId) !== room || client.getUserId() !== scope.target.ownerMxid ||
        client.getDeviceId() !== scope.sourceDeviceId || room.roomId !== scope.roomId || !this.scopeCurrent(room, scope)) return false;
    const event = room.findEventById(scope.eventId);
    const original = event && originalHumanTurn(event);
    if (!event || !original || event.getSender() !== scope.senderMxid || JSON.stringify(original.turn) !== JSON.stringify(scope.turn)) return false;
    if (scope.turn.proactive && (Date.now() - event.getTs() > matrixGroupWindowMs || humanContinued(room, scope.eventId))) return false;
    return !recipients || recipients.length === Object.keys(scope.turn.audience).length &&
      recipients.every(({ userId }) => Object.hasOwn(scope.turn.audience, userId));
  }
}
