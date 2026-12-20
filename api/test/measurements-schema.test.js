/* What a scoped token may write as body measurements (measurements-schema.js): the check-ins a
   client changes or adds have to be the shape the app stores (a date, finite readings, a note, the
   custom readings with their units), within size caps and without prototype keys. What was stored
   already and comes back unchanged is not judged again: a profile holding an older client's oddity
   can still take a token's write. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateMeasurements, MEASUREMENTS_MAX } from '../measurements-schema.js';
import { mergeScoped } from '../tokens.js';
import { withMeasurementCheckIn } from '../../frontend/src/lib/measurements.js';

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

// ---- Custom readings against their fields (customMeasurements as the write leaves it) ----------
// The app reads a custom reading in its own unit, else its field's (measurements.js
// customMeasurementUnits, normalizeMeasurementEntry); a field without a unit (from before units) and
// a reading without one are lengths (unitKind).
const DEFS = () => [
  { id: 'muscle', name: 'Muscle mass', enabled: true, unit: 'kg' },
  { id: 'knee', name: 'Knee', enabled: true, unit: 'cm' },
  { id: 'ratio', name: 'Muscle ratio', enabled: true, unit: '%' },
  { id: 'score', name: 'Sleep score', enabled: true, unit: 'none' },
  { id: 'old1', name: 'Biceps', enabled: true },                      // a legacy field: lengths in cm
];
const withDefs = (defs = DEFS()) => ({ customMeasurements: defs });
const okD = (v, prev, defs) => assert.deepEqual(validateMeasurements(v, prev, withDefs(defs)), { ok: true }, JSON.stringify(v).slice(0, 160));
const badD = (v, prev, defs, re) => {
  const r = validateMeasurements(v, prev, withDefs(defs));
  assert.equal(r.ok, false, JSON.stringify(v).slice(0, 160));
  if (re) assert.match(r.reason, re);
};
const day = (other, d = '2026-10-03') => ({ d, t: 1760100000000, waist: 80, other });

test('a custom reading in its field\'s type passes: the same unit, the other unit of the type, or none', () => {
  okD([ENTRY()]);
  okD([day([{ id: 'muscle', name: 'Muscle mass', value: 40.5, unit: 'kg' }])]);
  okD([day([{ id: 'muscle', name: 'Muscle mass', value: 40.5, unit: 'lb' }])]);    // kg and lb: one type
  okD([day([{ id: 'knee', name: 'Knee', value: 38, unit: 'in' }])]);
  okD([day([{ id: 'ratio', name: 'Muscle ratio', value: 41, unit: '%' }])]);
  okD([day([{ id: 'score', name: 'Sleep score', value: 0, unit: 'none' }])]);
  // No unit of its own: the field's decides (normalizeMeasurementEntry), so it always fits.
  okD([day([{ id: 'muscle', name: 'Muscle mass', value: 40.5 }, { id: 'ratio', value: 41 }, { id: 'score', value: 3 }])]);
});

test('a custom reading of another type than its field is refused, naming the field', () => {
  badD([day([{ id: 'muscle', name: 'Muscle mass', value: 40, unit: '%' }])], undefined, undefined, /Muscle mass/);
  badD([day([{ id: 'muscle', name: 'x', value: 40, unit: 'cm' }])], undefined, undefined, /Muscle mass.*weights \(kg or lb\)/);
  badD([day([{ id: 'knee', value: 38, unit: 'kg' }])], undefined, undefined, /Knee.*lengths \(cm or in\)/);
  badD([day([{ id: 'ratio', value: 41, unit: 'none' }])], undefined, undefined, /Muscle ratio.*percentages/);
  badD([day([{ id: 'score', value: 41, unit: '%' }])], undefined, undefined, /Sleep score.*plain numbers/);
  // The second reading of a check-in is the odd one: the reason points at it.
  badD([day([{ id: 'muscle', value: 40, unit: 'kg' }, { id: 'knee', value: 38, unit: 'lb' }])], undefined, undefined, /other\[1\].*Knee/);
});

test('a custom reading has to be in one of your fields; a field added in the same write counts', () => {
  badD([day([{ id: 'ghost', name: 'Ghost', value: 5, unit: 'cm' }])], undefined, undefined, /ghost/i);
  badD([day([{ id: 'ghost', value: 5 }])], undefined, [], /ghost/);
  // No definitions at all (a profile without the key): no field to log in.
  for (const none of [undefined, null, 'x']) {
    const r = validateMeasurements([day([{ id: 'muscle', value: 40, unit: 'kg' }])], undefined, { customMeasurements: none });
    assert.equal(r.ok, false);
    assert.match(r.reason, /muscle/);
  }
  const added = [...DEFS(), { id: 'grip', name: 'Grip strength', enabled: true, unit: 'kg' }];
  okD([day([{ id: 'grip', name: 'Grip strength', value: 52, unit: 'kg' }])], undefined, added);
  badD([day([{ id: 'grip', name: 'Grip strength', value: 52, unit: 'cm' }])], undefined, added, /Grip strength/);
  // An empty row (value null) is not a reading (customMeasurementUnits, measurementEntryHasValues):
  // the app keeps such rows for a field it cannot find, and lets them carry any unit.
  okD([day([{ id: 'ghost', name: 'Ghost', value: null, unit: 'kg' }, { id: 'knee', value: null, unit: '%' }])]);
});

test('a legacy field (no unit) and a legacy reading (no unit) are lengths, as the app reads them', () => {
  okD([day([{ id: 'old1', name: 'Biceps', value: 38 }])]);
  okD([day([{ id: 'old1', value: 38, unit: 'cm' }, { id: 'knee', value: 40 }])]);
  okD([day([{ id: 'old1', value: 38, unit: 'in' }])]);
  for (const unit of ['kg', 'lb', '%', 'none']) badD([day([{ id: 'old1', value: 38, unit }])], undefined, undefined, /Biceps.*lengths/);
  // A field whose stored unit the app does not know is read as one without a unit: a length.
  const odd = [{ id: 'odd', name: 'Odd', enabled: true, unit: 'stone' }];
  okD([day([{ id: 'odd', value: 38 }])], undefined, odd);
  badD([day([{ id: 'odd', value: 38, unit: 'kg' }])], undefined, odd, /Odd/);
});

test('a stored reading of another type that comes back as it was is not judged, in a changed check-in too', () => {
  const odd = { d: '2026-09-01', t: 1, waist: 81, other: [{ id: 'muscle', name: 'Muscle mass', value: 40, unit: '%' }, { id: 'gone', name: 'Gone', value: 3, unit: 'cm' }] };
  const prev = [odd];
  okD([structuredClone(odd)], prev);
  okD([structuredClone(odd), day([{ id: 'knee', value: 39 }])], prev);
  // The check-in changes elsewhere (a new waist, a renamed row, a new reading): its stored readings
  // stay unjudged, the new one is judged.
  const changed = structuredClone(odd); changed.waist = 80; changed.other[0].name = 'Lean mass';
  okD([changed], prev);
  okD([{ ...structuredClone(odd), other: [...structuredClone(odd.other), { id: 'knee', value: 39, unit: 'cm' }] }], prev);
  badD([{ ...structuredClone(odd), other: [...structuredClone(odd.other), { id: 'knee', value: 39, unit: 'kg' }] }], prev, undefined, /Knee/);
  // The odd reading itself changed (a new value, a new unit), or moved to another day: judged.
  const revalued = structuredClone(odd); revalued.other[0].value = 41;
  badD([revalued], prev, undefined, /Muscle mass/);
  const reunit = structuredClone(odd); reunit.other[1].unit = 'in';
  badD([reunit], prev, undefined, /gone/);
  badD([{ ...structuredClone(odd), d: '2026-09-02' }], prev, undefined, /Muscle mass/);
});

test('log_measurement\'s check-ins (withMeasurementCheckIn) pass, on a new day and on a stored one', () => {
  const S = { customMeasurements: DEFS(), measurements: [
    { d: '2026-09-01', t: 1, waist: 81, other: [{ id: 'muscle', name: 'Muscle mass', value: 40, unit: 'kg' }, { id: 'gone', name: 'Gone', value: 3, unit: 'cm' }] },
  ] };
  for (const [date, values] of [
    ['2026-10-05', { waist: 80, 'other:muscle': 41.2, 'other:old1': 38, 'other:ratio': 40 }],
    ['2026-09-01', { 'other:knee': 39, 'other:score': 7 }],
    ['2026-09-01', { 'other:muscle': 40.5 }],
  ]) {
    const r = withMeasurementCheckIn(S, { date, values, now: 1765000000000 });
    assert.equal(r.problem, undefined);
    okD(r.measurements, S.measurements);
  }
});

test('log_measurement on a day with an orphan the app rounds as it rewrites the day: still not judged', () => {
  // normalizeMeasurementEntry rounds to 0.1 (kg and lb to 0.001) and reads a number kept as text.
  const other = [{ id: 'gone', name: 'Gone', value: 3.14, unit: 'cm' }, { id: 'gone2', name: 'Gone 2', value: '38' }, { id: 'gone3', name: 'Gone 3', value: 40.12345, unit: 'kg' }];
  const S = { customMeasurements: DEFS(), measurements: [{ d: '2026-09-01', t: 1, waist: 81, other }] };
  const r = withMeasurementCheckIn(S, { date: '2026-09-01', values: { 'other:muscle': 40.5 }, now: 1765000000000 });
  assert.deepEqual(r.entry.other.slice(0, 3).map(o => o.value), [3.1, 38, 40.123]);
  okD(r.measurements, S.measurements);
  // Another value is a change.
  const moved = structuredClone(r.measurements); moved[0].other[0].value = 3.3;
  badD(moved, S.measurements, undefined, /gone/);
});

test('without the definitions (no third argument) only the shape is judged, as before', () => {
  assert.deepEqual(validateMeasurements([day([{ id: 'ghost', value: 5, unit: 'kg' }])]), { ok: true });
});

test('mergeScoped: the order of the keys in a write does not matter across measurements and fields', () => {
  const S = { customMeasurements: DEFS(), measurements: [day([{ id: 'muscle', value: 40, unit: 'kg' }], '2026-09-01')] };
  const scopes = { measurements: 'apply' };
  const both = (fields, measurements) => {
    for (const sent of [{ customMeasurements: fields, measurements }, { measurements, customMeasurements: fields }]) {
      const { keys } = mergeScoped(S, sent, scopes);
      assert.deepEqual(keys.sort(), ['customMeasurements', 'measurements']);
    }
  };
  // A field and its first reading in one write.
  both([...DEFS(), { id: 'grip', name: 'Grip strength', enabled: true, unit: 'kg' }],
    [...S.measurements, day([{ id: 'grip', name: 'Grip strength', value: 52, unit: 'kg' }])]);
  // A field's unit changed within its type and a reading in the new unit.
  both(DEFS().map(f => (f.id === 'muscle' ? { ...f, unit: 'lb' } : f)),
    [...S.measurements, day([{ id: 'muscle', value: 41, unit: 'lb' }])]);
  // An empty field moved to another type with its first reading in that type.
  both(DEFS().map(f => (f.id === 'knee' ? { ...f, unit: '%' } : f)),
    [...S.measurements, day([{ id: 'knee', value: 12, unit: '%' }])]);
  // Refused either way: a reading in a field the same write deletes, a reading of the old type, and
  // (the fields sent back unchanged, so only the check-ins judge it) a reading of another type.
  for (const sent of [
    { customMeasurements: DEFS(), measurements: [...S.measurements, day([{ id: 'muscle', value: 41, unit: '%' }])] },
    { customMeasurements: DEFS().filter(f => f.id !== 'knee'), measurements: [...S.measurements, day([{ id: 'knee', value: 39, unit: 'cm' }])] },
    { customMeasurements: DEFS().map(f => (f.id === 'knee' ? { ...f, unit: '%' } : f)), measurements: [...S.measurements, day([{ id: 'knee', value: 39, unit: 'cm' }])] },
  ]) {
    const rev = Object.fromEntries(Object.entries(sent).reverse());
    for (const s of [sent, rev]) assert.throws(() => mergeScoped(S, s, scopes), e => e.code === 'bad-data');
  }
});
