/* The body measurements a scoped token may write (docs/API_TOKENS.md, "Measurements"): the shape the
 * app stores in `measurements` (frontend/src/lib/measurements.js), so that a malformed client with
 * measurements:apply cannot leave a profile the app has to repair or drop.
 *
 *   validateMeasurements(value, prev) → { ok: true } or { ok: false, reason }
 *
 * tokens.js mergeScoped calls it when a token's write changes `measurements`; a refusal is a 400
 * `bad-data` naming the key, and nothing is saved. A paired session's PUT /api/data is not checked
 * here: the app normalizes what it stores itself.
 *
 * The list: an array of at most MEASUREMENTS_MAX check-ins, one per day. Each check-in a write adds
 * or changes: a plain object with plain keys (never __proto__, constructor or prototype), a real
 * date `d`, an optional time stamp `t`, an optional note of up to 500 characters, readings that are
 * null or a finite number from 0 to VALUE_MAX (body fat at most 100), and `other`, the custom
 * readings: { id, name, value, unit } with a unit the app knows and each id once.
 *
 * What was stored already and comes back exactly as it was is not judged again (an older client may
 * have left a string reading or a second row for a day; the app folds those itself), and a list
 * already past a cap may stay as long as it is. The key list of the built-in fields is not copied
 * here: any plain key is a reading, so a field a later app adds needs no change in this file.
 *
 * Plain ESM, no dependencies. */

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

/** Whether `value` may be stored as `measurements` over the stored `prev`. */
export function validateMeasurements(value, prev) {
  if (!Array.isArray(value)) return { ok: false, reason: 'measurements must be a list of check-ins' };
  const before = Array.isArray(prev) ? prev : [];
  if (value.length > Math.max(MEASUREMENTS_MAX, before.length)) return { ok: false, reason: `measurements holds at most ${MEASUREMENTS_MAX} check-ins` };
  const stored = new Set();
  const storedPerDay = new Map();
  for (const e of before) {
    try { stored.add(JSON.stringify(e)); } catch { /* not comparable: judged as new */ }
    if (isMap(e) && typeof e.d === 'string') storedPerDay.set(e.d, (storedPerDay.get(e.d) || 0) + 1);
  }
  const perDay = new Map();
  for (let i = 0; i < value.length; i++) {
    const e = value[i];
    let same = false;
    try { same = stored.has(JSON.stringify(e)); } catch { same = false; }
    if (!same) {
      const why = entryProblem(e, `measurements[${i}]`);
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
