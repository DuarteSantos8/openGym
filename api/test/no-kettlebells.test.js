/* "I own no kettlebells": the app's switch under Settings → Equipment → Kettlebells, stored in the
 * synced kettlebell map as `none`, keeps kettlebell lifts out of what the Coach is offered, what it
 * is told the person has, and what the validator lets through, as "I own no dumbbells" does. The
 * kettlebells someone does own travel in the gym context with their counts. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { tempData, sampleState } from './helpers.mjs';

tempData();
const payload = await import('../coach/core/payload.js');
const { validatePlan } = await import('../coach/core/validate.js');
const { gymOf } = await import('../coach/core/context.js');
const { handleFor } = await import('../coach/handle.js');

const eqOf = id => (payload.LIBRARY.find(e => e.id === id) || {}).eq;
const NONE = { none: { on: true, _ts: 1 } };
const aKettlebellLift = payload.LIBRARY.find(e => e.eq === 'kettlebell').id;

test('the library slice leaves kettlebell lifts out when the person owns none', () => {
  const all = { max: payload.LIBRARY.length };
  assert.ok(payload.librarySlice({}, [], all).some(e => eqOf(e.id) === 'kettlebell'), 'the plain slice has some');
  assert.ok(!payload.librarySlice({ kettlebells: NONE }, [], all).some(e => eqOf(e.id) === 'kettlebell'));
  assert.ok(!payload.librarySlice({ kettlebells: NONE }, ['kettlebell', 'barbell'], all).some(e => eqOf(e.id) === 'kettlebell'));
  // Dumbbell lifts are not the kettlebell switch's business.
  assert.ok(payload.librarySlice({ kettlebells: NONE }, [], all).some(e => eqOf(e.id) === 'dumbbell'));
  // Switched back off (a stamped false), they return.
  assert.ok(payload.librarySlice({ kettlebells: { none: { on: false, _ts: 2 } } }, [], all).some(e => eqOf(e.id) === 'kettlebell'));
  // One they already train still travels: a review has to be able to name it.
  assert.ok(payload.librarySlice({ kettlebells: NONE }, [], { keep: [aKettlebellLift] }).some(e => e.id === aKettlebellLift));
});

test('the Coach is told no kettlebells even when its own answer listed them', () => {
  const S = sampleState();
  S.coach = { ...(S.coach || {}), profile: { goal: 'muscle', daysPerWeek: 3, equipment: ['kettlebell', 'barbell'] } };
  S.kettlebells = NONE;
  const p = payload.build(S, { handle: handleFor('u1'), kind: 'create' });
  assert.deepEqual(p.coachProfile.equipment, ['barbell']);
  assert.equal(p.noKettlebells, true);
  assert.equal(p.noDumbbells, undefined);
  // Without the switch nothing changes.
  delete S.kettlebells;
  const plain = payload.build(S, { handle: handleFor('u1'), kind: 'create' });
  assert.deepEqual(plain.coachProfile.equipment, ['kettlebell', 'barbell']);
  assert.equal(plain.noKettlebells, undefined);
});

test('a plan with a kettlebell lift goes back for repair, even with no equipment stated', () => {
  const plan = { routines: [{ name: 'A', ex: [{ id: aKettlebellLift, sets: 3, reps: 10 }] }] };
  const r = validatePlan(plan, { equipment: [], offered: new Set(), noKettlebells: true });
  assert.equal(r.ok, false);
  assert.match(r.errors.join('\n'), /needs equipment the user does not have/);
  assert.equal(validatePlan(plan, { equipment: [], offered: new Set() }).ok, true);
  // Owning no dumbbells says nothing about kettlebells.
  assert.equal(validatePlan(plan, { equipment: [], offered: new Set(), noDumbbells: true }).ok, true);
  // One they were offered (already in their training) stays allowed.
  assert.equal(validatePlan(plan, { equipment: [], offered: new Set([aKettlebellLift]), noKettlebells: true }).ok, true);
});

test('the gym context carries the kettlebells with their counts, in the profile unit', () => {
  const S = { unit: 'kg', kettlebells: { kg: { bells: [{ w: 24, n: 2 }, { w: 16, n: 2 }, { w: 40, n: 1 }, { w: 8, n: 0 }, { w: 'x', n: 1 }], _ts: 1 }, lb: { bells: [{ w: 35, n: 2 }], _ts: 1 } } };
  assert.deepEqual(gymOf(S), { unit: 'kg', kettlebells: [[16, 2], [24, 2], [40, 1]] });
  assert.deepEqual(gymOf({ ...S, unit: 'lb' }), { unit: 'lb', kettlebells: [[35, 2]] });
  assert.deepEqual(gymOf({ unit: 'kg', kettlebells: NONE }), { unit: 'kg', noKettlebells: true });
  assert.equal(gymOf({ unit: 'kg', kettlebells: {} }), null);
});
