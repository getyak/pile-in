import { EventType, KnownMembership, MatrixEvent, Method, type MatrixClient, type Room } from "matrix-js-sdk";
import { afterEach, expect, test, vi } from "vitest";
import {
  MATRIX_GROUP_PARTICIPATION, MATRIX_GROUP_PUBLIC_AGENT,
} from "../../personal/src/matrix-group-contract";
import { MatrixGroupParticipationRuntime } from "../src/renderer/matrix/group-participation";

const alice = "@owner:example.org";
const bob = "@member:example.org";
const roomId = "!group:example.org";
const state = (type: string, state_key: string, event_id: string, sender: string, content: object) =>
  ({ type, state_key, event_id, sender, room_id: roomId, content });
const aliceJoined = state(EventType.RoomMember, alice, "$owner-joined", alice, { membership: KnownMembership.Join });
const bobJoined = state(EventType.RoomMember, bob, "$member-joined", bob, { membership: KnownMembership.Join });
const policy = state(MATRIX_GROUP_PARTICIPATION, "", "$room-active", alice, { version: 1, enabled: true });
const publicRole = (eventId: string, proactive: boolean) => state(MATRIX_GROUP_PUBLIC_AGENT, alice, eventId, alice, {
  version: 1, ownerMembershipEventId: aliceJoined.event_id, agents: [
    { agentId: "agent_a", sourceDeviceId: "OWNER_DEVICE", grantId: "ac2e57b5-3d25-4001-ab30-3a0afd6e4de6",
      profileEventId: "$encrypted-profile", proactive },
  ],
});

afterEach(() => vi.useRealTimers());

test("send recovers proactive Agents from current state without a previously opened roster", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const enabled = publicRole("$owner-active", true);
  const disabled = publicRole("$owner-on-demand", false);
  const joined = [
    { userId: alice, name: "Owner", events: { member: new MatrixEvent(aliceJoined) } },
    { userId: bob, name: "Member", events: { member: new MatrixEvent(bobJoined) } },
  ];
  const base = [
    aliceJoined, bobJoined, policy,
    state(EventType.RoomEncryption, "", "$encryption", alice, { algorithm: "m.megolm.v1.aes-sha2" }),
    state(EventType.RoomJoinRules, "", "$invite", alice, { join_rule: "invite" }),
    state(EventType.RoomHistoryVisibility, "", "$joined-history", alice, { history_visibility: "joined" }),
  ];
  let localPublication = disabled;
  let serverPublication = enabled;
  let serverMembership = base;
  const room = {
    roomId, getJoinedMembers: () => joined, getMember: (mxid: string) => joined.find(member => member.userId === mxid),
    findEventById: () => undefined, getEventForTxnId: () => undefined, getLiveTimeline: () => ({ getEvents: () => [] }),
    currentState: {
      getStateEvents: (type: string) => type === MATRIX_GROUP_PUBLIC_AGENT ? [new MatrixEvent(localPublication)] :
        type === MATRIX_GROUP_PARTICIPATION ? new MatrixEvent(policy) : null,
      maySendStateEvent: () => false,
    },
  } as unknown as Room;
  const request = vi.fn(async () => [...serverMembership, serverPublication]);
  const matrix = {
    getUserId: () => bob, getRoom: () => room, fetchRoomEvent: async () => { throw new Error("Profile outside loaded timeline"); },
    http: { authedRequest: request },
  } as unknown as MatrixClient;
  const runtime = new MatrixGroupParticipationRuntime(() => true, () => true);
  const signal = new AbortController().signal;

  const pin = () => runtime.pinTurn(matrix, room, "test-transaction-one", "Please propose a group plan", undefined, true, signal);
  const turn = await pin();
  expect(turn).toMatchObject({ proactive: true, policyEventId: "$room-active", targets: [{ enableEventId: "$owner-active" }] });
  expect(request).toHaveBeenCalledOnce();
  expect(request).toHaveBeenCalledWith(Method.Get, `/rooms/${encodeURIComponent(roomId)}/state`, undefined, undefined,
    expect.objectContaining({ abortSignal: expect.any(AbortSignal) }));
  serverPublication = disabled;
  expect(await runtime.pinTurn(matrix, room, "test-transaction-two", "Please propose a group plan", undefined, true, signal)).toBeUndefined();
  expect(request).toHaveBeenCalledTimes(2);
  expect(await pin()).toEqual(turn); // Retrying an existing transaction never repins it.
  expect(request).toHaveBeenCalledTimes(2);

  serverPublication = enabled;
  expect(await runtime.pinTurn(matrix, room, "test-during-negative-ttl", "A second group topic", undefined, true, signal)).toBeUndefined();
  expect(request).toHaveBeenCalledTimes(2);

  vi.setSystemTime(Date.now() + 1000);
  serverMembership = base.map(event => event.event_id === aliceJoined.event_id ? { ...event, event_id: "$owner-rejoined" } : event);
  expect(await runtime.pinTurn(matrix, room, "test-transaction-three", "Please propose a group plan", undefined, true, signal)).toBeUndefined();
  expect(request).toHaveBeenCalledTimes(3);
});
