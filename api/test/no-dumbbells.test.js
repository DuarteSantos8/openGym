/* "I own no dumbbells" (Discord, deamondo): the app's switch, stored in the synced dumbbell map
 * as `none`, keeps dumbbell lifts out of what is offered with a plan and out of what the
 * validator lets through, whatever the plan's own equipment list says. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { validatePlan } from '../domain/validate.js';
import { LIBRARY, librarySlice } from '../domain/library.js';

const eqOf = id => (LIBRARY.find(e => e.id === id) || {}).eq;
const NONE = { none: { on: true, _ts: 1 } };
const aDumbbellLift = LIBRARY.find(e => e.eq === 'dumbbell').id;

test('the library slice leaves dumbbell lifts out when the person owns none', () => {
  assert.ok(librarySlice({}, []).some(e => eqOf(e.id) === 'dumbbell'), 'the plain slice has some');
  assert.ok(!librarySlice({ dumbbells: NONE }, []).some(e => eqOf(e.id) === 'dumbbell'));
  assert.ok(!librarySlice({ dumbbells: NONE }, ['dumbbell', 'barbell']).some(e => eqOf(e.id) === 'dumbbell'));
  // Switched back off (a stamped false), they return.
  assert.ok(librarySlice({ dumbbells: { none: { on: false, _ts: 2 } } }, []).some(e => eqOf(e.id) === 'dumbbell'));
  // One they already train still travels: a review has to be able to name it.
  assert.ok(librarySlice({ dumbbells: NONE }, [], { keep: [aDumbbellLift] }).some(e => e.id === aDumbbellLift));
});

test('a plan with a dumbbell lift goes back for repair, even with no equipment stated', () => {
  const plan = { routines: [{ name: 'A', ex: [{ id: aDumbbellLift, sets: 3, reps: 10 }] }] };
  const r = validatePlan(plan, { equipment: [], offered: new Set(), noDumbbells: true });
  assert.equal(r.ok, false);
  assert.match(r.errors.join('\n'), /needs equipment the user does not have/);
  assert.equal(validatePlan(plan, { equipment: [], offered: new Set() }).ok, true);
  // One they were offered (already in their training) stays allowed.
  assert.equal(validatePlan(plan, { equipment: [], offered: new Set([aDumbbellLift]), noDumbbells: true }).ok, true);
});
