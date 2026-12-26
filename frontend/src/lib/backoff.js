// Back-off sets: every work set one weight step lighter than the one before it — with a 2 kg
// step, a plan of 3 × 6 @ 26 kg trains as 26 → 24 → 22. The step is the exercise's own
// progression step (cfg.inc, "Step" in its settings), so dumbbells drop by the 2 kg the rack
// goes up in and a lever machine by its 5 kg, without a second number to keep in line.
//
// Only the first set's weight is planned and progressed; the others are derived from it every
// time a session is built, so a raise of the top set carries the whole sequence with it
// (26/24/22 → 28/26/24). Whether it is raised is the ordinary policy's call, which already
// reads every planned set: one back-off set short of its reps holds the whole sequence.
//
// Imports nothing from history.js or progression.js — both import this module.
import { isWarmupRow, isSideSet, syncSideAggregate } from './workout-model.ts'
import { defaultIncrement, isAssisted } from './exercises.ts'
import { snapDown } from './warmup-snap.js'

const round1 = v => Math.round(v * 10) / 10
// To the gram, so a 1.25 step multiplied out leaves no float dust (progression.js roundToStep).
const tidy = v => Math.round(v * 1000) / 1000 + 0

/** Whether a plan asks for back-off sets. Off unless switched on, so every plan saved before
 *  this field existed builds exactly as it did. A pyramid owns each set already, and a
 *  rest-pause trains one work set, so neither has anything to step down. */
export function isBackoff(cfg) {
  return !!cfg && cfg.backoff === true && (cfg.mode || 'reps') === 'reps'
    && !(Array.isArray(cfg.pyramid) && cfg.pyramid.length)
    && cfg.intensifier?.type !== 'restpause'
}

/**
 * The weight of work set `k` (0 = the top set) below a top set of `top`. The same grid rule a
 * stepper tap uses: a top set on the step's grid lands every back-off set on it, one typed off
 * the grid steps down from where it is. Never below one step — an empty bar is not a set — and
 * never above the top set itself.
 */
export function backoffAt(top, k, step) {
  const t = Number(top) || 0
  const s = Number(step) || 0
  if (!(t > 0) || !(s > 0) || !(k > 0)) return t
  const raw = t - k * s
  const onGrid = Math.abs(t - Math.round(t / s) * s) <= 0.1
  const v = onGrid ? round1(Math.round(raw / s) * s) : round1(raw)
  return Math.max(Math.min(t, s), v)
}

/** The step back-off sets use: the exercise's own (cfg.inc), else its default — the same
 *  number progression.js's weightIncrement gives, and 0 where back-off sets do not apply. An
 *  assistance machine is left out: less load is harder there, so "lighter" is the wrong way. */
export function backoffStepOf(cfg, unit) {
  if (!isBackoff(cfg) || isAssisted(cfg)) return 0
  return cfg.inc > 0 ? cfg.inc : defaultIncrement(cfg.id, unit)
}

// Top set, then % back-off (giulioleuci's engine v2, #823 to #825): every back-off set at
// `backoffPct` % of the top set, "100 → 90 → 90 → 90", optionally at reps of their own
// (`backoffReps`). Both are optional slot fields: a plan without them steps down by the step as
// above, and an app from before them reads such a plan that way too.
export const BACKOFF_PCT_MIN = 30
export const BACKOFF_PCT_MAX = 99
/** A plan's back-off share in percent, or 0 for none (then the sets step down by the step). */
export function backoffPctOf(cfg) {
  if (!isBackoff(cfg) || isAssisted(cfg)) return 0
  const p = Number(cfg.backoffPct)
  return Number.isFinite(p) && p >= BACKOFF_PCT_MIN && p <= BACKOFF_PCT_MAX ? p : 0
}
/** A plan's back-off reps, or 0 when the back-off sets keep the top set's reps. */
export function backoffRepsOf(cfg) {
  if (!backoffPctOf(cfg)) return 0
  const r = Number(cfg.backoffReps)
  return Number.isInteger(r) && r >= 1 && r <= 100 ? r : 0
}
/**
 * A back-off set's weight at `pct` % of a top set of `top`, on something you can load (QA 1.4.7:
 * 90 % of 77.5 opened at 69.8 kg, "1.15 kg short"). `grid` is what warm-ups and drop sets snap to
 * (plates.js dropGrid): the gym's own plates or the dumbbells and stack it owns (a function or a
 * list), the nearest load they make; without one, the step. On the step, the
 * nearer of two loadable weights: a multiple of the step, or the top set less whole steps, which a
 * top set typed off the grid (a sled with its own weight) can always be stripped to. Never below
 * one step, never above the top set.
 */
export function backoffPctAt(top, pct, step, grid = null) {
  const t = Number(top) || 0
  const s = Number(step) || 0
  const p = Number(pct) || 0
  if (!(t > 0) || !(p > 0)) return t
  const raw = t * p / 100
  let v
  if (typeof grid === 'function' || (Array.isArray(grid) && grid.length)) {
    // The nearer of the load at or under the share and the next one up (one step further on).
    const down = snapDown(raw, grid)
    const up = s > 0 ? snapDown(raw + s, grid) : down
    if (down === 0 && up === 0) return 0
    v = up > raw && up - raw < raw - down ? up : down
  }
  else if (s > 0) {
    const onStep = tidy(Math.round(raw / s) * s)
    const fromTop = tidy(t - Math.round((t - raw) / s) * s)
    v = Math.abs(fromTop - raw) < Math.abs(onStep - raw) - 1e-9 ? fromTop : onStep
  } else v = round1(raw)
  return Math.min(t, Math.max(s > 0 ? Math.min(t, s) : 0, v))
}

/** The planned weights for `n` work sets: "26 → 24 → 22". */
export function backoffWeights(top, n, step) {
  return Array.from({ length: Math.max(0, n) }, (_, k) => backoffAt(top, k, step))
}

/**
 * Step the open work rows of a freshly built entry down from its first work row. Warm-ups are
 * left alone (they ramp toward the top set), a logged row is never rewritten, and a per-side
 * row steps both limbs. `grid` is the loadable grid a % back-off lands on (backoffPctAt). If a
 * function grid has no positive load, the existing row is kept rather than inventing a fallback.
 */
export function applyBackoff(rows, step, pct = 0, grid = null) {
  if (!(step > 0)) return rows
  const first = rows.find(r => !isWarmupRow(r))
  const top = first ? Number(first.w) || 0 : 0
  if (!(top > 0)) return rows
  let k = -1
  return rows.map(row => {
    if (isWarmupRow(row)) return row
    k++
    if (k === 0) return row
    const planned = pct > 0 ? backoffPctAt(top, pct, step, grid) : backoffAt(top, k, step)
    const canSnap = typeof grid === 'function' || (Array.isArray(grid) && grid.length > 0)
    const snapped = pct === 0 && canSnap ? snapDown(planned, grid) : planned
    const w = snapped > 0 && snapped <= planned && snapped <= top ? snapped
      : canSnap && snapped === 0 ? Number(row.w) || 0 : planned
    if (isSideSet(row)) {
      const side = s => (s.done ? s : { ...s, w })
      return syncSideAggregate({ ...row, sides: { L: side(row.sides.L), R: side(row.sides.R) } })
    }
    return row.done ? row : { ...row, w }
  })
}

/**
 * Actual row thresholds for a grid step back-off after rows are edited or moved.
 * The top reference always follows the row on screen; other done rows keep their original
 * threshold, while open rows use the weight now on screen.
 * Returns null for other back-off kinds or when the thresholds already match.
 */
export function gridBackoffRowWeights(entry, sets) {
  const target = entry?.target
  if (!target || target.backoff !== true || !Array.isArray(target.rowWeights)
    || Number(target.tm) > 0 || backoffPctOf(target)) return null
  const work = (sets || []).filter(s => s && typeof s === 'object' && !isWarmupRow(s))
  if (!work.length) return null
  const next = work.map((row, k) => {
    const done = row.done === true || !!row.sides?.L?.done || !!row.sides?.R?.done
    return k === 0 ? Number(row.w) || 0 : done
      ? (target.rowWeights[k] != null ? Number(target.rowWeights[k]) || 0 : Number(row.w) || 0)
      : Number(row.w) || 0
  })
  return JSON.stringify(next) === JSON.stringify(target.rowWeights) ? null : next
}

/** The open back-off rows (every work row after the first) at `reps`; a per-side row splits them. */
export function applyBackoffReps(rows, reps) {
  if (!(reps > 0)) return rows
  let k = -1
  return rows.map(row => {
    if (isWarmupRow(row)) return row
    k++
    if (k === 0) return row
    if (isSideSet(row)) {
      const side = s => (s.done ? s : { ...s, r: reps / 2 })
      return syncSideAggregate({ ...row, sides: { L: side(row.sides.L), R: side(row.sides.R) } })
    }
    return row.done ? row : { ...row, r: reps }
  })
}
