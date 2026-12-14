/* The rule-based plan generator (api/domain/plan-generator.js), design in
 * docs/superpowers/specs/2026-12-08-plan-generator-design.md. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { generatePlan, preferredLines, SPLITS } from '../domain/plan-generator.js';
import { POOL } from '../domain/plan-pool-data.js';
import { sessionMinutes } from '../domain/session-minutes.js';

const EVERYTHING = [...new Set(POOL.map(e => e.eq)), 'bench', 'adjustable bench', 'pull-up bar', 'dip bars'].sort();
const LEVEL = Object.fromEntries(POOL.map(e => [e.id, e.level]));
const BY_ID = Object.fromEntries(POOL.map(e => [e.id, e]));

const gymInput = (over = {}) => ({
  goal: 'muscle', days: 3, minutes: 45, kit: EVERYTHING, machines: null, caution: false,
  dose: { sets: 3, reps: 10, rest: 90 }, targets: null, maxDays: 4, planId: 'full-body', ...over,
});
const lines = s => s.items.map(i => (i.mode === 'time' ? [i.id, i.sets, i.seconds, 'time'] : [i.id, i.sets, i.reps]));
const session = (plan, key) => plan.sessions.find(s => s.key === key);
const slot = (s, why) => s.items.find(i => i.why === why);

test('split: the sessions for each day count', () => {
  assert.deepEqual(SPLITS[2].map(s => s.key), ['full-a', 'full-b']);
  assert.deepEqual(SPLITS[3].map(s => s.key), ['full-a', 'full-b', 'full-c']);
  assert.deepEqual(SPLITS[4].map(s => s.key), ['upper-1', 'lower-1', 'upper-2', 'lower-2']);
  assert.deepEqual(SPLITS[5].map(s => s.key), ['upper', 'lower', 'push', 'pull', 'legs']);
  assert.deepEqual(SPLITS[3].map(s => s.patterns), [
    ['squat', 'push-h', 'pull-v', 'core'], ['hinge', 'push-v', 'pull-h', 'core'], ['lunge', 'push-h', 'pull-h', 'core'],
  ]);
  const plan = generatePlan(gymInput({ days: 4, planId: 'upper-lower' }));
  assert.deepEqual(plan.sessions.map(s => [s.key, s.day]), [['upper-1', 1], ['lower-1', 2], ['upper-2', 4], ['lower-2', 5]]);
});

test('preferredLines: the bucket plan first, then plans for the same kit, each id once', () => {
  const pref = preferredLines('full-body').map(p => p.id);
  assert.equal(new Set(pref).size, pref.length);
  assert.ok(pref.indexOf('0043') < pref.indexOf('0251'));
  assert.ok(!pref.includes('0905'), 'no band exercise for a gym');
  assert.deepEqual(preferredLines('bands').map(p => p.id).sort(), ['0905', '0909', '0915', '0997', '1004', '1503', '3896', '4063', '4143', '4618']);
});

test('holds keep the seconds a starter plan gives them', () => {
  const core = session(generatePlan(gymInput()), 'full-b').items.find(i => i.why === 'pattern:core');
  if (core.id === '0463') assert.deepEqual([core.mode, core.seconds], ['time', 40]);
  const home = generatePlan(gymInput({ kit: ['body weight'], planId: 'home-bw' }));
  assert.ok(home.sessions.some(s => s.items.some(i => i.mode === 'time' && i.seconds > 0)));
});

// A body-weight-only profile owns no bar and no straps: nothing that hangs from a bar or rings
// may reach its plan (sorensadrgit-art/openGym PR 226 review: skin the cat, the suspended row).
test('kit: body weight alone gets no bar, dip, ring or suspension moves', () => {
  for (const id of ['3304', '3296', '0807', '0808', '0806', '0498', '0677', '3314', '0251', '1442', '3288']) {
    assert.ok(!BY_ID[id] || BY_ID[id].eq !== 'body weight' || BY_ID[id].acc.length, `${id} is in the pool as plain body weight`);
  }
  for (const planId of ['home-bw', 'full-body', 'upper-lower']) {
    for (const days of [2, 3, 4, 5]) {
      for (const goal of ['muscle', 'strength']) {
        const plan = generatePlan(gymInput({ kit: ['body weight'], planId, days, goal }));
        for (const id of plan.sessions.flatMap(s => s.items.map(i => i.id))) {
          const e = BY_ID[id];
          if (!e) continue;
          assert.equal(e.eq, 'body weight', `${id} (${planId}, ${days} days)`);
          assert.deepEqual(e.acc, [], `${id} (${planId}, ${days} days)`);
        }
      }
    }
  }
});

test('picks: the starter plan choices win for a gym', () => {
  const a = session(generatePlan(gymInput()), 'full-a');
  assert.equal(slot(a, 'pattern:squat').id, '0043');
  assert.equal(slot(a, 'pattern:push-h').id, '0025');
  assert.equal(slot(a, 'pattern:pull-v').id, '2330');
});

test('level: beginner only with a limitation, never advanced without', () => {
  const ids = p => p.sessions.flatMap(s => s.items.map(i => i.id));
  for (const id of ids(generatePlan(gymInput({ caution: true, dose: { sets: 2, reps: 12, rest: 90 } })))) assert.equal(LEVEL[id], 'beginner', id);
  for (const id of ids(generatePlan(gymInput()))) assert.notEqual(LEVEL[id], 'advanced', id);
});

test('fallback: a missing pattern takes its neighbour, then the slot stays empty', () => {
  const noPullV = POOL.filter(e => e.pattern !== 'pull-v');
  const a = session(generatePlan(gymInput(), noPullV), 'full-a');
  assert.equal(BY_ID[slot(a, 'pattern:pull-v').id].pattern, 'pull-h');
  assert.ok(!generatePlan(gymInput(), noPullV).why.some(w => w.startsWith('no-exercise')));
  const noPull = POOL.filter(e => e.pattern !== 'pull-v' && e.pattern !== 'pull-h');
  assert.ok(generatePlan(gymInput(), noPull).why.includes('no-exercise:pull-v'));
});

test('machines: only the kinds the gym has', () => {
  const plan = generatePlan(gymInput({ machines: ['leg-press'] }));
  for (const s of plan.sessions) for (const i of s.items) {
    const mk = BY_ID[i.id].mk;
    assert.ok(mk === null || mk === 'none' || mk === 'leg-press', `${i.id} ${mk}`);
  }
});

test('shrink: 20 minutes fits, or is down to three exercises at the floor; core goes first', () => {
  const plan = generatePlan(gymInput({ minutes: 20 }));
  for (const s of plan.sessions) {
    const fits = sessionMinutes(lines(s), 90) <= 22;
    assert.ok(fits || (s.items.length === 3 && s.items.every(i => i.sets <= 2)), s.key);
  }
  const long = generatePlan(gymInput({ minutes: 20, goal: 'strength', dose: { sets: 4, reps: 6, rest: 150 } }));
  for (const s of long.sessions) assert.ok(!slot(s, 'pattern:core') || s.items.length > 3, s.key);
});

test('distinct days: full-a and full-c press differently when the pool allows', () => {
  const plan = generatePlan(gymInput());
  assert.notEqual(slot(session(plan, 'full-a'), 'pattern:push-h').id, slot(session(plan, 'full-c'), 'pattern:push-h').id);
});

// --- step 2: frequency, fill, single sets, extra (§5.4, §9) ---
import { coverageOf } from '../domain/plan-generator.js';
import { TARGETS, TARGET_MUSCLES } from '../domain/plan-pool-data.js';

const trained = (plan, m) => plan.coverage[m].days;
const withFloor = plan => TARGET_MUSCLES.filter(m => plan.coverage[m].low > 0);

test('the defaults are the app\'s weekly ranges', () => {
  assert.deepEqual(TARGETS.chest, [10, 20]);
  assert.deepEqual(TARGETS.abs, [6, 16]);
  assert.deepEqual(Object.keys(TARGETS), TARGET_MUSCLES);
});

test('a day counts for a muscle at one full set of credit', () => {
  const day = sets => [{ key: 'x', kind: 'full', day: 1, items: [{ id: '0027', sets, reps: 10, why: 'pattern:pull-h' }] }];
  assert.equal(coverageOf(day(3), TARGETS).biceps.days, 1);   // 3 x 0.4 = 1.2
  assert.equal(coverageOf(day(2), TARGETS).biceps.days, 0);   // 2 x 0.4 = 0.8
  assert.equal(coverageOf(day(2), TARGETS).biceps.sets, 0.8);
});

test('frequency: every muscle on two days at 3 x 45 minutes', () => {
  const plan = generatePlan(gymInput());
  for (const m of withFloor(plan)) assert.ok(trained(plan, m) >= 2, `${m} on ${trained(plan, m)} days`);
  assert.ok(plan.why.includes('gen-twice-weekly'));
});

test('even fill: two muscles with the same floors end within a set of each other', () => {
  const only = { chest: [10, 20], lats: [10, 20] };
  for (const m of TARGET_MUSCLES) if (!only[m]) only[m] = [0, 0];
  const plan = generatePlan(gymInput({ days: 2, minutes: 30, targets: only }));
  assert.ok(plan.coverage.chest.sets < 10 || plan.coverage.lats.sets < 10, 'the minutes are short for both');
  assert.ok(Math.abs(plan.coverage.chest.sets - plan.coverage.lats.sets) <= 1, JSON.stringify([plan.coverage.chest, plan.coverage.lats]));
});

test('middle fill: a long week goes past the floors, never past the top of a range', () => {
  const plan = generatePlan(gymInput({ days: 5, minutes: 60, planId: 'ppl', maxDays: 5 }));
  // The compounds alone can pass a range (glutes from squats and deadlifts); the fill never adds to one.
  for (const m of TARGET_MUSCLES) if (plan.coverage[m].sets > TARGETS[m][1]) {
    assert.ok(!plan.sessions.some(s => s.items.some(i => i.why === 'muscle:' + m)), m);
  }
  assert.ok(TARGET_MUSCLES.some(m => plan.coverage[m].sets > TARGETS[m][0]));
});

test('share is the lowest part of a floor met', () => {
  for (const input of [gymInput(), gymInput({ days: 2, minutes: 30 }), gymInput({ days: 5, minutes: 60, planId: 'ppl', maxDays: 5 })]) {
    const plan = generatePlan(input);
    const share = Math.min(1, ...withFloor(plan).map(m => Math.min(1, plan.coverage[m].sets / plan.coverage[m].low)));
    assert.ok(Math.abs(plan.share - share) < 0.011, `${plan.share} vs ${share}`);
    assert.equal(plan.why.includes('gen-floors-met'), plan.share === 1);
    assert.equal(plan.why.includes('gen-floors-scaled'), plan.share < 1);
    assert.deepEqual(plan.short.map(s => s.muscle), withFloor(plan).filter(m => plan.coverage[m].sets < plan.coverage[m].low));
  }
});

test('single sets: short weeks give every muscle at least one hard set', () => {
  for (const [days, minutes] of [[3, 20], [2, 30]]) {
    const plan = generatePlan(gymInput({ days, minutes }));
    for (const m of withFloor(plan)) assert.ok(plan.coverage[m].sets >= 1, `${days}x${minutes} ${m} ${plan.coverage[m].sets}`);
    assert.ok(plan.why.includes('gen-single-sets'), `${days}x${minutes}`);
  }
  // Two days of 20 minutes cannot reach all 13: the plan leaves the fewest short of one set it can.
  const tight = generatePlan(gymInput({ days: 2, minutes: 20 }));
  assert.ok(withFloor(tight).filter(m => tight.coverage[m].sets < 1).length <= 2);
  assert.ok(!generatePlan(gymInput({ days: 4, minutes: 60, planId: 'upper-lower' })).why.includes('gen-single-sets'));
});

test('extra: what more minutes or days would meet every floor', () => {
  const input = gymInput({ days: 2, minutes: 30 });
  const plan = generatePlan(input);
  assert.ok(plan.share < 1);
  assert.ok(plan.extra === null || [45, 60, null].includes(plan.extra.minutes));
  if (plan.extra?.minutes) assert.equal(generatePlan({ ...input, minutes: plan.extra.minutes }).share, 1);
  if (plan.extra?.days) {
    assert.ok(plan.extra.days <= input.maxDays && plan.extra.days > input.days);
    assert.equal(generatePlan({ ...input, days: plan.extra.days }).share, 1);
  }
  assert.equal(generatePlan(gymInput({ days: 5, minutes: 60, planId: 'ppl', maxDays: 5 })).extra, null);
});

test('personal targets: a zero floor is no floor, a missing muscle takes the default', () => {
  const plan = generatePlan(gymInput({ targets: { abs: [0, 0] } }));
  assert.equal(plan.coverage.abs.low, 0);
  assert.equal(plan.coverage.calves.low, 8);
  assert.ok(!plan.short.some(s => s.muscle === 'abs'));
});

test('input order does not matter, and two runs agree', () => {
  const targets = { chest: [12, 20], calves: [6, 12] };
  const reversed = Object.fromEntries(Object.entries(targets).reverse());
  const a = generatePlan(gymInput({ targets }));
  assert.deepEqual(generatePlan(gymInput({ targets: reversed, kit: [...EVERYTHING].reverse() })), a);
  assert.deepEqual(generatePlan(gymInput({ targets })), a);
});

test('with caution, no exercise gets more sets than the gentle dose, and no muscle is filled toward its middle', () => {
  const dose = { sets: 2, reps: 12, rest: 90 };
  for (const days of [2, 3, 4, 5]) for (const minutes of [30, 60]) {
    const plan = generatePlan(gymInput({ days, minutes, caution: true, dose }));
    for (const s of plan.sessions) for (const i of s.items) assert.ok(i.sets <= dose.sets, `${days}x${minutes} ${i.id} ${i.sets}`);
  }
  // 5 days of an hour has room for the middle of every range; with caution it stops at the lows
  const total = p => p.sessions.reduce((n, s) => n + s.items.reduce((m, i) => m + i.sets, 0), 0);
  const roomy = { days: 5, minutes: 60, dose };
  assert.ok(total(generatePlan(gymInput({ ...roomy, caution: true }))) < total(generatePlan(gymInput(roomy))) * 0.75);
});

test('sessionMinutes: a rest into the next exercise replaces each exercise\'s last rest', () => {
  const list = [['a', 3, 8], ['b', 2, 30, 'time']];
  assert.equal(sessionMinutes(list, 60), sessionMinutes(list, 60, 60));
  // Two exercises: only the first leads into another, trading one 60 s rest for 240 s. Nothing
  // follows the last, so no transition is counted after it.
  assert.equal(sessionMinutes(list, 60, 240) - sessionMinutes(list, 60), 3);
  assert.equal(sessionMinutes([['a', 3, 8]], 60, 900), sessionMinutes([['a', 3, 8]], 60));
  // `end`, the rest after the final set: by default the work rest, as the estimate always had it;
  // 0 when nothing follows the workout (the Coach draft).
  assert.equal(sessionMinutes(list, 60, 60, 60), sessionMinutes(list, 60));
  assert.equal(sessionMinutes(list, 60) - sessionMinutes(list, 60, 60, 0), 1);
});
