/* What a scoped token may write as body measurements (measurements-schema.js): the check-ins a
   client changes or adds have to be the shape the app stores (a date, finite readings, a note, the
   custom readings with their units), within size caps and without prototype keys. What was stored
   already and comes back unchanged is not judged again: a profile holding an older client's oddity
   can still take a token's write. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateMeasurements, MEASUREMENTS_MAX } from '../measurements-schema.js';

const ok = (v, prev) => assert.deepEqual(validateMeasurements(v, prev), { ok: true });
const bad = (v, prev, re) => {
  const r = validateMeasurements(v, prev);
  assert.equal(r.ok, false, JSON.stringify(v).slice(0, 120));
  if (re) assert.match(r.reason, re);
};
const ENTRY = () => ({
  d: '2026-10-01', t: 1760000000000, neck: null, waist: 82.5, bodyFat: 18.3, bpSys: 120, bpDia: 80, pulse: 60,
  note: 'after the holidays', other: [{ id: 'muscle', name: 'Muscle mass', value: 40.123, unit: 'kg' }, { id: 'knee', name: 'Knee', value: null }],
});

test('the entries the app stores pass, an empty list too', () => {
  ok([]);
  ok([ENTRY()]);
  ok([ENTRY(), { ...ENTRY(), d: '2026-10-02', other: [], note: undefined }]);
  ok([{ d: '2026-10-01' }]);
  ok([{ ...ENTRY(), other: [{ id: 'p', name: 'Score', value: 0, unit: 'none' }, { id: 'q', name: 'Ratio', value: 100, unit: '%' }] }]);
});

test('the list itself: an array, one check-in per day, capped', () => {
  for (const v of [null, {}, 'x', 5, { 0: ENTRY() }]) bad(v, undefined, /list/);
  bad([ENTRY(), ENTRY()], undefined, /2026-10-01/);
  const many = Array.from({ length: MEASUREMENTS_MAX + 1 }, (_, i) => ({ d: new Date(Date.UTC(1900, 0, 1 + i)).toISOString().slice(0, 10) }));
  bad(many, undefined, /at most/);
});

test('each changed entry: a real date, finite readings in range, a short note, nothing else', () => {
  for (const d of [undefined, '', '2026-13-01', '2026-02-30', '26-10-01', 20261001, '2026-10-01T00:00']) bad([{ ...ENTRY(), d }], undefined, /date/);
  for (const v of ['82', NaN, -1, 1e7, true, {}, [1]]) bad([{ ...ENTRY(), waist: v }], undefined, /waist/);
  bad([{ ...ENTRY(), bodyFat: 101 }], undefined, /bodyFat/);
  bad([{ ...ENTRY(), t: 'soon' }], undefined, /\bt\b/);
  bad([{ ...ENTRY(), note: 'x'.repeat(501) }], undefined, /note/);
  bad([{ ...ENTRY(), note: 5 }], undefined, /note/);
  bad([ENTRY(), 'x'], undefined, /\[1\]/);
  bad([[ENTRY()]], undefined, /\[0\]/);
  bad([{ ...ENTRY(), 'bad key': 1 }], undefined, /key/);
  bad([Object.fromEntries([...Object.entries(ENTRY()), ...Array.from({ length: 70 }, (_, i) => ['k' + i, null])])], undefined, /fields/);
});

test('prototype keys are refused wherever they hide', () => {
  for (const k of ['__proto__', 'constructor', 'prototype']) {
    bad([JSON.parse(`{"d":"2026-10-01","${k}":{"polluted":1}}`)], undefined, /key/);
    bad([JSON.parse(`{"d":"2026-10-01","other":[{"id":"a","value":1,"${k}":{"x":1}}]}`)], undefined, /key/);
  }
  assert.equal({}.polluted, undefined);
});

test('custom readings: an id, a name, a finite value, a known unit, each id once', () => {
  const w = other => [{ ...ENTRY(), other }];
  bad(w('x'), undefined, /other/);
  bad(w([5]), undefined, /other\[0\]/);
  bad(w([{ name: 'No id', value: 1 }]), undefined, /id/);
  bad(w([{ id: '', value: 1 }]), undefined, /id/);
  bad(w([{ id: 'x'.repeat(81), value: 1 }]), undefined, /id/);
  bad(w([{ id: 'a', value: 'many' }]), undefined, /value/);
  bad(w([{ id: 'a', value: Infinity }]), undefined, /value/);
  bad(w([{ id: 'a', value: 1, unit: 'stone' }]), undefined, /unit/);
  bad(w([{ id: 'a', value: 120, unit: '%' }]), undefined, /value/);
  bad(w([{ id: 'a', value: 1, name: 7 }]), undefined, /name/);
  bad(w([{ id: 'a', value: 1, colour: 'red' }]), undefined, /colour/);
  bad(w([{ id: 'a', value: 1 }, { id: 'a', value: 2 }]), undefined, /twice/);
  bad(w(Array.from({ length: 201 }, (_, i) => ({ id: 'c' + i, value: 1 }))), undefined, /at most/);
});

test('what was stored and comes back unchanged is not judged again; a change to it is', () => {
  const legacy = { d: '2026-09-01', waist: '82', other: [{ id: 7, value: 'x' }], legacy_flag: true };
  const prev = [legacy, ENTRY()];
  ok([structuredClone(legacy), ENTRY(), { d: '2026-10-02', waist: 81 }], prev);
  bad([{ ...legacy, hips: 90 }, ENTRY()], prev, /\[0\]/);
  // Two stored rows for a day (an old import) may stay; a third, or a new pair, may not.
  const dup = [{ d: '2026-09-01', waist: 80 }, { d: '2026-09-01', hips: 90 }];
  ok(structuredClone(dup), dup);
  bad([...structuredClone(dup), { d: '2026-09-01', neck: 38 }], dup, /2026-09-01/);
  // A list already over the cap may come back as long as it was, not longer.
  const long = Array.from({ length: MEASUREMENTS_MAX + 1 }, (_, i) => ({ d: new Date(Date.UTC(1900, 0, 1 + i)).toISOString().slice(0, 10) }));
  ok(structuredClone(long), long);
  bad([...structuredClone(long), { d: '2100-01-01' }], long, /at most/);
});
