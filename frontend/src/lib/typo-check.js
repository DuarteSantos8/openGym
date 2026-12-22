// A likely typo caught at the tick: 300 typed for 30, or 8 for 80. The weight or reps you tick
// becomes last time's numbers, the progression's next target and possibly a PR, so a slip of one
// digit is worth one question before it is logged. Pure: the workout screen asks, these decide.
import { firstPartReps, isClusterSet, isRestPauseSet, isWarmupRow, isSideSet, restPauseParts } from './workout-model.ts'

// A per-side set is two rows of numbers, one per side; a timed row has no weight or reps to slip.
// Only what was ticked was lifted: a number left in an unticked set or side is a draft (#2101).
const rowsOf = s => (isSideSet(s) ? [s.sides?.L, s.sides?.R] : [s]).filter(x => x?.done === true)

/** The heaviest weight and the most reps ever logged for `exId`, over every completed set of every workout. */
export function bestsFor(workouts, exId) {
  let w = 0, r = 0
  for (const wk of workouts || []) for (const e of wk.entries || []) {
    if (e.id !== exId) continue
    for (const s of e.sets || []) for (const x of rowsOf(s)) {
      w = Math.max(w, Number(x?.w) || 0)
      r = Math.max(r, Number(x?.r) || 0)
    }
  }
  return { w, r }
}

/**
 * The row last time that set `i` of `sets` stands for: the same work set (the third work set
 * against last time's third), or the same warm-up. One side of a per-side set reads that side;
 * a per-side set against a plain one (or the other way round) has nothing to compare with.
 * `lastSets` keeps last time's unticked rows in their places (lastEntryFor's `workSets`), so
 * the numbering holds (#2102); an unticked row, or side, is no reference.
 */
export function lastRowFor(lastSets, sets, i, side) {
  const s = sets?.[i]
  if (!s || !lastSets?.length) return null
  const warm = isWarmupRow(s)
  const n = sets.slice(0, i).filter(x => isWarmupRow(x) === warm).length
  const prev = lastSets.filter(x => isWarmupRow(x) === warm)[n]
  if (!prev || !!side !== isSideSet(prev)) return null
  const row = side ? prev.sides?.[side] : prev
  return row?.done === true ? row : null
}

// A long rest-pause set: its reps are a first part and every burst, so they stand next to no
// straight set's (a cluster set's are the plan's own reps, cut up, and do).
const longSet = row => isRestPauseSet(row) && !isClusterSet(row) && !!restPauseParts(row)

/**
 * The most reps set `i` of `sets` can hold and still be what the plan put there, when it is a long
 * rest-pause set (history/build-sets.ts applyIntensifierPlan): the first part and the bursts of
 * `target`, one side's share of them for a side. On the last set only, the first part starts like
 * the set before it. 0 for any other set, and for an exercise that plans no rest-pause.
 */
export function plannedLongReps(target, sets, i, side) {
  const s = sets?.[i]
  if (target?.intensifier?.type !== 'restpause' || !longSet(side ? s?.sides?.[side] : s)) return 0
  const whole = n => Math.max(1, Math.round(Number(n)) || 1)
  const cut = n => (side === 'L' ? Math.ceil(n / 2) : side ? Math.floor(n / 2) : n)
  const before = i > 0 && !isWarmupRow(sets[i - 1]) ? sets[i - 1] : null
  const like = target.intensifier.on === 'last' ? Number(side ? before?.sides?.[side]?.r : before?.r) || 0 : 0
  return Math.max(cut(whole(target.reps)), like) + cut(whole(target.intensifier.totalReps))
}

/**
 * What looks mistyped in `row` ({ w, r }): a list of { f: 'w' | 'r', typed, ref, low }.
 * Too high: over twice the exercise's best (`best`, from bestsFor), and by at least 10 kg (20 lb)
 * or 10 reps, so a beginner's 10 kg after a best of 4 kg is not questioned. Too low: under a
 * third of the same set last time (`last`), and by at least 10 kg (20 lb) or 5 reps. An assisted
 * exercise's weight is help, where less is more and either way is normal, so it is not checked.
 * A first time (no best, no last time) checks nothing. `planned`: reps up to this many are the
 * plan's own (plannedLongReps), not a slip. A straight set after a rest-pause one last time is held
 * against the first part of that, not against its total.
 */
export function oddValues(row, best, { unit = 'kg', assisted = false, last = null, planned = 0 } = {}) {
  const out = []
  const w = Number(row?.w) || 0, r = Number(row?.r) || 0
  const lw = Number(last?.w) || 0, lr = (longSet(last) && !longSet(row) ? firstPartReps(last) : Number(last?.r)) || 0
  const gap = unit === 'lb' ? 20 : 10
  if (!assisted && best.w > 0 && w > 2 * best.w && w - best.w >= gap) out.push({ f: 'w', typed: w, ref: best.w })
  else if (!assisted && lw > 0 && w < lw / 3 && lw - w >= gap) out.push({ f: 'w', typed: w, ref: lw, low: true })
  if (r > planned && best.r > 0 && r > 2 * best.r && r - best.r >= 10) out.push({ f: 'r', typed: r, ref: best.r })
  else if (lr > 0 && r < lr / 3 && lr - r >= 5) out.push({ f: 'r', typed: r, ref: lr, low: true })
  return out
}
