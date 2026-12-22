// A finished workout as a Garmin .fit activity (#447), for Garmin Connect's "Import Data".
//
// The encoder and the messages live in api/integrations/fit.js, shared with the Strava upload so
// that both write the same file; this side turns the app's workout into the items it places.
//
// openGym keeps a tick time per set (`at`, since v1.3.x), not a start and an end, so when a set
// started is estimated from how long it lasts: its minutes or seconds when it has them, a few
// seconds a rep when it does not. Workouts from before the tick was kept spread their sets over
// the session. The heart rate goes in when the watch or the health hub measured one (per set
// and for the session, lib/heart-rate.js); no calories, openGym never had them.
import { exOr } from './exercises.ts'
import { modeOf, workoutAt } from './history.ts'
import { isSideSet, dropsOf } from './workout-model.ts'
import { encodeFit, activityFitMessages, fitItem, fitSerial } from '../../../api/integrations/fit.js'

export {
  FIT_EPOCH_OFFSET, fitTime, fitCrc, BASE, encodeFit, MSG, SPORT, SUB_SPORT, CATEGORY, fitCategory, cardioSport,
} from '../../../api/integrations/fit.js'

// One FIT "set" per thing that was done: a straight set, each side of a per-side set, and each
// drop of a drop set (right after its set, with no rest in between).
function itemsOf(w, exOf) {
  const items = []
  ;(w?.entries || []).forEach(entry => {
    if (!entry?.id) return
    const ex = exOf(entry.id)
    const mode = modeOf({ ...(entry.target || {}), id: entry.id })
    const push = (row, at, chained) => {
      const item = fitItem(row, { ex, mode, at, chained })
      if (item) items.push(item)
    }
    for (const s of entry.sets || []) {
      if (!s) continue
      const rows = isSideSet(s) ? [s.sides.L, s.sides.R].filter(x => x?.done === true) : s.done === true ? [s] : []
      for (const row of rows) {
        push(row, Number.isFinite(row.at) ? row.at : s.at, false)
        for (const d of dropsOf(row)) if (Number(d?.r) > 0) push({ ...d, w: Number(d.w) || 0 }, null, true)
      }
    }
  })
  return items
}

/**
 * The FIT messages for a finished workout `w`. `unit` is the profile's weight unit (weights are
 * stored in it, FIT wants kilograms), `version` the app's ("1.4.0"), `exOf(id)` the exercise.
 */
export function workoutFitMessages(w, { unit = 'kg', version = '', exOf = exOr } = {}) {
  const startMs = workoutAt(w)
  if (!Number.isFinite(startMs)) throw new Error('This workout has no date')
  return activityFitMessages(itemsOf(w, exOf), { startMs, endMs: w?.end, unit, version, serial: fitSerial(w?.id ?? startMs), hr: w?.hr })
}

/** The finished workout `w` as the bytes of a .fit file. Options as workoutFitMessages. */
export const workoutFit = (w, options) => encodeFit(workoutFitMessages(w, options))

/** "opengym-2026-10-09-1830.fit": the day and the start time, so two sessions a day stay apart. */
export function fitFileName(w) {
  const d = new Date(workoutAt(w))
  if (!Number.isFinite(d.getTime())) return 'opengym-workout.fit'
  const p = n => String(n).padStart(2, '0')
  return `opengym-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.fit`
}
