// Warm-ups: the ramp a warm-up block climbs toward the work weight (on the step, the dumbbells
// owned or the gym's plates, never under the bar), re-aiming it, adding a warm-up row, and turning
// a row into a warm-up and back.
import { isWarmupRow, isDropSet, isRestPauseSet, hasCompletedWork, makeSideSet, isSideSet, syncSideAggregate } from '../workout-model.ts'
import { isAssisted } from '../exercises.ts'
import { ownedFloor } from '../dumbbells.ts'
import { isRungRow, rungWeight } from '../warmup-snap.js'
import { inclineFrom, levelFrom } from '../incline.js'
import { isPerSide } from './modes.ts'
import type { SetRow } from '../../types/model.ts'
import type { ExerciseCfg, MaybeRow } from '../../types/training.ts'
import type { WarmupStep } from '../../types/history.ts'

/**
 * Insert a warm-up row at the end of the warm-up block, ramping toward the working weight.
 *
 * Each added row halves what is left between the last warm-up and the first work set, so the
 * first one lands at half the working weight, a second at three quarters, and so on — and a
 * row you edited by hand is what the next one ramps from. `step` is the exercise's own loading
 * step (progression.js's defaultIncrement, passed in by the caller so this module keeps no
 * dependency on progression — that one already imports from here): a warm-up you cannot
 * actually load onto the bar is noise.
 *
 * The reference is the first WORK row, never `rows[at - 1]` alone: for the first warm-up
 * `at` is 0, and reading `rows[-1]` used to fall through to the *last* row — the heaviest
 * work set — so "add warm-up set" handed you a full-weight set to correct by hand.
 */
/**
 * Recompute the warm-up block so it ramps toward the weight the work rows ACTUALLY carry.
 *
 * buildSets prepends the warm-ups before a prescription is applied, and applyPrescription
 * deliberately rewrites work rows only — so without this the ramp still aims at last
 * session's weight. On a deload that put the last warm-up above every work set, which is
 * the exact opposite of what a warm-up is for.
 *
 * A warm-up already logged keeps its weight and becomes what the next one ramps from: it
 * happened, and rewriting performed work is data loss. Entries with nothing to ramp toward
 * — cardio, bodyweight, an unloaded hold — are returned untouched. `floor` is the lift's bar
 * (barFloor): no open warm-up is ramped under it.
 */
// A warm-up rung rounded down to something loadable: the step's grid, or — when `step` is the
// list of dumbbells the profile owns (lib/dumbbells.js ownedWeightsFor, issue #376) — the
// heaviest bell at or under it.
// A function is the gym's own plates (plates.js dropGrid), the heaviest load at or under `x`.
// 1e-9 and the rounding: with a 0.1 step, 52.3 / 0.1 is 522.999… and 3 × 0.1 is 0.30000000000000004.
const rungDown = (x: number, step: WarmupStep): number => (typeof step === 'function' ? step(x) : Array.isArray(step) ? ownedFloor(step, x) : Math.round(Math.floor(x / step + 1e-9) * step * 1000) / 1000)

// An assistance machine (exercises.js isAssisted) ramps from the other side: the stack carries
// part of your body weight, so less load is harder, and halving it made the warm-up harder than
// the work sets. Its warm-ups give MORE help instead: the first at 1.5× the work weight, each
// next one halving what is left down to it, rounded UP to the step (a notch more help is still a
// warm-up). `from` is the warm-up before it, 0 for the first. The step is never a dumbbell list
// here (ownedWeightsFor), but should one arrive the rung is kept as is rather than snapped down.
function assistedRung(from: number, to: number, step: WarmupStep): number {
  const top = from > 0 ? from : 2 * to
  if (!(top > to)) return to
  const x = to + (top - to) / 2
  if (Array.isArray(step) || typeof step === 'function') return x
  return Math.max(to, Math.round(Math.ceil(x / step - 1e-9) * step * 1000) / 1000)   // 1e-9: 37.5 / 2.5 must stay 15, not 16
}

// `keep` says which rows stay as they are: a logged one always (rewriting performed work is data
// loss), and during a workout a rung you typed yourself too (liveReramp below).
export function rerampWarmups(rows: SetRow[], step: WarmupStep = 2.5, floor: number = 0, assisted: boolean = false, keep: (row: SetRow) => unknown = row => row.done): SetRow[] {
  const firstWork = rows.findIndex(x => !isWarmupRow(x))
  if (firstWork <= 0) return rows
  const target = rows[firstWork]!.w || 0
  if (!(target > 0)) return rows
  const out = rows.slice()
  let from = 0
  for (let i = 0; i < firstWork; i++) {
    if (keep(out[i]!)) { from = out[i]!.w || 0; continue }
    // A rung of a generated or saved block (lib/warmup-ramp.js) keeps its own share of the work
    // weight instead of halving the gap: 60% stays 60% of whatever the work set now weighs.
    const w = isRungRow(out[i]) && !assisted
      ? rungWeight(out[i], target, step, floor)
      : assisted
      ? assistedRung(from, target, step)
      : target > from
        ? Math.min(target, Math.max(0, floor, rungDown(from + (target - from) / 2, step)))
        : target
    // A per-side warm-up ramps the same bar for both limbs: set each side's weight and resync
    // the aggregate, so the L/R rows and the row's own `w` agree. A straight row sets `w` alone.
    out[i] = isSideSet(out[i])
      ? syncSideAggregate({ ...out[i], sides: { L: { ...out[i]!.sides!.L, w }, R: { ...out[i]!.sides!.R, w } } })
      : { ...out[i], w }
    from = w
  }
  return out
}

/**
 * The open warm-ups re-aimed at the work weight after it changed mid-workout (#156): bump the first
 * work set from 100 to 110 and the rungs you have not done yet follow it. A warm-up already
 * logged, or one you set yourself, stays exactly as it is.
 */
export const liveReramp = (rows: SetRow[], step: WarmupStep, floor: number = 0, assisted: boolean = false): SetRow[] =>
  rerampWarmups(rows, step, floor, assisted, row => row.done || hasCompletedWork(row) || row.edited === true)

export function insertWarmupRow(rows: SetRow[], mode: string, target: ExerciseCfg, step: WarmupStep = 2.5, floor: number = 0): SetRow[] {
  const firstWork = rows.findIndex(x => !isWarmupRow(x))
  const at = firstWork === -1 ? rows.length : firstWork
  const prev = at > 0 ? rows[at - 1] : null            // the warm-up this one ramps from
  const work = firstWork === -1 ? null : rows[firstWork]
  const rampTo = (to: number): number => {
    const from = prev ? (prev.w || 0) : 0
    // Nothing to ramp toward: bodyweight, cardio, a timed hold with no load.
    if (!(to > 0)) return 0
    if (isAssisted(target)) return assistedRung(from, to, step)
    // Already at or past the work weight — which happens when a warm-up was edited by hand
    // above it. Returning `from` here handed the next warm-up that same too-heavy number and
    // let it propagate down the block. A warm-up is never heavier than the set it warms up for.
    if (to <= from) return to
    // Rounded DOWN to the step: a warm-up that lands a notch light costs nothing, one that
    // lands a notch heavy is a set you have to strip plates off before you can use it. Never
    // under `floor` (barFloor), and never over the work weight even when the bar is heavier.
    return Math.min(to, Math.max(0, floor, rungDown(from + (to - from) / 2, step)))
  }
  const warm = mode === 'cardio'
    ? {
      min: prev ? prev.min : (work ? work.min : (target.min || 20)),
      speed: prev ? prev.speed : (work ? work.speed : (target.speed || 8)),
      ...inclineFrom(prev || work),
      ...levelFrom(prev || work),
      done: false, phase: 'warmup', warmup: true,
    }
    : mode === 'distance'
      ? {
        m: prev ? prev.m : (work ? work.m : (target.m || 20)),
        w: rampTo(work ? (work.w || 0) : (target.weight || 0)),
        done: false, phase: 'warmup', warmup: true,
      }
    : mode === 'time'
      ? {
        sec: prev ? prev.sec : (work ? work.sec : (target.sec || 45)),
        w: rampTo(work ? (work.w || 0) : (target.weight || 0)),
        done: false, phase: 'warmup', warmup: true,
      }
      : {
        w: rampTo(work ? (work.w || 0) : (target.weight || 0)),
        r: work ? work.r : (prev ? prev.r : target.reps),
        done: false, phase: 'warmup', warmup: true,
      }
  // A unilateral exercise warms up per side too (issue #60): the warm-up row splits into L/R
  // like the work sets it ramps toward, each side logged and ticked on its own with its own
  // reps and effort. The reps `r` above is the combined total (the work set's, or the plan's
  // even target), so makeSideSet halves it the same way a work row is split; both sides share
  // the ramped weight. Only reps-mode warm-ups split — a timed hold or a cardio warm-up is not
  // per-side. makeSideSet spreads the row, so `phase`/`warmup` carry onto the side set.
  const warmRow = mode === 'reps' && isPerSide(target) ? makeSideSet(warm) : warm
  const next = rows.slice()
  next.splice(at, 0, warmRow)
  return next
}

// The set-number menu's "Make it a warm-up set": the row takes the shape insertWarmupRow gives a
// warm-up (its weight, reps and tick kept; drops, bursts, sides and effort dropped, since a
// warm-up has none) and moves to the end of the warm-ups, so it is numbered, rested and left out
// of progression and records like any other warm-up. A row that is one already is left alone.
// It is a warm-up you chose, so it is marked `edited` (workout-model.js markWarmupEdited).
// Only a straight set: a warm-up is one weight times one rep count, so a drop set would lose its
// drops and a rest-pause row would add its bursts into one inflated rep count. A per-side row
// (#575) stays per side, the way insertWarmupRow adds a warm-up to a unilateral exercise: each
// side keeps its own weight, reps and tick, so it can be made a work set again with nothing lost.
export const canBeWarmup = (row: MaybeRow): boolean => !!row && !isWarmupRow(row) && !isDropSet(row) && !isRestPauseSet(row)

// It is still the same set: its id (what the watches name it by, #1162), when it was ticked and
// edited, and the heart rate measured on it stay. Without the id a late tick or correction from a
// watch finds no such row and adds a second one, and the set is saved twice.
function keepIdentity(warm: SetRow, src: SetRow): void {
  for (const k of ['sid', 'at', 'eat', 'hr', 'restHr']) if (src[k] != null) warm[k] = src[k]
}

export function makeWarmupAt(rows: SetRow[], i: number): SetRow[] {
  const src = rows[i]!
  if (!canBeWarmup(src)) return rows
  if (isSideSet(src)) {
    const side = (v: SetRow) => ({ w: v.w || 0, r: v.r, done: !!v.done })
    const warm = syncSideAggregate({ phase: 'warmup', warmup: true, edited: true, sides: { L: side(src.sides.L), R: side(src.sides.R) } })
    keepIdentity(warm, src)
    return placeRow(rows, i, warm)
  }
  const warm = { w: src.w || 0, r: src.r, done: !!src.done, phase: 'warmup', warmup: true, edited: true }
  keepIdentity(warm, src)
  return placeRow(rows, i, warm)
}
// And back: "Count it as a working set" makes it the first work set.
export function makeWorkAt(rows: SetRow[], i: number): SetRow[] {
  const src = rows[i]
  if (!src || !isWarmupRow(src)) return rows
  const { phase, warmup, edited: _edited, ...work } = src
  return placeRow(rows, i, work)
}
// Where row `j` ends up when row `i` changes phase: row i goes where the work sets begin
// (placeRow), and the rows it passes shift by one. Whatever points at a row by its index (the
// rest a set started, a running hold) moves with it.
export function rowAfterPhaseMove(rows: SetRow[], i: number, j: number): number {
  if (j == null) return j
  const rest = rows.filter((_, k) => k !== i)
  const firstWork = rest.findIndex(x => !isWarmupRow(x))
  const to = firstWork === -1 ? rest.length : firstWork
  if (j === i) return to
  const k = j > i ? j - 1 : j
  return k >= to ? k + 1 : k
}
// Takes row i out and puts `row` where the work sets begin.
const placeRow = (rows: SetRow[], i: number, row: SetRow): SetRow[] => {
  const next = rows.filter((_, j) => j !== i)
  const firstWork = next.findIndex(x => !isWarmupRow(x))
  next.splice(firstWork === -1 ? next.length : firstWork, 0, row)
  return next
}
