// Hydration logging (pack Task 3.1): water events in the existing optional-collection merge model
// (sync-merge.js OPTIONAL_COLLECTIONS), beside the food diary, not a second nutrition subsystem.
// mL are positive integers; ids are stable uuids; days are local-day keys like the diary. Consumers
// read through visibleOptionalEntries; deletion is a tombstone, undo a negative stamp, exactly as
// nutrition/diary.js. No fluid targets or medical advice: the goal is the person's own choice.
import { visibleOptionalEntries, highestStamp } from '../sync-merge.js'
import { validDay, localDay, entryId } from './entry.js'

const key = 'hydrationEntries'
const uuid = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i
const MAX_ML = 100000   // bounds input, not guidance
export const MAX_WATER_ML = MAX_ML

// The display unit (IronVane completion, slice 2). What is stored never depends on it: every amount
// and the daily goal (S.waterGoalMl) are whole mL. S.waterUnit, 'ml' or 'floz' (US fluid ounces), only
// decides how an amount is shown and typed, a plain synced setting like S.heatmapMetric (stamped
// per setting by sync-merge.js stampEdits and api/sync-stamps.js, nothing special for it).
export const WATER_UNITS = ['ml', 'floz']
export const ML_PER_FL_OZ = 29.5735295625   // one US fluid ounce, exactly
/** The unit in use: 'floz' only when the setting says so; a missing or unreadable value is 'ml'. */
export const waterUnitOf = S => (S?.waterUnit === 'floz' ? 'floz' : 'ml')
/** A whole-mL amount in `unit` as a number: mL as stored, fl oz to one decimal. */
export const waterShown = (v, unit) => (unit === 'floz' ? Math.round(v / ML_PER_FL_OZ * 10) / 10 : v)
/** The text a field is opened with for a stored amount: the shown number, a trailing .0 left off. */
export const waterFieldText = (v, unit) => String(waterShown(v, unit))

const PLAIN_NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i
/** The finite number a typed text is, or null: nothing empty, no words, no hex, no NaN or Infinity. */
export function waterNumber(text) {
  const s = typeof text === 'number' ? String(text) : typeof text === 'string' ? text.trim() : ''
  if (!PLAIN_NUMBER.test(s)) return null
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}
/**
 * The whole mL a typed amount means in `unit`, or null when it is no amount to log (empty, zero,
 * negative, not a number, over the limit, or a fraction of a mL that rounds to nothing). Fl oz are
 * rounded once, here, to whole mL; mL must already be whole.
 */
export function waterFromInput(text, unit) {
  const n = waterNumber(text)
  if (n === null) return null
  const v = unit === 'floz' ? Math.round(n * ML_PER_FL_OZ) : n
  return Number.isInteger(v) && v > 0 && v <= MAX_ML ? v : null
}
/**
 * What saving a field opened on the stored amount `was` should store: `was` itself when the text is
 * that amount as it is shown (fl oz show one decimal, so typing the shown 8.5 back would turn 250 mL
 * into 251: an edit that changes nothing must not move what is stored), else the mL the text means,
 * or null when it is no amount.
 */
export function waterEdit(was, text, unit) {
  const n = waterNumber(text)
  if (n === null) return null
  if (Number.isInteger(was) && n === waterShown(was, unit)) return was
  return waterFromInput(n, unit)
}
/**
 * The min, max, step and keyboard an amount field carries in `unit`. They are what the browser says
 * when a refused amount asks the field to explain (HydrationCard refuse): everything waterFromInput
 * refuses lies outside them. In fl oz, 0.02 is the first round amount that is at least 1 mL, and
 * 3381.4 the last tenth that is at most MAX_WATER_ML.
 */
export const waterBounds = unit => (unit === 'floz'
  ? { min: 0.02, max: 3381.4, step: 'any', inputMode: 'decimal' }
  : { min: 1, max: MAX_ML, step: 1, inputMode: 'numeric' })

function ml(v) {
  if (typeof v !== 'number' || !Number.isFinite(v) || !Number.isInteger(v) || v <= 0 || v > MAX_ML) throw new Error('range')
  return v
}
const instant = v => typeof v === 'string' && Number.isFinite(Date.parse(v))

export function createWater(input, { now = new Date(), timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone } = {}) {
  new Intl.DateTimeFormat('en', { timeZone }).format(now)
  if (!validDay(input.day)) throw new Error('filing')
  const entry = { id: entryId(), schemaVersion: 1, createdAt: now.toISOString(), createdBy: 'manual', day: input.day, timeZone, ml: ml(input.ml) }
  if (input.day === localDay(now, timeZone)) entry.occurredAt = now.toISOString()
  return entry
}

// Read validation returns the original object; never migrate persisted records on read.
export function normalizeWater(entry) {
  try {
    if (!entry || entry.schemaVersion !== 1 || !uuid.test(entry.id) || !validDay(entry.day)) throw new Error('schema')
    if (typeof entry.timeZone !== 'string') throw new Error('zone')
    new Intl.DateTimeFormat('en', { timeZone: entry.timeZone }).format()
    for (const k of ['createdAt', 'occurredAt']) if (Object.hasOwn(entry, k) && !instant(entry[k])) throw new Error('instant')
    ml(entry.ml)
    return { supported: true, entry }
  } catch { return { supported: false, entry } }
}

export function addWater(S, entry) {
  if (!normalizeWater(entry).supported) throw new Error('unsupported')
  if ((S[key] || []).some(e => e?.id === entry.id)) throw new Error('duplicate')
  S[key] = [...(S[key] || []), entry]
}
export function changeWater(S, id, patch) {
  if (!visibleOptionalEntries(S, key).some(e => e.id === id)) return
  if (Object.hasOwn(patch, 'ml')) ml(patch.ml)
  S[key] = S[key].map(e => e?.id === id ? { ...e, ...(Object.hasOwn(patch, 'ml') ? { ml: patch.ml } : {}) } : e)
}
export function deleteWater(S, id) {
  if (!visibleOptionalEntries(S, key).some(e => e.id === id)) return
  S.deleted = { ...S.deleted, [key]: { ...S.deleted?.[key], [id]: Math.max(Date.now(), highestStamp(S)) + 1 } }
}
// Caller joins available copies before undo. Change visibility only, never field ownership.
export function undoWater(S, id, knownCopies = []) {
  if (!(S[key] || []).some(e => e?.id === id) || !(S.deleted?.[key]?.[id] > 0)) return
  const at = [S, ...knownCopies].reduce((n, copy) => Math.max(n, highestStamp(copy)), Date.now()) + 1
  S.deleted = { ...S.deleted, [key]: { ...S.deleted?.[key], [id]: -at } }
}

export function waterDays(S) {
  const days = Object.create(null)
  for (const entry of visibleOptionalEntries(S, key)) {
    const day = validDay(entry.day) ? entry.day : ''
    ;(days[day] ||= []).push(entry)
  }
  return days
}
export function dailyWater(S, day) {
  const rows = (waterDays(S)[day] || []).map(e => normalizeWater(e))
  let total = 0, count = 0
  for (const { entry, supported } of rows) if (supported) { total += entry.ml; count++ }
  return { ml: total, count }
}