// Editing a session's rows: a weight edit cascading down the later sets, and taking a set out,
// copying it, or putting it back.
import { isWarmupRow, isRestPauseSet, firstPartReps, syncSideAggregate, isSideSet, WEIGHT_ORIGIN_MANUAL } from '../workout-model.ts'
import { backoffAt } from '../backoff.js'
import type { SetRow } from '../../types/model.ts'
import type { Side } from '../../types/training.ts'

/**
 * Cascade an explicit work-set load edit through the later inherited work sets.
 *
 * Missing `weightOrigin` is inherited for compatibility with existing sessions. A row or side
 * marked `manual` is an explicit exception, so it stays put even when it is heavier or lighter.
 * `side` narrows a per-side edit to one limb; without it both limbs are eligible independently.
 * Completed rows (and completed limbs) never get rewritten. Clearing an inherited load removes
 * its `w` key just like a direct edit.
 *
 * Only a work-set edit cascades, and only onto work sets. Warm-ups are a ramp (buildSets), each
 * rung its own load, so editing one rung leaves the rungs after it where they were (setting
 * warm-up 1 of a 60/90/105 ramp to 65 used to turn it into 65/65/65).
 *
 * `backoffStep` (an entry built with back-off sets, lib/backoff.js): each later work row lands
 * one more step below the edited one rather than at the same load, so 26 → 27.5 on the top set
 * makes the back-off sets 25.5 and 23.5, not 27.5 three times.
 *
 * `opts.prev` (#1166): the edited row's weight before the edit. With it, only a later row that
 * still holds that same weight is inherited and follows; a row with a load of its own (a pyramid's
 * 70/85/100/110, or each set's weight carried from last time) keeps it. Without it, every later
 * undone row follows, as before. Back-off rows always follow, since they hang off the edited one.
 *
 * `opts.only` names the rows that may follow by index instead (lib/weight-followers.ts, #2156), so a
 * weight stepped past another set's does not take that set along.
 */
export function cascadeWeight(rows: SetRow[], from: number, value: number | null | undefined, side?: Side | null, backoffStep: number = 0, opts: { prev?: unknown; only?: number[] } | null = {}): SetRow[] {
  const source = rows[from]
  if (!source || isWarmupRow(source)) return rows.slice()
  const sides: Side[] | null = isSideSet(source) ? (side ? [side] : ['L', 'R']) : null
  const next = rows.slice()
  const stepDown = backoffStep > 0 && value != null
  const only = !stepDown && Array.isArray(opts?.only) ? opts!.only! : null
  const byPrev = !stepDown && !only && opts != null && Object.prototype.hasOwnProperty.call(opts, 'prev')
  const sameW = (a: unknown, b: unknown): boolean => (a == null || a === '' ? b == null || b === '' : Number(a) === Number(b))
  const inherits = (w: unknown): boolean => !byPrev || sameW(w, opts!.prev)
  let k = 0
  const setWeight = (row: SetRow): SetRow => {
    const out = { ...row }
    if (value == null) delete out.w
    else out.w = stepDown ? backoffAt(value, k, backoffStep) : value
    return out
  }
  const setSideWeight = (row: SetRow, key: Side): SetRow => {
    const current = row.sides?.[key]
    if (!current || current.done === true || current.weightOrigin === WEIGHT_ORIGIN_MANUAL || !inherits(current.w)) return row
    const nextSide = setWeight(current)
    return syncSideAggregate({ ...row, sides: { ...row.sides, [key]: nextSide } })
  }
  for (let j = from + 1; j < next.length; j++) {
    const row = next[j]!
    if (isWarmupRow(row)) continue
    if (only && !only.includes(j)) continue
    // How many work sets below the edited one this row sits, done or not: a logged set in
    // between still holds its place in the sequence.
    k++
    if (sides) {
      if (!isSideSet(row)) continue
      let out: SetRow = row
      for (const key of sides) out = setSideWeight(out, key)
      next[j] = out
    } else if (!isSideSet(row) && !row.done && row.weightOrigin !== WEIGHT_ORIGIN_MANUAL && inherits(row.w)) {
      next[j] = setWeight(row)
    }
  }
  return next
}

/** The rows one set takes up at `i`: a timed per-side hold is an L row and an R row that read
 *  as one set number (addSet pushes them as a pair), so taking one out takes its partner too.
 *  Anything else is the row alone. Returns [start, count]. */
export function setSpanAt(rows: SetRow[], i: number): [number, number] {
  const row = rows[i]
  if (row?.side === 'L' && rows[i + 1]?.side === 'R') return [i, 2]
  if (row?.side === 'R' && rows[i - 1]?.side === 'L') return [i - 1, 2]
  return [i, 1]
}

/** An exercise's sets as the plan counts them, and how many are done: both sides of a per-side set
 *  or hold are one set, done when both are. */
export function plannedSetsOf(rows: SetRow[]): { done: number; total: number } {
  let done = 0, total = 0
  for (let i = 0; i < rows.length;) {
    const [at, n] = setSpanAt(rows, i)
    total++
    if (rows.slice(at, at + n).every(s => s.done)) done++
    i = at + n
  }
  return { done, total }
}


// What a copied set leaves behind (v1.3.11, swipe right or "Copy this set"): the tick and when it
// happened, a hold's set-aside plan, the manual-weight marker (the copy follows a weight change
// above it like any inherited row) and the drop/burst sub-rows, which belong to the set that was
// actually done, a rest-pause set's burst reps with them, and so does the set's form video
// (lib/set-videos.js). Weight, reps, time,
// speed, effort, the warm-up phase, a pyramid's Max and the side layout all come along.
const NOT_COPIED = ['done', 'at', 'planSec', 'weightOrigin', 'type', 'drops', 'clusters', 'act', 'cluster', 'media']
const bare = (src: SetRow): SetRow => {
  const out = { ...src }
  for (const k of NOT_COPIED) delete out[k]
  if (isRestPauseSet(src) && out.r != null) out.r = firstPartReps(src)
  return out
}
function copyOfRow(src: SetRow): SetRow {
  if (isSideSet(src)) {
    const side = (sd: SetRow) => ({ ...bare(sd), done: false })
    return syncSideAggregate({ ...bare(src), sides: { L: side(src.sides.L), R: side(src.sides.R) }, done: false })
  }
  return { ...bare(src), done: false }
}

/** "One more like this one": a copy of row `i` right below it, unticked and without sub-rows.
 *  A timed per-side hold is planned as an L row then an R row (buildSets), so copying either
 *  half copies the pair and puts it after the pair, keeping every L next to its R. */
export function copySpanAt(rows: SetRow[], i: number): { start: number; end: number } {
  const work = (r: SetRow | undefined) => r && !isWarmupRow(r) ? r.side : null
  const start = work(rows[i]) === 'R' && work(rows[i - 1]) === 'L' ? i - 1 : i
  const end = work(rows[start]) === 'L' && work(rows[start + 1]) === 'R' ? start + 1 : start
  return { start, end }
}
export function copyRowAt(rows: SetRow[], i: number): SetRow[] {
  if (!rows[i]) return rows.slice()
  const { start, end } = copySpanAt(rows, i)
  const next = rows.slice()
  next.splice(end + 1, 0, ...rows.slice(start, end + 1).map(copyOfRow))
  return next
}

/** Undo for a removed set: `row` back at index `i` exactly as it was (tick, values, sub-rows).
 *  An index past the end (the entry lost rows since) lands it last. */
export function insertRowAt(rows: SetRow[], i: number, row: SetRow): SetRow[] {
  const next = rows.slice()
  const at = Number.isInteger(i) ? Math.max(0, Math.min(i, next.length)) : next.length
  next.splice(at, 0, row)
  return next
}

/** Remove the set at `i` (both halves of a per-side pair), never emptying the entry. */
export function removeRowAt(rows: SetRow[], i: number): SetRow[] {
  const [start, count] = setSpanAt(rows, i)
  if (rows.length <= count) return rows.slice()
  const next = rows.slice()
  next.splice(start, count)
  return next
}

/** "Remove set": the last set, which for a timed per-side exercise is its last L/R pair. */
export const removeLastSet = (rows: SetRow[]): SetRow[] => rows.length ? removeRowAt(rows, rows.length - 1) : rows.slice()
