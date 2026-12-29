// How far a ticked set landed from what the plan asked of it. A hint for the screen only: it reads
// the session's own target (session-start.js) and never changes a number or a progression.
import type { Entry, SetRow } from '../types/model.ts'
import type { ExerciseCfg } from '../types/training.ts'
import { modeOf, isPerSide } from './history/modes.ts'
import { isClusterSet, isFailureSet, isRestPauseSet, isSideSet, isWarmupRow } from './workout-model.ts'
import { backoffAt } from './backoff.js'
import { isPyramid } from './pyramid.js'

export type DiffField = 'w' | 'r' | 'sec' | 'm'
/** `by` is the distance to the nearest end of the plan, `lo` to `hi` what it asked for. */
export interface FieldDiff { by: number; lo: number; hi: number }
export type PlanDiff = Partial<Record<DiffField, FieldDiff>>

interface Options {
  /** One side of a set logged left and right. */
  side?: 'L' | 'R'
  /** The profile opens rows at the last session (session-start.js startsFromLast): then only what
   *  the progression itself decided is a plan. */
  fromLast?: boolean
}

export function planDiff(entry: Entry | null | undefined, i: number, { side, fromLast }: Options = {}): PlanDiff {
  const set = entry?.sets?.[i], t = entry?.target as ExerciseCfg | undefined, planned = entry?.planned as Partial<ExerciseCfg> | undefined
  // Rows set for the day by a coach (#972) carry no plan of their own, bursts share one total.
  if (!set || !t || !planned || entry!.sessionTarget || isWarmupRow(set) || isRestPauseSet(set) || isClusterSet(set)) return {}
  const row = (side && isSideSet(set) ? set.sides[side] : set) as SetRow
  const mode = modeOf({ ...t, id: entry!.id })
  if (!row.done || mode === 'cardio') return {}
  // The set's place among the work sets; a timed hold per side is two rows of one set. One added
  // on top of the plan has nothing to be held to.
  const at = entry!.sets!.slice(0, i).filter(s => !isWarmupRow(s)).length
  const k = set.side ? Math.floor(at / 2) : at
  const pyramid = isPyramid(t) ? t.pyramid as unknown[] : null
  const rowReps = Array.isArray(t.rowReps) ? t.rowReps as unknown[] : null
  const count = pyramid?.length || rowReps?.length || Number(t.sets) || 0
  if (k >= count) return {}

  const out: PlanDiff = {}
  const check = (f: DiffField, lo: unknown, hi: unknown = lo) => {
    const v = Number(row[f]) || 0, a = Number(lo) || 0, b = Number(hi) || 0
    const by = v < a ? v - a : v > b ? v - b : 0
    if (a > 0 && v > 0 && Math.abs(by) > 0.05) out[f] = { by: Math.round(by * 100) / 100, lo: a, hi: b }
  }
  const chosen = entry!.plan as { weight?: number | null; reps?: number | null; policy?: string } | undefined
  if (!fromLast || chosen?.weight != null) {
    const own = (list: unknown) => (Array.isArray(list) ? Number(list[k]) || 0 : 0)
    check('w', own(t.rowWeights) || (pyramid && own(t.pyramidWeight)) || (Number(t.backoffStep) > 0 ? backoffAt(t.weight, k, t.backoffStep) : t.weight))
  }
  if (mode === 'time') check('sec', t.sec)
  if (mode === 'distance') check('m', t.m)
  if (mode === 'reps' && (!fromLast || chosen?.reps != null)) {
    const exact = pyramid ? pyramid[k] : rowReps?.[k], today = Number(t.reps) || 0
    let lo = Number(exact ?? (Number(planned.repsMin) > 0 ? Math.min(Number(planned.repsMin), today) : today)) || 0
    let hi = exact != null ? lo : Math.max(today, Number(planned.repsMin) > 0 ? Number(planned.reps) || 0 : 0)
    // Reps of a side-by-side exercise are planned for both sides together, the odd one on the left.
    if (side && isPerSide(t)) { const half = side === 'L' ? Math.ceil : Math.floor; lo = half(lo / 2); hi = half(hi / 2) }
    // "As many as you can" has no upper end: a set to failure, Greyskull's last set.
    if (isFailureSet(set) || (chosen?.policy === 'greyskull' && k === count - 1)) hi = Infinity
    check('r', lo, hi)
  }
  return out
}
