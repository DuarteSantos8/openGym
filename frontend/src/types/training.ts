// Types for the training libraries (lib/workout-model.ts, format, onerm, progression, history):
// the shapes those files build and read beyond the profile document in model.ts.
import type { Cluster, Drop, SetRow } from './model.ts'

/** A per-side row's two limbs (issue #60). */
export type Side = 'L' | 'R'

/** One limb of a per-side row, as lib/workout-model.ts sideOf normalises it. */
export interface SideRow extends SetRow {
  w: number
  r: number
  done: boolean
  /** 'manual' once the user changed this side's load by hand. */
  weightOrigin?: string
  drops?: Drop[]
  clusters?: Cluster[]
}

/** A row that logs each side on its own: `sides.L` and `sides.R` both present. */
export type SideSetRow = SetRow & { sides: { L: SetRow; R: SetRow } }

/** A row, or nothing at all: what callers hand the row helpers. */
export type MaybeRow = SetRow | null | undefined

/** A drop's weight grid: the exercise's weight step, or a function snapping onto owned plates. */
export type DropGrid = number | ((w: number) => number) | null | undefined

/** An exercise as the name helpers read it (lib/i18n-core.js): its id and stored name. */
export interface ExerciseLike { id?: string; n?: string; [key: string]: unknown }
