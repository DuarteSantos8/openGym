/* #1746: update_routine answered `saved: true` with the setting shown as cleared, and the stored
   profile still had it. The MCP builds the new routine with frontend/src/lib/routine-write.js
   (a "default" policy and a cleared incline, band list or superset name took the key away) and
   pushes the whole document without `stamped: true`, so the server treated it as a writer that
   stamps nothing and keepKeys (sync-stamps.js) put every key it lacked back from the stored copy.
   V139_DROPS cannot list these keys: a v1.3.9 app does not know them and would wipe them.
   So a cleared field is written as the empty value every reader takes as "not set", the way
   routine-folders.js stores `folder: ''` (#1740), and the push keeps it cleared. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stampPut } from '../sync-stamps.js';
import { updateRoutine } from '../../frontend/src/lib/routine-write.ts';
import { policyFor } from '../../frontend/src/lib/progression.ts';
import { setBandsOf } from '../../frontend/src/lib/bands.js';
import { supersetMeta } from '../../frontend/src/lib/superset-meta.js';

const NOW = 1_800_000_000_000;
const clone = v => JSON.parse(JSON.stringify(v));

const profile = () => ({
  _ts: NOW - 5000, _rev: 3, unit: 'kg',
  bands: [{ id: 'b-red', name: 'Red', color: '#eb5757', kg: 10 }],
  routines: [{
    id: 'r1', name: 'Push', _ts: NOW - 9000, prog: 'double',
    ex: [
      { id: '3666', mode: 'cardio', sets: 1, min: 20, speed: 8, incline: 5, _ts: NOW - 9000 },
      { id: '0784', mode: 'reps', sets: 3, reps: 15, bands: ['b-red'], _ts: NOW - 9000 },
      { id: '0025', mode: 'reps', sets: 3, reps: 10, sg: 'g1', sgName: 'Press pair', sgRest: 90, _ts: NOW - 9000 },
      { id: '0025', mode: 'reps', sets: 3, reps: 10, sg: 'g1', sgName: 'Press pair', sgRest: 90, _ts: NOW - 9000 },
    ],
  }],
});

test('a cleared routine setting stays cleared once the server keeps the push', () => {
  const cur = profile();
  const next = clone(cur);
  const out = updateRoutine(next, 'r1', {
    policy: 'default',
    exercises: [
      { exercise: '3666', minutes: 20, speed: 8, incline: 0 },
      { exercise: '0784', reps: 15, bands: [] },
      { exercise: '0025', sets: 3, reps: 10, superset: '' },
      { exercise: '0025', sets: 3, reps: 10, superset: '' },
    ],
  });
  assert.equal(out.problems, undefined);
  stampPut(cur, next, { overRead: true, stamped: false, now: NOW });
  const r = next.routines[0];
  assert.equal(r.prog, '');
  assert.equal(r.ex[0].incline, 0);
  assert.deepEqual(r.ex[1].bands, []);
  for (const i of [2, 3]) {
    assert.equal(r.ex[i].sg, undefined);
    assert.equal(r.ex[i].sgName, '');
    assert.equal(r.ex[i].sgRest, 0);
  }
});

test('the empty values read as not set in the app', () => {
  const r = updateRoutine(clone(profile()), 'r1', {
    policy: 'default',
    exercises: [
      { exercise: '3666', minutes: 20, speed: 8, incline: 0 },
      { exercise: '0784', reps: 15, bands: [] },
      { exercise: '0025', sets: 3, reps: 10, superset: '' },
      { exercise: '0025', sets: 3, reps: 10, superset: '' },
    ],
  }).routine;
  assert.equal(policyFor(r.ex[0], r, 'cardio', 'linear'), 'off');
  assert.equal(policyFor({}, r, 'reps', 'linear'), 'linear', 'the routine follows the profile rule again');
  assert.equal(setBandsOf(r.ex[1]).length, 0);
  assert.equal(r.ex[0].incline, 0, 'a flat treadmill is no incline (hasIncline)');
  assert.deepEqual(supersetMeta(r.ex, [2, 3]), { name: '', rest: 0 });
});

test('a routine taken out of its folder stays out once the server keeps the push (#1740)', () => {
  const cur = profile();
  cur.routines[0].folder = 'ABF';
  const next = clone(cur);
  const out = updateRoutine(next, 'r1', { folder: '' });
  assert.equal(out.problems, undefined);
  stampPut(cur, next, { overRead: true, stamped: false, now: NOW });
  assert.equal(next.routines[0].folder, '');
});

test('warm-ups set to none stay without rows once the server keeps the push (#1631)', () => {
  const cur = profile();
  Object.assign(cur.routines[0].ex[2], { warmup: 'own', warmupRows: [{ wp: 50, r: 5 }] });
  const next = clone(cur);
  const out = updateRoutine(next, 'r1', { exercises: [
    { exercise: '3666' }, { exercise: '0784' }, { exercise: '0025', warmups: 'none' }, { exercise: '0025' },
  ] });
  assert.equal(out.problems, undefined);
  stampPut(cur, next, { overRead: true, stamped: false, now: NOW });
  assert.equal(next.routines[0].ex[2].warmup, 'none');
  assert.deepEqual(next.routines[0].ex[2].warmupRows, []);
});

test('a routine note cleared as note "" stays cleared once the server keeps the push (#1742)', () => {
  const cur = profile();
  cur.routines[0].note = 'Keep rests strict';
  const next = clone(cur);
  const out = updateRoutine(next, 'r1', { note: '' });
  assert.equal(out.problems, undefined);
  stampPut(cur, next, { overRead: true, stamped: false, now: NOW });
  assert.equal(next.routines[0].note, '');
});

test('sets to failure and % back-off cleared by value stay cleared once the server keeps the push (#823-#825)', () => {
  const cur = profile();
  Object.assign(cur.routines[0].ex[2], { failureSets: 'all', backoff: true, backoffPct: 90, backoffReps: 8 });
  Object.assign(cur.routines[0].ex[3], { lastToFailure: true });
  const next = clone(cur);
  const out = updateRoutine(next, 'r1', { exercises: [
    { exercise: '3666' }, { exercise: '0784' },
    { exercise: '0025', sets_to_failure: 'last', back_off_percent: 0 },
    { exercise: '0025', sets_to_failure: [] },
  ] });
  assert.equal(out.problems, undefined);
  stampPut(cur, next, { overRead: true, stamped: false, now: NOW });
  const [, , a, b] = next.routines[0].ex;
  assert.equal(a.lastToFailure, true);
  assert.equal(a.failureSets, null);
  assert.equal(a.backoffPct, 0);
  assert.equal(a.backoffReps, 0);
  assert.equal(b.lastToFailure, false);
  assert.equal('failureSets' in b, false);
});
