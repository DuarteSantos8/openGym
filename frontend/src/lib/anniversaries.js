// Anniversaries (round 2, N6): real moments from the user's own history that fell on one of the
// last few days a year or more ago, "A year ago: squat 100 kg, a record then". Only what the log
// itself says: the first workout, and the weight records saved on a workout (`prs`, the same
// list the trophy in History reads). Idea from Strength Journeys, reimplemented from the
// description; no code copied.
import { isoOf } from './format.js'
import { bestWeightForEntry } from './history.js'
import { betterWeight } from './exercises.js'
import { statsS } from './stats-exclude.js'

/** How many days back from today count: today and the six before it. */
export const ANNIVERSARY_DAYS = 7

/**
 * The best work set of exercise `exId` in workout `w`, 0 when none carries weight. A merged or
 * repeated exercise can have several entries in one workout: every occurrence is compared, in
 * the exercise's own load order (least help for assisted lifts).
 */
export function prLoad(w, exId) {
  let top = 0
  for (const entry of w.entries || []) {
    if (entry?.id !== exId) continue
    const load = bestWeightForEntry(entry)
    if (load > 0) top = top > 0 ? betterWeight(exId, top, load) : load
  }
  return top
}

const isLeap =y => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0

/**
 * The moments whose day, in an earlier year, is today or one of the `days` - 1 days before it,
 * nearest day first, then the first workout before records, then the longest ago.
 * `[{ kind: 'first' | 'pr', years, ago, d, id, exId?, w? }]`: `ago` days before today, `d` and
 * `id` the workout's, and for a record the exercise and its best work set then (least help on an assistance machine).
 * 29 February counts on the 28th in a year without one.
 */
export function anniversaries(workouts, { now = Date.now(), days = ANNIVERSARY_DAYS } = {}) {
  const list = (Array.isArray(workouts) ? workouts : []).filter(w => w?.d)
  if (!list.length) return []
  const first = list.reduce((a, b) => (b.d < a.d ? b : a))
  const byDay = new Map()
  for (const w of list) {
    const md = w.d.slice(5)
    if (!byDay.has(md)) byDay.set(md, [])
    byDay.get(md).push(w)
  }
  const out = []
  for (let ago = 0; ago < days; ago++) {
    // Calendar days from today's local noon: 24 h steps from just after midnight would land on
    // the wrong day once a daylight-saving change is in the window.
    const day = new Date(now); day.setHours(12, 0, 0, 0); day.setDate(day.getDate() - ago)
    const iso = isoOf(day)
    const year = Number(iso.slice(0, 4)), md = iso.slice(5)
    const hits = [...(byDay.get(md) || []), ...(md === '02-28' && !isLeap(year) ? byDay.get('02-29') || [] : [])]
    const found = []
    for (const w of hits) {
      const years = year - Number(w.d.slice(0, 4))
      if (years < 1) continue
      if (w === first) found.push({ kind: 'first', years, ago, d: w.d, id: w.id })
      for (const exId of new Set(Array.isArray(w.prs) ? w.prs : [])) {
        const top = prLoad(w, exId)
        if (top > 0) found.push({ kind: 'pr', years, ago, d: w.d, id: w.id, exId, w: top })
      }
    }
    found.sort((a, b) => (a.kind === b.kind ? b.years - a.years : a.kind === 'first' ? -1 : 1))
    out.push(...found)
  }
  return out
}

/**
 * The anniversaries of profile `S`, as Home shows them: a record of an exercise left out of
 * statistics and records (R10, lib/stats-exclude.js) is none. Its workouts still count, so the
 * first workout stays one.
 */
export const anniversariesOf = (S, opts) => anniversaries(statsS(S)?.workouts, opts)
