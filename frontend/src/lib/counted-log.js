// "Don't count for progression" (an exercise's ⋯, the workout's settings, or a routine's own
// switch) stamps the logged entry `noProg`, or the whole workout `excludeFromProgression`
// (history.js `entryExcluded`). Progression and "last time" already skip such entries; the
// statistics pages (Stats, Structural balance) read the log through `countedS` so they skip them
// too: a mobility block or a technique day kept out of progression should not count as training
// volume, 1RM or muscle balance either. Every such entry is left out, a workout with nothing left
// is left out as a whole, and the volume of one that lost an entry is worked out again. History,
// the calendar and the workout's own pages read the log as it is.
//
// A deload is the exception, a deload routine's workouts and a deload week's: they are out of
// progression too (session-start.js), but the routine's switch promises they still show in the
// statistics, and a deload week is training done. The entry says so itself (`noProgBy`,
// session-noprog.js), so the workout stays counted when the switch is turned off, the routine
// is deleted or the deload weeks change. One saved before entries said so counts while its
// routine is still a deload routine.
import { entryExcluded, entryRoutineId, workoutVolume } from './history.ts'

const byS = new WeakMap()

/**
 * `workouts` without the entries kept out of progression (the same array when none is).
 * With `routines` a deload's entries are counted; without, they are left out as well, for a
 * reader that looks for records (the MCP's best 1RMs).
 */
export function countedWorkouts(workouts, routines = null) {
  if (!Array.isArray(workouts)) return []
  const deloads = new Set((routines || []).filter(r => r?.excludeFromProgression === true).map(r => r.id))
  const isDeload = (w, e) => !!routines && (e?.noProgBy === 'deload' || deloads.has(entryRoutineId(w, e)))
  const kept = (w, e) => !entryExcluded(w, e) || isDeload(w, e)
  let changed = false
  const out = []
  for (const w of workouts) {
    const entries = Array.isArray(w?.entries) ? w.entries : []
    const left = entries.filter(e => kept(w, e))
    if (left.length === entries.length) { out.push(w); continue }
    changed = true
    if (!left.length) continue
    out.push({ ...w, entries: left, ...(Number.isFinite(w.vol) ? { vol: workoutVolume({ entries: left }) } : {}) })
  }
  return changed ? out : workouts
}

/** `S` with its workouts counted, the same object while nothing is kept out. Kept per copy of S. */
export function countedS(S) {
  if (!S || typeof S !== 'object') return S
  if (byS.has(S)) return byS.get(S)
  const ws = countedWorkouts(S.workouts, S.routines || [])
  const res = ws === S.workouts ? S : { ...S, workouts: ws }
  byS.set(S, res)
  return res
}

/**
 * A saved workout's records (`w.prs`) without the exercises it kept out of progression (#2138).
 * New workouts never record one (finish-workout.ts sessionPrs); this is for one saved before that,
 * read back in History and by the MCP. An exercise logged twice keeps its record when either entry
 * counted.
 */
export function countedPrs(w) {
  const prs = Array.isArray(w?.prs) ? w.prs : []
  if (!prs.length) return prs
  const entries = Array.isArray(w.entries) ? w.entries : []
  const out = prs.filter(id => {
    const own = entries.filter(e => e && e.id === id)
    return !own.length || own.some(e => !entryExcluded(w, e))
  })
  return out.length === prs.length ? prs : out
}
