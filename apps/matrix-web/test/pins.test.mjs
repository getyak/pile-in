import assert from 'node:assert/strict';
import test from 'node:test';
import { changeMatrixPinnedIds, matrixPinnedStatePath, readMatrixPinnedIds } from '../../desktop/src/shared/matrix-pins.ts';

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
