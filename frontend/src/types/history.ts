// Types for lib/history.ts and its modules (lib/history/*): the shapes they build beyond the
// profile document in model.ts and the training types in training.ts.
import type { ISODate, Routine, SetMode, SetRow, State, Workout } from './model.ts'

/** The last counting session of an exercise (lib/history/lookups.ts lastEntryFor). */
export interface LastEntry {
  d: ISODate
  /** The done work sets only. */
  sets: SetRow[]
  /** Every work set in its place, done or not: for pairing a set with the same numbered set. */
  workSets?: SetRow[]
  /** What the session prescribed; null for workouts older than targets. */
  target: Record<string, unknown> | null
  /** The routine it was planned by, when it was. */
  rid?: string
  planned?: Record<string, unknown>
  /** The entry's warm-up rows, done or not. */
  warmups?: SetRow[]
  /** Per-side timed holds: how many sets the rows made (an L and R row are one set). */
  sideTimeSets?: number
}

/** The next day with something to train (lib/history/day-plan.ts nextTrainingDay). */
export interface NextTrainingDay {
  iso: ISODate
  weekday: number
  routines: Routine[]
  routine: Routine | undefined
}

/** A saved session's section: one routine's entries, and their superset units (sessionSections). */
export interface SessionSection {
  rid: string | null
  items: number[]
  units: number[][]
}

/** How buildSets builds an exercise's rows (lib/history/build-sets.ts). */
export interface BuildOptions {
  /** The exercise's loading step for warm-up rungs: a number, the dumbbells owned, or a plate grid. */
  step?: WarmupStep
  /** The routine the rows are for: its own last session comes first (#216). */
  rid?: string | null
  /** Freestyle: keep reproducing what you did last time. */
  preferLast?: boolean
  /** A deload: the routine's own prescription, not history. */
  useTarget?: boolean
  /** A planned session opens at the routine's own reps (#275). */
  planReps?: boolean
  /** A planned session set to start from your last one (#1581). */
  fromLast?: boolean
  [key: string]: unknown
}

/** A warm-up rung's grid: a step, the dumbbells owned, or a function onto the gym's plates. */
export type WarmupStep = number | number[] | ((x: number) => number)

/** What reading an exercise's history needs of the profile (lib/history/lookups.ts lastEntryFor). */
export type HistoryState = { workouts?: Workout[]; lastFrom?: string; [key: string]: unknown }

/** What a new exercise's start reads of the profile: its history and its own pick (new-exercise.ts). */
export type StartState = HistoryState & { newExDefaults?: State['newExDefaults'] }

/** A newly added exercise's starting plan (lib/history/new-exercise.ts defaultConfig). */
export type StartConfig = {
  sets: number
  reps?: number
  sec?: number
  m?: number
  /** Cardio: minutes and speed. */
  min?: number
  speed?: number
  weight?: number
  mode?: SetMode
  bodyweight?: boolean
  side?: boolean
}
