// Stats → Lifts → Records (1.4.9): every lift with its heaviest set and its best estimated 1RM.
//
// The numbers are the exercise page's, worked out by its own code: the best load is bestWeightFor,
// the estimate best1RM with the profile's formula, each in the exercise's own unit and in the
// meaning its dumbbell weights are read in now. Of equally heavy sets it is the one with the most
// reps as shown (mostRepsAt), as in the page's rep records: 8 straight reps beat a cluster set of
// 3 + 3 + 3, and 12 on one side beat 9 and 10. Like that page it reads the whole log, workouts kept
// out of progression included. A list of bests, not of when a trophy was handed out: how new
// records are counted (lib/finish-workout.ts, lib/set-records.js) is not touched or read here.
import { bestWeightFor, bestWeightForEntry, completedRepsOf, metricModeForEntry, metricRowsForEntry, workoutAt } from './history.ts'
import { bestSetFor, bestTickedLoad } from './exercise-history.js'
import { best1RM, oneRmRepsOf } from './onerm.ts'
import { currentDbLoad, entryAs } from './dumbbells.ts'
import { exView } from './ex-unit.js'
import { isSideSet } from './workout-model.ts'
import { gymStandingAll } from './gym-split.js'
import type { ISODate, SetRow, State, Workout } from '../types/model.ts'
import type { Best1RM } from '../types/training.ts'

export interface LiftRecord {
  id: string
  /** The unit the exercise's weights are shown in. */
  unit: string
  /** The heaviest load (on an assistance machine the least help); 0 for a lift never loaded. */
  weight: number
  /** The reps done with it, null when only the load was kept (old records). */
  reps: number | null
  d: ISODate
  e1rm: Best1RM | null
  /** How many workouts it was in: the lifts you do most come first. */
  sessions: number
}

// The reps of the best set: of a per-side one the better ticked side at that load, of a rest-pause
// or cluster set what the 1RM reads. A lift without a load counts all its reps, as its page does.
function repsAt(id: string, set: SetRow, weight: number): number {
  if (!(weight > 0)) return completedRepsOf(set)
  if (!isSideSet(set)) return Math.round(oneRmRepsOf(set))
  return Math.max(0, ...[set.sides.L, set.sides.R].filter(x => x?.done === true && Number(x.w) === weight).map(x => Math.round(oneRmRepsOf(x))))
}

// Of the sets at the best load the one with the most reps as shown, the first one done on a tie.
// bestSetFor settles that tie on every rep of the row, both sides and all mini-sets together, which
// is not the number written beside the weight.
function mostRepsAt(id: string, weight: number, workouts: Workout[], as: ReturnType<typeof currentDbLoad>): { d: ISODate; reps: number } | null {
  let best: { d: ISODate; reps: number; t: number } | null = null
  for (const w of workouts) for (const e of w.entries || []) {
    if (e?.id !== id) continue
    for (const set of metricRowsForEntry(entryAs(e, as), 'reps')) {
      if (bestTickedLoad(id, set) !== weight) continue
      const reps = repsAt(id, set, weight), t = workoutAt(w)
      if (!best || reps > best.reps || (reps === best.reps && t < best.t)) best = { d: w.d, reps, t }
    }
  }
  return best
}

function recordOf(S: State, id: string, workouts: Workout[]): LiftRecord | null {
  // Only the workouts that hold the lift, with its entries alone, so a long log is walked once and
  // not once per lift.
  const V = exView({ ...S, workouts, routines: [], bodyweight: [], active: null } as State, id) as State
  const as = currentDbLoad(V, id)
  const weight = bestWeightFor(V, id, as)
  const topOf = (ws?: Workout[]) => bestSetFor(ws ? { ...V, workouts: ws } : V, id, 'reps', as) as { d: ISODate; set: SetRow } | null
  // Among the workouts that reached the best load, which is all it can be; that saves most of the walk.
  const reached = weight > 0 ? (V.workouts || []).filter(w => (w.entries || []).some(e => e?.id === id && bestWeightForEntry(entryAs(e, as)) === weight)) : undefined
  const top = topOf(reached) || topOf()
  const base = { id, unit: V.unit === 'lb' ? 'lb' : 'kg', weight, sessions: workouts.length }
  if (top && (!(weight > 0) || bestTickedLoad(id, top.set) === weight)) {
    const most = reached && mostRepsAt(id, weight, reached, as)
    const reps = most ? most.reps : repsAt(id, top.set, weight)
    return weight > 0 || reps > 0 ? { ...base, reps, d: most ? most.d : top.d, e1rm: best1RM(V, id) } : null
  }
  // The best load came without its reps: an old record that kept only the top weight, or a loaded
  // hold heavier than any set with reps. That weight then, on the day it was first reached. What was
  // only ever held or carried is not a lift with reps, and is left out.
  let first: Workout | null = null
  for (const w of V.workouts || []) for (const e of w.entries || []) {
    if (e?.id !== id || (!top && metricModeForEntry(e) !== 'reps') || bestWeightForEntry(entryAs(e, as)) !== weight) continue
    if (!first || workoutAt(w) < workoutAt(first)) first = w
  }
  return first && weight > 0 ? { ...base, reps: null, d: first.d, e1rm: best1RM(V, id) } : null
}

/** Every lift with a record, the ones you do most first. */
export function liftRecords(full: State): LiftRecord[] {
  // An exercise kept per gym has a best at each: the one of the gym you are at, or of the last one.
  const S = gymStandingAll(full) as State
  const by = new Map<string, Workout[]>()
  for (const w of S?.workouts || []) {
    for (const id of new Set((w?.entries || []).map(e => e?.id).filter(Boolean))) {
      const own = { ...w, entries: w.entries.filter(e => e?.id === id) }
      const list = by.get(id)
      if (list) list.push(own); else by.set(id, [own])
    }
  }
  const out: LiftRecord[] = []
  for (const [id, workouts] of by) { const r = recordOf(S, id, workouts); if (r) out.push(r) }
  return out.sort((a, b) => b.sessions - a.sessions)
}
