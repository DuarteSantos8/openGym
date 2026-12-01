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