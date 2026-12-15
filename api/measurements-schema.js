/* The body measurements a scoped token may write (docs/API_TOKENS.md, "Measurements"): the shape the
 * app stores in `measurements` (frontend/src/lib/measurements.js) and in every other key a token
 * with measurements:apply reaches, so that a malformed client cannot leave a profile the app has to
 * repair or drop.
 *
 *   validateMeasurements(value, prev, { customMeasurements })   → { ok: true } or { ok: false, reason }
 *   validateCustomMeasurements(value, prev, { measurements })   your own fields
 *   validateMeasurementEnabled(value, prev)        which built-in fields the logging form shows
 *   validateVitals(value, prev, { vitalsLocal })   the health readings, a day each
 *   validateHeightCm, validateBirthYear, validateSex, validateActivityLevel   the body facts
 *
 * tokens.js mergeScoped calls the one for a key when a token's write changes it, with the stored
 * value and, for the checks across keys, the other keys as they will be after the write; a refusal
 * is a 400 `bad-data` naming the key, and nothing is saved. A paired session's PUT /api/data is not
 * checked here: the app normalizes what it stores itself.
 *
 * The list: an array of at most MEASUREMENTS_MAX check-ins, one per day. Each check-in a write adds
 * or changes: a plain object with plain keys (never __proto__, constructor or prototype), a real
 * date `d`, an optional time stamp `t`, an optional note of up to 500 characters, readings that are
 * null or a finite number from 0 to VALUE_MAX (body fat at most 100), and `other`, the custom
 * readings: { id, name, value, unit } with a unit the app knows and each id once. Given your own
 * fields as the write leaves them (tokens.js always passes them), each custom reading with a value
 * that a write adds or changes is in one of those fields and of that field's type (below).
 *
 * What was stored already and comes back exactly as it was is not judged again (an older client may
 * have left a string reading or a second row for a day; the app folds those itself), and a list
 * already past a cap may stay as long as it is. The key list of the built-in fields is not copied
 * for the readings: any plain key is a reading, so a field a later app adds needs no change there.
 * `measurementEnabled` names fields, so it does take the list (BUILTIN_MEASUREMENT_KEYS); a test
 * holds it, the units, the activity levels and the vital ranges equal to the app's.
 *
 * The other keys follow the same rule: only what a write adds or changes is judged, and a cap
 * stretches to what is stored. Your own fields (`customMeasurements`) are judged against the
 * readings as the write leaves them, as the app's own screen does: a field with readings changes
 * its unit only within its type, and leaves only together with its readings.
 *
 * Plain ESM; the one import is the api's own origin.js. */
import { cleanOrigin } from './origin.js';

export const MEASUREMENTS_MAX = 40000;     // one check-in a day for over a hundred years
const ENTRY_KEYS_MAX = 64;
const OTHER_MAX = 200;
const NOTE_MAX = 500;                      // frontend/src/lib/measurements.js MEASUREMENT_NOTE_MAX
const ID_MAX = 80;
const NAME_MAX = 200;
const VALUE_MAX = 1000000;
// frontend/src/lib/measurements.js CUSTOM_MEASUREMENT_UNITS
const UNITS = ['cm', 'in', '%', 'kg', 'lb', 'none'];
const OTHER_KEYS = new Set(['id', 'name', 'value', 'unit']);
const KEY_RE = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
const PROTO = new Set(['__proto__', 'constructor', 'prototype']);
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

const isMap = v => !!v && typeof v === 'object' && !Array.isArray(v);
const realDate = v => {
  const m = typeof v === 'string' ? DATE_RE.exec(v) : null;
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
};
const reading = (v, max = VALUE_MAX) => v === null || (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max);
const keyProblem = k => (PROTO.has(k) || !KEY_RE.test(k) ? `has a key that is not allowed (${JSON.stringify(k).slice(0, 42)})` : null);

// Why check-in `e` cannot be stored, or null. `at` names it in the reason.
function entryProblem(e, at) {
  if (!isMap(e)) return `${at} must be an object`;
  const keys = Object.keys(e);
  if (keys.length > ENTRY_KEYS_MAX) return `${at} has more than ${ENTRY_KEYS_MAX} fields`;
  for (const k of keys) {
    const why = keyProblem(k);
    if (why) return `${at} ${why}`;
  }
  if (!realDate(e.d)) return `${at}.d must be a date the calendar has (YYYY-MM-DD)`;
  for (const k of keys) {
    const v = e[k];
    if (k === 'd') continue;
    if (k === 't') {
      if (v != null && !(typeof v === 'number' && Number.isFinite(v) && v >= 0)) return `${at}.t must be a time in milliseconds`;
    } else if (k === 'note') {
      if (v != null && (typeof v !== 'string' || v.length > NOTE_MAX)) return `${at}.note must be text of at most ${NOTE_MAX} characters`;
    } else if (k === 'other') {
      if (v == null) continue;
      if (!Array.isArray(v)) return `${at}.other must be a list of custom readings`;
      if (v.length > OTHER_MAX) return `${at}.other holds at most ${OTHER_MAX} custom readings`;
      const ids = new Set();
      for (let j = 0; j < v.length; j++) {
        const o = v[j], oat = `${at}.other[${j}]`;
        if (!isMap(o)) return `${oat} must be an object`;
        for (const ok of Object.keys(o)) {
          const why = keyProblem(ok);
          if (why) return `${oat} ${why}`;
          if (!OTHER_KEYS.has(ok)) return `${oat} has an unknown field (${ok})`;
        }
        if (typeof o.id !== 'string' || !o.id || o.id.length > ID_MAX) return `${oat}.id must be the custom field's id (text, 1 to ${ID_MAX} characters)`;
        if (ids.has(o.id)) return `${oat}: the custom field ${JSON.stringify(o.id).slice(0, 42)} is in the check-in twice`;
        ids.add(o.id);
        if (o.name != null && (typeof o.name !== 'string' || o.name.length > NAME_MAX)) return `${oat}.name must be text of at most ${NAME_MAX} characters`;
        if (o.unit != null && !UNITS.includes(o.unit)) return `${oat}.unit must be one of ${UNITS.join(', ')}`;
        if (o.value !== undefined && !reading(o.value, o.unit === '%' ? 100 : VALUE_MAX)) return `${oat}.value must be null or a number from 0 to ${o.unit === '%' ? 100 : VALUE_MAX}`;
      }
    } else if (!reading(v, k === 'bodyFat' ? 100 : VALUE_MAX)) {
      return `${at}.${k} must be null or a number from 0 to ${k === 'bodyFat' ? 100 : VALUE_MAX}`;
    }
  }
  return null;
}

/**
 * Whether `value` may be stored as `measurements` over the stored `prev`. `customMeasurements` is
 * your own fields as the write leaves them; without that argument only the shape is judged.
 */
export function validateMeasurements(value, prev, ctx) {
  if (!Array.isArray(value)) return { ok: false, reason: 'measurements must be a list of check-ins' };
  const before = Array.isArray(prev) ? prev : [];
  if (value.length > Math.max(MEASUREMENTS_MAX, before.length)) return { ok: false, reason: `measurements holds at most ${MEASUREMENTS_MAX} check-ins` };
  const stored = new Set();
  const storedPerDay = new Map();
  for (const e of before) {
    try { stored.add(JSON.stringify(e)); } catch { /* not comparable: judged as new */ }
    if (isMap(e) && typeof e.d === 'string') storedPerDay.set(e.d, (storedPerDay.get(e.d) || 0) + 1);
  }
  const fields = ctx ? fieldsById(ctx.customMeasurements) : null;
  const storedRows = fields ? rowsByDay(before) : null;
  const perDay = new Map();
  for (let i = 0; i < value.length; i++) {
    const e = value[i];
    let same = false;
    try { same = stored.has(JSON.stringify(e)); } catch { same = false; }
    if (!same) {
      const why = entryProblem(e, `measurements[${i}]`) || (fields && readingsProblem(e, `measurements[${i}]`, fields, storedRows));
      if (why) return { ok: false, reason: why };
    }
    if (isMap(e) && typeof e.d === 'string') {
      const n = (perDay.get(e.d) || 0) + 1;
      perDay.set(e.d, n);
      if (n > Math.max(1, storedPerDay.get(e.d) || 0)) return { ok: false, reason: `measurements has two check-ins for ${e.d.slice(0, 10)}: a day holds one` };
    }
  }
  return { ok: true };
}

// ---- A custom reading against its field ---------------------------------------------------------
// The app reads a custom reading in its own unit, else its field's, and a field or reading without
// a unit as a length in cm (measurements.js normalizeMeasurementEntry, customMeasurementUnits:
// unitKind(unitOf(o) || unitOf(field)); unitKind(null) is 'length'). A reading of another type than
// its field's unit is left out of the chart (measurementSeries), and readings of two types leave
// the unit picker no choice (customMeasurementUnits). An empty row (value null) is not a reading
// (customMeasurementUnits, measurementEntryHasValues) and is not judged. A reading stored already
// that comes back on its day with the same value and unit is not judged again, whatever else in its
// check-in changed (the leniency of the rest of this file, one reading at a time).

// Your own fields by id, the first of an id winning (normalizeMeasurementsState keeps the first).
function fieldsById(list) {
  const out = new Map();
  for (const f of Array.isArray(list) ? list : []) {
    const id = idOf(f);
    if (id != null && !out.has(id)) out.set(id, f);
  }
  return out;
}

// The stored custom rows per day, each as its id, unit and value, to tell a reading kept from one
// written. The value as the app rounds it (measurements.js valid: kg and lb to 0.001, the rest to
// 0.1, a number kept as text read as one): log_measurement rewrites the day it logs on that way.
const rowKey = o => {
  const per = kindOf(unitOf(o)) === 'mass' ? 1000 : 10;
  const v = typeof o.value === 'string' && o.value.trim() ? Number(o.value) : o.value;
  return JSON.stringify([String(o.id), o.unit ?? null, typeof v === 'number' ? Math.round(v * per) / per : v ?? null]);
};
function rowsByDay(list) {
  const out = new Map();
  for (const e of list) {
    if (!isMap(e) || typeof e.d !== 'string' || !Array.isArray(e.other)) continue;
    const rows = out.get(e.d) || new Set();
    for (const o of e.other) if (idOf(o) != null) rows.add(rowKey(o));
    out.set(e.d, rows);
  }
  return out;
}

// Why a custom reading of check-in `e` (shape checked already) is not one its field takes, or null.
function readingsProblem(e, at, fields, storedRows) {
  if (!Array.isArray(e.other)) return null;
  const kept = storedRows.get(e.d);
  for (let j = 0; j < e.other.length; j++) {
    const o = e.other[j], oat = `${at}.other[${j}]`;
    if (o.value == null || kept?.has(rowKey(o))) continue;
    const f = fields.get(o.id);
    if (!f) return `${oat}: the custom field ${show(o.id)} is not one of your fields (customMeasurements); add the field in the same write, or log the reading in a field you have`;
    const kind = kindOf(unitOf(f));
    const own = kindOf(unitOf(o) || unitOf(f));
    if (own !== kind) return `${oat} is in ${o.unit}, but ${show(typeof f.name === 'string' ? f.name.trim() : o.id)} takes ${KIND_WORDS[kind]}: a reading has its field's type, as the app logs it`;
  }
  return null;
}

const CONTROL = /[\u0000-\u0008\u000a-\u001f\u007f]/;   // a line break or another control character
const same = (a, b) => { try { return JSON.stringify(a) === JSON.stringify(b); } catch { return false; } };

// ---- Your own fields (`customMeasurements`) ---------------------------------------------------
// views/Measurements.jsx adds { id: uid(), name: clean.slice(0, 60), enabled: true, unit }; a copy
// from the shared library (frontend lib/shared-items.js applyImport) carries an `origin` as well. A
// field from before units has none (its readings are lengths in cm). Every field is a row in each
// check-in's `other` (measurements.js emptyMeasurement), so the list is capped where `other` is.
export const CUSTOM_MEASUREMENTS_MAX = OTHER_MAX;
export const CUSTOM_UNITS = UNITS;
const FIELD_KEYS = new Set(['id', 'name', 'enabled', 'unit', 'origin']);
const FIELD_NAME_MAX = 60;                      // views/Measurements.jsx add and rename, normalizeMeasurementsState
const FIELD_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;    // lib/format.js uid(): base 36
// measurements.js unitKind: a unit change converts cm/in or kg/lb and never crosses types.
const kindOf = u => (u === '%' ? 'percent' : u === 'none' ? 'none' : u === 'kg' || u === 'lb' ? 'mass' : 'length');
const KIND_WORDS = { length: 'lengths (cm or in)', mass: 'weights (kg or lb)', percent: 'percentages', none: 'plain numbers' };
const unitOf = x => (isMap(x) && UNITS.includes(x.unit) ? x.unit : null);
const idOf = x => (isMap(x) && x.id != null && typeof x.id !== 'object' ? String(x.id) : null);
const nameKey = x => (isMap(x) && typeof x.name === 'string' ? x.name.trim().toLowerCase() : null);
const show = v => JSON.stringify(String(v)).slice(0, 42);

// The readings logged per custom field id: the types of those carrying their own unit, and whether
// any carries none (then the field's own unit decides, measurements.js customMeasurementUnits).
function readingsById(measurements) {
  const out = new Map();
  for (const e of Array.isArray(measurements) ? measurements : []) {
    if (!isMap(e) || !Array.isArray(e.other)) continue;
    for (const o of e.other) {
      const id = idOf(o);
      if (id == null || o.value == null) continue;
      const r = out.get(id) || { kinds: new Set(), bare: false };
      if (unitOf(o)) r.kinds.add(kindOf(o.unit)); else r.bare = true;
      out.set(id, r);
    }
  }
  return out;
}

// Why field `f` cannot be stored, or null.
function fieldProblem(f, at) {
  if (!isMap(f)) return `${at} must be an object`;
  for (const k of Object.keys(f)) {
    const why = keyProblem(k);
    if (why) return `${at} ${why}`;
    if (!FIELD_KEYS.has(k)) return `${at} has an unknown field (${k})`;
  }
  if (typeof f.id !== 'string' || !FIELD_ID_RE.test(f.id) || PROTO.has(f.id)) return `${at}.id must be a short id (1 to 80 letters, digits, - or _)`;
  if (typeof f.name !== 'string' || !f.name.trim() || f.name.length > FIELD_NAME_MAX || CONTROL.test(f.name)) return `${at}.name must be text of 1 to ${FIELD_NAME_MAX} characters on one line`;
  if (f.enabled !== undefined && typeof f.enabled !== 'boolean') return `${at}.enabled must be true or false`;
  if (f.unit != null && !UNITS.includes(f.unit)) return `${at}.unit must be one of ${UNITS.join(', ')}`;
  if (f.origin !== undefined) {
    if (!isMap(f.origin)) return `${at}.origin must be where the copy came from (an object)`;
    for (const k of Object.keys(f.origin)) {
      const why = keyProblem(k);
      if (why) return `${at}.origin ${why}`;
    }
    // The shape origin.js cleanOrigin gives a copy, exactly: nothing it would drop or change.
    const clean = cleanOrigin(f.origin);
    const keys = Object.keys(f.origin);
    if (!clean || keys.length !== Object.keys(clean).length || keys.some(k => clean[k] !== f.origin[k])) return `${at}.origin must be the origin the app gives a copy ({ kind, id, by, at, sourceId?, version?, server? })`;
  }
  return null;
}

/**
 * Whether `value` may be stored as `customMeasurements` over the stored `prev`. `measurements` is
 * the check-in list as the write leaves it.
 */
export function validateCustomMeasurements(value, prev, { measurements } = {}) {
  if (!Array.isArray(value)) return { ok: false, reason: 'customMeasurements must be a list of your own fields' };
  const before = Array.isArray(prev) ? prev : [];
  if (value.length > Math.max(CUSTOM_MEASUREMENTS_MAX, before.length)) return { ok: false, reason: `customMeasurements holds at most ${CUSTOM_MEASUREMENTS_MAX} fields` };
  const stored = new Set(before.map(f => { try { return JSON.stringify(f); } catch { return null; } }));
  const storedById = new Map();
  const storedIdCount = new Map();
  for (const f of before) {
    const id = idOf(f);
    if (id == null) continue;
    if (!storedById.has(id)) storedById.set(id, f);
    storedIdCount.set(id, (storedIdCount.get(id) || 0) + 1);
  }
  const readings = readingsById(measurements);
  const ids = new Map();
  const names = new Map();
  for (const f of value) { const n = nameKey(f); if (n) names.set(n, (names.get(n) || 0) + 1); }
  for (let i = 0; i < value.length; i++) {
    const f = value[i], at = `customMeasurements[${i}]`;
    let unchanged = false;
    try { unchanged = stored.has(JSON.stringify(f)); } catch { unchanged = false; }
    const id = idOf(f);
    if (id != null) {
      const n = (ids.get(id) || 0) + 1;
      ids.set(id, n);
      if (n > Math.max(1, storedIdCount.get(id) || 0)) return { ok: false, reason: `customMeasurements: the field id ${show(id)} is in the list twice` };
    }
    if (unchanged) continue;
    const why = fieldProblem(f, at);
    if (why) return { ok: false, reason: why };
    const old = storedById.get(id);
    // A new name has to be free among your fields (views/Measurements.jsx nameTaken); a name kept
    // as it was is not judged again.
    if ((!old || old.name !== f.name) && names.get(nameKey(f)) > 1) return { ok: false, reason: `${at}.name ${show(f.name.trim())} is taken by another of your fields` };
    // Nor the name of a built-in field, in English and any case (nameTaken: f.label.toLowerCase()
    // === clean.toLowerCase(), clean trimmed).
    if ((!old || old.name !== f.name) && BUILTIN_NAMES.has(nameKey(f))) return { ok: false, reason: `${at}.name ${show(f.name.trim())} is the name of a built-in measurement; your own field needs another` };
    // A field's unit, new or changed, has to be the type of the readings logged in it
    // (measurements.js customMeasurementUnits: an empty field takes any unit).
    if (!old || unitOf(old) !== unitOf(f)) {
      const r = readings.get(id);
      if (r) {
        const kinds = new Set(r.kinds);
        if (r.bare) kinds.add(kindOf(unitOf(old || f)));
        const other = [...kinds].find(k => k !== kindOf(unitOf(f)));
        if (other) return { ok: false, reason: `${at} (${show(f.name.trim())}) has readings in ${KIND_WORDS[other]}: its unit changes only within that type, and a different type needs a new field` };
      }
    }
  }
  // A field leaves with every reading logged in it (views/Measurements.jsx removeCustom), in the
  // same write; one whose readings stay behind is not deleted.
  for (const [id, f] of storedById) {
    if (ids.has(id) || !readings.has(id)) continue;
    return { ok: false, reason: `customMeasurements: the field ${show(isMap(f) && typeof f.name === 'string' ? f.name : id)} still has readings in measurements; delete them in the same write, as the app deletes a field with every reading logged in it` };
  }
  return { ok: true };
}

// ---- Which built-in fields the logging form shows (`measurementEnabled`) ------------------------
// A set of built-in field keys the switches append to (views/Measurements.jsx toggleBuiltin), or
// null for the defaults (store/useStore.js). Your own fields are switched on their definition
// (`enabled`), never here. frontend/src/lib/measurements.js MEASUREMENT_KEYS:
export const BUILTIN_MEASUREMENT_KEYS = [
  'neck', 'shoulders', 'chest', 'waist', 'hips', 'abdomen',
  'upperArmLeft', 'upperArmRight', 'forearmLeft', 'forearmRight', 'wristLeft', 'wristRight',
  'thighLeft', 'thighRight', 'calfLeft', 'calfRight', 'ankleLeft', 'ankleRight',
  'bodyFat', 'bpSys', 'bpDia', 'pulse',
];
const BUILTIN = new Set(BUILTIN_MEASUREMENT_KEYS);
// Their names, MEASUREMENT_FIELDS[].label: the English source strings the form compares a field's
// name against (views/Measurements.jsx nameTaken), whatever language the app is shown in.
export const BUILTIN_MEASUREMENT_LABELS = [
  'Neck', 'Shoulders', 'Chest', 'Waist', 'Hips', 'Abdomen',
  'Left upper arm', 'Right upper arm', 'Left forearm', 'Right forearm', 'Left wrist', 'Right wrist',
  'Left thigh', 'Right thigh', 'Left calf', 'Right calf', 'Left ankle', 'Right ankle',
  'Body fat', 'Systolic', 'Diastolic', 'Resting pulse',
];
const BUILTIN_NAMES = new Set(BUILTIN_MEASUREMENT_LABELS.map(l => l.toLowerCase()));

/** Whether `value` may be stored as `measurementEnabled` over the stored `prev`. */
export function validateMeasurementEnabled(value, prev) {
  if (value == null) return { ok: true };
  if (!Array.isArray(value)) return { ok: false, reason: 'measurementEnabled must be a list of built-in field keys, or null for the defaults' };
  const before = Array.isArray(prev) ? prev : [];
  const storedCount = new Map();
  for (const k of before) if (typeof k === 'string') storedCount.set(k, (storedCount.get(k) || 0) + 1);
  if (value.length > Math.max(BUILTIN_MEASUREMENT_KEYS.length, before.length)) return { ok: false, reason: `measurementEnabled holds at most ${BUILTIN_MEASUREMENT_KEYS.length} keys` };
  const seen = new Map();
  for (let i = 0; i < value.length; i++) {
    const k = value[i];
    if (typeof k !== 'string') return { ok: false, reason: `measurementEnabled[${i}] must be a field key` };
    if (!BUILTIN.has(k) && !storedCount.has(k)) return { ok: false, reason: `measurementEnabled[${i}] (${show(k)}) is not a built-in field: your own fields are switched on their definition (customMeasurements, enabled)` };
    const n = (seen.get(k) || 0) + 1;
    seen.set(k, n);
    if (n > Math.max(1, storedCount.get(k) || 0)) return { ok: false, reason: `measurementEnabled names ${show(k)} twice` };
  }
  return { ok: true };
}

// ---- Health readings (`vitals`) ----------------------------------------------------------------
// frontend/src/lib/health-records.js: { 'YYYY-MM-DD': { rhr?, hrv?, hrvKind?, sleepMin?, steps?,
// src?, _ts, local? } }, one stamped entry per day. A day the person removed is a stamped empty
// entry; one moved to the device only is that marked `local: 1`. The ranges are lib/vitals.js's
// (RHR_RANGE, HRV_RANGE, SLEEP_MAX_MIN, STEPS_MAX), checked on the rounded value as cleanVital does.
export const VITALS_MAX = 40000;               // a day each for over a hundred years
export const VITAL_RANGES = { rhr: [25, 140], hrv: [3, 300], sleepMin: [1, 960], steps: [1, 150000] };
const VITAL_WORDS = { rhr: 'a resting heart rate in bpm', hrv: 'a heart rate variability in ms', sleepMin: 'minutes asleep', steps: 'a step count' };
const VITAL_ENTRY_KEYS = new Set(['rhr', 'hrv', 'hrvKind', 'sleepMin', 'steps', 'src', '_ts', 'local']);
const SRC_MAX = 40;
const hasReading = e => Object.keys(VITAL_RANGES).some(k => Number(e[k]) > 0);

// Why day entry `e` cannot be stored, or null.
function vitalProblem(e, at) {
  if (!isMap(e)) return `${at} must be an object`;
  for (const k of Object.keys(e)) {
    if (PROTO.has(k)) return `${at} has a key that is not allowed (${show(k)})`;
    if (!VITAL_ENTRY_KEYS.has(k)) return `${at} has an unknown field (${String(k).slice(0, 40)})`;
  }
  for (const [k, [lo, hi]] of Object.entries(VITAL_RANGES)) {
    const v = e[k];
    if (v == null) continue;
    if (typeof v !== 'number' || !Number.isFinite(v) || Math.round(v) < lo || Math.round(v) > hi) return `${at}.${k} must be ${VITAL_WORDS[k]} from ${lo} to ${hi}`;
  }
  if (e.hrvKind != null && e.hrvKind !== 'rmssd' && e.hrvKind !== 'sdnn') return `${at}.hrvKind must be rmssd or sdnn`;
  if (e.src != null && (typeof e.src !== 'string' || !e.src || e.src.length > SRC_MAX || CONTROL.test(e.src))) return `${at}.src must be text of 1 to ${SRC_MAX} characters`;
  if (e._ts !== undefined && !(typeof e._ts === 'number' && Number.isFinite(e._ts) && e._ts >= 0)) return `${at}._ts must be a time in milliseconds`;
  if (e.local !== undefined && ![0, 1, true, false].includes(e.local)) return `${at}.local must be 1 or 0`;
  return null;
}

/**
 * Whether `value` may be stored as `vitals` over the stored `prev`. `vitalsLocal` is the profile's
 * "Keep vitals on this device only": on, the server holds no readings (health-records.js
 * moveVitals), so a token may not add one.
 */
export function validateVitals(value, prev, { vitalsLocal } = {}) {
  if (!isMap(value)) return { ok: false, reason: 'vitals must be a map of days (YYYY-MM-DD) to readings' };
  const before = isMap(prev) ? prev : {};
  const days = Object.keys(value);
  if (days.length > Math.max(VITALS_MAX, Object.keys(before).length)) return { ok: false, reason: `vitals holds at most ${VITALS_MAX} days` };
  for (const d of days) {
    const e = value[d];
    if (Object.hasOwn(before, d) && same(before[d], e)) continue;
    if (!realDate(d)) return { ok: false, reason: `vitals has a day that is not a date the calendar has (${show(d)}): a day is YYYY-MM-DD` };
    const at = `vitals[${d}]`;
    const why = vitalProblem(e, at);
    if (why) return { ok: false, reason: why };
    if (vitalsLocal === true && hasReading(e)) return { ok: false, reason: `${at}: this profile keeps its health readings on this device only (Keep vitals on this device only), so no token may put readings on the server` };
  }
  return { ok: true };
}

// ---- Body facts (`heightCm`, `birthYear`, `sex`, `activityLevel`) -----------------------------
// Each one value, deleted in the app when it is cleared: null is taken as "not set" as well.
const HEIGHT_MAX = 1000;
// frontend/src/lib/body-derived.js ACTIVITY_LEVELS:
export const ACTIVITY_LEVEL_IDS = ['sedentary', 'light', 'moderate', 'veryActive', 'extraActive'];

/** views/Tools.jsx: a height above 0 in cm (rounded to 0.1 there), or none. */
export function validateHeightCm(value) {
  if (value == null || (typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= HEIGHT_MAX)) return { ok: true };
  return { ok: false, reason: `heightCm must be a height in cm above 0 and at most ${HEIGHT_MAX}, or null for none` };
}

/** lib/strength-level.js ageOf: a whole year from 1900 to this one, or none. `year` is for tests. */
export function validateBirthYear(value, prev, { year = new Date().getUTCFullYear() } = {}) {
  if (value == null || (Number.isInteger(value) && value >= 1900 && value <= year)) return { ok: true };
  return { ok: false, reason: `birthYear must be a whole year from 1900 to ${year}, or null for none` };
}

/** components/StrengthLevel.jsx, lib/strength-level.js sexOf: female, male, or none. */
export function validateSex(value) {
  if (value == null || value === 'female' || value === 'male') return { ok: true };
  return { ok: false, reason: 'sex must be female or male, or null for none' };
}

/** views/Measurements.jsx, lib/body-derived.js activityLevelOf: one of the levels, or none. */
export function validateActivityLevel(value) {
  if (value == null || ACTIVITY_LEVEL_IDS.includes(value)) return { ok: true };
  return { ok: false, reason: `activityLevel must be one of ${ACTIVITY_LEVEL_IDS.join(', ')}, or null for none` };
}
