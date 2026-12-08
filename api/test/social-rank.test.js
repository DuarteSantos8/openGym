/* Strength ranks (social/rank.js): the score curve, the tiers, the standards for every kind of
   exercise (loads, your body, holds, runs), which sets count, per muscle and overall, and what a
   friend sees (social/view.js). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scoreOf, tierOf, thresholdsOf, specOf, bestLifts, ranksOf, BOARD, TIERS, CONF_WEIGHT } from '../social/rank.js';
import { SOURCED, ENDURANCE, BW_EXP, ratioThresholds } from '../social/standards.js';
import { classify } from '../social/classify.js';
import { friendView, ranksFor } from '../social/view.js';

const NOW = Date.parse('2026-12-07T12:00:00Z');
const set = (w, r, extra = {}) => ({ w, r, done: true, ...extra });
const profile = (entries, over = {}) => ({
  unit: 'kg', sex: 'male', birthYear: 1995,
  bodyweight: [{ d: '2026-12-01', w: 80 }],
  workouts: [{ id: 'w1', d: '2026-12-02', name: 'Day A', entries }],
  ...over,
});
const close = (a, b, eps = 0.002) => assert.ok(Math.abs(a - b) <= eps, `${a} ≈ ${b}`);

test('the score follows the five levels: Beginner 150, Intermediate 400, Elite 800, capped at 1000', () => {
  const th = [0.5, 0.75, 1, 1.5, 2];
  assert.equal(scoreOf(0, th), 0);
  assert.equal(scoreOf(0.5, th), 150);
  assert.equal(scoreOf(0.75, th), 250);
  assert.equal(scoreOf(1, th), 400);
  assert.equal(scoreOf(1.5, th), 600);
  assert.equal(scoreOf(2, th), 800);
  assert.equal(scoreOf(2.5, th), 1000);
  assert.equal(scoreOf(9, th), 1000);
  assert.equal(scoreOf(0.001, th), 1, 'anything that counts is at least 1');
  assert.equal(scoreOf(1.25, th), 500, 'linear between the levels');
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

test('the standards are the Strength Level tables at the reference weight', () => {
  const bench = specOf('0025');
  assert.deepEqual([bench.std, bench.k, bench.conf], ['bench-press', 1, 's']);
  // Strength Level, bench press, a man of 80 kg: 56, 75, 98, 124, 151 kg.
  assert.deepEqual(thresholdsOf(bench, { sex: 'male', bw: 80 }), [56, 75, 98, 124, 151].map(v => Math.round(v / 80 * 10000) / 10000));
  // Every row climbs.
  for (const [slug, row] of Object.entries(SOURCED)) {
    for (const s of ['m', 'f']) for (let i = 1; i < 5; i++) assert.ok(row[s][i] > row[s][i - 1], slug);
  }
  // Every endurance level is faster than the one below it, and every distance takes longer.
  for (const e of Object.values(ENDURANCE)) for (const s of ['m', 'f']) {
    e[s].forEach((t, j) => { for (let i = 1; i < 5; i++) assert.ok(t[i] < t[i - 1]); if (j) for (let i = 0; i < 5; i++) assert.ok(t[i] > e[s][j - 1][i]); });
  }
});

test('thresholds follow body weight the way the tables do: a heavier lifter needs a lower multiple', () => {
  const row = SOURCED['bench-press'];
  // Strength Level at 100 kg: 73, 95, 120, 149, 179. The fitted curve lands within 2%.
  const at100 = ratioThresholds(row, { sex: 'male', bw: 100 });
  [73, 95, 120, 149, 179].forEach((kg, i) => assert.ok(Math.abs(at100[i] * 100 / kg - 1) < 0.02, `level ${i}`));
  const at60 = ratioThresholds(row, { sex: 'male', bw: 60 });
  assert.ok(at60[4] > at100[4], 'Elite is a higher multiple for a lighter lifter');
  assert.equal(BW_EXP.m.length, 5);
  // Held to the span the tables were fitted on.
  assert.deepEqual(ratioThresholds(row, { sex: 'male', bw: 400 }), ratioThresholds(row, { sex: 'male', bw: 140 }));
});

test('women and masters are graded on their own tables', () => {
  const bench = specOf('0025');
  const f = thresholdsOf(bench, { sex: 'female', bw: 60 });
  close(f[2], 47 / 60, 0.001);
  const at60 = thresholdsOf(bench, { sex: 'male', bw: 80, age: 60 });
  close(at60[2], 98 / 80 / 1.3, 0.001);
  const S = profile([{ id: '0025', sets: [set(80, 1)] }]);
  const man = ranksOf(S, { now: NOW }).lifts[0].score;
  const woman = ranksOf({ ...S, sex: 'female' }, { now: NOW }).lifts[0].score;
  assert.ok(woman > man);
});

test('a load counts finished work sets of 1 to 12 reps with a weight, against a body weight in reach', () => {
  const S = profile([{ id: '0025', sets: [
    set(200, 1, { phase: 'warmup' }), set(190, 1, { warmup: true }), { w: 180, r: 1, done: false },
    set(150, 15), set(100, 5), set(0, 10),
  ] }]);
  const b = bestLifts(S)['0025'];
  assert.equal(b.w, 100);
  assert.equal(b.r, 5);
  assert.equal(b.mode, 'load');
  assert.equal(b.e1rm, Math.round(100 * (1 + 5 / 30) * 10) / 10);
  assert.equal(b.bw, 80);
  // No weigh-in within 30 days of the session, none checked in with it: not graded.
  assert.deepEqual(bestLifts({ ...S, bodyweight: [{ d: '2026-06-01', w: 80 }] }), {});
  // The one checked in with the session wins over the log.
  const own = profile([{ id: '0025', sets: [set(100, 1)] }]);
  own.workouts[0].bw = 100;
  assert.equal(bestLifts(own)['0025'].bw, 100);
});

test('the best set is the best score, against the weight of that day', () => {
  const S = {
    sex: 'male', bodyweight: [{ d: '2026-01-01', w: 100 }, { d: '2026-12-01', w: 70 }],
    workouts: [
      { id: 'a', d: '2026-01-02', entries: [{ id: '0043', sets: [set(150, 1)] }] }, // 1.5 x at 100 kg
      { id: 'b', d: '2026-12-02', entries: [{ id: '0043', sets: [set(120, 1)] }] }, // 1.71 x at 70 kg
    ],
  };
  assert.equal(bestLifts(S)['0043'].d, '2026-12-02');
});

test('dumbbell lifts are per bell: a total of two bells is halved', () => {
  const each = profile([{ id: '0289', sets: [set(30, 1)] }]);
  const total = profile([{ id: '0289', target: { dbLoad: 'total' }, sets: [set(60, 1)] }]);
  assert.equal(bestLifts(each)['0289'].w, 30);
  assert.equal(bestLifts(total)['0289'].w, 30);
});

test('one-arm sets count side by side', () => {
  const S = profile([{ id: '0025', sets: [{ sides: { L: set(90, 1), R: { w: 95, r: 1, done: false } } }] }]);
  assert.equal(bestLifts(S)['0025'].w, 90);
});

test('your body is the load: reps, a belt adds, an assistance machine takes off', () => {
  const pull = n => bestLifts(profile([{ id: '0652', sets: [set(0, n)] }]))['0652'];
  // Strength Level pull-ups, a man of 80 kg: Intermediate 13 reps.
  assert.equal(pull(13).score, 400);
  assert.equal(pull(13).mode, 'body');
  assert.ok(pull(20).score > pull(13).score);
  const belt = bestLifts(profile([{ id: '0652', sets: [set(20, 8)] }]))['0652'];
  assert.ok(belt.score > pull(8).score, 'added weight counts');
  const assisted = specOf('0017');
  assert.equal(assisted.assisted, true);
  const help = w => bestLifts(profile([{ id: '0017', sets: [set(w, 8)] }]))['0017'].score;
  assert.ok(help(20) > help(40), 'less help is the better set');
  // More than 12 reps count here, up to 100.
  assert.ok(pull(40).score > 0);
  assert.equal(bestLifts(profile([{ id: '0652', sets: [set(0, 150)] }]))['0652'], undefined);
});

test('holds count seconds, and need no weigh-in', () => {
  const S = profile([{ id: '0463', sets: [{ sec: 76, done: true }] }], { bodyweight: [] });
  const b = bestLifts(S)['0463'];
  assert.equal(b.mode, 'hold');
  assert.equal(b.sec, 76);
  assert.equal(b.score, 400); // Strength Level plank, men: Intermediate 76 s
  // Reps logged on a hold are no hold.
  assert.equal(bestLifts(profile([{ id: '0463', sets: [set(0, 10)] }]))['0463'], undefined);
});

test('runs and rows count their pace against the tables for their distance', () => {
  const run = (km, sec, over = {}) => bestLifts(profile([{ id: '0685', sets: [{ m: km * 1000, sec, done: true }] }], { bodyweight: [], birthYear: 2000, ...over }))['0685'];
  // Running Level's Intermediate for men, at each of its distances: 400 every time.
  // (Under 30: the all-ages times, no age factor.)
  assert.equal(run(5, 22 * 60 + 41).mode, 'pace');
  assert.equal(run(5, 22 * 60 + 41).score, 400);
  assert.equal(run(10, 48 * 60 + 28).score, 400);
  assert.equal(run(21.0975, 3600 + 45 * 60 + 48).score, 400);
  assert.equal(run(42.195, 3 * 3600 + 42 * 60 + 39).score, 400);
  assert.equal(run(5, 27 * 60 + 19, { sex: 'female' }).score, 400);
  // The same distance faster scores more.
  assert.ok(run(5, 21 * 60).score > run(5, 22 * 60).score);
  // Further at the same pace scores more: 10 km at a 22:41 5 km's pace beats that 5 km.
  assert.ok(run(10, 2 * (22 * 60 + 41)).score > 400);
  assert.ok(run(21.0975, 21.0975 / 5 * (22 * 60 + 41)).score > run(10, 2 * (22 * 60 + 41)).score);
  // Minutes and speed as the cardio screen logs them count the same.
  const logged = bestLifts(profile([{ id: '0685', sets: [{ min: 22 + 41 / 60, speed: 5 / ((22 * 60 + 41) / 3600), done: true }] }], { birthYear: 2000 }))['0685'];
  assert.equal(logged.score, 400);
  // Under a kilometre is not a run to grade, and nobody runs 60 km/h.
  assert.equal(bestLifts(profile([{ id: '0685', sets: [{ min: 2, speed: 12, done: true }] }]))['0685'], undefined);
  assert.equal(bestLifts(profile([{ id: '0685', sets: [{ min: 10, speed: 70, done: true }] }]))['0685'], undefined);
  const row = (km, sec) => bestLifts(profile([{ id: '1161', sets: [{ m: km * 1000, sec, done: true }] }], { birthYear: 2000 }))['1161'].score;
  assert.equal(row(2, 7 * 60 + 19), 400);
  assert.equal(row(5, 19 * 60 + 31.4), 400);
  assert.equal(row(0.5, 95.4), 400);
});

test('cardio machines read their distance in the terms of a standard', () => {
  const one = (id, km, sec) => bestLifts(profile([{ id, sets: [{ m: km * 1000, sec, done: true }] }], { birthYear: 2000 }))[id];
  // A treadmill run is a run.
  assert.equal(specOf('2197').std, 'run');
  assert.equal(one('2197', 5, 22 * 60 + 41).score, 400);
  // A ride's metre is half a rowing metre (Concept2): 4 km in 7:19 is a 2000 m row in 7:19.
  assert.deepEqual([specOf('5214').std, specOf('5214').k], ['row', 0.5]);
  assert.equal(one('5214', 4, 7 * 60 + 19).score, 400);
  // A SkiErg is about 6% slower than a rower.
  assert.equal(specOf('2142').std, 'row');
  assert.ok(Math.abs(one('2142', 2, 7 * 60 + 19 + 26).score - 400) <= 15);
  // A walk has its own (estimated) table: 5 km in 50 minutes is Intermediate.
  assert.equal(specOf('2258').std, 'walk');
  assert.equal(one('2258', 5, 3000).score, 400);
  // Stair machines and arm bikes show no distance worth comparing.
  assert.equal(specOf('2311').none, 'machine');
  assert.equal(specOf('2139').none, 'machine');
});

test('cardio makes its own rank and leaves the muscles to strength', () => {
  const S = profile([
    { id: '0685', sets: [{ m: 10000, sec: 42 * 60, done: true }] },
    { id: '2258', sets: [{ m: 5000, sec: 2400, done: true }] },
    { id: '0025', sets: [set(80, 5)] },
  ]);
  const R = ranksOf(S, { now: NOW });
  const runs = R.lifts.find(l => l.lift === '0685');
  assert.deepEqual(R.cardio, { score: runs.score, tier: runs.tier, lift: '0685' });
  for (const m of R.muscles) assert.ok(!m.lifts.includes('0685') && !m.lifts.includes('2258'), m.muscle);
  // A guessed standard (the walk) ranks itself but not cardio.
  const walk = ranksOf(profile([{ id: '2258', sets: [{ m: 5000, sec: 2400, done: true }] }]), { now: NOW });
  assert.equal(walk.cardio, null);
  assert.equal(walk.overall.score, 0);
  assert.equal(walk.lifts.length, 1);
});

test('bands count the resistance of the bands a set names', () => {
  const S = profile([{ id: '4087', sets: [set(0, 8, { bands: ['b-red', 'b-green'] })] }], { bands: [{ id: 'b-red', name: 'Red', kg: 10 }, { id: 'b-green', name: 'Green', kg: 15 }] });
  const b = bestLifts(S)['4087'];
  assert.equal(b.w, 25);
  assert.equal(specOf('4087').conf, 'e');
  // A band with no resistance set is not a weight.
  assert.equal(bestLifts({ ...S, bands: [{ id: 'b-red', name: 'Red' }] })['4087'], undefined);
});

test('your own exercises are classified like the catalogue, as estimates', () => {
  const S = profile([{ id: 'c_1', sets: [set(60, 5)] }], { customEx: [{ id: 'c_1', n: 'Pause bench press', eq: 'barbell', primaries: ['chest'], secondaries: ['triceps'], custom: true }] });
  const spec = specOf('c_1', S);
  assert.equal(spec.std, 'bench-press');
  assert.equal(spec.conf, 'e');
  assert.deepEqual(spec.muscles, { chest: 1, triceps: 0.4 });
  const b = ranksOf(S, { now: NOW }).lifts[0];
  assert.equal(b.name, 'Pause bench press');
  assert.ok(b.score > 0);
});

test('stretches, drills and jumps are not ranked, and say why', () => {
  for (const ex of [{ n: 'standing hamstring stretch', eq: 'body weight', cat: 'stretching' }, { n: 'boxing jab', eq: 'body weight', cat: 'combat' }, { n: 'box jump', eq: 'body weight', cat: 'plyometrics' }]) {
    assert.ok(classify(ex).none, ex.n);
  }
  assert.equal(specOf('5887').none, 'stretch'); // a yoga pose
  assert.deepEqual(bestLifts(profile([{ id: '5887', sets: [set(0, 10)] }])), {});
});

test('a muscle averages its three best exercises; overall averages the whole board', () => {
  const S = profile([
    { id: '0025', sets: [set(98, 1)] },   // bench: Intermediate, 400
    { id: '0027', sets: [set(88, 1)] },   // barbell row: Intermediate, 400
  ]);
  const R = ranksOf(S, { now: NOW });
  const by = Object.fromEntries(R.muscles.map(m => [m.muscle, m]));
  assert.equal(by.chest.score, 400);
  assert.equal(by.lats.score, 400);
  assert.equal(by.chest.tier, 'gold');
  assert.equal(R.overall.score, Math.round(BOARD.reduce((a, m) => a + (by[m]?.score || 0), 0) / BOARD.length));
  assert.ok(R.missing.includes('quadriceps'));
  assert.equal(R.bwDays, 6);
  // A weaker fourth chest exercise does not pull the chest down.
  const more = profile([
    { id: '0025', sets: [set(98, 1)] }, { id: '0289', sets: [set(40, 1)] }, { id: '0047', sets: [set(87, 1)] },
    { id: '0308', sets: [set(5, 10)] },
  ]);
  const chest = ranksOf(more, { now: NOW }).muscles.find(m => m.muscle === 'chest');
  assert.equal(chest.lifts.length, 3);
  assert.ok(chest.score >= 395);
});

test('a guessed standard ranks its own exercise but no muscle', () => {
  assert.equal(CONF_WEIGHT.g, 0);
  const spec = specOf('4937');
  assert.equal(spec.conf, 'g');
  const R = ranksOf(profile([{ id: '4937', sets: [set(0, 20)] }]), { now: NOW });
  assert.equal(R.lifts.length, 1);
  assert.deepEqual(R.muscles, []);
  assert.equal(R.overall.score, 1);
});

test('nothing logged: unranked, not an error', () => {
  const R = ranksOf({}, { now: NOW });
  assert.equal(R.overall.score, 0);
  assert.equal(R.overall.tier, null);
  assert.deepEqual(R.lifts, []);
  assert.equal(R.bwDays, null);
  assert.deepEqual(ranksOf({ workouts: 'x', bodyweight: [null, 5] }, { now: NOW }).lifts, []);
});

test('a friend sees scores only, unless body weight is shared too; workouts only when shared', () => {
  const S = profile([{ id: '0025', sets: [set(80, 5)] }], { customEx: [{ id: 'c_1', name: 'Sled push' }] });
  S.workouts[0].entries.push({ id: 'c_1', sets: [set(40, 10), set(50, 8, { phase: 'warmup' })] });
  const lean = friendView(S, { ranks: true, workouts: false, bodyweight: false }, { now: NOW });
  assert.equal(lean.workouts, undefined);
  const l = lean.ranks.lifts.find(x => x.exId === '0025');
  assert.deepEqual(Object.keys(l).sort(), ['conf', 'd', 'exId', 'lift', 'mode', 'score', 'std', 'tier']);
  assert.equal(JSON.stringify(lean).includes('"bw"'), false);
  const full = friendView(S, { ranks: true, workouts: true, bodyweight: true }, { now: NOW, today: '2026-12-03' });
  assert.equal(full.ranks.lifts.find(x => x.exId === '0025').bw, 80);
  assert.equal(full.week, 1);
  const w = full.workouts[0];
  assert.equal(w.name, 'Day A');
  assert.deepEqual(w.entries[1], { id: 'c_1', name: 'Sled push', sets: 1, best: { w: 40, r: 10 } });
  assert.deepEqual(friendView(S, { ranks: false, workouts: false, bodyweight: true }), {});
  assert.deepEqual(ranksFor(ranksOf({}, { now: NOW })).lifts, []);
});
