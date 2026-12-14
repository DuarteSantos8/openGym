/* The plan generator's input rules and the Settings way of reading a muscle range, shared by the
   app's Find my plan and the MCP server's draft (docs/superpowers/specs/2026-12-08-plan-generator-coach-design.md §6). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { targetOf, targetsOf, buildInput } from '../domain/plan-input.js';
import { TARGET_MUSCLES } from '../domain/plan-pool-data.js';

test('targetOf reads ranges the Settings way', () => {
  assert.deepEqual(targetOf({ muscleTargets: { deltoids: [5, 9] } }, 'side-delts'), [5, 9]);
  assert.deepEqual(targetOf({ muscleTargets: { chest: ['12', '18'] } }, 'chest'), [12, 18]);
  assert.deepEqual(targetOf({ muscleTargets: { chest: [3, 99] } }, 'chest'), [10, 20]);
  assert.equal(targetOf({}, 'nope'), null);
});

test('targetsOf is null without saved targets and complete with them', () => {
  assert.equal(targetsOf({}), null);
  assert.deepEqual(Object.keys(targetsOf({ muscleTargets: {} })), TARGET_MUSCLES);
});

test('buildInput doses and caps as Find my plan does', () => {
  const a = { goal: 'muscle', days: 5, minutes: 45, equipment: 'gym', experience: 'never' };
  const input = buildInput(a, false, { kit: ['barbell'] }, false);
  assert.equal(input.days, 3);
  assert.equal(input.maxDays, 3);
  assert.deepEqual(input.dose, { sets: 3, reps: 10, rest: 90 });
  assert.deepEqual(input.kit, ['barbell']);
  assert.deepEqual(buildInput(a, true, { kit: ['barbell'] }, false).dose, { sets: 2, reps: 12, rest: 90 });
  assert.deepEqual(buildInput({ ...a, equipment: 'bands' }, false, { kit: ['barbell'] }, false).kit, ['band', 'body weight']);
  const strong = { goal: 'strength', days: 3, minutes: 60, equipment: 'gym', experience: 'regular' };
  const s = buildInput(strong, false, { kit: ['barbell'] }, false);
  assert.equal(s.planId, 'full-body');
  assert.deepEqual(s.dose, { sets: 4, reps: 6, rest: 150 });
  assert.equal(buildInput(strong, false, { kit: ['barbell'] }, true), null);
  assert.equal(buildInput({ ...a, goal: 'mobility' }, false, { kit: ['barbell'] }, false), null);
});
