import type { Entry, SetRow } from '../types/model.ts'
import { modeOf, repStep } from './history/modes.ts'
import { pyramidTargetAt } from './pyramid.js'
import { clustersOf, isSideSet, isWarmupRow } from './workout-model.ts'

const work = (r: SetRow) => !isWarmupRow(r)
const positiveInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0

function missed(entry: Entry, row: SetRow) {
  const target = entry.target
  if (!row.done || !work(row) || row.max || modeOf({ ...target, id: entry.id }) !== 'reps'
      || !entry.sets.some(r => !r.done && work(r))) return false
  const i = entry.sets.filter(work).indexOf(row)
  const prescribed = target?.rowReps
  const pyramid = target?.pyramid
  const plan = entry.swapFrom ? target : entry.planned || target
  const goal = entry.sessionTarget && !entry.swapFrom ? row.adaptiveTargetReps
    : Array.isArray(prescribed) ? prescribed[i]
      : Array.isArray(pyramid) && pyramid.length ? pyramidTargetAt(pyramid, i)
        : target?.dup != null ? target.reps : positiveInt(plan?.repsMin) ? plan.repsMin : target?.reps
  const step = repStep(target)
  if (!positiveInt(goal) || goal % step) return false
  const sides = isSideSet(row) ? [row.sides.L, row.sides.R] : [row]
  const actual = sides.map(s => s.done && positiveInt(s.r)
    ? s.r - clustersOf(s).reduce((n, c) => n + (Number(c.r) || 0), 0) : null)
  return sides.length === step && actual.every(positiveInt) && actual.some(n => n < goal / step)
}

// Use the existing round boundary, not equal set indices (members can run out at different times).
// Keep membership on live rows so reload and undo cannot move an earlier miss to a later round.
export function recordAdaptiveRound(entries: Entry[], unit: number[], idx: number, row: SetRow) {
  if (unit.length < 2 || row.adaptiveRound != null) return
  const closed = unit.reduce((n, j) => entries[j]!.sets.reduce((last, r) =>
    r.adaptiveRoundEnd && positiveInt(r.adaptiveRound) ? Math.max(last, r.adaptiveRound) : last, n), 0)
  const lastForMember = entries[idx]!.sets.reduce((n, r) =>
    positiveInt(r.adaptiveRound) ? Math.max(n, r.adaptiveRound) : n, 0)
  const round = Math.max(closed, lastForMember) + 1
  row.adaptiveRound = round
  // Native navigation allows logging members out of order. Do not treat a visit to the
  // last card as a completed round while a member still owes work in that round.
  if (unit.every(j => {
    const sets = entries[j]!.sets
    return sets.every(r => r.done) || sets.some(r => r.done && r.adaptiveRound === round)
  })) {
    // Any one row can be removed; keep the boundary on the remaining members too.
    for (const j of unit) for (const r of entries[j]!.sets) {
      if (r.adaptiveRound === round) r.adaptiveRoundEnd = true
    }
  }
}

export function adaptiveRestSeconds(seconds: number, entries: Entry[], unit: number[], idx: number, i: number) {
  const entry = entries[idx]!
  const row = entry.sets[i]!
  if (!(seconds > 0) || !row.done || !work(row)) return seconds
  if (unit.length < 2) return missed(entry, row) ? seconds + 30 : seconds
  if (!row.adaptiveRoundEnd || !positiveInt(row.adaptiveRound)) return seconds
  const extend = unit.some(j => {
    const member = entries[j]!
    return member.sets.some(r => r.adaptiveRound === row.adaptiveRound && missed(member, r))
  })
  return extend ? seconds + 30 : seconds
}
