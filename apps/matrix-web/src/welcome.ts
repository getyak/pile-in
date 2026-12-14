import { ClientEvent, MatrixError, Method, RoomEvent, RoomStateEvent, type MatrixClient, type MatrixEvent, type Room } from 'matrix-js-sdk';
import { enrollOfficialWelcome, MATRIX_WELCOME_ACCOUNT_DATA, welcomeContactCaption, welcomeMembershipQuery,
  type OfficialWelcomeRoom, type WelcomeMembership } from '../../desktop/src/shared/official-welcome.ts';
import { isMXID } from './transport.ts';
import { joinedStandardRoom, type MessageRow } from './rooms.ts';

export function isJoinedWelcomeRoom(room: Room | null | undefined, mxid: string) {
  if (!room || !joinedStandardRoom(room, mxid)) return false;
  const history = room.currentState.getStateEvents('m.room.history_visibility', '');
  const guests = room.currentState.getStateEvents('m.room.guest_access', '');
  return Boolean(history && !history.isRedacted() && history.getOriginalContent().history_visibility === 'joined' &&
    guests && !guests.isRedacted() && guests.getOriginalContent().guest_access === 'forbidden');
}

async function waitForWelcomeRoom(client: MatrixClient, mxid: string, roomId: string, signal: AbortSignal) {
  signal.throwIfAborted();
  if (isJoinedWelcomeRoom(client.getRoom(roomId), mxid)) return;
  const limit = AbortSignal.any([signal, AbortSignal.timeout(10_000)]);
  await new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      limit.removeEventListener('abort', aborted);
      client.off(ClientEvent.Room, changed);
      client.off(RoomEvent.MyMembership, changed);
      client.off(RoomStateEvent.Events, changed);
    };
    const aborted = () => { cleanup(); reject(limit.reason); };
    const changed = () => {
      if (isJoinedWelcomeRoom(client.getRoom(roomId), mxid)) { cleanup(); resolve(); }
    };
    limit.addEventListener('abort', aborted, { once: true });
    client.on(ClientEvent.Room, changed);
    client.on(RoomEvent.MyMembership, changed);
    client.on(RoomStateEvent.Events, changed);
    changed();
  });
}

export async function joinOfficialWelcome(client: MatrixClient, config: OfficialWelcomeRoom, signal: AbortSignal,
  assertCurrent: () => void, retry: boolean) {
  const { roomId, via } = config;
  const mxid = client.getUserId();
  if (!mxid) throw new Error('Matrix account missing');
  const accountData = '/user/' + encodeURIComponent(mxid) + '/account_data/' + encodeURIComponent(MATRIX_WELCOME_ACCOUNT_DATA + '.' + roomId);
  const options = { abortSignal: signal };
  const readMembership = async (): Promise<WelcomeMembership> => {
    const response = await client.http.authedRequest<{ next_batch?: string; rooms?: Partial<Record<'join' | 'leave' | 'invite', object>> }>(
      Method.Get, '/sync', welcomeMembershipQuery(roomId), undefined, options);
    if (!response.next_batch) throw new Error('Matrix membership not confirmed');
    for (const state of ['leave', 'join', 'invite'] as const) {
      if (response.rooms?.[state] && Object.hasOwn(response.rooms[state], roomId)) return state === 'leave' ? 'left' : state;
    }
    return 'none';
  };
  return enrollOfficialWelcome({
    assertCurrent, readMembership,
    hasAttempted: async () => {
      try {
        await client.http.authedRequest(Method.Get, accountData, undefined, undefined, options);
        return true;
      } catch (error) {
        if (error instanceof MatrixError && error.errcode === 'M_NOT_FOUND') return false;
        throw error;
      }
    },
    markAttempted: () => client.http.authedRequest(Method.Put, accountData, undefined, { version: 1 }, options),
    join: async () => {
      const result = await client.http.authedRequest<{ room_id?: string }>(
        Method.Post, '/join/' + encodeURIComponent(roomId), { via, server_name: via }, { reason: welcomeContactCaption }, options);
      if (result.room_id !== roomId) throw new Error('Unexpected welcome room');
    },
    waitForMember: async () => {
      if (await readMembership() !== 'join') throw new Error('Matrix welcome membership not confirmed');
      await waitForWelcomeRoom(client, mxid, roomId, signal);
    },
  }, retry);
}

export function welcomeContactRow(event: MatrixEvent, roomId: string): MessageRow | null {
  const from = event.getSender(), id = event.getId();
  if (event.getRoomId() !== roomId || event.getType() !== 'm.room.member' ||
      event.getStateKey() !== from || event.isRedacted() || !isMXID(from) || !from || !id?.startsWith('$')) return null;
  const { membership, displayname } = event.getOriginalContent();
  if (membership !== 'join' || event.getPrevContent().membership === 'join') return null;
  const name = typeof displayname === 'string' ? displayname.trim().slice(0, 80).toWellFormed() : '';
  return { id, from, time: event.getTs(), welcomeContact: name || from };
}
