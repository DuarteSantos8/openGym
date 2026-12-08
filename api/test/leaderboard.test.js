/* The leaderboard's numbers (leaderboard/metrics.js) and the viewer's today (leaderboard/routes.js). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boardRow, periodRange, bestLifts, progressPct } from '../leaderboard/metrics.js';
import { todayFrom } from '../leaderboard/routes.js';

const TODAY = '2026-12-08';
const set = (w, r, extra = {}) => ({ w, r, done: true, ...extra });
const workout = (d, entries, extra = {}) => ({ id: 'w' + d, d, entries, ...extra });

test('periodRange rolls back from today, today included; all has no start', () => {
  assert.deepEqual(periodRange('week', TODAY), { from: '2026-12-02', to: TODAY });
  assert.deepEqual(periodRange('month', TODAY), { from: '2026-11-09', to: TODAY });
  assert.deepEqual(periodRange('year', TODAY), { from: '2025-12-09', to: TODAY });
  assert.deepEqual(periodRange('all', TODAY), { from: null, to: TODAY });
});

test('bestLifts skips warm-ups, undone sets, bodyweight and high-rep sets', () => {
  const best = bestLifts([workout(TODAY, [
    { id: 'bench', sets: [set(100, 5), set(120, 1, { phase: 'warmup' }), set(130, 1, { done: false }), set(0, 10), set(60, 20)] },
  ])]);
  assert.deepEqual([...best.keys()], ['bench']);
  assert.equal(Math.round(best.get('bench') * 10) / 10, 116.7);
});

test('progressPct is the median gain over exercises in both, null with none', () => {
  const before = new Map([['a', 100], ['b', 100], ['c', 100]]);
  const now = new Map([['a', 110], ['b', 120], ['c', 90], ['d', 50]]);
  assert.equal(progressPct(before, now), 10);
  assert.equal(progressPct(new Map(), now), null);
  assert.equal(progressPct(new Map([['a', 100], ['b', 100]]), new Map([['a', 110], ['b', 105]])), 7.5);
});

test('boardRow counts only the period, converts lb volume to kg, compares with before', () => {
  const S = {
    unit: 'lb',
    workouts: [
      workout('2026-10-01', [{ id: 'squat', sets: [set(200, 5)] }]),
      workout('2026-12-05', [{ id: 'squat', sets: [set(220, 5), set(220, 5, { phase: 'warmup' })] }], { start: 1_000_000, end: 1_000_000 + 45 * 60000, prs: ['squat'] }),
      workout('2026-12-07', [{ id: 'squat', sets: [set(210, 5)] }]),
      workout('2026-12-07', [{ id: 'row', sets: [set(100, 8)] }]),
      workout('2026-12-09', [{ id: 'squat', sets: [set(999, 5)] }]), // tomorrow: not counted
    ],
  };
  const row = boardRow(S, { period: 'week', today: TODAY });
  assert.equal(row.workouts, 3);
  assert.equal(row.activeDays, 2);
  assert.equal(row.minutes, 45);
  assert.equal(row.sets, 3);
  assert.equal(row.prs, 1);
  assert.equal(row.volumeKg, Math.round((1100 + 1050 + 800) * 0.45359237));
  assert.equal(row.progress, 10); // squat 220 against 200
  assert.equal(typeof row.streak, 'number');
});

test('boardRow on all compares the first four weeks with what came after', () => {
  const S = { workouts: [
    workout('2026-01-01', [{ id: 'dl', sets: [set(100, 1)] }]),
    workout('2026-01-20', [{ id: 'dl', sets: [set(120, 1)] }]),
    workout('2026-06-01', [{ id: 'dl', sets: [set(150, 1)] }]),
  ] };
  const row = boardRow(S, { period: 'all', today: TODAY });
  assert.equal(row.workouts, 3);
  assert.equal(row.progress, 25);
});

test('boardRow survives an empty or broken state', () => {
  for (const S of [null, {}, { workouts: 'x' }, { workouts: [null, 1, { d: 'nope' }] }]) {
    const row = boardRow(S, { period: 'month', today: TODAY });
    assert.equal(row.workouts, 0);
    assert.equal(row.progress, null);
  }
});

test('todayFrom takes the app day only within a day of the server', () => {
  const now = Date.parse('2026-12-08T10:00:00Z');
  assert.equal(todayFrom('2026-12-07', now), '2026-12-07');
  assert.equal(todayFrom('2026-12-09', now), '2026-12-09');
  assert.equal(todayFrom('2026-12-20', now), '2026-12-08');
  assert.equal(todayFrom('garbage', now), '2026-12-08');
  assert.equal(todayFrom(null, now), '2026-12-08');
});
