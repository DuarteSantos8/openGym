// Trophy recompute for the records period (#69): the PRs (`w.prs`) of every saved workout set again
// from the history before it, the way its finish summary sets them. Optionally only the workouts
// dated in a range (#79): the others keep their PRs, but still count as history. Unlike rebuildPrHistory (which
// only revokes, on purpose, for imports) this one also awards, so it runs only when asked: the
// assign_workouts_gym tool of the MCP server, once a workout has been filed to its gym.
//
// Each entry is read at the place it was done (entryContext: the workout's gym, the entry's brand),
// not at the place the athlete is at today, so a split exercise is held against its own gym's
// history and a non-split one against all of it. The reader is the one the finish summary uses
// (isEntryRecord, which workoutRecords calls), so the two agree.
import { isEntryRecord } from './tenrm.js'
import { entryContext } from './gym-split.js'
import { workoutAt } from './history.ts'
import { stampWorkout } from './sync-merge.ts'

// The exercises one saved workout earns, against the workouts before it (strictly earlier, as
// savedEntryRecords reads them).
function earnedBy(S, w, before, at) {
  const H = { ...S, workouts: before }
  const ids = []
  for (const en of w.entries || []) {
    if (!en || ids.includes(en.id)) continue
    if (isEntryRecord(H, en, entryContext(w, en), at)) ids.push(en.id)
  }
  return ids
}

const sameSet = (a, b) => a.length === b.length && a.every(x => b.includes(x))

/**
 * The records of every saved workout set again, in chronological order (workoutAt). Returns
 * `{ workouts, added, removed }`: `workouts` the same list in its own order, with each workout
 * whose `prs` changed as a new object stamped at `now` (stampWorkout); the rest as they were.
 * `added` / `removed` are `{ date, id }`, one per exercise a workout gains or loses a trophy for.
 * `range` (`{ from, to }`, YYYY-MM-DD, both optional and inclusive) limits the recompute to the
 * workouts dated in it; every other workout keeps its `prs` and still counts as history. Without
 * a range every workout is recomputed. Pure: S is not changed. Running it again on its own result
 * changes nothing.
 */
export function recomputeTrophies(S, now = Date.now(), { from, to } = {}) {
  const list = Array.isArray(S?.workouts) ? S.workouts : []
  const chronological = [...list].sort((a, b) => workoutAt(a) - workoutAt(b))
  const inRange = w => (!from || w?.d >= from) && (!to || w?.d <= to)
  const next = new Map()
  const added = [], removed = []
  chronological.forEach((w, i) => {
    if (!inRange(w)) return
    const at = workoutAt(w)
    const before = chronological.slice(0, i).filter(x => workoutAt(x) < at)
    const earned = earnedBy(S, w, before, at)
    if (earned == null) return
    const had = Array.isArray(w.prs) ? w.prs : []
    if (sameSet(earned, had)) return
    for (const id of earned) if (!had.includes(id)) added.push({ date: w.d, id })
    for (const id of had) if (!earned.includes(id)) removed.push({ date: w.d, id })
    next.set(w, stampWorkout({ ...w, prs: earned }, now))
  })
  return { workouts: list.map(w => next.get(w) || w), added, removed }
}
