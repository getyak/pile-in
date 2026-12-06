export const MATRIX_GROUP_TURN = "com.agentstudio.group.turn.v1";
export const MATRIX_GROUP_PARTICIPATION = "com.agentstudio.group.participation.v1";
export const MATRIX_GROUP_PUBLIC_AGENT = "com.agentstudio.group.public_agent.v1";
export const MATRIX_GROUP_AGENT_PROFILE = "com.agentstudio.group.agent_profile.v1";
export const matrixGroupMemberLimit = 31;
export const matrixGroupWindowMs = 120_000;
export const matrixGroupProactiveQuietMs = 5_000;

export type MatrixRoomAgentTarget = { ownerMxid: string; agentId: string; enableEventId: string };
export type MatrixRoomAgent = MatrixRoomAgentTarget & { name: string; proactive: boolean };
export type MatrixGroupParticipation = {
  proactive: boolean;
  canManage: boolean;
  canManageAgents: boolean;
  canSetupMemberAgents?: boolean;
  memberAgentsEnabled?: boolean;
  agents: MatrixRoomAgent[];
};
export type MatrixGroupTurn = {
  targets: MatrixRoomAgentTarget[];
  audience: Record<string, string>;
  proactive?: true;
  policyEventId?: string;
};
export type MatrixGroupRunScope = {
  roomId: string;
  eventId: string;
  senderMxid: string;
  sourceDeviceId: string;
  grantId: string;
  target: MatrixRoomAgentTarget;
  turn: MatrixGroupTurn;
};
export type MatrixGroupAuthorityProof = {
  audience: Record<string, string>;
  policyEventId?: string;
  agents: Array<MatrixRoomAgentTarget & { sourceDeviceId: string; grantId: string; proactive: boolean }>;
};
export type MatrixGroupTrigger = { scope: MatrixGroupRunScope; text: string; senderName: string };
export type MatrixGroupReply = { scope: MatrixGroupRunScope; name: string; runtime: "codex" | "claude" | "pi"; text: string };

const record = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === "object" && !Array.isArray(value));
export const isGroupMxid = (value: unknown): value is string =>
  typeof value === "string" && value.length <= 255 && /^@[^:\s]+:[^\s]+$/u.test(value);
export const isGroupEventId = (value: unknown): value is string =>
  typeof value === "string" && value.length <= 255 && /^\$[^\s\u0000-\u001f\u007f]+$/u.test(value);
export const isGroupAgentId = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_-]{1,160}$/u.test(value);
export const isGroupDeviceId = (value: unknown): value is string =>
  typeof value === "string" && /^[^\s\u0000-\u001f\u007f]{1,255}$/u.test(value);
export const isMatrixGroupGrantId = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(value);
export const matrixGroupTargetKey = ({ ownerMxid, agentId }: MatrixRoomAgentTarget) => JSON.stringify([ownerMxid, agentId]);

export function readMatrixGroupTargets(value: unknown): MatrixRoomAgentTarget[] | undefined {
  if (!Array.isArray(value) || !value.length || value.length > 6) return;
  const entries: MatrixRoomAgentTarget[] = [];
  for (const entry of value) {
    if (!record(entry) || Object.keys(entry).length !== 3) return;
    const { ownerMxid, agentId, enableEventId } = entry;
    if (!isGroupMxid(ownerMxid) || !isGroupAgentId(agentId) || !isGroupEventId(enableEventId)) return;
    entries.push({ ownerMxid, agentId, enableEventId });
  }
  if (new Set(entries.map(matrixGroupTargetKey)).size !== entries.length) return;
  return entries.sort((left, right) => matrixGroupTargetKey(left).localeCompare(matrixGroupTargetKey(right), "en"));
}

export function readMatrixGroupTurn(value: unknown): MatrixGroupTurn | undefined {
  if (!record(value)) return;
  const { proactive, policyEventId, audience } = value;
  const targets = readMatrixGroupTargets(value.targets);
  if (!targets || !record(audience) ||
      (proactive === true
        ? Object.keys(value).length !== 4 || targets.length !== 1 || !isGroupEventId(policyEventId)
        : Object.keys(value).length !== 2 || proactive !== undefined || policyEventId !== undefined)) return;
  const members = Object.entries(audience);
  if (!members.length || members.length > matrixGroupMemberLimit || members.some(([mxid, id]) => !isGroupMxid(mxid) || !isGroupEventId(id)) ||
      targets.some(target => !Object.hasOwn(audience, target.ownerMxid))) return;
  const canonicalAudience = Object.fromEntries(members.sort(([left], [right]) => left.localeCompare(right, "en"))) as Record<string, string>;
  return { targets, audience: canonicalAudience, ...(proactive === true && typeof policyEventId === "string" && { proactive, policyEventId }) };
}

export function readMatrixGroupRunScope(value: unknown): MatrixGroupRunScope | undefined {
  if (!record(value) || Object.keys(value).length !== 7) return;
  const { roomId, eventId, senderMxid, sourceDeviceId, grantId } = value;
  const target = readMatrixGroupTargets([value.target])?.[0];
  const turn = readMatrixGroupTurn(value.turn);
  if (typeof roomId !== "string" || roomId.length > 255 || !/^![^\s\u0000-\u001f\u007f]+$/u.test(roomId) ||
      !isGroupEventId(eventId) || !isGroupMxid(senderMxid) || !isGroupDeviceId(sourceDeviceId) || !isMatrixGroupGrantId(grantId) ||
      !target || !turn || !Object.hasOwn(turn.audience, senderMxid) || !turn.targets.some(entry =>
        entry.ownerMxid === target.ownerMxid && entry.agentId === target.agentId && entry.enableEventId === target.enableEventId)) return;
  return { roomId, eventId, senderMxid, sourceDeviceId, grantId, target, turn };
}

export function chooseMatrixGroupProactiveAgent<T extends MatrixRoomAgentTarget & { proactive: boolean }>(transactionId: string, agents: readonly T[]): T | undefined {
  const candidates = agents.filter(agent => agent.proactive)
    .sort((left, right) => matrixGroupTargetKey(left).localeCompare(matrixGroupTargetKey(right), "en"));
  if (!candidates.length) return;
  let hash = 2166136261;
  for (const character of transactionId) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  return candidates[(hash >>> 0) % candidates.length];
}

export function sameMatrixGroupAudience(left: Record<string, string>, right: Record<string, string>) {
  const entries = Object.entries(left);
  return entries.length === Object.keys(right).length && entries.every(([mxid, eventId]) => right[mxid] === eventId);
}
