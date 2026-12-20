// Review of PR #269: a snapshot the server converted from another unit carried the cached
// volume of the unit it was written in, and joining it overwrote the volume the client had
// recalculated for the document's unit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { convertConflictUnits, mergeReplaceConflicts } from '../sync-stamps.js';

const workout = (w, vol) => ({
  id: 'B', d: '2026-03-03', start: 1, end: 2,
  entries: [{ id: '0025', sets: [{ w, r: 5, done: true }] }],
  ...(vol === undefined ? {} : { vol }),
});
const record = versions => ({ A: { target: 'A', at: 1, winner: 'B', kept: null, resolvedAt: null, versions } });

test('a converted snapshot cannot overwrite the volume the client recalculated', () => {
  const stored = record([{ key: 'B', at: 10, workout: workout(100, 500) }]);
  const converted = convertConflictUnits(stored, 'kg', 'lb');
  const client = record([{ key: 'B', at: 10, workout: workout(220.5, 1102.5) }]);
  for (const merged of [mergeReplaceConflicts(converted, client), mergeReplaceConflicts(client, converted)]) {
    const v = merged.A.versions.find(x => x.key === 'B');
    assert.equal(v.workout.vol, 1102.5, 'the volume of the document\'s unit survives the join');
  }
});

test('a converted snapshot arrives without the cache of the unit it was written in', () => {
  const converted = convertConflictUnits(record([{ key: 'B', at: 10, workout: workout(100, 500) }]), 'kg', 'lb');
  assert.equal(converted.A.versions[0].workout.vol, undefined);
  assert.equal(converted.A.versions[0].workout.entries[0].sets[0].w, 220.5);
});

test('a converted summary snapshot keeps its volume, having no sets to add it up from', () => {
  const day = { id: 'B', d: '2026-03-03' };
  for (const w of [{ ...day, entries: [], volumeOnly: true, vol: 1000 }, { ...day, vol: 1000 }, { ...day, entries: [], vol: 1000 }]) {
    const v = convertConflictUnits(record([{ key: 'B', at: 10, workout: w }]), 'kg', 'lb').A.versions[0].workout;
    assert.deepEqual({ entries: v.entries, volumeOnly: v.volumeOnly, vol: v.vol }, { entries: [], volumeOnly: true, vol: 2204.6226 });
  }
  // An ordinary empty workout has nothing to carry: the client adds up zero again.
  const empty = convertConflictUnits(record([{ key: 'B', at: 10, workout: { ...day, entries: [], vol: 0 } }]), 'kg', 'lb');
  assert.equal(empty.A.versions[0].workout.vol, undefined);
});
