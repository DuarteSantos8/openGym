/* The Wrapped annual rule exists twice: frontend/src/lib/wrapped.js isWrappedWorkout (what the
   app counts in a year) and api/wrapped.js isWrappedWorkout (what the December web push counts).
   The API cannot import the frontend, so this pins the two copies against each other on the
   catalogue, custom exercises, malformed entries, incomplete work, warm-ups, modes and sides.
   Run under plain node:test like the other api parity tests. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isWrappedWorkout, wrappedSummary } from '../wrapped.js';
import { isWrappedWorkout as appIsWrappedWorkout, wrappedYears } from '../../frontend/src/lib/wrapped.js';
import { registerCustom } from '../../frontend/src/lib/exercises.ts';

const CUSTOM = [
  { id: 'custom-strength', cat: 'strength', custom: true },
  { id: 'custom-cardio', cat: 'cardio', custom: true },
  { id: 'custom-plyo', cat: 'plyometrics', custom: true },
  { id: 'custom-yoga', cat: 'yoga', custom: true },
  { id: 'custom-stretch', cat: 'stretching', custom: true },
  { id: 'custom-mobility', cat: 'mobility', custom: true },
  { id: 'custom-mystery', custom: true },
  // A custom exercise whose stored id is an array: the app keys it and the entry id by String(id).
  { id: ['custom-array-cardio'], cat: 'cardio', custom: true },
  // Custom exercises shadow catalogue ids on the frontend and in the server mirror.
  { id: '0025', cat: 'cardio', custom: true },
  { id: '3666', cat: 'strength', custom: true },
];
registerCustom(CUSTOM);

// 2196 is a variant of 0685 (catalogue cardio). The frontend resolves the alias and treats it as cardio.
// The API must also resolve EXALIAS to get the same result.
const done = (over = {}) => ({ w: 60, r: 5, done: true, ...over });
const entry = (id, sets = [done()], target = { mode: 'reps' }) => ({ id, target, sets });
const workout = (...entries) => ({ d: '2026-03-04', start: 1, end: 2, entries });
const workoutOn = (over, ...entries) => ({ ...workout(...entries), ...over });

const CASES = [
  ['built-in strength with a completed rep set', workout(entry('0043')), true],
  ['built-in strength with time work', workout(entry('0043', [{ sec: 30, done: true }], { mode: 'time' })), true],
  ['built-in strength logged as cardio', workout(entry('0043', [{ min: 10, done: true }], { mode: 'cardio' })), false],
  ['catalogue cardio even when logged as reps', workout(entry('3531')), false],
  ['catalogue plyometrics', workout(entry('3220')), false],
  ['catalogue yoga', workout(entry('5915')), false],
  ['catalogue stretching', workout(entry('10565')), false],
  ['catalogue mobility', workout(entry('4394')), false],
  ['catalogue isometric counts as strength', workout(entry('3297')), true],
  ['custom strength', workout(entry('custom-strength')), true],
  ['custom cardio', workout(entry('custom-cardio')), false],
  ['custom cardio with its entry id in an array', workout(entry(['custom-cardio'])), false],
  ['custom plyometrics', workout(entry('custom-plyo')), false],
  ['custom yoga', workout(entry('custom-yoga')), false],
  ['custom yoga with its entry id in an array', workout(entry(['custom-yoga'])), false],
  ['custom exercise stored with a cardio id in an array', workout(entry('custom-array-cardio')), false],
  ['custom stretching', workout(entry('custom-stretch')), false],
  ['custom mobility', workout(entry('custom-mobility')), false],
  ['custom without a category defaults by its mode', workout(entry('custom-mystery')), true],
  ['custom without a category logged as cardio', workout(entry('custom-mystery', [{ done: true }], { mode: 'cardio' })), false],
  ['custom without a category infers cardio from minutes', workout(entry('custom-mystery', [{ min: 10, done: true }], {})), false],
  ['custom cardio shadowing a built-in strength id', workout(entry('0025')), false],
  ['CARDIO_TYPES wins over a custom strength shadow', workout(entry('3666')), false],
  ['catalogue cardio entry id in an array still names the cardio type', workout(entry(['3666'])), false],
  ['unknown exercise with reps counts as strength', workout(entry('ghost-123')), true],
  ['unknown exercise with cardio mode does not', workout(entry('ghost-123', [{ done: true }], { mode: 'cardio' })), false],
  ['ambiguous custom modes are not classified as cardio', workout(entry('custom-mystery', [done(), { sec: 20, done: true }], {})), true],
  ['custom without a category with only the cardio row done', workout(entry('custom-mystery', [{ min: 10, done: true }, done({ w: 40, r: 8, done: false })], {})), false],
  ['custom without a category with amrap mode in an array counts as strength', workout(entry('custom-mystery', [{ min: 10, mode: ['amrap'], done: true }], {})), true],
  ['custom without a category with the rep row done and cardio left open', workout(entry('custom-mystery', [{ min: 10, done: false }, done()], {})), true],
  ['custom without a category counts a truthy tick on its cardio row', workout(entry('custom-mystery', [{ min: 10, done: true }, { r: 8, done: 1 }], {})), true],
  ['incomplete strength work only', workout(entry('0043', [done({ done: false })])), false],
  ['a completed warm-up strength set', workout(entry('0043', [done({ w: 40, r: 8, phase: 'warmup' })])), false],
  ['a completed warm-up with the work set left open', workout(entry('0043', [done({ phase: 'warmup' }), done({ done: false })])), false],
  ['a completed warm-up beside a completed work set', workout(entry('0043', [done({ phase: 'warmup' }), done()])), true],
  ['a strength warm-up with the work set on a cardio entry', workout(entry('0043', [done({ w: 40, r: 8, phase: 'warmup' })]), entry('3531')), false],
  ['a strength warm-up with a custom cardio work set', workout(entry('custom-strength', [done({ phase: 'warmup' })]), entry('custom-cardio')), false],
  ['a completed side set on a strength exercise', workout(entry('0043', [{ sides: { L: { done: true }, R: { done: false } } }])), true],
  ['a side set counts a truthy limb tick', workout(entry('0043', [{ sides: { L: { done: 1 }, R: { done: false } } }])), true],
  ['a row tick with both sides open', workout(entry('0043', [{ done: true, sides: { L: { done: false }, R: { done: false } } }])), false],
  ['null entries do not hide valid strength work', workout(null, 'nope', { id: '0043', sets: null }, entry('0043')), true],
  ['null and malformed entries alone', workout(null, { id: '0043', sets: null }, { id: 'custom-strength' }), false],
  ['mixed cardio and strength is strength work', workout(entry('3531'), entry('0043')), true],
  ['cardio only across entries', workout(entry('3531'), entry('custom-cardio')), false],
  // Variant of catalogue: 2196 is variantOf 0685 (cardio). Frontend resolves alias; API must too.
  ['catalogue variant 2196 (variantOf 0685 cardio) is cardio', workout(entry('2196')), false],
  ['catalogue variant 2196 logged as reps is still cardio via alias', workout(entry('2196', [done()], { mode: 'reps' })), false],
  // A row with no shape carries no evidence. Read as the default reps it would make a custom
  // cardio entry look mixed, and a mixed entry counts as strength.
  ['a stray row does not make a custom cardio entry mixed', workout(entry('custom-mystery', [{ min: 10, done: true }, null], {})), false],
  ['a stray row beside real reps is still mixed', workout(entry('custom-mystery', [{ min: 10, done: true }, done()], {})), true],
  // Date fields belong on the workout, not its entry. workoutDay validates d and falls back to
  // start; YEAR_CASES below asserts the year that produces.
  ['workout with malformed d still classifies as strength', workoutOn({ d: 'not-a-date', start: Date.parse('2026-02-15T10:00:00Z') }, entry('0043')), true],
  ['workout with missing d still classifies as strength', workoutOn({ d: undefined, start: Date.parse('2026-02-15T10:00:00Z') }, entry('0043')), true],
  ['workout with an invalid-calendar d still classifies as strength', workoutOn({ d: '2099-02-30', start: Date.parse('2026-02-15T10:00:00Z') }, entry('0043')), true],
];

test('the API and the app agree on what counts as a Wrapped workout', () => {
  for (const [label, w, expected] of CASES) {
    assert.equal(isWrappedWorkout(w, CUSTOM), expected, 'api: ' + label);
    assert.equal(appIsWrappedWorkout(w), expected, 'frontend: ' + label);
  }
});

/* The year a workout belongs to is read the same way on both sides, including when the record has
   no usable `d`: then the zone it was finished in (`tz`) decides, and only without a zone does the
   clock of whoever reads it. The server reading a phone's record must not move it to another year. */
const state = workouts => ({ unit: 'kg', weekStart: 1, workouts });
const lift = (over = {}) => ({ id: 'w', d: '2026-03-04', start: Date.parse('2026-03-04T10:00:00Z'), end: Date.parse('2026-03-04T11:00:00Z'), entries: [entry('0043')], ...over });

const YEAR_CASES = [
  ['the day it was logged', lift(), 2026],
  ['a day that is not a real date, read from the start', lift({ d: '2026-02-30' }), 2026],
  ['an invalid day in another year falls back to the start, not to d', lift({ d: '2025-02-30', start: Date.parse('2027-01-01T02:00:00Z'), tz: 'UTC' }), 2027],
  ['a missing day read in the zone it was finished in', lift({ d: undefined, start: Date.parse('2027-01-01T02:00:00Z'), tz: 'UTC' }), 2027],
  ['a missing day read in Fortaleza, where it is still December', lift({ d: undefined, start: Date.parse('2027-01-01T02:00:00Z'), tz: 'America/Fortaleza' }), 2026],
  ['a missing day and no zone, read by the clock of whoever reads it', lift({ d: undefined, start: Date.parse('2026-06-15T12:00:00Z') }), 2026],
  ['a day in an array wins over a start in another year', lift({ d: ['2026-03-04'], start: Date.parse('2027-01-15T10:00:00Z') }), 2026],
  ['a zone the runtime does not know is not evidence', lift({ d: undefined, start: Date.parse('2026-06-15T12:00:00Z'), tz: 'Mars/Olympus' }), 2026],
];

test('the API and the app put a workout in the same year', () => {
  for (const [label, w, year] of YEAR_CASES) {
    const st = state([w]);
    assert.deepEqual(wrappedSummary(st).years, [year], 'api: ' + label);
    assert.deepEqual(wrappedYears(st), [year], 'frontend: ' + label);
  }
});