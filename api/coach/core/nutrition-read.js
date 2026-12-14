/* One read contract for the diary, Home, Add-ons and Coach. Nothing here writes or migrates
 * state. Canonical and legacy records are independent foods, even when their names or IDs
 * coincide. Keep opaque canonical records visible as unknown; never use their numeric fields.
 *
 * This module has no browser or server dependencies. The frontend imports it directly, as it
 * does the other pure Coach helpers, so the two runtimes cannot disagree about daily totals. */
export const NUTRIENTS = ['energyKcal', 'proteinG', 'carbohydrateG', 'fatG'];
export const OPTIONAL_NUTRIENTS = ['fiberG', 'sugarsG', 'sodiumMg'];
export const ALL_NUTRIENTS = [...NUTRIENTS, ...OPTIONAL_NUTRIENTS];
export const MEALS = ['breakfast', 'lunch', 'dinner', 'snack'];
export const roundAmount = v => Math.round((v + Number.EPSILON) * 1000) / 1000;
export const validDay = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(d)) &&
  new Date(d).toISOString().slice(0, 10) === d;
export const mealOf = entry => MEALS.includes(entry?.meal) ? entry.meal : 'snack';
const isMap = v => !!v && typeof v === 'object' && !Array.isArray(v);
const list = v => Array.isArray(v) ? v : [];

const UUID = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;
const FINGERPRINT = /^sha256:[a-f0-9]{64}$/;
const CREATORS = new Set(['manual', 'file-import', 'provider-import', 'provider-link']);
const INSTANT = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?Z$/;
const MAX = 1000000;
const label = v => typeof v === 'string' && !!v.trim() && v.trim().length <= 200;
const number = v => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= MAX;

/** The saved canonical shape. Validation never rewrites a record or invents provenance. */
export function canonicalSupported(e) {
  if (!isMap(e) || e.schemaVersion !== 1 || typeof e.id !== 'string' || !UUID.test(e.id)) return false;
  if (!validDay(e.day) || !label(e.label) || typeof e.timeZone !== 'string') return false;
  try { new Intl.DateTimeFormat('en', { timeZone: e.timeZone }).format(); } catch { return false; }
  if (e.meal != null && !MEALS.includes(e.meal)) return false;
  for (const k of ['createdAt', 'occurredAt'])
    if (Object.hasOwn(e, k) && !(typeof e[k] === 'string' && INSTANT.test(e[k]) && validDay(e[k].slice(0, 10)))) return false;
  if (Object.hasOwn(e, 'createdBy') && !CREATORS.has(e.createdBy)) return false;
  for (const k of ['source', 'externalId', 'idempotencyKey']) if (Object.hasOwn(e, k) && !label(e[k])) return false;
  if (Object.hasOwn(e, 'contentFingerprint') && !(typeof e.contentFingerprint === 'string' && FINGERPRINT.test(e.contentFingerprint))) return false;
  for (const k of [...ALL_NUTRIENTS, 'amountG', 'amountMl']) if (e[k] != null && !number(e[k])) return false;
  if (e.amountG != null && e.amountMl != null) return false;
  if (Object.hasOwn(e, 'serving')) {
    const s = e.serving;
    if (!isMap(s) || !number(s.count) || !number(s.size) || !(roundAmount(s.size) > 0)) return false;
    if (!['g', 'mL'].includes(s.unit) || !label(s.label)) return false;
    const product = roundAmount(s.count) * roundAmount(s.size);
    if (!number(product) || e[s.unit === 'g' ? 'amountG' : 'amountMl'] !== roundAmount(product)) return false;
  }
  return true;
}

export const LEGACY_NUTRIENTS = ['kcal', 'proteinG', 'carbohydrateG', 'fatG'];
export const LEGACY_AMOUNT_MAX = 5000;
export const LEGACY_LIMIT = { kcal: 900, proteinG: 100, carbohydrateG: 100, fatG: 100 };
const LEGACY_LABEL = { kcal: 'Energy', proteinG: 'Protein', carbohydrateG: 'Carbohydrate', fatG: 'Fat' };
const text = (v, max) => typeof v === 'string' ? v.trim().slice(0, max) : '';
// Blank label values are unknown, including whitespace. Booleans and arrays are not numbers.
export const legacyNumber = v => v == null || (typeof v === 'string' && !v.trim()) ? null
  : ['number', 'string'].includes(typeof v) && Number.isFinite(Number(v)) ? Number(v) : Number.NaN;

/** The existing manual/legacy entry checks, shared by the app and the Coach's read path. */
export function legacyFoodProblem(input) {
  if (!isMap(input)) return 'Nothing to log';
  if (!text(input.name, 80)) return 'Give the food a name';
  if (!validDay(input.d)) return 'Pick a valid date';
  if (!MEALS.includes(input.meal)) return 'Pick a meal';
  const amount = legacyNumber(input.amount);
  if (!(amount > 0) || amount > LEGACY_AMOUNT_MAX) return `Enter an amount between 1 and ${LEGACY_AMOUNT_MAX}`;
  if (!['g', 'ml'].includes(input.basis)) return 'Pick grams or millilitres as the unit';
  const per = isMap(input.per100) ? input.per100 : {};
  for (const k of LEGACY_NUTRIENTS) {
    const v = legacyNumber(per[k]);
    if (v === null) continue;
    if (Number.isNaN(v) || v < 0 || v > LEGACY_LIMIT[k]) return `${LEGACY_LABEL[k]} per 100 must be between 0 and ${LEGACY_LIMIT[k]}`;
  }
  return null;
}
const legacySource = src => {
  if (src?.kind === 'off' && /^\d{8,14}$/.test(String(src.code))) return { kind: 'off', code: String(src.code) };
  if (src?.kind === 'nutritrace' && typeof src.id === 'string' && src.id && src.id.length <= 64) return { kind: 'nutritrace', id: src.id };
  return { kind: 'manual' };
};
/** A cleaned read view. The stored record is never changed by reading it. */
export function readLegacyFood(entry, id) {
  if (legacyFoodProblem(entry)) return null;
  return {
    ...(id != null ? { id } : {}), d: entry.d, meal: entry.meal, name: text(entry.name, 80),
    ...(text(entry.brand, 60) ? { brand: text(entry.brand, 60) } : {}),
    amount: legacyNumber(entry.amount), basis: entry.basis,
    per100: Object.fromEntries(LEGACY_NUTRIENTS.map(k => [k, legacyNumber(entry.per100?.[k])])),
    src: legacySource(entry.src), _ts: Number(entry._ts) || 0,
  };
}

/** Saved-entry values in canonical units. Legacy per-100 values are scaled exactly once. */
export function nutritionValues(entry, kind = 'canonical', supported = true) {
  if (!supported) return {};
  const out = {};
  if (kind === 'legacy') {
    for (let i = 0; i < NUTRIENTS.length; i++) {
      const n = legacyNumber(entry?.per100?.[LEGACY_NUTRIENTS[i]]);
      if (n != null && Number.isFinite(n)) out[NUTRIENTS[i]] = roundAmount(n * legacyNumber(entry.amount) / 100);
    }
  } else {
    for (const k of ALL_NUTRIENTS) if (entry[k] != null) out[k] = entry[k];
  }
  return out;
}

// The API's equivalent of sync-merge.js visibleOptionalEntries. The frontend passes that
// helper's result explicitly; contract tests pin tombstones and restored records in both.
const visibleCanonical = S => list(S?.nutritionEntries).filter(e => isMap(e) && typeof e.id === 'string' && e.id.length > 0 &&
  !['__proto__', 'constructor', 'prototype'].includes(e.id) && !(Number(S?.deleted?.nutritionEntries?.[e.id]) > 0));

/** Days of display rows. `kind` and a namespaced key keep writes in their original collection. */
export function readNutritionDays(S, canonical = visibleCanonical(S), { from = '', to = '9999-12-31', includeUndated = true } = {}) {
  const days = Object.create(null);
  const inWindow = day => day ? day >= from && day <= to : includeUndated;
  for (const entry of canonical) {
    const day = validDay(entry.day) ? entry.day : '';
    // A daily card must not validate every historical entry's timezone and provenance.
    if (!inWindow(day)) continue;
    const supported = canonicalSupported(entry);
    (days[day] ||= []).push({ key: `canonical:${entry.id}`, kind: 'canonical', id: entry.id, day,
      meal: mealOf(entry), entry, supported, nutrients: nutritionValues(entry, 'canonical', supported) });
  }
  const legacy = Object.entries(isMap(S?.foodLog) ? S.foodLog : {})
    .filter(([, entry]) => validDay(entry?.d) && inWindow(entry.d))
    .map(([id, entry]) => readLegacyFood(entry, id)).filter(Boolean)
    .sort((a, b) => MEALS.indexOf(a.meal) - MEALS.indexOf(b.meal) || a._ts - b._ts);
  for (const entry of legacy) (days[entry.d] ||= []).push({ key: `legacy:${entry.id}`, kind: 'legacy', id: entry.id,
    day: entry.d, meal: entry.meal, entry, supported: true, nutrients: nutritionValues(entry, 'legacy') });
  return days;
}

/** Sum known values and count missing ones. Round once after summing, never to display precision. */
export function nutritionTotals(rows, keys = NUTRIENTS) {
  return Object.fromEntries(keys.map(k => {
    let value = 0, unknown = 0;
    for (const row of rows) {
      if (row.nutrients[k] == null) unknown++;
      else value += row.nutrients[k];
    }
    return [k, { value: roundAmount(value), unknown }];
  }));
}
export function optionalNutritionTotals(rows) {
  return Object.fromEntries(Object.entries(nutritionTotals(rows, OPTIONAL_NUTRIENTS)).filter(([, total]) => total.unknown < rows.length));
}
