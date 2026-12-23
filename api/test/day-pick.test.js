// A date with several routines (app 1.4.7): S.dayPlan[iso] stays the first one, the string every
// app version reads, and S.dayPlanIds[iso] the whole list, counted only while its first id is
// still dayPlan's. The reminder names the first; the calendar feed lists them all.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayPick, effectiveRoutineId } from '../queue.js';
import { dayRoutines } from '../integrations/calendar.js';
import { KEY_CATEGORY } from '../tokens.js';

const routines = [{ id: 'a', name: 'Push' }, { id: 'b', name: 'Pull' }, { id: 'c', name: 'Core' }];
const D = '2030-01-08';
const S = (over = {}) => ({ routines, week: {}, workouts: [], dayPlan: { [D]: 'a' }, dayPlanIds: { [D]: ['a', 'c'] }, ...over });

test('a combined date: the whole list, the first for the reminder', () => {
  assert.deepEqual(dayPick(S(), D), ['a', 'c']);
  assert.equal(effectiveRoutineId(S(), D, D), 'a');
  assert.deepEqual(dayRoutines(S(), D, '2030-01-01'), ['a', 'c']);
});

test('a deleted first routine hands the reminder to the next one', () => {
  assert.equal(effectiveRoutineId(S({ routines: routines.slice(1) }), D, D), 'c');
});

test('a stale list (an older app changed dayPlan) is ignored', () => {
  const s = S({ dayPlan: { [D]: 'b' } });
  assert.deepEqual(dayPick(s, D), ['b']);
  assert.equal(effectiveRoutineId(s, D, D), 'b');
  assert.deepEqual(dayRoutines(s, D, '2030-01-01'), ['b']);
  assert.deepEqual(dayPick(S({ dayPlan: { [D]: 'rest' } }), D), []);
});

test('an older-app state (no dayPlanIds) reads as before', () => {
  const s = S({ dayPlanIds: undefined });
  assert.deepEqual(dayPick(s, D), ['a']);
  assert.deepEqual(dayRoutines(s, D, '2030-01-01'), ['a']);
});

test('a plans token covers dayPlanIds like dayPlan', () => {
  assert.deepEqual(KEY_CATEGORY.dayPlanIds, KEY_CATEGORY.dayPlan);
});

test('a plans token covers weekFrom like week (frontend lib/week-from.ts)', () => {
  assert.deepEqual(KEY_CATEGORY.weekFrom, KEY_CATEGORY.week);
});
