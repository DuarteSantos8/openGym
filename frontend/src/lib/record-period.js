import { gymSplitView } from './gym-split.js'
import { workoutAt } from './history.ts'

// A stored `recordSince` (the retired records cutoff, #50) may still sit in older profiles. It is
// ignored: records are read from the whole history, split per gym (#68), nothing else.

// Record phases (#78). After a break of this many weeks or more, strength has dropped and takes
// months to come back, so records start again from the comeback: an exercise's sessions (its
// comparable history, after the gym split) are ordered by time, and a gap of at least this long
// between two of them starts a new phase. Records compare within the phase only; the all-time
// best is still there as the reference (allTimeHistory). A short break never starts one.
export const RECORD_PHASE_GAP_WEEKS = 26
export const RECORD_PHASE_GAP_MS = RECORD_PHASE_GAP_WEEKS * 7 * 86400000

/**
 * The record phase of an exercise from the times (epoch ms) of its sessions (pure; coach/core/
 * record-phase.js is its server copy). Without `at` (reading the records back) it is the phase of
 * the latest session. With `at` (judging a session at that moment, or now for the running one)
 * only the sessions at or before `at` count and `at` itself is the boundary the last gap is
 * measured to, so a session judged at its own time needs no later history.
 * `{ start, sessions }`: `sessions` the sorted times of the sessions in the phase, `start` where
 * it begins (its first session; `at`, or null, when it has none yet).
 */
export function recordPhaseOf(times, at = Infinity) {
  const real = [...new Set((times || []).filter(t => Number.isFinite(t) && t <= at))].sort((a, b) => a - b)
  const seq = Number.isFinite(at) ? [...new Set([...real, at])].sort((a, b) => a - b) : real
  let from = seq[0]
  for (let i = 1; i < seq.length; i++) if (seq[i] - seq[i - 1] >= RECORD_PHASE_GAP_MS) from = seq[i]
  const sessions = real.filter(t => t >= from)
  return { start: sessions[0] ?? (Number.isFinite(at) ? from : null), sessions }
}

const isDone = r => !!r && (r.done === true || r.sides?.L?.done === true || r.sides?.R?.done === true)

// The session times of one exercise in a view (sessions with a done set of it), cached per
// workouts array and length: the phase is asked for on every render of every exercise card.
const timesCache = new WeakMap()
function sessionTimesOf(workouts, exId) {
  let byKey = timesCache.get(workouts)
  if (!byKey) { byKey = new Map(); timesCache.set(workouts, byKey) }
  const key = exId + '\u0000' + workouts.length
  let times = byKey.get(key)
  if (!times) {
    times = []
    for (const w of workouts) {
      const t = workoutAt(w)
      if (Number.isFinite(t) && (w?.entries || []).some(e => e && e.id === exId && (e.sets || []).some(isDone))) times.push(t)
    }
    byKey.set(key, times)
  }
  return times
}

/** The comparable history of an exercise without phases: the gym split only (#68). */
export function allTimeHistory(S, exId, place) {
  return exId == null ? S : gymSplitView(S, exId, place)
}

// The phase-cut views, one per (workouts array and length, exercise, phase, cut): a readers'
// stable workouts array keeps the records caches (set-records.js, gym-split.js) hitting.
const cache = new WeakMap()

/**
 * `S` with the exercise's entries cut to its record phase, as a view (no gym split). `at` as in
 * recordPhaseOf: without it the phase of the latest session; with it the phase that holds that
 * moment, and only the sessions before it. Other exercises and sessions without this exercise stay
 * as they are. A session with no readable time is kept, as it always was.
 */
export function recordPhaseView(S, exId, at) {
  if (exId == null || !Array.isArray(S?.workouts)) return S
  const workouts = S.workouts
  const phase = recordPhaseOf(sessionTimesOf(workouts, exId), at)
  const lower = phase.sessions.length ? phase.sessions[0] : Infinity
  const upper = Number.isFinite(at) ? at : Infinity
  const key = `${exId}\u0000${lower}\u0000${upper}\u0000${workouts.length}`
  let byKey = cache.get(workouts)
  if (!byKey) { byKey = new Map(); cache.set(workouts, byKey) }
  let cut = byKey.get(key)
  if (!cut) {
    cut = workouts.map(w => {
      if (!(w?.entries || []).some(e => e && e.id === exId)) return w
      const t = workoutAt(w)
      const inPhase = Number.isNaN(t) || (t >= lower && t < upper)
      const entries = w.entries.filter(e => !(e && e.id === exId) || inPhase)
      return entries.length === w.entries.length ? w : { ...w, entries }
    })
    byKey.set(key, cut)
  }
  return cut.some((w, i) => w !== workouts[i]) ? { ...S, workouts: cut } : S
}

/**
 * The record phase an exercise is in, as the records read it: `{ start, comeback }`. `start`
 * (epoch ms) is where the phase begins, `comeback` whether it begins after an earlier phase, a
 * break of RECORD_PHASE_GAP_WEEKS or more. As in recordHistory, `at` judges a moment instead.
 */
export function recordPhase(S, exId, place, at) {
  const times = sessionTimesOf(allTimeHistory(S, exId, place).workouts || [], exId)
  const phase = recordPhaseOf(times, at)
  return { start: phase.start, comeback: times.length > 0 && phase.start > Math.min(...times) }
}

/**
 * The history the records are read from (trophies, PRs, 1RM, the PR table). Without `exId`: the
 * state as it is. With `exId` (#68): the gym split of that exercise, as seen from `place`
 * (`{ gym, brand }`, default: where it is done now). An exercise that is not split reads the
 * same as without it. With `exId` also the record phase (#78), see recordPhaseView: the phase of
 * the latest session by default, or with `at` (epoch ms) the phase that holds that moment, read
 * from the sessions before it. A saved workout passes its own time, the running session now.
 */
export function recordHistory(S, exId, place, at) {
  if (exId == null) return S
  return recordPhaseView(gymSplitView(S, exId, place), exId, at)
}
