/* Stretching routines (1.4.8): `stretch: true` on a routine. An app from before it (v1.3.9 does not
   stamp) pushes the routine without the key, and the server puts it back; switched off in the app
   it is written as false, which every reader takes as off, and stays off. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stampPut } from '../sync-stamps.js';
import { isStretchRoutine } from '../../frontend/src/lib/stretch-routines.ts';

const NOW = 1_800_000_000_000;
const clone = v => JSON.parse(JSON.stringify(v));
const profile = () => ({
  _ts: NOW - 5000, _rev: 3, unit: 'kg',
  routines: [{ id: 'r1', name: 'Hips', _ts: NOW - 9000, stretch: true, ex: [{ id: '1', mode: 'time', sets: 2, sec: 45, _ts: NOW - 9000 }] }],
});

test('an older app that does not know the key keeps the routine a stretching routine', () => {
  const cur = profile();
  const next = clone(cur);
  delete next.routines[0].stretch;
  next.routines[0].name = 'Hips and back';
  stampPut(cur, next, { overRead: true, stamped: false, now: NOW });
  assert.equal(next.routines[0].name, 'Hips and back');
  assert.equal(isStretchRoutine(next.routines[0]), true);
});

test('switched off it stays off, whoever pushes next', () => {
  const cur = profile();
  const next = clone(cur);
  next.routines[0].stretch = false;
  stampPut(cur, next, { overRead: true, stamped: false, now: NOW });
  assert.equal(isStretchRoutine(next.routines[0]), false);
});
