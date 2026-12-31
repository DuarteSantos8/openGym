// Which later sets follow a weight that is changed tap by tap (#2156). A set follows only when it
// held the same weight as the edited one before the first tap: stepping 100 down to 90 passes the
// 95 of the next set, and matching on every tap picked that set up on the way and dragged it along.
//
// The run lives in memory only. It ends when another set or side is edited, when a set is ticked,
// added, taken out or changes its phase, or when the weight is no longer the one the last tap left
// (a watch, another device). The next change then looks at the rows afresh.
import { isSideSet, isWarmupRow } from './workout-model.ts'
import type { SetRow } from '../types/model.ts'
import type { Side } from '../types/training.ts'

interface Run { key: string; shape: string; last: number | null; rows: number[] }
let run: Run | null = null

const weightOf = (w: unknown): number | null => (w == null || w === '' ? null : Number(w))
// An exercise in its own unit is read back converted, so a hair of difference is the same weight.
const same = (a: number | null, b: number | null): boolean => (a == null || b == null ? a === b : Math.abs(a - b) < 0.02)
const shapeOf = (rows: SetRow[]): string => rows.map(r => (isWarmupRow(r) ? 'w' : 's') + (r.done ? 1 : 0) + (isSideSet(r) ? `${r.sides.L.done ? 1 : 0}${r.sides.R.done ? 1 : 0}` : '')).join()

/**
 * The later rows (by index) that follow this change of row `from` to `value`, with `prev` its weight
 * until now. `entryKey` names the exercise in this workout; `side` the limb of a per-side row.
 */
export function weightFollowers(entryKey: string, rows: SetRow[], from: number, value: number | null | undefined, { prev, side }: { prev?: unknown; side?: Side | null } = {}): number[] {
  const key = [entryKey, from, side || ''].join('|')
  const shape = shapeOf(rows)
  const was = weightOf(prev)
  if (!run || run.key !== key || run.shape !== shape || !same(run.last, was)) {
    const of = (r: SetRow): unknown => (side ? r.sides?.[side]?.w : r.w)
    run = { key, shape, last: was, rows: rows.flatMap((r, j) => (j > from && !isWarmupRow(r) && same(weightOf(of(r)), was) ? [j] : [])) }
  }
  run.last = weightOf(value)
  return run.rows
}

/** Forgets the run, so the next change starts a new one. */
export const endWeightRun = (): void => { run = null }
