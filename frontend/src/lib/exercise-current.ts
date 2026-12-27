// The current value of every exercise ever logged, for Stats' Exercise progress: what its picker
// shows beside each name and sorts by. One pass over the log, newest workout first, that leaves an
// exercise alone once it has its value; asked one exercise at a time, each walked the history on
// its own (idea and first version of keeping it between renders: @cubetes, #2149).
import { metricEntriesForExercise, bestWeightForEntry, completedRepsOf } from './history.ts'
import { betterWeight } from './exercises.ts'
import { currentDbLoads, workoutAs } from './dumbbells.ts'
import { toSpeed } from './speed.js'
import { gymStandingAll } from './gym-split.js'
import type { Entry, SetRow, State, Workout } from '../types/model.ts'

/** What one workout holds of an exercise: its latest metric, the entries logged in it, their rows and the best load. */
export interface MetricData { mode: string | null; entries: { entry: Entry; mode: string | null; rows: SetRow[] }[]; rows: SetRow[]; best: number }

/** `meaning`: how the exercise's dumbbell weights are read now (lib/dumbbells.ts currentDbLoad). */
export function metricDataOf(workout: Workout, id: string, meaning: string | null | undefined): MetricData {
  const all = metricEntriesForExercise(workoutAs(workout, id, meaning), id)
  const mode = all.at(-1)?.mode || null
  const entries = all.filter(item => item.mode === mode)
  const best = mode === 'reps' ? entries.reduce((value, item) => {
    const candidate = bestWeightForEntry(item.entry)
    if (!(candidate > 0)) return value
    return value > 0 ? betterWeight(id, value, candidate) : candidate
  }, 0) : 0
  return { mode, entries, rows: entries.flatMap(item => item.rows), best }
}

/** The value (`mx`) and what it is: a load in the profile's unit, reps, seconds, metres or a speed. */
export interface ExerciseCurrent { mx: number; of: 'load' | 'reps' | 'time' | 'distance' | 'cardio' }

/**
 * { first, current }: `first` has each logged id with its oldest entry, in the order they were first
 * done; `current` its value from the latest workout that has one. An exercise without any is not in it.
 */
export function exerciseCurrents(S: Pick<State, 'workouts'> & Partial<State>, speedUnit: string): { first: Map<string, Entry>; current: Map<string, ExerciseCurrent> } {
  const workouts = S.workouts || []
  const first = new Map<string, Entry>()
  for (const w of workouts) for (const e of w.entries) if (!first.has(e.id)) first.set(e.id, e)
  const meant = currentDbLoads(S)
  // One kept per gym stands at what it does where you are, or where it was last done.
  const read: Workout[] = (gymStandingAll(S) as State).workouts || []
  const current = new Map<string, ExerciseCurrent>()
  for (let i = workouts.length - 1; i >= 0 && current.size < first.size; i--) {
    const w = read[i]!
    for (const id of new Set(w.entries.map(e => e.id))) {
      if (current.has(id)) continue
      const { mode, rows, best } = metricDataOf(w, id, meant.get(id))
      if (!mode) continue
      const mx = mode === 'reps' ? best
        : Math.max(0, ...rows.map(s => (mode === 'cardio' ? toSpeed(s.speed || 0, speedUnit) : mode === 'time' ? (s.sec || 0) : mode === 'distance' ? (s.m || 0) : (s.w || 0))))
      if (mx > 0) { current.set(id, { mx, of: mode === 'reps' ? 'load' : mode as ExerciseCurrent['of'] }); continue }
      // Unloaded reps work still has a current figure, its rep count. Without this the whole
      // picker label went blank and the exercise sorted to the bottom as if it had no history.
      const reps = mode === 'reps' ? Math.max(0, ...rows.map(completedRepsOf)) : 0
      if (reps > 0) current.set(id, { mx: reps, of: 'reps' })
    }
  }
  return { first, current }
}
