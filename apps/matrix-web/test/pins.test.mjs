import assert from 'node:assert/strict';
import test from 'node:test';
import { createClient, EventStatus, MatrixEvent, Room, RoomEvent } from 'matrix-js-sdk';
import { changeMatrixPinnedIds, matrixPinRedactionTarget, matrixPinnedStatePath, readMatrixPinnedIds } from '../../desktop/src/shared/matrix-pins.ts';

test('room pins preserve other IDs in order and repeated actions are no-ops', () => {
  const pins = readMatrixPinnedIds({ pinned: ['$first', '$last', '$first', {}, 'arbitrary text'] });
  assert.deepEqual(pins, ['$first', '$last']);
  assert.equal(changeMatrixPinnedIds(pins, '$first', true), undefined);
  assert.equal(changeMatrixPinnedIds(pins, '$absent', false), undefined);
  assert.deepEqual(changeMatrixPinnedIds(pins, '$third', true), ['$first', '$last', '$third']);
  assert.deepEqual(changeMatrixPinnedIds(pins, '$first', false), ['$last']);
  assert.deepEqual(pins, ['$first', '$last']);
});

test('missing state is empty and the state path anchors updates to one room', () => {
  assert.deepEqual(readMatrixPinnedIds(null), []);
  assert.deepEqual(readMatrixPinnedIds({ pinned: '$not-an-array' }), []);
  assert.equal(matrixPinnedStatePath('!room:example.org'), '/rooms/!room%3Aexample.org/state/m.room.pinned_events');
});

test('the SDK timeline exposes confirmed redactions even when a detached pin has no timeline event', async () => {
  const roomId = '!room:example.org', owner = '@owner:example.org';
  const client = createClient({ baseUrl: 'https://matrix.example.org', userId: owner });
  const room = new Room(roomId, client, owner);
  const redactions = [];
  let appliedRedactions = 0;
  room.on(RoomEvent.Timeline, event => redactions.push(matrixPinRedactionTarget(roomId, event)));
  room.on(RoomEvent.Redaction, () => appliedRedactions++);
  const makeEvent = (event_id, fields) => new MatrixEvent({
    event_id, room_id: roomId, sender: owner, type: 'm.room.redaction', origin_server_ts: 100, content: {}, ...fields,
  });
  assert.equal(room.findEventById('$detached'), undefined);
  await room.addLiveEvents([
    makeEvent('$legacy-redaction', { redacts: '$detached' }),
    makeEvent('$v11-redaction', { content: { redacts: '$detached', 'm.relates_to': { event_id: '$unrelated' } } }),
  ], { duplicateStrategy: 'ignore', fromCache: false, addToState: true });
  assert.deepEqual(redactions, ['$detached', '$detached']);
  assert.equal(appliedRedactions, 0);

  const foreign = makeEvent('$foreign-redaction', { room_id: '!other:example.org', redacts: '$detached' });
  const pending = makeEvent('$pending-redaction', { redacts: '$detached' });
  pending.setStatus(EventStatus.SENDING);
  const lookalike = makeEvent('$lookalike', { type: 'm.room.message', content: { redacts: '$detached' } });
  assert.equal(matrixPinRedactionTarget(roomId, foreign), undefined);
  assert.equal(matrixPinRedactionTarget(roomId, pending), undefined);
  assert.equal(matrixPinRedactionTarget(roomId, lookalike), undefined);
});
