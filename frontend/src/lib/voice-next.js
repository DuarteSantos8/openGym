// What the next session of an exercise would open at if the live workout were saved now (#1393,
// trainer mode). The voice must never say a weight the next session will not open at, so this is
// the app's own build: the workout as buildCompletedWorkout saves it (its done work sets only),
// run through buildPlannedEntry with the exercise's slot config from the routine it came from.
// Pure; the clock is passed in.
import { buildPlannedEntry } from './session-start.js'
import { buildCompletedWorkout } from './finish-workout.js'
import { isWarmupRow, hasCompletedWork, isSideSet } from './workout-model.js'

/**
 * `{ kind, weight, reps, up }` for entry `idx` of the live workout (weight and reps are what the
 * first work set opens at, in the profile's unit; `kind` is the rule's: 'up', 'hold', 'deload'...;
 * `up` is true when the weight goes up), or null when there is no routine slot, the entry is kept
 * out of progression, or the builder throws. `sim` = { i, r } counts row `i` as done with `r` reps.
 */
export function opensNext(S, idx, now, sim) {
  try {
    const A = S?.active
    const entry = A?.entries?.[idx]
    const routine = (S.routines || []).find(r => r.id === entry?.rid)
    const cfg = routine?.ex?.find(c => c.id === entry.id)
    if (!cfg || entry.noProg === true) return null
    const sets = entry.sets.flatMap((s, i) => (sim?.i === i ? [{ ...s, r: sim.r, done: true }] : !isWarmupRow(s) && hasCompletedWork(s) ? [s] : []))
    const saved = buildCompletedWorkout({ ...A, entries: [{ ...entry, sets }] }, { end: now })
    const built = buildPlannedEntry({ ...S, workouts: [...(S.workouts || []), saved], active: { d: A.d } }, cfg, routine)
    const open = built.sets.find(s => !isWarmupRow(s))
    if (!open || !built.plan) return null
    const deload = entry.planned?.kind === 'deload' || entry.target?.deload === true
    return { kind: built.plan.kind, weight: Number(open.w) || 0, reps: Number(open.r) || 0, up: !deload && built.plan.kind === 'up' && Number(open.w) > (Number(sets[0]?.w) || 0) }
  } catch { return null }
}

/**
 * The weight the exercise would open at next time when work set `i` hits its `planned` reps, but
 * only if that moves it up and one rep fewer does not (the stakes of the last set); else null.
 */
export function stakesFor(S, idx, i, planned, now) {
  if (!(planned > 1) || isSideSet(S?.active?.entries?.[idx]?.sets?.[i])) return null // lean: per-side rows say no stakes; add the pair simulation if asked
  const hit = opensNext(S, idx, now, { i, r: planned })
  return hit?.up && !opensNext(S, idx, now, { i, r: planned - 1 })?.up ? hit.weight : null
}
