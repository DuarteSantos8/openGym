/* Mobility and cool-down blocks (N19, upstream #57): a routine slot's optional `block`, 'mobility'
   or 'cooldown'. The Coach sees it on the plan, may write it in a plan it proposes, and reads a
   session's block work the way the app does: prep and recovery, never a stall, a best or volume. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { tempData, sampleState, D } from './helpers.mjs';
import { blockOf as frontendBlockOf, isRecoveryBlockEntry as frontendIsRecovery } from '../../frontend/src/lib/workout-model.js';

tempData();
const payload = await import('../coach/core/payload.js');
const { validatePlan } = await import('../domain/validate.js');
const { handleFor } = await import('../coach/handle.js');

test('the plan the Coach sees keeps a slot’s block, and only the two it knows', () => {
  const p = payload.cleanPlan({ routines: [{ id: 'r1', name: 'A', ex: [
    { id: '0001', sets: 2, reps: 10, block: 'mobility' },
    { id: '0007', sets: 3, sec: 45, mode: 'time' },
    { id: '0009', sets: 1, reps: 10, block: 'cooldown' },
    { id: '0043', sets: 1, reps: 10, block: 'yoga' }
  ] }] });
  assert.deepEqual(p.routines[0].ex.map(e => e.block), ['mobility', undefined, 'cooldown', undefined]);
});

test('a plan without blocks fingerprints as it did before blocks existed', () => {
  const S = sampleState();
  const plain = payload.canonicalPlan(S);
  assert.equal('block' in plain.routines[0].ex[0], false);
  S.routines[0].ex[0].block = 'mobility';
  assert.equal(payload.canonicalPlan(S).routines[0].ex[0].block, 'mobility');
});

test('a proposed plan may put a slot in a block; anything else is dropped, not an error', () => {
  const out = validatePlan({ coach_contract: 1, summary: 's', routines: [{ id: 'r1', name: 'A', ex: [
    { id: '0001', sets: 2, reps: 10, block: 'mobility' },
    { id: '0009', sets: 3, reps: 8 },
    { id: '0043', sets: 1, reps: 10, block: 'stretch' }
  ] }], week: { 1: 'r1' } });
  assert.equal(out.ok, true, JSON.stringify(out.errors));
  assert.deepEqual(out.bundle.routines[0].ex.map(e => e.block), ['mobility', undefined, undefined]);
});

test('block work is no stall, no best, no volume and no coverage', () => {
  const S = sampleState();
  S.workouts = ['2026-07-06', '2026-07-13', '2026-07-20'].map(D).map((d, i) => ({
    id: 'w' + i, d, name: 'A', start: 0, end: 60000, entries: [{
      id: '0001', block: 'cooldown', target: { sets: 3, reps: 10, weight: 20 },
      sets: [{ w: 90, r: 9, done: true }, { w: 90, r: 8, done: true }]
    }]
  }));
  const p = payload.build(S, { handle: handleFor('u1'), kind: 'review' });
  assert.equal(p.aggregates.exercises.find(e => e.id === '0001'), undefined);
  assert.ok(p.window.workouts.every(w => w.entries.every(en => en.block === 'cooldown')));
  const meta = payload.workoutMeta(S, 'w2');
  assert.equal(meta.sets, 0);
  assert.equal(meta.vol, 0);
});

/* The copy in payload.js is pinned against the app's own, as isWarmupSet is (payload-parity.test.js). */
test('blockOf and isRecoveryBlockEntry agree with frontend/src/lib/workout-model.js', () => {
  const cases = [
    {}, null, undefined, { block: 'mobility' }, { block: 'cooldown' }, { block: 'main' }, { block: '' },
    { block: 'Mobility' }, { block: ['mobility'] }, { target: { block: 'cooldown' } }, { target: null },
    { block: 'bogus', target: { block: 'mobility' } }, { id: '0001', sets: [] },
  ];
  for (const c of cases) {
    assert.equal(payload.blockOf(c), frontendBlockOf(c), JSON.stringify(c));
    assert.equal(payload.isRecoveryBlockEntry(c), frontendIsRecovery(c), JSON.stringify(c));
  }
});
