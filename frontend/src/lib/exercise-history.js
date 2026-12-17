import { recordHistory, recordPhaseView, recordPhase, allTimeHistory } from './record-period.js'
import { metricEntriesForExercise, metricRowsForEntry, bestWeightForEntry, completedRepsOf, modeOf, workoutAt, countsWarmups } from './history.ts'
import { completedVolumeOf, isWarmupRow } from './workout-model.ts'
import { bestSetOf } from './onerm.ts'
import { beatsWeight } from './exercises.ts'
import { currentDbLoad, historyAs, volumeFactor, workoutAs } from './dumbbells.ts'

// One exercise's past, read back for the history sheet (issue #43): a chart series and the
// last few sessions, derived in a single pass over the log so the sheet can memoise the
// result and never rescan on a re-render.
//
// The chart plots ONE number per session, chosen the way Stats does it:
//   reps   — the heaviest completed work set (metric 'weight'); an exercise never loaded
//            (pull-ups, push-ups) plots its best rep count instead (metric 'reps'), because
//            that is the thing improving
//   time   — the longest completed hold, in seconds (metric 'sec')
//   cardio — the minutes logged that session (metric 'min')
// The mode is the one the exercise was logged in most recently; a session logged in another
// mode still appears in the list (its sets are labelled by their own target) but gets no point
// and no value, so the curve never mixes seconds with kilos.
//
// Warm-up rows are excluded from every number here, as everywhere else, except a session's
// volume when the profile counts warm-ups in it (#719).

export const HISTORY_SESSIONS = 10

// Volume of the exercise in one session: main set plus its drops/bursts, reps mode only —
// there is no honest tonnage for a hold or a run.
// A dumbbell entry logged per bell counts both bells (lib/dumbbells.js volumeFactor).
const entryVolume = (rows, en) => rows.reduce((v, s) => v + completedVolumeOf(s), 0) * volumeFactor(en)

// `perGym` (default): the best and the PR markers count the sessions the records read, which for an
// exercise kept per gym is the place it is done now (#68). The history sheet passes false when a
// gym or brand is chosen there: that choice is already the comparison group.
export function exerciseHistory(S, exId, { limit = HISTORY_SESSIONS, perGym = true } = {}) {
  // Dumbbell weights are read in the exercise's current meaning (lib/dumbbells.js), so the curve,
  // the best and the sessions compare like with like after a switch between each and total.
  const workouts = historyAs(S, exId, currentDbLoad(S, exId))?.workouts || []
  const counted = new Set(((perGym ? recordHistory(S, exId) : recordPhaseView(S, exId))?.workouts || [])
    .filter(w => (w.entries || []).some(e => e?.id === exId)).map(w => w.id))
  // Chronological pairs of (workout, entry); the sort covers backfilled sessions, which are
  // inserted by date rather than appended.
  const logged = []
  workouts.forEach(w => {
    // A combined session can contain the same exercise more than once. Keep one dated
    // snapshot, but read every completed occurrence that shares the session's latest mode.
    const entries = metricEntriesForExercise(w, exId)
    if (!entries.length) return
    const mode = entries.at(-1).mode
    const sameMode = entries.filter(item => item.mode === mode)
    const rows = sameMode.flatMap(item => item.rows)
    const en = { ...sameMode.at(-1).entry, sets: rows }
    // Its done warm-ups, only ever added to the session's volume and only when the profile
    // counts them (#719): the sets, the best and the curve stay work sets.
    const warm = countsWarmups(S) ? sameMode.flatMap(item => (item.entry.sets || []).filter(isWarmupRow)) : []
    if (rows.length) logged.push({ w, en, mode, rows, warm })
  })
  logged.sort((a, b) => workoutAt(a.w) - workoutAt(b.w))

  const empty = { mode: modeOf({ id: exId }), metric: 'weight', best: 0, prId: null, total: 0, sessions: [], points: [], e1rmPoints: [], e1rmBest: 0, comeback: null }
  if (!logged.length) return empty

  const mode = logged[logged.length - 1].mode
  const repsOnly = mode === 'reps' && !logged.some(l => l.mode === 'reps' && bestWeightForEntry(l.en) > 0)
  const metric = mode === 'cardio' ? 'min' : mode === 'time' ? 'sec' : mode === 'distance' ? 'm' : repsOnly ? 'reps' : 'weight'
  const valueOf = ({ en, rows }) => {
    if (metric === 'min') return rows.reduce((a, s) => a + (Number(s.min) || 0), 0)
    if (metric === 'sec') return Math.max(0, ...rows.map(s => Number(s.sec) || 0))
    if (metric === 'm') return Math.max(0, ...rows.map(s => Number(s.m) || 0))
    if (metric === 'reps') return Math.max(0, ...rows.map(completedRepsOf))
    return bestWeightForEntry(en)
  }

  let best = 0, prId = null, e1rmBest = 0
  const sessions = [], points = [], e1rmPoints = []
  logged.forEach(({ w, en, mode: m, rows, warm }) => {
    const same = m === mode
    const value = same ? valueOf({ en, rows }) : null
    const e1rm = m === 'reps' ? (bestSetOf(en)?.est ?? null) : null
    const t = workoutAt(w)
    // Mark the first session to reach the best in the record period.
    const record = counted.has(w.id)
    if (value != null && record && (metric === 'weight' ? beatsWeight(exId, value, best) : value > best)) { best = value; prId = w.id }
    if (value != null && value > 0) points.push({ t, d: w.d, y: value, e1rm })
    if (e1rm != null) e1rmPoints.push({ t, d: w.d, y: e1rm })
    if (e1rm != null && record && e1rm > e1rmBest) e1rmBest = e1rm
    sessions.push({
      id: w.id, d: w.d, t, mode: m, target: en.target || null, sets: rows, value, e1rm,
      volume: m === 'reps' ? entryVolume(warm.length ? [...warm, ...rows] : rows, en) : null,
    })
  })
  // The "first reached" rule only holds for records above zero: a bodyweight session with
  // no weight logged is not a PR of anything.
  if (best <= 0) prId = null

  // After a break (#78) the best is the comeback phase's, and the all-time best of the same
  // sessions stays in view as the reference. Shown only where the records are read (perGym).
  let comeback = null
  if (perGym && best > 0 && recordPhase(S, exId).comeback) {
    const comparable = new Set((allTimeHistory(S, exId)?.workouts || []).map(w => w.id))
    const allTime = Math.max(0, ...sessions.filter(s => s.value != null && comparable.has(s.id)).map(s => s.value))
    if (allTime > best) comeback = { since: sessions.find(s => counted.has(s.id))?.d ?? null, value: allTime, pct: Math.round(best / allTime * 100) }
  }

  return {
    mode, metric, best, prId, total: sessions.length,
    sessions: sessions.slice(-limit).reverse().map(s => ({ ...s, pr: prId != null && s.id === prId })),
    points, e1rmPoints, e1rmBest, comeback,
  }
}

/**
 * The best set in the records (lib/record-period.js recordHistory: the place an
 * exercise kept per gym is done now) for an exercise, for the "Best set" reference on the workout card
 * (#173) — the answer to "last time was a bad day, what can I actually do". It is the heaviest
 * completed work set, and of equally heavy ones the one with the most reps: the same "heaviest"
 * the Best chip and a PR mean, which on an assistance machine is the least help. A timed exercise
 * compares holds, then their load; cardio compares minutes, then speed. An exercise never loaded
 * (pull-ups) comes down to its reps that way.
 *
 * Unlike "Last time" this looks across every routine: a record belongs to the exercise, not to
 * the slot it was set in. Only sets logged in `mode` count, so a hold is never measured against
 * a rep set. A tie keeps the first time it was reached, as the PR marker does.
 * `as` reads dumbbell weights in that meaning (lib/dumbbells.js): the session's own, so a past
 * "40 total" is held against today's sets as the "20 each" it was.
 * Returns { d, set, target } or null.
 */
export function bestSetFor(S, exId, mode = modeOf({ id: exId }), as) {
  const keys = s => mode === 'cardio' ? [Number(s.min) || 0, Number(s.speed) || 0]
    : mode === 'time' ? [Number(s.sec) || 0, Number(s.w) || 0]
      : mode === 'distance' ? [Number(s.w) || 0, Number(s.m) || 0]
      : [Number(s.w) || 0, Number(s.r) || 0]
  const better = (a, b) => {
    const [a1, a2] = keys(a), [b1, b2] = keys(b)
    if (a1 !== b1) return mode === 'reps' ? beatsWeight(exId, a1, b1) : a1 > b1
    return a2 > b2
  }
  // One pass over the history as it is stored, with no copy and no sort: this runs on every
  // render of every exercise card while the line shows the best set, and every stepper tap
  // re-renders them all, so sorting a long imported history each time was the cost of a tap.
  // Stored order is not always the order things happened in (a moved session keeps its place
  // until it is filed again), so a tie is settled by the start time, not by which came first
  // in the array; within one session the set logged first keeps it.
  let best = null
  for (const stored of recordHistory(S, exId)?.workouts || []) {
    const w = as ? workoutAs(stored, exId, as) : stored
    let t = null
    for (const en of w.entries || []) {
      if (en.id !== exId) continue
      for (const set of metricRowsForEntry(en, mode)) {
        t ??= workoutAt(w)
        if (!best || better(set, best.set) || (!better(best.set, set) && t < best.t)) best = { d: w.d, set, target: en.target || null, t }
      }
    }
  }
  return best && { d: best.d, set: best.set, target: best.target }
}
