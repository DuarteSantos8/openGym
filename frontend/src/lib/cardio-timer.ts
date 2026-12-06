// A cardio row times its minutes with the same work timer a timed hold uses, but its field is
// minutes, not seconds. The workout screen and the fallback that finishes a timer restored after
// a reload (store/useUI.js) share these conversions, so both paths log the same thing and a row
// never keeps both a distance time and a hold time (lib/finish-workout.js rowLengthMs).
import { settleSpeed } from './distance.js'

export const DEFAULT_CARDIO_MIN = 20

/** A cardio row, as far as the timer reads and writes it. */
export interface CardioRow {
  min?: number | null
  sec?: number | null
  km?: number | null
  speed?: number | null
  done?: boolean
  planMin?: number | null
}

const positive = (n: unknown): number => (Number(n) > 0 ? Number(n) : 0)

/**
 * How many seconds the row's plan asks for: the plan an interrupted timer put aside (`planMin`),
 * else the row's own minutes, else the exercise's, else 20. Never zero, so a timer always runs.
 */
export function cardioPlanSec(row: CardioRow | null | undefined, targetMin?: number | null): number {
  const min = positive(row?.planMin) || positive(row?.min) || positive(targetMin) || DEFAULT_CARDIO_MIN
  return Math.max(1, Math.round(min * 60))
}

/**
 * Writes what the timer actually spent back to the row as whole minutes (at least one), drops any
 * seconds a hold may have left there, and works the speed out again when the row carries a
 * distance. Mutates and returns the row.
 */
export function logCardioElapsed<T extends CardioRow>(row: T | null | undefined, elapsedSec: number | null | undefined): T | null | undefined {
  if (!row) return row
  row.min = Math.max(1, Math.round((Number(elapsedSec) || 0) / 60))
  delete (row as CardioRow).sec
  if (positive(row.km) > 0) settleSpeed(row)
  return row
}

/**
 * Puts the plan aside when a timer is interrupted, so the next Start still asks for the planned
 * minutes while the row keeps the partial time. The row's own minutes are preferred: a duration
 * edited while the timer ran is the new plan, not the one the timer was started with. Does
 * nothing once the row is finished.
 */
export function holdCardioPlan<T extends CardioRow>(row: T | null | undefined, planSec: number | null | undefined): T | null | undefined {
  if (!row || row.done || row.planMin != null) return row
  const edited = positive(row.min)
  const started = Math.round((Number(planSec) || 0) / 60)
  row.planMin = Math.max(1, edited || started || DEFAULT_CARDIO_MIN)
  return row
}
