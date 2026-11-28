import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  todayRoutinesOf,
  matchRoutine,
  lastExerciseDefaults,
  buildParticipantSummary,
  applyGroupWorkout,
  convertWeight,
} from '../group-session.js';

test('todayRoutinesOf resolves weekday, dayPlan override, and rest override', () => {
  const S = {
    routines: [
      { id: 'r1', name: 'Push', ex: [{ id: '0025' }, { id: '0030' }] },
      { id: 'r2', name: 'Legs', ex: [{ id: '0043' }] },
    ],
    // 2026-11-28 is a Saturday (UTC day 6)
    week: { 6: ['r1'] },
    dayPlan: {},
  };
  const sat = todayRoutinesOf(S, '2026-11-28');
  assert.equal(sat.length, 1);
  assert.equal(sat[0].id, 'r1');
  assert.deepEqual(sat[0].exerciseIds, ['0025', '0030']);

  // Override to rest
  const rest = todayRoutinesOf({ ...S, dayPlan: { '2026-11-28': 'rest' } }, '2026-11-28');
  assert.deepEqual(rest, []);

  // Override to r2
  const ovr = todayRoutinesOf({ ...S, dayPlan: { '2026-11-28': 'r2' } }, '2026-11-28');
  assert.equal(ovr.length, 1);
  assert.equal(ovr[0].id, 'r2');
});

test('matchRoutine matches by normalized name or >= 50% exercise overlap', () => {
  const userRoutines = [
    { id: 'r_push', name: '  Push Day ', exerciseIds: ['0025', '0030', '0035'] },
  ];
  assert.deepEqual(
    matchRoutine(userRoutines, { routineName: 'push   day', exerciseIds: [] }),
    { matched: true, reason: 'name', routineId: 'r_push' }
  );
  assert.deepEqual(
    matchRoutine(userRoutines, { routineName: 'Upper', exerciseIds: ['0025', '0030'] }),
    { matched: true, reason: 'exercises', routineId: 'r_push' }
  );
  assert.deepEqual(
    matchRoutine(userRoutines, { routineName: 'Legs', exerciseIds: ['9999', '8888'] }),
    { matched: false, reason: null, routineId: null }
  );
});

test('lastExerciseDefaults extracts recent completed sets and falls back to exWeights', () => {
  const S = {
    unit: 'kg',
    workouts: [
      {
        d: '2026-11-20',
        entries: [
          { id: '0025', sets: [{ w: 40, r: 10, done: true, phase: 'warmup' }, { w: 70, r: 8, done: true }] },
        ],
      },
    ],
    exWeights: { '0030': { w: 50, d: '2026-11-18' } },
  };
  const defs = lastExerciseDefaults(S, ['0025', '0030', '0099']);
  assert.deepEqual(defs['0025'], { w: 70, r: 8, sec: undefined, unit: 'kg' });
  assert.deepEqual(defs['0030'], { w: 50, unit: 'kg' });
  assert.equal(defs['0099'], undefined);
});

test('buildParticipantSummary flags matching routine and doneToday', () => {
  const S = {
    unit: 'kg',
    routines: [{ id: 'r1', name: 'Push', ex: [{ id: '0025' }] }],
    week: { 6: ['r1'] },
    workouts: [{ id: 'w1', d: '2026-11-28', entries: [] }],
  };
  const summary = buildParticipantSummary({ id: 'u2', name: 'Ana' }, S, {
    selfId: 'u1',
    date: '2026-11-28',
    routineName: 'Push',
    exerciseIds: ['0025'],
  });
  assert.equal(summary.sameRoutine, true);
  assert.equal(summary.matchReason, 'name');
  assert.equal(summary.doneToday, true);
  assert.equal(summary.isSelf, false);
});

test('applyGroupWorkout converts units, computes PRs/volume, matches routine, and is idempotent', () => {
  const curState = {
    unit: 'lb',
    routines: [{ id: 'r_ana', name: 'Push', ex: [{ id: '0025' }] }],
    week: { 6: ['r_ana'] },
    workouts: [
      { id: 'old1', d: '2026-11-20', entries: [{ id: '0025', sets: [{ w: 100, r: 8, done: true }] }] },
    ],
    exWeights: { '0025': { w: 100, d: '2026-11-20' } },
  };
  const payload = {
    date: '2026-11-28',
    start: 1700000000000,
    end: 1700003600000,
    routineName: 'Push',
    workoutId: 'grp_test_1',
    entries: [
      { id: '0025', sets: [{ w: 60, r: 10, done: true }, { w: 60, r: 8, done: false }] },
    ],
  };

  const res = applyGroupWorkout(curState, payload, { hostUnit: 'kg', now: 1700003600000 });
  assert.equal(res.alreadySaved, false);
  assert.equal(res.setsDone, 1);
  // 60 kg -> ~132.3 lb
  const expectedLb = convertWeight(60, 'kg', 'lb');
  assert.equal(res.workout.entries[0].sets[0].w, expectedLb);
  assert.deepEqual(res.workout.prs, ['0025']);
  assert.deepEqual(res.workout.routineIds, ['r_ana']);
  assert.equal(res.nextState.exWeights['0025'].w, expectedLb);
  assert.equal(res.nextState.workouts.length, 2);

  // Idempotent retry with same workoutId
  const retry = applyGroupWorkout(res.nextState, payload, { hostUnit: 'kg', now: 1700004000000 });
  assert.equal(retry.alreadySaved, true);
  assert.equal(retry.nextState.workouts.length, 2);
});

test('applyGroupWorkout ignores non-scalar set fields without throwing', () => {
  const nullProto = Object.create(null);
  const res = applyGroupWorkout({}, {
    date: '2026-11-28',
    start: 1000,
    end: 2000,
    routineName: 'Cardio',
    workoutId: 'grp_nonscalar',
    entries: [
      {
        id: 'c1',
        sets: [{ done: true, w: nullProto, r: [10], sec: { a: 1 }, min: nullProto, km: {}, speed: true }],
      },
    ],
  }, { hostUnit: 'kg', now: 2000 });
  assert.equal(res.setsDone, 1);
  assert.deepEqual(res.workout.entries[0].sets[0], { done: true });
});
