// Record plates in "Your rack" (kinetic/Rack.jsx): the standing weight record of each exercise,
// read from the `prs` a workout saved, the same list the trophy in History reads.
import { prLoad } from './anniversaries.js'
import { currentDbLoad, workoutAs } from './dumbbells.js'
import { statsS } from './stats-exclude.js'

/**
 * `[{ exId, load, w }]`, newest record first, one per exercise: `w` the workout that set it and
 * `load` its best work set there, read in the exercise's current meaning for a dumbbell weight
 * (lib/dumbbells.js), as the history sheet reads it. An exercise left out of statistics (R10) has none.
 */
export function recordPlates(S, limit = 8) {
  const list = (statsS(S)?.workouts || []).filter(w => w?.d)
    .sort((a, b) => b.d.localeCompare(a.d) || (b.end || 0) - (a.end || 0))
  const seen = new Set(), out = []
  for (const w of list) {
    for (const exId of new Set(Array.isArray(w.prs) ? w.prs : [])) {
      // A "40 total" is the 20 each it was once the exercise reads per bell, so the plate does not
      // disagree with the record shown elsewhere. As-entered weights are never converted.
      const load = seen.has(exId) ? 0 : prLoad(workoutAs(w, exId, currentDbLoad(S, exId)), exId)
      if (!(load > 0)) continue
      seen.add(exId)
      out.push({ exId, load, w })
      if (out.length >= limit) return out
    }
  }
  return out
}

/**
 * The workout a plate stands for, as the log keeps it. The rack on the Progress screen is drawn from
 * the statistics' view of the log (lib/counted-log.js), which leaves out the exercises kept out of
 * progression or of statistics, while the workout's own page shows every exercise that was done.
 * `w` itself when the log holds no other copy of it.
 */
export const asLogged = (S, w) =>
  (S?.workouts || []).find(x => x.id === w.id && x.d === w.d && (x.start || 0) === (w.start || 0)) || w
