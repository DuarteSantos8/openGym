// Leave an exercise out of statistics and records (round 3, R10): a test lift, a rehab movement or
// a one-off class that would skew the charts. One switch per exercise, off by default, on the
// exercise's own sheet (Setup for this exercise).
//
//   S.exStatsOff = { [exId]: { off: true | false, _ts } }
//
// A stamped map like S.exGoals (lib/sync-merge.js STAMPED_MAPS, api/sync-stamps.js the same), so
// each exercise's choice syncs on its own. Switching it back on is a stamped `off: false`, never a
// deleted key, so it wins over the other device's older `off: true`. No map means nothing is left
// out, which is every profile from before this existed. A merge of two exercises moves the choice
// with the other per-exercise settings (lib/exercise-merge.js MOVE_MAPS).
//
// What it changes is read through `statsS(S)`: the log as the statistics see it, with the
// exercise's entries taken out of every workout (its volume worked out again) and out of the
// records each workout saved (`w.prs`). A workout of nothing but that exercise stays, empty: the
// workout was done, so workout counts and streaks still count it. The readers that use it are the
// Stats screen (through lib/counted-log.js countedS), the records and trophies, plateaus, strength
// levels, Wrapped, the month story, the recap and report, period goals, challenges, the weekly sets
// per muscle and favourite lifts.
//
// What it does not change: the log itself (History, the workout's own page, the exercise's own
// history sheet show the sets, marked as left out), progression and the next weight, and recovery
// and fatigue (the body did the work either way).
import { workoutVolume, sessionVolume, doneUnits } from './history.js'
import { isWarmupRow } from './workout-model.js'

const isMap = v => !!v && typeof v === 'object' && !Array.isArray(v)
export const STATS_OFF_KEY = 'exStatsOff'

/** Whether this exercise is left out of statistics and records. */
export const isStatsExcluded = (S, exId) => {
  const m = S?.exStatsOff
  return exId != null && isMap(m) && isMap(m[exId]) && m[exId].off === true
}

/** The ids left out, or null when none is. */
export function statsExcludedIds(S) {
  const m = S?.exStatsOff
  if (!isMap(m)) return null
  const out = new Set()
  for (const [k, v] of Object.entries(m)) if (isMap(v) && v.off === true) out.add(k)
  return out.size ? out : null
}

/** `map` with the exercise left out (`off` true) or counted again (false), stamped. Never mutates `map`. */
export const withStatsOff = (map, exId, off, now = Date.now()) =>
  ({ ...(isMap(map) ? map : {}), [exId]: { off: off === true, _ts: now } })

/** A saved workout's records (`w.prs`) without the exercises left out. */
export const statsPrs = (S, w) => (Array.isArray(w?.prs) ? w.prs : []).filter(id => !isStatsExcluded(S, id))

/**
 * `workouts` with the entries of the exercises in `ids` taken out, and those exercises out of each
 * workout's `prs`. The same array when nothing changes. A workout left with no entry is kept.
 */
export function statsWorkouts(workouts, ids) {
  if (!Array.isArray(workouts)) return []
  if (!ids || !ids.size) return workouts
  let changed = false
  const out = workouts.map(w => {
    if (!w || typeof w !== 'object') return w
    const entries = Array.isArray(w.entries) ? w.entries : []
    const left = entries.filter(e => !ids.has(e?.id))
    const prs = Array.isArray(w.prs) ? w.prs.filter(id => !ids.has(id)) : null
    const entriesOut = left.length !== entries.length
    const prsOut = prs && prs.length !== w.prs.length
    if (!entriesOut && !prsOut) return w
    changed = true
    const next = { ...w }
    if (entriesOut) {
      next.entries = left
      // A volume saved as text (an old backup) is a number too: it has to go, or a row left empty
      // reads as a volume summary (history.js volumeSummary) and the statistics count what was
      // taken out. The same test as units.js convSession uses for a usable saved volume.
      if (w.vol != null && w.vol !== '' && Number.isFinite(Number(w.vol))) next.vol = workoutVolume({ entries: left })
    }
    if (prsOut) next.prs = prs
    return next
  })
  return changed ? out : workouts
}

/**
 * What this exclusion left out of `workouts` (the profile's own when not given): the exercises
 * (`ids`), their ticked work sets (`sets`), every completed set including warm-ups (`setsAll`),
 * the volume they carried (`volume`) and how many workouts held one (`workouts`). Two set counts,
 * because the two screens count differently: the lifetime totals count work sets only
 * (lib/lifetime.js), while the row a person reads in History counts every completed set
 * (lib/history.js setsDone). Warm-ups count in `volume` only as the totals count them, so this is the
 * difference this exclusion makes between the log and what the statistics show — the one read the
 * exercise's own label and the Stats explanation are both drawn from (B11, B07). It is the whole
 * History-to-Stats gap only while no other policy is at work: an entry kept out of progression
 * (noProg, a mobility or cool-down block) is dropped by the counted log without being one of
 * these. Empty when nothing is left out.
 */
export function excludedTotals(S, workouts) {
  const ids = statsExcludedIds(S)
  const list = Array.isArray(workouts) ? workouts : (S?.workouts || [])
  const seen = new Set()
  let sets = 0, setsAll = 0, volume = 0, touched = 0
  if (ids && ids.size) {
    for (const w of list) {
      if (!w || typeof w !== 'object') continue
      const left = (Array.isArray(w.entries) ? w.entries : []).filter(e => ids.has(e?.id))
      if (!left.length) continue
      touched++
      for (const e of left) {
        seen.add(e.id)
        for (const s of e.sets || []) {
          const n = doneUnits(s)
          setsAll += n
          if (!isWarmupRow(s)) sets += n
        }
      }
      volume += sessionVolume({ ...w, entries: left }, S)
    }
  }
  return { ids: [...seen], sets, setsAll, volume: Math.round(volume * 10) / 10, workouts: touched }
}

// One view per copy of S: the readers ask many times per render. A copy changed in place (a test
// fixture, a draft) is read again: the view is kept only while its workouts and its map are the ones
// it was made from.
const byS = new WeakMap()

/** `S` as the statistics read it: the same object while nothing is left out. */
export function statsS(S) {
  if (!S || typeof S !== 'object') return S
  const hit = byS.get(S)
  if (hit && hit.ws === S.workouts && hit.off === S.exStatsOff) return hit.res
  const ws = statsWorkouts(S.workouts, statsExcludedIds(S))
  const res = ws === S.workouts ? S : { ...S, workouts: ws }
  byS.set(S, { ws: S.workouts, off: S.exStatsOff, res })
  return res
}
