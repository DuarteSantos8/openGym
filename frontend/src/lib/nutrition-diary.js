// The food diary: what you ate, per day and meal, beside your training.
//
//   S.foodLog = { '<id>': { d, meal, name, brand?, amount, basis, per100, src, _ts }, … }
//
// One entry per food eaten. `amount` is in `basis` (g or ml); `per100` is the label's energy and
// macros per 100 of that basis, each a number or null for "the label does not say". `src` is where
// the numbers came from: { kind: 'off', code } for an Open Food Facts barcode, { kind: 'nutritrace',
// id } for a food of the user's NutriTrace library, { kind: 'manual' } for typed in.
//
// It syncs as one of sync-merge.js's STAMPED_MAPS (like dayPhotos): every entry carries its own
// `_ts`, the merge keeps every id either copy has and of an id both have the one edited last. So a
// removal writes a stamped empty entry (`{ _ts }`), never a deleted key: a deleted key would come
// back from the other device's copy at the next sync.
//
// Nothing here estimates. A value the label does not give stays null, and a day's total says how
// many entries it is missing instead of counting them as zero.
//
// This is the old diary. The diary the app writes now is the canonical one (lib/nutrition/diary.js,
// S.nutritionEntries): the food diary card shows both, and a day's total counts what is in both.
// The rows here are read, edited and removed where they are, and no component writes a new one:
// the source-text test in nutrition-diary.test.js keeps it that way.

import { nutritionDays } from './nutrition/diary.js'
import { MEALS, LEGACY_NUTRIENTS as NUTRIENTS, NUTRIENTS as CANONICAL,
  LEGACY_LIMIT as LIMIT, legacyNumber as num, legacyFoodProblem as foodEntryProblem, readLegacyFood as readFood,
  nutritionValues, nutritionTotals } from '../../../api/coach/core/nutrition-read.js'
export { MEALS, LEGACY_NUTRIENTS as NUTRIENTS, LEGACY_AMOUNT_MAX as AMOUNT_MAX,
  legacyFoodProblem as foodEntryProblem, readLegacyFood as readFood } from '../../../api/coach/core/nutrition-read.js'

const isMap = v => !!v && typeof v === 'object' && !Array.isArray(v)
const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

const mapOf = S => (isMap(S?.foodLog) ? S.foodLog : {})
const newId = now => 'f' + now.toString(36) + Math.random().toString(36).slice(2, 8)

/** Writes (or, with an existing `id`, replaces) an entry. Throws on a bad one; returns its id. */
export function addFood(state, input, { now = Date.now(), id = newId(now) } = {}) {
  const problem = foodEntryProblem(input)
  if (problem) throw new Error(problem)
  const clean = readFood({ ...input, _ts: now })
  const { _ts, ...stored } = clean
  if (input.src == null) stored.src = { kind: 'manual' }
  state.foodLog = { ...mapOf(state), [id]: { ...stored, _ts: now } }
  return id
}

/** Removes an entry: a stamped empty one, so the removal wins the next sync. */
export function removeFood(state, id, now = Date.now()) {
  if (!(id in mapOf(state))) return
  state.foodLog = { ...mapOf(state), [id]: { _ts: now } }
}

/** Undo of removeFood: the entry as it was, stamped now so it beats the removal. */
export function restoreFood(state, id, entry, now = Date.now()) {
  const f = readFood(entry)
  if (!f) return
  const { _ts, ...stored } = f
  state.foodLog = { ...mapOf(state), [id]: { ...stored, _ts: now } }
}

/** Every live entry of day `d`, in meal order, then in the order logged. */
export function foodsOn(S, d) {
  return Object.entries(mapOf(S))
    .map(([id, e]) => readFood(e, id))
    .filter(f => f && f.d === d)
    .sort((a, b) => MEALS.indexOf(a.meal) - MEALS.indexOf(b.meal) || a._ts - b._ts)
}

/** The days that have at least one live entry, newest first. */
export function foodDays(S) {
  const days = new Set()
  for (const e of Object.values(mapOf(S))) { const f = readFood(e); if (f) days.add(f.d) }
  return [...days].sort().reverse()
}

/** What one entry gave, at the same precision as the canonical diary's saved-entry values. */
export function nutrientsOf(entry) {
  const values = entry?.nutrients || nutritionValues(entry, entry?.canonical ? 'canonical' : 'legacy', entry?.supported !== false)
  return Object.fromEntries(NUTRIENTS.map((k, i) => [k, values[CANONICAL[i]] ?? null]))
}

/** A day's totals, and per nutrient how many entries had no value for it. */
export function dayTotals(entries) {
  const list = Array.isArray(entries) ? entries : []
  const totals = nutritionTotals(list.map(entry => ({ nutrients: entry?.nutrients ||
    nutritionValues(entry, entry?.canonical ? 'canonical' : 'legacy', entry?.supported !== false) })))
  return { ...Object.fromEntries(NUTRIENTS.map((k, i) => [k, totals[CANONICAL[i]].value])), entries: list.length,
    missing: Object.fromEntries(NUTRIENTS.map((k, i) => [k, totals[CANONICAL[i]].unknown])) }
}

/**
 * The rows of one day: the canonical diary's entries first, then the rows of the old diary.
 *
 * Nothing is hidden. A day that has both keeps both, and the old rows stay where they were.
 */
export function dayRows(S, d) {
  const rows = nutritionDays(S, { from: d, to: d, includeUndated: false })[d] || []
  // Unsupported records stay opaque: coercing an arbitrary saved value can throw.
  const createdAt = row => typeof row.entry.createdAt === 'string' ? row.entry.createdAt : ''
  const canonical = rows.filter(row => row.kind === 'canonical')
    .sort((a, b) => createdAt(a).localeCompare(createdAt(b)))
  return [...canonical, ...rows.filter(row => row.kind === 'legacy')].map(row => {
    const e = row.entry
    if (row.kind === 'legacy') return { ...e, key: row.key, nutrients: row.nutrients }
    return { ...e, key: row.key, nutrients: row.nutrients, supported: row.supported, canonical: true,
      name: row.supported ? e.label : null, meal: row.meal,
      ...(row.supported && e.sourceSnapshot?.brand ? { brand: e.sourceSnapshot.brand } : {}),
      amount: row.supported ? e.amountG ?? e.amountMl ?? null : null, basis: e.amountMl != null ? 'ml' : 'g',
      src: { kind: row.supported && e.source === 'open-food-facts' ? 'off' : 'manual' },
    }
  })
}

/**
 * The day's totals for the food diary card: every visible canonical entry of the day,
 * plus every visible row of the old diary.
 *
 * A day kept in both diaries is counted in both. The rows of the old diary are food the person
 * ate, and nothing links them to an entry of the new one, so none of them is left out: a day
 * that gets one new snack on top of what it already had is worth more than the snack. An entry
 * this app cannot read stays visible and contributes unknown counts, never numeric values.
 */
export function dayTotalsFor(S, d) {
  return dayTotals(dayRows(S, d))
}

/** A diary entry from an /api/addons/food answer. Sugar is not kept: the diary tracks the four. */
export function fromLookup(food, { d, meal, amount }) {
  const per = {}
  for (const k of NUTRIENTS) per[k] = num(food?.per100?.[k])
  return {
    d, meal, name: text(food?.name, 80) || 'Unnamed product',
    ...(text(food?.brand, 60) ? { brand: text(food.brand, 60) } : {}),
    amount: num(amount), basis: food?.basis === '100ml' ? 'ml' : 'g', per100: per,
    src: /^\d{8,14}$/.test(String(food?.barcode)) ? { kind: 'off', code: String(food.barcode) } : { kind: 'manual' },
  }
}

/** A diary entry from a /api/integrations/nutritrace/foods food, or null for one the diary cannot
 * weigh: NutriTrace foods in cups, pieces or custom units have no grams without a density, and the
 * diary does not guess one. */
/** Why the diary cannot take a NutriTrace food, or null when it can: 'unweighable' (cups, pieces,
 * custom units: no grams without a density) or 'implausible' (values no food has per 100, as the
 * server judged or as this app judges again with the diary's own limits). */
export function nutriTraceProblem(food) {
  if (!food || food.problem === 'implausible') return 'implausible'
  if (!isMap(food.per100) || (food.basis !== '100g' && food.basis !== '100ml')) return 'unweighable'
  for (const k of NUTRIENTS) {
    const v = num(food.per100[k])
    if (v !== null && (Number.isNaN(v) || v < 0 || v > LIMIT[k])) return 'implausible'
  }
  return null
}

export function fromNutriTrace(food, { d, meal, amount }) {
  if (nutriTraceProblem(food)) return null
  const per = {}
  for (const k of NUTRIENTS) per[k] = num(food.per100[k])
  return {
    d, meal, name: text(food.name, 80) || 'Unnamed food',
    ...(text(food.brand, 60) ? { brand: text(food.brand, 60) } : {}),
    amount: num(amount), basis: food.basis === '100ml' ? 'ml' : 'g', per100: per,
    src: { kind: 'nutritrace', id: String(food.id).slice(0, 64) },
  }
}
