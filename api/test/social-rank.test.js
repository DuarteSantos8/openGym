/* Strength ranks (social/rank.js): the score curve, the tiers, which sets count, per muscle and
   overall, and what a friend sees (social/view.js). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scoreOf, tierOf, thresholdsFor, bestLifts, ranksOf, BOARD, TIERS, LIFT_MUSCLES, STANDARDS } from '../social/rank.js';
import { friendView, ranksFor } from '../social/view.js';

const NOW = Date.parse('2026-12-07T12:00:00Z');
const set = (w, r, extra = {}) => ({ w, r, done: true, ...extra });
const profile = (entries, over = {}) => ({
  unit: 'kg', sex: 'male', birthYear: 1995,
  bodyweight: [{ d: '2026-12-01', w: 80 }],
  workouts: [{ id: 'w1', d: '2026-12-02', name: 'Day A', entries }],
  ...over,
});

test('the score follows the standards: Beginner 150, Intermediate 400, Elite 800, capped at 1000', () => {
  const th = thresholdsFor('bench', { sex: 'male' }); // [0.5, 0.75, 1, 1.5, 2]
  assert.equal(scoreOf(0, th), 0);
  assert.equal(scoreOf(0.5, th), 150);
  assert.equal(scoreOf(0.75, th), 250);
  assert.equal(scoreOf(1, th), 400);
  assert.equal(scoreOf(1.5, th), 600);
  assert.equal(scoreOf(2, th), 800);
  assert.equal(scoreOf(2.5, th), 1000);
  assert.equal(scoreOf(9, th), 1000);
  assert.equal(scoreOf(0.001, th), 1, 'any lift that counts is at least 1');
  assert.equal(scoreOf(1.25, th), 500, 'linear between the anchors');
});

test('nine tiers, Iron to Legend, 100 points each after Iron', () => {
  assert.equal(TIERS.length, 9);
  assert.equal(tierOf(0), null);
  assert.equal(tierOf(1), 'iron');
  assert.equal(tierOf(199), 'iron');
  assert.equal(tierOf(200), 'bronze');
  assert.equal(tierOf(400), 'gold');
  assert.equal(tierOf(899), 'grandmaster');
  assert.equal(tierOf(900), 'legend');
  assert.equal(tierOf(1000), 'legend');
});

test('women and masters are graded on their own tables', () => {
  assert.deepEqual(thresholdsFor('bench', { sex: 'female' }), STANDARDS.bench.f);
  const at60 = thresholdsFor('bench', { sex: 'male', age: 60 });
  assert.ok(at60[2] < 1 && at60[2] > 0.76, 'a 60-year-old needs less than 1 x for Intermediate');
  const S = profile([{ id: '0025', sets: [set(80, 1)] }]);
  const man = ranksOf(S, { now: NOW }).lifts[0].score;
  const woman = ranksOf({ ...S, sex: 'female' }, { now: NOW }).lifts[0].score;
  assert.ok(woman > man);
});

test('only finished work sets of 1 to 12 reps count, with a body weight in reach', () => {
  const S = profile([{ id: '0025', sets: [
    set(200, 1, { phase: 'warmup' }), set(190, 1, { warmup: true }), { w: 180, r: 1, done: false },
    set(150, 15), set(100, 5), set(0, 10),
  ] }]);
  const b = bestLifts(S).bench;
  assert.equal(b.w, 100);
  assert.equal(b.r, 5);
  assert.equal(b.e1rm, Math.round(100 * (1 + 5 / 30) * 10) / 10);
  assert.equal(b.bw, 80);
  // No weigh-in within 30 days of the session, none checked in with it: not graded.
  assert.deepEqual(bestLifts({ ...S, bodyweight: [{ d: '2026-06-01', w: 80 }] }), {});
  // The one checked in with the session wins over the log.
  const own = profile([{ id: '0025', sets: [set(100, 1)] }]);
  own.workouts[0].bw = 100;
  assert.equal(bestLifts(own).bench.ratio, 1);
});

test('the best set is the best ratio, against the weight of that day', () => {
  const S = {
    sex: 'male', bodyweight: [{ d: '2026-01-01', w: 100 }, { d: '2026-12-01', w: 70 }],
    workouts: [
      { id: 'a', d: '2026-01-02', entries: [{ id: '0043', sets: [set(150, 1)] }] }, // 1.5 x
      { id: 'b', d: '2026-12-02', entries: [{ id: '0043', sets: [set(120, 1)] }] }, // 1.71 x
    ],
  };
  const b = bestLifts(S).squat;
  assert.equal(b.d, '2026-12-02');
});

test('dumbbell lifts are per bell: a total of two bells is halved', () => {
  const each = profile([{ id: '0289', sets: [set(30, 1)] }]);
  const total = profile([{ id: '0289', target: { dbLoad: 'total' }, sets: [set(60, 1)] }]);
  assert.equal(bestLifts(each).dbBench.w, 30);
  assert.equal(bestLifts(total).dbBench.w, 30);
});

test('unilateral sets count side by side', () => {
  const S = profile([{ id: '0025', sets: [{ sides: { L: set(90, 1), R: { w: 95, r: 1, done: false } } }] }]);
  assert.equal(bestLifts(S).bench.w, 90);
});

test('muscles average the lifts that train them, overall averages the whole board', () => {
  const S = profile([
    { id: '0025', sets: [set(80, 1)] },   // bench 1.0 x -> 400
    { id: '0027', sets: [set(60, 1)] },   // row 0.75 x -> 250
  ]);
  const R = ranksOf(S, { now: NOW });
  const by = Object.fromEntries(R.muscles.map(m => [m.muscle, m]));
  assert.equal(by.chest.score, 400);
  assert.equal(by.lats.score, 250);
  assert.equal(by['upper-back'].score, 250);
  // Triceps: bench only (0.5). Biceps: row only.
  assert.equal(by.triceps.score, 400);
  assert.equal(by.biceps.score, 250);
  assert.equal(by.chest.tier, 'gold');
  // Board: chest 400, front-delts 400, lats 250, upper-back 250, biceps 250, triceps 400, the rest 0.
  assert.equal(R.overall.score, Math.round((400 + 400 + 250 + 250 + 250 + 400) / BOARD.length));
  assert.deepEqual(R.missing, ['lower-back', 'gluteal', 'quadriceps', 'hamstring']);
  assert.equal(R.bwDays, 6);
  assert.equal(R.lifts[0].lift, 'bench');
});

test('nothing logged: unranked, not an error', () => {
  const R = ranksOf({}, { now: NOW });
  assert.equal(R.overall.score, 0);
  assert.equal(R.overall.tier, null);
  assert.deepEqual(R.lifts, []);
  assert.equal(R.bwDays, null);
  assert.deepEqual(ranksOf({ workouts: 'x', bodyweight: [null, 5] }, { now: NOW }).lifts, []);
});

test('every graded lift ranks at least one board muscle', () => {
  for (const lift of Object.keys(STANDARDS)) {
    assert.ok(LIFT_MUSCLES[lift], lift);
    assert.ok(Object.keys(LIFT_MUSCLES[lift]).some(m => BOARD.includes(m)), lift);
  }
});

test('a friend sees scores only, unless body weight is shared too; workouts only when shared', () => {
  const S = profile([{ id: '0025', sets: [set(80, 5)] }], { customEx: [{ id: 'c_1', name: 'Sled push' }] });
  S.workouts[0].entries.push({ id: 'c_1', sets: [set(40, 10), set(50, 8, { phase: 'warmup' })] });
  const lean = friendView(S, { ranks: true, workouts: false, bodyweight: false }, { now: NOW });
  assert.equal(lean.workouts, undefined);
  const l = lean.ranks.lifts[0];
  assert.deepEqual(Object.keys(l).sort(), ['d', 'exId', 'lift', 'score', 'tier']);
  assert.equal(JSON.stringify(lean).includes('"bw"'), false);
  const full = friendView(S, { ranks: true, workouts: true, bodyweight: true }, { now: NOW, today: '2026-12-03' });
  assert.equal(full.ranks.lifts[0].bw, 80);
  assert.equal(full.week, 1);
  const w = full.workouts[0];
  assert.equal(w.name, 'Day A');
  assert.deepEqual(w.entries[1], { id: 'c_1', name: 'Sled push', sets: 1, best: { w: 40, r: 10 } });
  assert.deepEqual(friendView(S, { ranks: false, workouts: false, bodyweight: true }), {});
  assert.deepEqual(ranksFor(ranksOf({}, { now: NOW })).lifts, []);
});
