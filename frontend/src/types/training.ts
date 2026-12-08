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

/** The seven single formulas lib/onerm.ts knows. */
export type OneRmFormulaName = 'epley' | 'brzycki' | 'lombardi' | 'oconner' | 'mayhew' | 'wathan' | 'lander'
/** A formula a profile can pick: one of the seven, or 'weighted' for their blend. */
export type OneRmFormula = OneRmFormulaName | 'weighted'
/** A load and rep count to an estimated one-rep max. */
export type OneRmFn = (w: number, r: number) => number

/** The set an estimate came from (lib/onerm.ts bestSetOf). */
export interface BestSet { est: number; w: number; r: number }
/** One point of the e1RM trend: a workout's best estimate. */
export interface E1rmPoint { t: number; d: string; y: number; w: number; r: number; bw?: number }
/** The all-time best estimate, with when it was set. */
export interface Best1RM extends BestSet { d: string; t: number }
/** A finished entry's estimate that beat history, with the best before it (0 for none). */
export interface OneRmRecord extends BestSet { prev: number }
