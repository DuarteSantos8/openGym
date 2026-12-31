/* Exercises kept per gym in what the Coach and a trainer get (#2014): no stall, record or trend is
 * read across two gyms' machines, and the gym's name never leaves. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from '../coach/core/payload.js';
import { recordsOf } from '../coach/core/context.js';
import { project } from '../trainers/projections.js';

const EX = '0160', NOW = Date.now(), DAY = 86400000;
const iso = n => new Date(NOW - n * DAY).toISOString().slice(0, 10);
const wk = (ago, gym, w, done = 10) => ({
  id: 'w' + ago, d: iso(ago), start: NOW - ago * DAY, end: NOW - ago * DAY + 3600000, name: 'Pull', gym: { id: gym, name: 'Secret ' + gym },
  entries: [{ id: EX, target: { sets: 1, reps: 10, weight: w }, sets: [{ w, r: done, done: true }] }]
});
const state = over => ({
  unit: 'kg', activeEquipId: 'a', exGym: { [EX]: { split: true } }, bodyweight: [], week: {},
  routines: [{ id: 'r', name: 'Pull', ex: [{ id: EX, sets: 1, reps: 10, weight: 50 }] }],
  workouts: [wk(40, 'b', 90), wk(38, 'a', 50), wk(9, 'b', 90, 6), wk(7, 'b', 90, 6), wk(5, 'a', 52), wk(3, 'a', 54)], ...over
});
const ask = (S, more) => build(S, { handle: 'h'.repeat(16), kind: 'ask', note: 'hi', now: NOW, ...more });

test('records and stalls are the ones of the gym you are at', () => {
  assert.equal(recordsOf(state(), NOW)[0].best, 72);
  assert.equal(recordsOf(state({ exGym: {} }), NOW)[0].best, 120);
  const at = gym => ask(state({ activeEquipId: gym })).aggregates.exercises.find(e => e.id === EX);
  assert.deepEqual([at('a').sessions, at('a').stalls], [3, 0]);
  assert.deepEqual([at('b').sessions, at('b').stalls], [3, 2]);
});

test('each session says which place by number, never by name', () => {
  const p = ask(state(), { today: { entries: [{ id: EX, sets: [] }] } });
  assert.deepEqual(p.window.workouts.map(w => w.entries[0].place), [1, 2, 1, 1, 2, 2]);
  assert.equal(p.today.entries[0].place, 2);
  assert.equal(p.aggregates.exercises[0].place, 2);
  assert.ok(!JSON.stringify(p).includes('Secret'));
  const plain = ask(state({ exGym: {} }));
  assert.ok(!('place' in plain.window.workouts[0].entries[0]) && !('place' in plain.aggregates.exercises[0]));
});

test('a new plan starts from the weights of the gym you are at', () => {
  const best = S => build(S, { handle: 'h'.repeat(16), kind: 'create', intake: { goal: 'x' }, now: NOW }).history.workingWeights[0].best;
  assert.equal(best(state()), 54);
  assert.equal(best(state({ activeEquipId: 'b' })), 90);
});

test('a trainer’s lift trend stays at one gym', () => {
  const { stats } = project(state(), { metrics: 'view', workouts: 'view' }, { today: iso(0) }).metrics;
  assert.equal(stats.lifts.find(l => l.id === EX).e1rm, 72);
});
