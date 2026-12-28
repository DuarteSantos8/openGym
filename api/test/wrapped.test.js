// "Your year in openGym" on the server (wrapped.js): when the December push is due, who is owed
// it, and what it says. The rules only; server-wrapped-push.test.js runs them in a real server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { wrappedPushYear, wrappedSummary, safeWrappedSummary, wrappedPushOwed, wrappedPush, WRAPPED_HOUR } from '../wrapped.js';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const lift = { id: '0025', sets: [{ w: 60, r: 5, done: true }] };
const walk = { id: '3666', sets: [{ min: 20, done: true }] };

test('due on Dec 1 from 18:00 to the end of the day, server time, and never else', () => {
  assert.equal(WRAPPED_HOUR, 18);
  assert.equal(wrappedPushYear(new Date(2026, 11, 1, 17, 59)), null);
  assert.equal(wrappedPushYear(new Date(2026, 11, 1, 18, 0)), 2026);
  assert.equal(wrappedPushYear(new Date(2026, 11, 1, 23, 59)), 2026);
  assert.equal(wrappedPushYear(new Date(2026, 11, 2, 18, 0)), null);
  assert.equal(wrappedPushYear(new Date(2026, 10, 30, 20, 0)), null);
  assert.equal(wrappedPushYear(new Date(NaN)), null);
  assert.equal(wrappedPushYear('2026-12-01'), null);
});

test('the summary is a few small facts whatever the state holds', () => {
  const workouts = Array.from({ length: 5000 }, (_, i) => ({ d: `${2000 + (i % 30)}-06-01`, entries: [lift] }));
  const sum = wrappedSummary({ workouts: [...workouts, { d: 'x'.repeat(1e5) }, null, { d: 7 }], wrapped: { phone: 2026, opened: Array(1e4).fill(1) }, wrappedPhones: { 'device-a': 2026, 'device-b': 2025, 'device-c': '2026', 'device-d': null }, lang: 'x'.repeat(500) });
  assert.deepEqual(sum, { notify: true, phone: null, phones: [2026, 2025], lang: 'en', years: [2029, 2028, 2027] });
  assert.ok(JSON.stringify(sum).length < 120);
  assert.deepEqual(wrappedSummary(null), { notify: true, phone: null, phones: [], lang: 'en', years: [] });
  // A state with more claimed years than the summary keeps: the newest ones stay.
  const many = {};
  for (let i = 1990; i <= 2035; i++) many['device-' + i] = i;
  assert.deepEqual(wrappedSummary({ wrappedPhones: many }).phones, [2035, 2034, 2033, 2032, 2031, 2030, 2029, 2028, 2027, 2026, 2025, 2024, 2023, 2022, 2021, 2020]);
  // Settings → Modules: Motivation off is the push off too; on or unset keeps it.
  assert.equal(wrappedSummary({ modules: { motivation: false } }).notify, false);
  assert.equal(wrappedSummary({ modules: { motivation: true } }).notify, true);
  assert.equal(wrappedSummary({ wrappedNotify: false }).notify, false);
  assert.equal(wrappedSummary({ wrapped: { phone: '2026' } }).phone, null);
  assert.equal(wrappedSummary({ lang: 'pt-BR' }).lang, 'pt-BR');
});

test('a claims map owns the phone marker, so a stale scalar cannot suppress the push', () => {
  const eligible = { d: '2026-03-04', entries: [lift] };
  // An empty map means no phone holds an alarm, even when wrapped.phone still names the year.
  const empty = wrappedSummary({ workouts: [eligible], wrapped: { phone: 2026 }, wrappedPhones: {} });
  assert.deepEqual(empty, { notify: true, phone: null, phones: [], lang: 'en', years: [2026] });
  assert.equal(wrappedPushOwed({ id: 'u' }, empty, 2026), true, 'no claim means the web push is still owed');
  // A non-empty map keeps its own year: the stale scalar neither adds nor hides a claim.
  const claimed = wrappedSummary({ workouts: [eligible], wrapped: { phone: 2025 }, wrappedPhones: { 'device-a': 2026 } });
  assert.deepEqual(claimed, { notify: true, phone: null, phones: [2026], lang: 'en', years: [2026] });
  assert.equal(wrappedPushOwed({ id: 'u' }, claimed, 2026), false, 'a per-phone claim still holds the year');
  // Without a claims map the scalar keeps its old meaning.
  const scalar = wrappedSummary({ workouts: [eligible], wrapped: { phone: 2026 } });
  assert.deepEqual(scalar, { notify: true, phone: 2026, phones: [], lang: 'en', years: [2026] });
  assert.equal(wrappedPushOwed({ id: 'u' }, scalar, 2026), false, 'the legacy scalar still suppresses');
});

test('a classifier exception in the Wrapped summary leaves the safe fallback, never a throw', () => {
  const bad = {};
  Object.defineProperty(bad, 'wrappedPhones', { enumerable: true, get() { throw new Error('boom'); } });
  assert.deepEqual(safeWrappedSummary(bad), { notify: false, phone: null, phones: [], lang: 'en', years: [] });
  const good = { workouts: [{ d: '2026-03-04', entries: [lift] }], wrapped: { phone: 2026 } };
  assert.deepEqual(safeWrappedSummary(good), wrappedSummary(good));
});

test('a malformed d, entry id, mode or custom exercise id does not throw away the valid years', () => {
  const poison = () => ({ toString: null, valueOf: null });
  const valid = [
    { d: '2025-03-04', entries: [lift] },
    { d: '2024-03-04', entries: [lift] },
  ];
  const cases = [
    ['a malformed d falls back to start', { d: poison(), start: new Date(2026, 2, 4, 10).getTime(), entries: [lift] }],
    ['a malformed entry id', { d: '2026-03-04', entries: [{ id: poison(), sets: [{ w: 60, r: 5, done: true }] }] }],
    ['a malformed mode', { d: '2026-03-04', entries: [{ id: '0025', mode: poison(), sets: [{ w: 60, r: 5, done: true }] }] }],
  ];
  for (const [label, bad] of cases) {
    const state = { workouts: [bad, ...valid] };
    assert.equal(wrappedSummary(state).notify, true, label);
    assert.deepEqual(wrappedSummary(state).years, [2026, 2025, 2024], label);
    assert.deepEqual(safeWrappedSummary(state), wrappedSummary(state), label);
  }
  // A broken custom exercise is skipped; the valid one beside it still shadows the catalogue.
  const custom = {
    customEx: [{ id: poison(), cat: 'cardio' }, { id: 'custom-cardio', cat: 'cardio' }],
    workouts: [{ d: '2026-03-04', entries: [{ id: 'custom-cardio', target: { mode: 'reps' }, sets: [{ done: true }] }] }],
  };
  assert.deepEqual(wrappedSummary(custom).years, [], 'the valid custom cardio entry still classifies as cardio');
  assert.deepEqual(safeWrappedSummary(custom), wrappedSummary(custom));
});

test('array values the app stringifies are read as text, and poison objects still do not throw', () => {
  const poison = () => ({ toString: null, valueOf: null });
  const summary = (workouts, customEx) => wrappedSummary({ workouts, customEx }).years;
  // An id in an array names the same exercise to the API as it does to the app.
  assert.deepEqual(summary([{ d: '2026-03-04', entries: [{ id: ['3666'], sets: [{ min: 20, done: true }] }] }]), []);
  assert.deepEqual(summary(
    [{ d: '2026-03-04', entries: [{ id: ['custom-yoga'], sets: [{ done: true }] }] }],
    [{ id: 'custom-yoga', cat: 'yoga' }],
  ), []);
  // A custom exercise whose stored id is an array shadows the catalogue under that same name.
  assert.deepEqual(summary(
    [{ d: '2026-03-04', entries: [{ id: 'custom-array-cardio', target: { mode: 'reps' }, sets: [{ done: true }] }] }],
    [{ id: ['custom-array-cardio'], cat: 'cardio' }],
  ), []);
  // A mode in an array reads as amrap, which is reps, so a custom entry without a category counts.
  assert.deepEqual(summary(
    [{ d: '2026-03-04', entries: [{ id: 'custom-mystery', target: {}, sets: [{ min: 10, mode: ['amrap'], done: true }] }] }],
    [{ id: 'custom-mystery' }],
  ), [2026]);
  // A day in an array is read instead of a start in another year.
  assert.deepEqual(summary([{ d: ['2025-03-04'], start: new Date(2026, 5, 1, 10).getTime(), entries: [lift] }]), [2025]);
  // A value that cannot be converted still reads as empty rather than throwing.
  assert.deepEqual(summary([{ d: poison(), start: new Date(2026, 2, 4, 10).getTime(), entries: [lift] }]), [2026]);
  assert.deepEqual(summary([{ d: '2026-03-04', entries: [{ id: poison(), sets: [{ w: 60, r: 5, done: true }] }] }]), [2026]);
});

test('one workout that throws while being read is skipped, not the whole summary', () => {
  const boom = { d: '2026-03-04' };
  Object.defineProperty(boom, 'entries', { enumerable: true, get() { throw new Error('boom'); } });
  const state = { workouts: [boom, { d: '2025-03-04', entries: [lift] }] };
  const sum = wrappedSummary(state);
  assert.deepEqual(sum, { notify: true, phone: null, phones: [], lang: 'en', years: [2025] });
  assert.deepEqual(safeWrappedSummary(state), sum);
});

test('a year is in the summary only with a completed strength workout, never from bare dates', () => {
  const summary = workouts => wrappedSummary({ workouts }).years;
  assert.deepEqual(summary([{ d: '2026-03-04' }]), []);
  assert.deepEqual(summary([{ d: '2026-03-04', entries: [walk] }]), []);
  assert.deepEqual(summary([{ d: '2026-03-04', entries: [lift] }]), [2026]);
  assert.deepEqual(summary([{ d: '2026-03-04', entries: [walk, lift] }]), [2026]);
  assert.deepEqual(summary([{
    d: '2026-03-04', entries: [null, 'nope', { id: '0025', sets: [{ w: 60, r: 5, done: false }] }],
  }]), []);
  assert.deepEqual(summary([
    { d: '2026-03-04', entries: [null, lift] },
    { d: '2026-03-05', entries: [{ id: 'custom-cardio', target: { mode: 'reps' }, sets: [{ done: true }] }] },
    { d: '2026-03-06', entries: [{ id: 'custom-mystery', target: { mode: 'cardio' }, sets: [{ done: true }] }] },
  ]), [2026]);
  assert.deepEqual(wrappedSummary({
    workouts: [{ d: '2026-03-04', entries: [{ id: 'custom-cardio', target: { mode: 'reps' }, sets: [{ done: true }] }] }],
    customEx: [{ id: 'custom-cardio', cat: 'cardio' }],
  }).years, []);
});

test('the year of a workout is its local day, from d, or from start when d is missing or malformed', () => {
  const summary = workouts => wrappedSummary({ workouts }).years;
  // A number start (what the app logs) and a numeric string both read as a timestamp.
  assert.deepEqual(summary([{ start: new Date(2025, 5, 1, 10, 0).getTime(), entries: [lift] }]), [2025]);
  assert.deepEqual(summary([{ start: String(new Date(2024, 5, 1, 10, 0).getTime()), entries: [lift] }]), [2024]);
  // A malformed d falls back to start; so does an impossible date that survives the shape check.
  assert.deepEqual(summary([{ d: 'not-a-date', start: new Date(2023, 5, 1, 10, 0).getTime(), entries: [lift] }]), [2023]);
  assert.deepEqual(summary([{ d: '2023-02-30', start: new Date(2022, 5, 1, 10, 0).getTime(), entries: [lift] }]), [2022]);
  // A workout with neither cannot be dated, so no year is claimed for it.
  assert.deepEqual(summary([{ entries: [lift] }, { d: 'x', entries: [lift] }]), []);
  // A valid d wins over a start in another year (a Dec 31 session logged at 23:30 keeps its day).
  assert.deepEqual(summary([{ d: '2026-12-31', start: new Date(2027, 0, 1, 2, 0).getTime(), entries: [lift] }]), [2026]);
});

test('owed once per user and year, with a workout that year, not switched off, not planned on a phone', () => {
  const sum = over => ({ notify: true, phone: null, phones: [], lang: 'en', years: [2026, 2025], ...over });
  const user = over => ({ id: 'u', ...over });
  assert.equal(wrappedPushOwed(user(), sum(), 2026), true);
  assert.equal(wrappedPushOwed(user({ wrappedPush: 2026 }), sum(), 2026), false, 'already sent this year');
  assert.equal(wrappedPushOwed(user({ wrappedPush: 2025 }), sum(), 2026), true, 'last year does not count');
  assert.equal(wrappedPushOwed(user(), sum({ notify: false }), 2026), false, 'switched off');
  assert.equal(wrappedPushOwed(user(), sum({ phone: 2026 }), 2026), false, 'a phone sends its own');
  assert.equal(wrappedPushOwed(user(), sum({ phone: 2025 }), 2026), true);
  assert.equal(wrappedPushOwed(user(), sum({ phones: [2026] }), 2026), false, 'a phone claim still holds the year');
  assert.equal(wrappedPushOwed(user(), sum({ phone: 2025, phones: [2026, 2025] }), 2026), false, 'even when the rollup is stale');
  assert.equal(wrappedPushOwed(user(), sum({ phones: [2025] }), 2026), true, 'another year claim does not suppress');
  assert.equal(wrappedPushOwed(user(), sum({ years: [2025] }), 2026), false, 'nothing logged this year');
  assert.equal(wrappedPushOwed(user({ disabled: true }), sum(), 2026), false);
  assert.equal(wrappedPushOwed(user(), null, 2026), false);
  assert.equal(wrappedPushOwed(user(), sum(), null), false);
});

test('the push is fixed words and the year: nothing from the profile rides along', () => {
  assert.deepEqual(wrappedPush('en', 2026), { title: 'Your 2026 in openGym is ready 🎉', body: 'Workouts, records and one very honest personality test. Tap to see your year.', tag: 'wrapped' });
  const de = wrappedPush('de', 2026);
  assert.match(de.title, /2026/);
  assert.notEqual(de.title, wrappedPush('en', 2026).title);
  assert.ok(!wrappedPush('de-CH', 2026).title.includes('ß'));
  assert.equal(wrappedPush('xx-nope', 2026).title, wrappedPush('en', 2026).title);
  assert.ok(JSON.stringify(wrappedPush('ar', 2026)).length < 600);
});

test('api/wrapped-copy.js matches the frontend strings (node scripts/build-wrapped-copy.mjs)', async t => {
  if (!fs.existsSync(path.join(API, '..', 'frontend', 'src', 'lib', 'wrapped-copy.js'))) return t.skip('no frontend next to the api');
  const { buildWrappedCopy } = await import('../scripts/build-wrapped-copy.mjs');
  assert.equal(fs.readFileSync(path.join(API, 'wrapped-copy.js'), 'utf8'), await buildWrappedCopy(),
    'api/wrapped-copy.js is out of date: run node scripts/build-wrapped-copy.mjs in api/');
});
