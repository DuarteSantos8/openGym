// "Don't count for progression" (an exercise's ⋯, the workout's settings, or a routine's own
// switch) stamps the logged entry `noProg`, or the whole workout `excludeFromProgression`
// (history.js `entryExcluded`). Progression and "last time" already skip such entries; the
// statistics pages (Stats, Structural balance) read the log through `countedS` so they skip them
// too: a mobility block or a technique day kept out of progression should not count as training
// volume, 1RM or muscle balance either. Every such entry is left out, a workout with nothing left
// is left out as a whole, and the volume of one that lost an entry is worked out again. History,
// the calendar and the workout's own pages read the log as it is.
//
// A deload routine's workouts are the exception: the routine stamps `noProg` on every exercise
// it starts (session-start.js), but its switch promises they still show in the statistics, and
// a deload week is training done. An entry whose routine is still a deload routine is counted.
//
// A mobility or cool-down block (N19, workout-model.js isRecoveryBlockEntry) is left out even in a
// deload routine's workout: the deload's sets are training done, a stretch is not.
//
// An exercise left out of statistics and records (R10, lib/stats-exclude.js) is left out here as
// well, after the rest: its workouts stay, even with nothing left in them, because a workout done
// is still a workout done. `trainingS` is the log without that last step, for what reads the
// training the body did (recovery and fatigue on the Stats screen).
import { entryExcluded, entryRoutineId, workoutVolume } from './history.js'
import { isRecoveryBlockEntry } from './workout-model.js'
import { statsS } from './stats-exclude.js'

const byS = new WeakMap()

/**
 * `workouts` without the entries kept out of progression (the same array when none is).
 * `routines` tells a deload routine's entries apart, which are counted.
 */
export function countedWorkouts(workouts, routines = []) {
  if (!Array.isArray(workouts)) return []
  const deloads = new Set((routines || []).filter(r => r?.excludeFromProgression === true).map(r => r.id))
  const kept = (w, e) => !isRecoveryBlockEntry(e) && (!entryExcluded(w, e) || deloads.has(entryRoutineId(w, e)))
  let changed = false
  const out = []
  for (const w of workouts) {
    const entries = Array.isArray(w?.entries) ? w.entries : []
    const left = entries.filter(e => kept(w, e))
    if (left.length === entries.length) { out.push(w); continue }
    changed = true
    if (!left.length) continue
    // A volume saved as text (an old backup) is a number too, so it is worked out again like any
    // other; the same test as stats-exclude.js statsWorkouts and units.js convSession use.
    const usable = w.vol != null && w.vol !== '' && Number.isFinite(Number(w.vol))
    out.push({ ...w, entries: left, ...(usable ? { vol: workoutVolume({ entries: left }) } : {}) })
  }
  return changed ? out : workouts
}

/**
 * `S` with its workouts counted, exercises left out of statistics included: the same object while
 * nothing is kept out. Kept per copy of S.
 */
export function trainingS(S) {
  if (!S || typeof S !== 'object') return S
  const hit = byS.get(S)
  if (hit && hit.ws === S.workouts && hit.rs === S.routines) return hit.res
  const ws = countedWorkouts(S.workouts, S.routines)
  const res = ws === S.workouts ? S : { ...S, workouts: ws }
  byS.set(S, { ws: S.workouts, rs: S.routines, res })
  return res
}

/** `S` as the statistics read it: counted, and without the exercises left out of statistics. */
export const countedS = S => statsS(trainingS(S))
