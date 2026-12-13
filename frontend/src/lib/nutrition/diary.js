import { visibleOptionalEntries, highestStamp } from '../sync-merge.js'
import { NUTRIENTS, ALL_NUTRIENTS, OPTIONAL_NUTRIENTS, MEALS, createEntry, entryAmount, normalizeEntry, editEntry, roundAmount, validDay } from './entry.js'
import { isoOf, startOfWeek, weekKey, weekStartOf } from '../format.js'
const key = 'nutritionEntries'
export function addEntry(S, entry) {
  if (!normalizeEntry(entry).supported) throw new Error('unsupported')
  if ((S[key] || []).some(e => e?.id === entry.id)) throw new Error('duplicate')
  S[key] = [...(S[key] || []), entry]
}
export function changeEntry(S, id, patch) {
  if (!visibleOptionalEntries(S, key).some(e => e.id === id)) return
  S[key] = S[key].map(e => e?.id === id ? editEntry(e, patch) : e)
}
// The amount of an entry, written the way createEntry wants it.
const amountInput = source => {
  const amount = entryAmount(source)
  if (!amount) return {}
  return amount.unit === 'serving'
    ? { ...amount, servingLabel: source.serving.label, servingSize: source.serving.size, servingUnit: source.serving.unit }
    : amount
}
/**
 * A copy of an entry: a new entry of its own, with every nutrient it knows and the same source
 * snapshot, filed on another day or another meal. The copy keeps the time zone of the entry it
 * came from, so the day it lands on means the same thing as the day it was written on.
 *
 * Nothing is written here: the copy is made, and whoever wants it files it like any new entry.
 */
export function copyEntry(S, id, { day, meal, now = new Date() } = {}) {
  const source = visibleOptionalEntries(S, key).find(e => e?.id === id)
  if (!source) throw new Error('missing')
  // An entry this app cannot read is not copied: a copy would say less than the original.
  if (!normalizeEntry(source).supported) throw new Error('unsupported')
  if (!validDay(day)) throw new Error('day')
  if (!MEALS.includes(meal)) throw new Error('meal')
  const input = { label: source.label, day, meal, ...amountInput(source) }
  for (const k of ALL_NUTRIENTS) if (typeof source[k] === 'number') input[k] = source[k]
  const record = createEntry(input, {
    now, timeZone: source.timeZone, source: source.source, externalId: source.externalId,
    contentFingerprint: source.contentFingerprint, sourceSnapshot: source.sourceSnapshot,
  })
  // A copy of a corrected entry is corrected too: its totals are the person's, not the source's.
  if (source.editedFromSource) record.editedFromSource = true
  return record
}
export function deleteEntry(S, id) {
  if (!visibleOptionalEntries(S, key).some(e => e.id === id)) return
  S.deleted = { ...S.deleted, [key]: { ...S.deleted?.[key], [id]: Math.max(Date.now(), highestStamp(S)) + 1 } }
}
// Caller joins available copies before undo. Change visibility only, never field ownership.
export function undoEntry(S, id, knownCopies = []) {
  if (!(S[key] || []).some(e => e?.id === id) || !(S.deleted?.[key]?.[id] > 0)) return
  const at = [S, ...knownCopies].reduce((n, copy) => Math.max(n, highestStamp(copy)), Date.now()) + 1
  S.deleted = { ...S.deleted, [key]: { ...S.deleted?.[key], [id]: -at } }
}
export function diaryDays(S) {
  const days = Object.create(null)
  for (const entry of visibleOptionalEntries(S, key)) {
    const day = validDay(entry.day) ? entry.day : ''
    ;(days[day] ||= []).push(entry)
  }
  return days
}
export function dailyTotals(S, day) {
  return totalsOf((diaryDays(S)[day] || []).map(e => normalizeEntry(e)))
}
/**
 * The optional nutrients of a day, or of one meal: the ones at least one entry knows, with the
 * count of the entries that did not say them. A nutrient no entry of the day knows is left out
 * of the totals altogether: it is unknown, not zero.
 */
export function optionalTotals(S, day, meal = null) {
  const rows = (diaryDays(S)[day] || []).filter(e => meal == null || mealOf(e) === meal).map(e => normalizeEntry(e))
  const out = {}
  for (const k of OPTIONAL_NUTRIENTS) {
    let value = 0, unknown = 0, known = 0
    for (const { entry, supported } of rows) {
      if (!supported || entry[k] == null) unknown++
      else { value += entry[k]; known++ }
    }
    if (known > 0) out[k] = { value: roundAmount(value), unknown }
  }
  return out
}
// The totals of a set of entries: the known numbers added up, and how many entries were
// missing a value for each nutrient. A missing value is never counted as zero.
function totalsOf(rows) {
  return Object.fromEntries(NUTRIENTS.map(k => {
    let value = 0, unknown = 0
    for (const { entry, supported } of rows) {
      if (!supported || entry[k] == null) unknown++
      else value += entry[k]
    }
    return [k, { value: roundAmount(value), unknown }]
  }))
}
// The meal an entry is filed under. An entry that names no meal is a snack.
export const mealOf = entry => (MEALS.includes(entry?.meal) ? entry.meal : 'snack')
// One meal of one day: the same numbers the day sums, over the entries of that meal alone.
export function mealTotals(S, day, meal) {
  const rows = (diaryDays(S)[day] || []).filter(e => mealOf(e) === meal)
  return totalsOf(rows.map(e => normalizeEntry(e)))
}
const addDays = (iso, n) => {
  const d = new Date(iso + 'T12:00:00')
  d.setDate(d.getDate() + n)
  return isoOf(d)
}
// Where the week of a day starts: the day it is given, else the profile's own weekday.
function startOfTheWeek(S, anyDayInWeek, weekStart) {
  if (typeof weekStart === 'number' && Number.isInteger(weekStart) && weekStart >= 0 && weekStart <= 6)
    return validDay(anyDayInWeek) ? isoOf(startOfWeek(anyDayInWeek, weekStart)) : null
  if (validDay(weekStart)) return weekStart
  if (!validDay(anyDayInWeek)) return null
  return weekKey(anyDayInWeek, weekStartOf(S))
}
// The average over the days that were logged, per nutrient. A day without entries is left out of
// it, so the average is per logged day. A day whose entries all lack a nutrient is left out of
// that nutrient's average too: it says nothing about it, and counting it as a zero would pull
// the average down for a food nobody logged. `unknown` counts the entries of those days with no
// value.
function averagesOf(days) {
  return Object.fromEntries(NUTRIENTS.map(k => {
    let value = 0, known = 0, unknown = 0
    for (const day of days) {
      const t = day.totals[k]
      unknown += t.unknown
      if (t.unknown < day.entries) { value += t.value; known++ }
    }
    return [k, { value: known ? roundAmount(value / known) : 0, unknown }]
  }))
}
/**
 * The seven days of the week a day falls in, what was logged on each of them and the average
 * over the days that were logged. `weekStart` may name the first day of the week (an ISO day)
 * or the weekday it starts on (a getDay() index, like the profile's own); without it the
 * profile's weekday decides.
 *
 * A day without entries is reported as not logged and has no totals at all: an empty day is
 * never counted as a day of zero intake, and the average leaves it out. A nutrient is averaged
 * over the logged days that know it: a day whose entries all lack it is left out of that
 * nutrient's average, and only the count of what is missing is kept.
 */
export function weekTotals(S, anyDayInWeek, weekStart) {
  const start = startOfTheWeek(S, anyDayInWeek, weekStart)
  if (!start) return { weekStart: null, days: [], loggedDays: 0, averages: null }
  const byDay = diaryDays(S)
  const days = []
  for (let i = 0; i < 7; i++) {
    const day = addDays(start, i)
    const rows = byDay[day] || []
    days.push({ day, logged: rows.length > 0, entries: rows.length, totals: rows.length ? totalsOf(rows.map(e => normalizeEntry(e))) : null })
  }
  const logged = days.filter(d => d.logged)
  return { weekStart: start, days, loggedDays: logged.length, averages: logged.length ? averagesOf(logged) : null }
}
export function foodSuggestions(S, { query = '', order = 'recent', limit = 8 } = {}) {
  const groups = new Map()
  for (const e of visibleOptionalEntries(S, key)) {
    if (!normalizeEntry(e).supported || !e.label.toLowerCase().includes(query.toLowerCase())) continue
    const name = e.label.toLowerCase()
    const old = groups.get(name)
    const recency = `${e.day}:${e.createdAt || ''}:${e.id}`
    groups.set(name, { count: (old?.count || 0) + 1, recency: !old || recency > old.recency ? recency : old.recency, entry: !old || recency > old.recency ? e : old.entry })
  }
  return [...groups.values()].sort((a, b) => (order === 'frequent' ? b.count - a.count : 0) || (a.recency < b.recency ? 1 : a.recency > b.recency ? -1 : 0)).slice(0, Math.max(0, Math.min(30, limit))).map(x => x.entry)
}
