/* The other keys a token with measurements:apply may write (measurements-schema.js): your own
   fields (`customMeasurements`), which built-in fields the logging form shows
   (`measurementEnabled`), the health readings (`vitals`) and the body facts the measurements
   screen reads (`heightCm`, `birthYear`, `sex`, `activityLevel`). Each in the shape the app stores
   (frontend/src/lib/measurements.js, health-records.js, body-derived.js, strength-level.js,
   views/Measurements.jsx, views/Tools.jsx, components/StrengthLevel.jsx), with the app's own rules
   across keys: a field that has readings changes its unit only within its type, and is deleted
   only together with its readings. What was stored already and comes back unchanged is not judged
   again. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  validateCustomMeasurements, validateMeasurementEnabled, validateVitals,
  validateHeightCm, validateBirthYear, validateSex, validateActivityLevel,
  CUSTOM_MEASUREMENTS_MAX, VITALS_MAX, BUILTIN_MEASUREMENT_KEYS, BUILTIN_MEASUREMENT_LABELS, CUSTOM_UNITS, ACTIVITY_LEVEL_IDS, VITAL_RANGES,
} from '../measurements-schema.js';
import { mergeScoped } from '../tokens.js';
import { MEASUREMENT_FIELDS, MEASUREMENT_KEYS, CUSTOM_MEASUREMENT_UNITS, normalizeMeasurementsState } from '../../frontend/src/lib/measurements.js';
import { RHR_RANGE, HRV_RANGE, STEPS_MAX, SLEEP_MAX_MIN } from '../../frontend/src/lib/vitals.js';

// lib/body-derived.js pulls in the app's i18n (import.meta.glob, Vite only): its level ids are read
// from the source instead.
const ACTIVITY_LEVELS = [...fs.readFileSync(new URL('../../frontend/src/lib/body-derived.js', import.meta.url), 'utf8')
  .match(/export const ACTIVITY_LEVELS = \[([\s\S]*?)\n\]/)[1].matchAll(/\{ id: '([A-Za-z]+)'/g)].map(m => ({ id: m[1] }));

const judge = (fn) => ({
  ok: (v, prev, ctx) => assert.deepEqual(fn(v, prev, ctx), { ok: true }, String(JSON.stringify(v)).slice(0, 160)),
  bad: (v, prev, ctx, re) => {
    const r = fn(v, prev, ctx);
    assert.equal(r.ok, false, String(JSON.stringify(v)).slice(0, 160));
    assert.equal(typeof r.reason, 'string');
    if (re) assert.match(r.reason, re);
  },
});

test('the copies of the app\'s lists match the app (built-in keys, units, activity levels, vital ranges)', () => {
  assert.deepEqual(BUILTIN_MEASUREMENT_KEYS, MEASUREMENT_KEYS);
  assert.deepEqual(BUILTIN_MEASUREMENT_LABELS, MEASUREMENT_FIELDS.map(f => f.label));
  assert.deepEqual(CUSTOM_UNITS, CUSTOM_MEASUREMENT_UNITS);
  assert.deepEqual(ACTIVITY_LEVEL_IDS, ACTIVITY_LEVELS.map(l => l.id));
  assert.deepEqual(VITAL_RANGES, { rhr: RHR_RANGE, hrv: HRV_RANGE, sleepMin: [1, SLEEP_MAX_MIN], steps: [1, STEPS_MAX] });
});

// ---- customMeasurements ----------------------------------------------------------------------
const C = judge(validateCustomMeasurements);
const DEFS = () => [
  { id: 'muscle', name: 'Muscle mass', enabled: true, unit: 'kg' },
  { id: 'knee', name: 'Knee', enabled: false, unit: 'cm' },
  { id: 'score', name: 'Sleep score', enabled: true, unit: 'none' },
  // A copy from the shared library (lib/shared-items.js applyImport) carries where it came from.
  { id: 'mtqz5k1abcde', name: 'Calf (left)', enabled: true, unit: 'in', origin: { kind: 'library', id: 'it_1', sourceId: 's1', version: 2, by: 'Ann', at: 1765000000000 } },
];
const MEAS = () => [
  { d: '2026-10-01', t: 1, waist: 82, other: [{ id: 'muscle', name: 'Muscle mass', value: 40, unit: 'kg' }, { id: 'knee', name: 'Knee', value: null, unit: 'cm' }] },
  { d: '2026-10-02', t: 2, waist: 81.5, other: [{ id: 'muscle', name: 'Muscle mass', value: 40.25, unit: 'kg' }] },
];
const ctx = (measurements = MEAS()) => ({ measurements });

test('custom fields the app stores pass: its own adds, a legacy field without a unit, an empty list', () => {
  C.ok([], undefined, ctx([]));
  C.ok(DEFS(), undefined, ctx());
  // Body measurements > Choose measurements > add (views/Measurements.jsx add): { id: uid(), name, enabled, unit }.
  C.ok([...DEFS(), { id: 'mtr2abc9xyz', name: 'Grip strength', enabled: true, unit: 'none' }], DEFS(), ctx());
  // A field from before units (CLAUDE.md "Body measurements": legacy custom fields store cm).
  C.ok([{ id: 'old1', name: 'Biceps flexed', enabled: true }], undefined, ctx([]));
  // What the app's normalize makes of a list is a list it takes back.
  const norm = normalizeMeasurementsState({ customMeasurements: DEFS(), measurements: MEAS() });
  C.ok(norm.customMeasurements, DEFS(), ctx(norm.measurements));
  // Rename, switch off, switch on: the app's own edits.
  const renamed = DEFS(); renamed[0].name = 'Lean mass'; renamed[1].enabled = true;
  C.ok(renamed, DEFS(), ctx());
});

test('the list itself: an array of at most CUSTOM_MEASUREMENTS_MAX fields, each id once', () => {
  for (const v of [null, {}, 'x', 5, { 0: DEFS()[0] }]) C.bad(v, DEFS(), ctx(), /list/);
  const many = Array.from({ length: CUSTOM_MEASUREMENTS_MAX + 1 }, (_, i) => ({ id: 'f' + i, name: 'Field ' + i, enabled: true, unit: 'cm' }));
  C.bad(many, undefined, ctx([]), /at most/);
  C.bad([...DEFS(), { id: 'muscle', name: 'Muscle two', enabled: true, unit: 'kg' }], DEFS(), ctx(), /twice/);
  // Names are unique too, whatever the case (views/Measurements.jsx nameTaken).
  C.bad([...DEFS(), { id: 'm2', name: 'muscle MASS', enabled: true, unit: 'kg' }], DEFS(), ctx(), /name/);
});

test('a new or changed name may not be a built-in field\'s name, compared as the app does (English, any case, trimmed)', () => {
  // views/Measurements.jsx nameTaken: MEASUREMENT_FIELDS.some(f => f.label.toLowerCase() === clean.toLowerCase()),
  // clean being the typed name trimmed. The labels are the English source strings: the form compares
  // against them whatever the app's language, so the profile's language plays no part.
  const w = name => [...DEFS(), { id: 'new1', name, enabled: true, unit: 'cm' }];
  for (const name of ['Waist', 'waist', 'WAIST', '  Waist ', 'Left upper arm', 'left UPPER arm', 'Body fat', 'Systolic', 'Resting pulse', 'Right ankle']) {
    C.bad(w(name), DEFS(), ctx(), /built-in/);
  }
  C.bad(w('Waist'), DEFS(), ctx(), /"Waist"/);
  // A rename onto a built-in name is refused the same way.
  const renamed = DEFS(); renamed[1].name = 'Chest';
  C.bad(renamed, DEFS(), ctx(), /Chest.*built-in/);
  // Not the same text: other spacing inside, another word, a translation (the app's German form
  // shows "Taille" for Waist and still lets a field be called that), the blood pressure chart's name.
  for (const name of ['Left  upper arm', 'Waistline', 'Taille', 'Oberarm links', 'Körperfett', 'Masse grasse', 'Blood pressure', 'Left calf (old)']) {
    C.ok(w(name), DEFS(), ctx());
  }
  // The same through a token's write to a profile set to German: English is refused, German is not.
  const S = { lang: 'de', customMeasurements: DEFS(), measurements: MEAS() };
  const write = name => mergeScoped(S, { customMeasurements: w(name) }, { measurements: 'apply' });
  assert.deepEqual(write('Taille').keys, ['customMeasurements']);
  assert.throws(() => write('Waist'), e => e.code === 'bad-data' && e.key === 'customMeasurements');
  // A stored field already called that (an older client, an import) keeps its name: only a new or
  // changed name is judged. Switching it off or changing its unit leaves it so.
  const prev = [...DEFS(), { id: 'w1', name: 'Waist', enabled: true, unit: 'cm' }];
  C.ok(structuredClone(prev), prev, ctx());
  const off = structuredClone(prev); off[4].enabled = false; off[4].unit = 'in';
  C.ok(off, prev, ctx());
  const recased = structuredClone(prev); recased[4].name = 'WAIST';
  C.bad(recased, prev, ctx(), /built-in/);
});

test('each added or changed field: a short safe id, a name of 1 to 60 characters, a known unit, a boolean switch, nothing else', () => {
  const w = f => [...DEFS(), f];
  const base = { id: 'new1', name: 'New', enabled: true, unit: 'cm' };
  for (const id of [undefined, '', 'x'.repeat(81), 'has space', 'a/b', 7, null, '__proto__', 'constructor']) C.bad(w({ ...base, id }), DEFS(), ctx(), /id/);
  for (const name of [undefined, '', '   ', 'x'.repeat(61), 5, 'two\nlines', 'nul\u0000']) C.bad(w({ ...base, name }), DEFS(), ctx(), /name/);
  for (const unit of ['stone', 'mmHg', 5, '']) C.bad(w({ ...base, unit }), DEFS(), ctx(), /unit/);
  for (const enabled of ['yes', 1, null]) C.bad(w({ ...base, enabled }), DEFS(), ctx(), /enabled/);
  C.bad(w({ ...base, colour: 'red' }), DEFS(), ctx(), /colour/);
  C.bad(w({ ...base, origin: 'library' }), DEFS(), ctx(), /origin/);
  C.bad(w({ ...base, origin: { kind: 'library', note: 'x'.repeat(2000) } }), DEFS(), ctx(), /origin/);
  C.bad(w('field'), DEFS(), ctx(), /\[4\]/);
  C.bad(w([base]), DEFS(), ctx(), /\[4\]/);
});

test('prototype keys are refused in a field and in its origin', () => {
  for (const k of ['__proto__', 'constructor', 'prototype']) {
    C.bad([JSON.parse(`{"id":"a1","name":"A","enabled":true,"unit":"cm","${k}":{"polluted":1}}`)], undefined, ctx([]), /key/);
    C.bad([JSON.parse(`{"id":"a1","name":"A","enabled":true,"unit":"cm","origin":{"kind":"library","${k}":{"polluted":1}}}`)], undefined, ctx([]), /key/);
  }
  assert.equal({}.polluted, undefined);
});

test('a field with readings changes its unit only within its type, as the app\'s unit picker allows', () => {
  const to = (id, unit) => DEFS().map(f => (f.id === id ? { ...f, unit } : f));
  C.ok(to('muscle', 'lb'), DEFS(), ctx());                       // kg → lb: the same type
  for (const unit of ['%', 'cm', 'in', 'none']) C.bad(to('muscle', unit), DEFS(), ctx(), /type/);
  C.ok(to('knee', '%'), DEFS(), ctx());                          // only empty readings: any type
  C.ok(to('score', 'kg'), DEFS(), ctx());                        // no readings at all
  // Its readings gone in the same write, the field is empty and may take any type.
  const cleared = MEAS().map(e => ({ ...e, other: e.other.filter(o => o.id !== 'muscle') }));
  C.ok(to('muscle', '%'), DEFS(), ctx(cleared));
  // A reading that carries its own unit decides by that one (customMeasurementUnits).
  const legacy = [{ id: 'old1', name: 'Biceps', enabled: true }];
  const readings = [{ d: '2026-10-01', other: [{ id: 'old1', name: 'Biceps', value: 38 }] }];
  C.ok([{ ...legacy[0], unit: 'in' }], legacy, ctx(readings));  // no unit read as length: cm/in fine
  C.bad([{ ...legacy[0], unit: 'kg' }], legacy, ctx(readings), /type/);
  // A new field for readings an older backup kept without one: its unit has to be their type.
  const orphan = [{ d: '2026-10-01', other: [{ id: 'gone', name: 'Neck (old)', value: 38, unit: 'cm' }] }];
  C.bad([{ id: 'gone', name: 'Neck (old)', enabled: true, unit: 'kg' }], [], ctx(orphan), /type/);
  C.ok([{ id: 'gone', name: 'Neck (old)', enabled: true, unit: 'in' }], [], ctx(orphan));
});

test('a field is deleted only with the readings logged in it, as the app deletes it', () => {
  const without = id => DEFS().filter(f => f.id !== id);
  C.bad(without('muscle'), DEFS(), ctx(), /Muscle mass.*readings/);
  const cleared = MEAS().map(e => ({ ...e, other: e.other.filter(o => o.id !== 'muscle') }));
  C.ok(without('muscle'), DEFS(), ctx(cleared));
  C.ok(without('knee'), DEFS(), ctx());                          // only an empty reading
  C.ok(without('score'), DEFS(), ctx());
  C.ok([], DEFS(), ctx([]));
});

test('what was stored and comes back unchanged is not judged again; a change to it is', () => {
  // An older client's oddities: a numeric id, a long name, two fields of one name, a stray key.
  const prev = [
    { id: 7, name: 'Old seven', enabled: true },
    { id: 'long', name: 'x'.repeat(80), enabled: true, unit: 'cm' },
    { id: 'a', name: 'Same', enabled: true, unit: 'cm' },
    { id: 'b', name: 'same', enabled: true, unit: 'cm' },
    { id: 'c', name: 'Stray', enabled: true, unit: 'cm', extra: 1 },
  ];
  C.ok(structuredClone(prev), prev, ctx([]));
  C.ok([...structuredClone(prev), { id: 'd', name: 'Fresh', enabled: true, unit: 'kg' }], prev, ctx([]));
  // Switching off one of the same-named pair keeps its name: not judged as a new name.
  const off = structuredClone(prev); off[3].enabled = false;
  C.ok(off, prev, ctx([]));
  const touched = structuredClone(prev); touched[4].enabled = false;
  C.bad(touched, prev, ctx([]), /extra/);
  const renamed = structuredClone(prev); renamed[1].name = 'y'.repeat(70);
  C.bad(renamed, prev, ctx([]), /name/);
  // A list over the cap may come back as long as it was, not longer.
  const long = Array.from({ length: CUSTOM_MEASUREMENTS_MAX + 1 }, (_, i) => ({ id: 'f' + i, name: 'Field ' + i, enabled: true, unit: 'cm' }));
  C.ok(structuredClone(long), long, ctx([]));
  C.bad([...structuredClone(long), { id: 'z', name: 'Z', enabled: true, unit: 'cm' }], long, ctx([]), /at most/);
});

// ---- measurementEnabled ----------------------------------------------------------------------
const E = judge(validateMeasurementEnabled);

test('measurementEnabled: null (the defaults) or a list of built-in field keys, each once', () => {
  E.ok(null);
  E.ok([]);
  E.ok(['neck', 'waist', 'bpSys', 'bpDia', 'pulse', 'bodyFat']);
  E.ok([...MEASUREMENT_KEYS]);
  // A switch appends (views/Measurements.jsx toggleBuiltin): order is not the form's.
  E.ok(['waist', 'neck', 'hips']);
  for (const v of [{ neck: true }, 'neck', 5, true]) E.bad(v, ['neck'], undefined, /list/);
  E.bad(['neck', 5], ['neck'], undefined, /\[1\]/);
  // A custom field is switched on its own definition (enabled), not here.
  E.bad(['neck', 'other:muscle'], ['neck'], undefined, /other:muscle/);
  E.bad(['neck', 'elbow'], ['neck'], undefined, /elbow/);
  for (const k of ['__proto__', 'constructor', 'prototype']) E.bad([k], [], undefined, /not a built-in/);
  E.bad(['neck', 'waist', 'neck'], ['neck'], undefined, /twice/);
});

test('measurementEnabled: a key stored already may stay, a new unknown one may not', () => {
  const prev = ['neck', 'oldField', 'oldField'];
  E.ok([...prev], prev);
  E.ok([...prev, 'waist'], prev);
  E.ok(['oldField'], prev);
  E.bad([...prev, 'newField'], prev, undefined, /newField/);
  E.bad([...prev, 'neck'], prev, undefined, /twice/);
});

// ---- vitals ----------------------------------------------------------------------------------
const V = judge(validateVitals);
// lib/health-records.js: one stamped entry per day; a removed day a stamped empty one, a day moved
// to this device only a stamped empty one marked `local`.
const VITALS = () => ({
  '2026-12-07': { rhr: 52, hrv: 61, hrvKind: 'rmssd', sleepMin: 431, steps: 9120, src: 'fit', _ts: 1765100000000 },
  '2026-12-06': { steps: 4000, src: 'healthconnect', _ts: 1765000000000 },
  '2026-12-05': { _ts: 1765000000000 },
  '2026-12-04': { _ts: 1765000000000, local: 1 },
});

test('vitals the app stores pass, an empty map too', () => {
  V.ok({});
  V.ok(VITALS());
  V.ok({ ...VITALS(), '2026-12-08': { rhr: 50, hrv: 70, hrvKind: 'sdnn', src: 'apple' } }, VITALS());
  // A value the import rounds into range (cleanVital) is one it keeps.
  V.ok({ '2026-12-08': { rhr: 140.4, hrv: 2.6, sleepMin: 960, steps: 150000 } });
  V.ok({ '2026-12-08': { rhr: null, hrvKind: null } });
});

test('vitals: a map of real days to readings in the app\'s ranges, nothing else', () => {
  for (const v of [null, [], 'x', 5]) V.bad(v, {}, {}, /map/);
  for (const d of ['yesterday', '2026-02-30', '2026-12-7', '20261207']) V.bad({ [d]: { rhr: 50 } }, {}, {}, /date/);
  for (const e of [5, 'x', [], null]) V.bad({ '2026-12-08': e }, {}, {}, /2026-12-08/);
  const day = e => ({ '2026-12-08': e });
  for (const rhr of [24, 141, '52', true]) V.bad(day({ rhr }), {}, {}, /rhr/);
  for (const hrv of [2, 301, '61']) V.bad(day({ hrv }), {}, {}, /hrv/);
  for (const sleepMin of [0, 961, -5]) V.bad(day({ sleepMin }), {}, {}, /sleepMin/);
  for (const steps of [0, 150001, 1.5e6]) V.bad(day({ steps }), {}, {}, /steps/);
  for (const hrvKind of ['RMSSD', 'x', 1]) V.bad(day({ hrv: 50, hrvKind }), {}, {}, /hrvKind/);
  for (const src of [5, '', 'x'.repeat(41), 'a\nb']) V.bad(day({ rhr: 50, src }), {}, {}, /src/);
  for (const _ts of ['now', -1, Infinity]) V.bad(day({ rhr: 50, _ts }), {}, {}, /_ts/);
  for (const local of ['yes', 2]) V.bad(day({ _ts: 1, local }), {}, {}, /local/);
  V.bad(day({ rhr: 50, note: 'slept badly' }), {}, {}, /note/);
  const many = {};
  for (let i = 0; i <= VITALS_MAX; i++) many[new Date(Date.UTC(1900, 0, 1 + i)).toISOString().slice(0, 10)] = { _ts: 1 };
  V.bad(many, {}, {}, /at most/);
  V.ok(structuredClone(many), many, {});
});

test('vitals: prototype keys are refused as days and inside a day', () => {
  for (const k of ['__proto__', 'constructor', 'prototype']) {
    V.bad(JSON.parse(`{"${k}":{"rhr":50}}`), {}, {}, /date/);
    V.bad(JSON.parse(`{"2026-12-08":{"rhr":50,"${k}":{"polluted":1}}}`), {}, {}, /key/);
  }
  assert.equal({}.polluted, undefined);
});

test('vitals kept on the device only (vitalsLocal): no token puts readings on the server', () => {
  const prev = { '2026-12-07': { _ts: 1, local: 1 }, '2026-12-01': { rhr: 55, _ts: 1 } };
  V.bad({ ...prev, '2026-12-08': { rhr: 50 } }, prev, { vitalsLocal: true }, /this device only/);
  V.bad({ ...prev, '2026-12-07': { steps: 100 } }, prev, { vitalsLocal: true }, /this device only/);
  // A removal is not a reading, and what was stored stays as it was.
  V.ok({ ...prev, '2026-12-08': { _ts: 2 } }, prev, { vitalsLocal: true });
  V.ok(structuredClone(prev), prev, { vitalsLocal: true });
  V.ok({ ...prev, '2026-12-08': { rhr: 50 } }, prev, { vitalsLocal: false });
});

test('vitals: a day stored already and unchanged is not judged again; a change to it is', () => {
  const prev = { '2026-12-01': { rhr: 500, legacy: true }, 'bad-day': { rhr: 50 } };
  V.ok({ ...structuredClone(prev), '2026-12-08': { rhr: 50 } }, prev, {});
  V.bad({ ...structuredClone(prev), '2026-12-01': { rhr: 501, legacy: true } }, prev, {}, /2026-12-01/);
});

// ---- body facts ------------------------------------------------------------------------------
test('heightCm: a height above 0 (views/Tools.jsx), or none', () => {
  const H = judge(validateHeightCm);
  for (const v of [180, 172.5, 65, 999, null, undefined]) H.ok(v);
  for (const v of [0, -1, 1001, '180', true, {}, [180]]) H.bad(v, undefined, undefined, /heightCm/);
});

test('birthYear: a whole year from 1900 to this one (strength-level.js ageOf), or none', () => {
  const B = judge(validateBirthYear);
  const year = new Date().getUTCFullYear();
  for (const v of [1990, 1920, 1900, year - 10, null, undefined]) B.ok(v);
  for (const v of [1899, year + 2, 1990.5, '1990', true]) B.bad(v, undefined, undefined, /birthYear/);
  B.ok(2030, undefined, { year: 2030 });
  B.bad(2031, undefined, { year: 2029 }, /birthYear/);
});

test('sex: female, male or none (components/StrengthLevel.jsx)', () => {
  const X = judge(validateSex);
  for (const v of ['female', 'male', null, undefined]) X.ok(v);
  for (const v of ['other', 'F', 'Male', 1, '']) X.bad(v, undefined, undefined, /sex/);
});

test('activityLevel: one of the app\'s levels or none (lib/body-derived.js)', () => {
  const A = judge(validateActivityLevel);
  for (const v of [...ACTIVITY_LEVELS.map(l => l.id), null, undefined]) A.ok(v);
  for (const v of ['lazy', 'Moderate', 1.55, '']) A.bad(v, undefined, undefined, /activityLevel/);
});
