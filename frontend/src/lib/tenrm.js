import { recordHistory } from './record-period.js'
import { entryRecordKinds, recordBaseline } from './set-records.js'
import { entryContext } from './gym-split.js'
// One estimate for set labels and PRs. Keep full precision until display.
import { isAssisted } from './exercises.ts'
import { estimateSet, calibrate } from '../../../shared/strength/e10rm.ts'
import { bestWeightForEntry, isBw, metricRowsForEntry, metricModeForEntry, workoutAt } from './history.ts'
import { isSideSet } from './workout-model.ts'
import { rirOf } from './effort.ts'
import { entryDbLoad, historyAs } from './dumbbells.ts'

// Epley, normalised to ten reps. Missing historical effort adds no reserve;
// it is never written back as a logged rating. Bound effective reps too.
export { strengthProgress, calibrate, explainEstimate } from '../../../shared/strength/e10rm.ts'
export { BASELINE_FORMULA, PERSONAL_FORMULA } from '../../../shared/strength/e10rm.ts'
export function estimate10RM(weight, reps, rir = null, model = null) {
  return estimateSet({ w: Number(weight), r: Number(reps), rir, done: true }, model)?.value ?? null
}

export function best10RM(entry, model = null) {
  if (entry?.target?.assisted || isAssisted(entry?.id) || isBw({ ...entry?.target, id: entry?.id })) return null
  let best = null
  for (const row of metricRowsForEntry(entry, 'reps')) {
    const sets = isSideSet(row) ? [row.sides.L, row.sides.R] : [row]
    for (const set of sets) {
      if (!set?.done) continue
      const estimate = estimateSet({ w: Number(set.w), r: Number(set.r), rir: rirOf(set), done: true }, model)
      // High-repetition estimates are visible in the workout, but cannot set a strength PR.
      if (estimate?.pr_eligible && (best == null || estimate.value > best)) best = estimate.value
    }
  }
  return best
}

// `place` (`{ gym, brand }`, lib/gym-split.js) is where the entry was done; default: where it is done now.
// `at` (epoch ms, lib/record-period.js) is the time it is judged at; default now.
export function is10RMRecord(state, entry, place, at) {
  const history = historyAs(recordHistory(state, entry.id, place, at), entry.id, entryDbLoad(entry))
  const model = calibrate(history?.workouts || [], entry.id)
  const current = best10RM(entry, model)
  if (current == null) return false
  let best = 0
  for (const workout of history?.workouts || []) for (const previous of workout.entries || []) {
    if (previous.id === entry.id) best = Math.max(best, best10RM(previous, model) || 0)
  }
  return current > best
}

// Assistance and bodyweight loads keep their existing load-record meaning;
// timed/cardio records likewise do not become strength estimates.
export const uses10RM = entry => metricModeForEntry(entry) === 'reps' &&
  !entry?.target?.assisted && !isAssisted(entry?.id) && !isBw({ ...entry?.target, id: entry?.id })

// The kinds that make a stored PR: a load (a heavier weight), reps at a load, and a longer hold.
// They are the live trophy's kinds (lib/set-records.js), read by the same reader.
const PR_KINDS = ['weight', 'reps', 'hold']

// A high-repetition estimate is display-only: its set sets no PR, by weight or by reps either. It
// is left out of the entry judged here (it stays in the history, as the live trophy reads it).
const extrapolatedSet = set => set?.done === true && estimateSet(set)?.range_quality === 'high_rep_extrapolation'
const ordinarySet = set => (extrapolatedSet(set) ? { ...set, done: false } : set)
function withoutExtrapolated(entry) {
  return { ...entry, sets: (entry?.sets || []).map(row => (!row ? row
    : isSideSet(row) ? { ...row, sides: { L: ordinarySet(row.sides.L), R: ordinarySet(row.sides.R) } }
      : ordinarySet(row))) }
}

// An entry earns its stored PR when a done work set of it is one of PR_KINDS against the history
// before it: entryRecordKinds, the live reader, in the record phase and at the gym of `place`. The
// e10RM rule on loaded rep work stays as it always was. Bodyweight and empty-machine sets are reps
// at 0 kg; no bodyweight is added to a load.
// The first loaded session of an exercise in a phase has no history to beat, and sets its PR (as
// the stored PR always has); the live trophy says nothing there (lib/set-records.js).
export function isEntryRecord(state, entry, place, at) {
  const judged = withoutExtrapolated(entry)
  const base = recordBaseline(state, entry.id, { as: entryDbLoad(entry), place, at: Number.isFinite(at) ? at : undefined })
  if (!base.any) return bestWeightForEntry(judged) > 0
  if (entryRecordKinds(state, judged, { place, at }).some(kind => PR_KINDS.includes(kind))) return true
  return uses10RM(judged) && best10RM(judged) != null && is10RMRecord(state, judged, place, at)
}

// A saved workout (or one being filed) is judged at its own time, in the record phase it belongs
// to (lib/record-period.js), and at the gym and brand each entry was done at (entryContext); the
// running session, and no workout at all, at now and where it is done now.
export function workoutRecords(state, entries, workout = state?.active) {
  const saved = !!workout && workout !== state?.active
  const t = saved ? workoutAt(workout) : NaN
  const at = Number.isFinite(t) ? t : Date.now()
  return [...new Set((entries || [])
    .filter(entry => isEntryRecord(state, entry, saved ? entryContext(workout, entry) : undefined, at))
    .map(entry => entry.id))]
}
