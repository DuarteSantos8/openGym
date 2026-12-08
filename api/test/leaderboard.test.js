/* The leaderboard's numbers (leaderboard/metrics.js) and the viewer's today (leaderboard/routes.js). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boardRow, periodRange, bestLifts, progressPct, liftChanges, weightChange, recentPrs } from '../leaderboard/metrics.js';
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

test('liftChanges: most trained first, before null for a new lift, in kg', () => {
  const before = [workout('2026-10-01', [{ id: 'bench', sets: [set(100, 1)] }])];
  const inside = [
    workout('2026-12-01', [{ id: 'bench', sets: [set(110, 1)] }, { id: 'curl', sets: [set(20, 1)] }]),
    workout('2026-12-03', [{ id: 'bench', sets: [set(105, 1)] }]),
  ];
  assert.deepEqual(liftChanges(before, inside), [
    { id: 'bench', sessions: 2, now: 110, before: 100, pct: 10 },
    { id: 'curl', sessions: 1, now: 20, before: null, pct: null },
  ]);
  assert.equal(liftChanges(before, inside, 0.5)[0].now, 55);
});

test('weightChange: last weigh-in before the window against the last inside it', () => {
  const S = { bodyweight: [{ d: '2026-10-01', w: 90 }, { d: '2026-11-20', w: 88 }, { d: '2026-12-01', w: 86.5 }, { d: '2026-12-07', w: 85 }, { d: '2026-12-09', w: 70 }] };
  assert.deepEqual(weightChange(S, '2026-12-02', TODAY), { delta: -1.5, since: '2026-12-01', d: '2026-12-07' });
  assert.deepEqual(weightChange(S, null, TODAY), { delta: -5, since: '2026-10-01', d: '2026-12-07' });
  assert.equal(weightChange(S, '2026-12-08', TODAY), null);
  assert.equal(weightChange({ bodyweight: [{ d: '2026-12-07', w: 80 }] }, null, TODAY), null);
  assert.equal(weightChange({}, null, TODAY), null);
});

test('recentPrs: newest first, at most ten', () => {
  const ws = Array.from({ length: 12 }, (_, i) => workout(`2026-11-${String(10 + i).padStart(2, '0')}`, [], { prs: ['bench'] }));
  const list = recentPrs(ws);
  assert.equal(list.length, 10);
  assert.deepEqual(list[0], { d: '2026-11-21', id: 'bench' });
});

test('boardRow carries weight only when shared, and names custom lifts', () => {
  const S = { customEx: [{ id: 'c_1', name: 'Landmine press' }], bodyweight: [{ d: '2026-12-01', w: 80 }, { d: '2026-12-07', w: 79 }],
    workouts: [workout('2026-12-07', [{ id: 'c_1', sets: [set(40, 5)] }], { prs: ['c_1'] })] };
  const off = boardRow(S, { period: 'month', today: TODAY });
  assert.equal('weight' in off, false);
  assert.deepEqual(off.names, { c_1: 'Landmine press' });
  assert.deepEqual(off.prList, [{ d: '2026-12-07', id: 'c_1' }]);
  assert.equal(boardRow(S, { period: 'month', today: TODAY, weight: true }).weight.delta, -1);
});
