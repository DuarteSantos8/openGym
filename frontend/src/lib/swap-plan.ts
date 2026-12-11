import { pickedExerciseConfig, modeOf, isPerSide } from './history.ts'
import type { StartState } from '../types/history.ts'
// A free swap in a running workout (sheets.jsx swapActiveWorkoutExercise, Discord): the exercise
// picked takes over the slot's job, so it opens at the slot's planned sets, reps (or range) and
// rest instead of a generic 3 x 10. A planned backup already did (routine-backups.js
// backupSlotConfig).
//
// Only between the same kind of work: reps to reps, a hold to a hold. Anything else (reps to a
// hold, to cardio or to metres) opens at the new exercise's own start, as before. The weight is
// never carried from a different exercise: it stays the new one's own (its last time, or what its
// progression says), which buildSessionEntry works out as it always did.

type Config = Record<string, unknown>

const positive = (v: unknown): number | null => {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? n : null
}

/**
 * What `id` opens at when it is swapped into `slot` (the slot's planned config with its `id`,
 * session-start.js plannedConfigOf): the new exercise's own start (pickedExerciseConfig) with the
 * slot's sets, reps or seconds, rep range and rest, where the kinds of work match.
 */
export function freeSwapConfig (slot: Config | null | undefined, id: string, S: StartState | null | undefined): Config {
  const start: Config = pickedExerciseConfig(id, undefined, S)
  if (!slot) return start
  const from = modeOf(slot)
  const to = modeOf({ ...start, id })
  if (from !== to || (to !== 'reps' && to !== 'time')) return start
  const out: Config = { ...start }
  const sets = positive(slot.sets)
  if (sets) out.sets = Math.round(sets)
  if (to === 'reps') {
    // A per-side exercise counts both sides in its reps (history.js isPerSide): 10 a side is 20.
    const k = isPerSide(slot) === isPerSide(out) ? 1 : isPerSide(out) ? 2 : 0.5
    const each = (v: unknown) => { const n = positive(v); return n ? Math.max(1, Math.round(n * k)) : null }
    const reps = each(slot.reps)
    if (reps) {
      out.reps = reps
      const min = each(slot.repsMin)
      if (min && min < reps) out.repsMin = min
      else delete out.repsMin
    }
  } else {
    const sec = positive(slot.sec)
    if (sec) out.sec = Math.round(sec)
  }
  // The slot's rest after each set: its own time, or its "No timer". None of its own: the default.
  delete out.restSec
  delete out.restOff
  const rest = positive(slot.restSec)
  if (rest) out.restSec = Math.round(rest)
  else if (slot.restOff === true) out.restOff = true
  return out
}
