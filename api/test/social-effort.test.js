/* The day streak and effort points (api/social/effort.js). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayStreak, workoutPoints, pointsByWorkout, pointsBetween, effortOf, weekOf, STREAK_GAP } from '../social/effort.js';

const set = (w, r, extra = {}) => ({ w, r, done: true, ...extra });
const lift = (d, sets, extra = {}) => ({ d, entries: [{ id: '0025', sets }], ...extra });
const days = list => ({ workouts: list.map(d => lift(d, [set(60, 5)])) });

test('the gap is three days', () => assert.equal(STREAK_GAP, 3));

test('a streak lives through three days without a workout and ends on the fourth', () => {
  const S = days(['2026-12-01']);
  assert.deepEqual(dayStreak(S, '2026-12-01'), { days: 1, workouts: 1, best: 1, last: '2026-12-01', until: '2026-12-04' });
  assert.equal(dayStreak(S, '2026-12-04').days, 1);
  const gone = dayStreak(S, '2026-12-05');
  assert.equal(gone.days, 0);
  assert.equal(gone.best, 1);
  assert.equal(gone.until, null);
});

test('rest days inside a run count, a longer break starts over', () => {
  // Mon, Thu, Sun: two rest days between each, one run of 7 days.
  assert.deepEqual(dayStreak(days(['2026-11-30', '2026-12-03', '2026-12-06']), '2026-12-06'),
    { days: 7, workouts: 3, best: 7, last: '2026-12-06', until: '2026-12-09' });
  // Three rest days (2 to 4 Dec) break it: the run starts again on the 5th.
  const S = days(['2026-11-25', '2026-11-28', '2026-12-01', '2026-12-05', '2026-12-06']);
  const r = dayStreak(S, '2026-12-07');
  assert.equal(r.days, 2);
  assert.equal(r.workouts, 2);
  assert.equal(r.best, 7);
});

test('two sessions a day are one training day; empty and future sessions do not count', () => {
  const S = { workouts: [lift('2026-12-01', [set(60, 5)]), lift('2026-12-01', [set(60, 5)]), lift('2026-12-02', [set(60, 5, { done: false })]), lift('2026-12-09', [set(60, 5)])] };
  const r = dayStreak(S, '2026-12-05');
  assert.equal(r.days, 0, 'the 2nd has nothing done, the 9th is still to come');
  assert.equal(dayStreak(S, '2026-12-03').workouts, 1);
  assert.equal(dayStreak({}, '2026-12-03').days, 0);
});

test('points: showing up, sets, volume, with caps', () => {
  // 3 working sets of 100 kg x 5 = 1500 kg: 10 + 3 + 6.
  assert.deepEqual(workoutPoints(lift('2026-12-01', [set(100, 5), set(100, 5), set(100, 5)])), { show: 10, sets: 3, volume: 6, total: 19 });
  // A warm-up earns nothing, nor does a set not done.
  assert.equal(workoutPoints(lift('2026-12-01', [set(40, 5, { phase: 'warmup' }), set(100, 5, { done: false })])).total, 0);
  // lb are turned into kg: 551 lb x 1 is about 250 kg.
  assert.equal(workoutPoints(lift('2026-12-01', [set(552, 1)]), 'lb').volume, 1);
  // A run of 5 km (as metres) and a 2 minute plank.
  assert.equal(workoutPoints(lift('2026-12-01', [{ m: 5000, sec: 1500, done: true }])).volume, 20);
  assert.equal(workoutPoints(lift('2026-12-01', [{ sec: 120, done: true }])).volume, 2);
  // Both sides of a one-sided set count.
  assert.equal(workoutPoints(lift('2026-12-01', [{ sides: { L: set(20, 10), R: set(20, 10) } }])).sets, 2);
  // At most 40 for sets and 50 for volume.
  const huge = workoutPoints(lift('2026-12-01', Array.from({ length: 60 }, () => set(200, 10))));
  assert.deepEqual(huge, { show: 10, sets: 40, volume: 50, total: 100 });
});

test('showing up counts once a day', () => {
  const a = lift('2026-12-01', [set(100, 5)], { start: 1 }), b = lift('2026-12-01', [set(100, 5)], { start: 2 });
  const P = pointsByWorkout({ workouts: [b, a] }, '2026-12-01');
  assert.equal(P.get(a).show, 10);
  assert.equal(P.get(b).show, 0);
  assert.equal(P.get(b).total, 1 + 2);
  assert.equal(pointsBetween({ workouts: [a, b] }, '2026-12-01', '2026-12-01'), 13 + 3);
});

test('a week of effort, in the viewer\'s week', () => {
  const S = days(['2026-11-29', '2026-11-30', '2026-12-02', '2026-12-08']);
  assert.equal(weekOf('2026-12-03', {}), '2026-11-30');
  assert.equal(weekOf('2026-12-03', { weekStart: 0 }), '2026-11-29');
  const e = effortOf(S, '2026-12-03', '2026-11-30');
  assert.equal(e.sessions, 2, 'the 29th is the week before, the 8th still to come');
  assert.equal(e.points, 2 * (10 + 1 + 1));
  assert.equal(e.streak.days, 4);
  assert.equal(effortOf(S, '2026-12-03', '2026-11-29').sessions, 3, 'a Sunday-first viewer');
});
