// The cardio in one workout, read back from what was logged: the minutes and kilometres of an
// entry, and the time of a cardio workout that logged neither. A leaf, so the weekly goals
// (lib/cardio-goals.js) and the monthly challenge (lib/challenges.js) count the same minutes.
import { isWarmupRow } from './workout-model.ts'
import { doneUnits, workoutDuration } from './history.ts'
import { EXIDX, isCardio, exerciseOf } from './exercises.ts'
import { kindOfName } from './cardio-kind.js'
import { distanceKmOf } from './distance.js'

const rowsOf = e => (Array.isArray(e?.sets) ? e.sets : []).filter(Boolean)
const workRows = e => rowsOf(e).filter(s => !isWarmupRow(s))
export const exOfEntry = (S, id) => (Array.isArray(S?.customEx) ? S.customEx.find(c => c && c.id === id) : null) || exerciseOf(id) || null

// Jump rope starts as sets and reps since 1.4.3 (#796), so it is no cardio exercise any more, but a
// rope skipped for time is still cardio: its seconds count, a plank's do not (#1296).
const isRope = id => { const ex = EXIDX[id]; return !!ex && kindOfName(ex.n, ex.eq) === 'rope' }
// Cardio minutes of one entry: a cardio row's `min`, or a timed row's `sec` on a cardio exercise
// or a jump rope.
export function cardioMinOf(e) {
  const cardio = isCardio(e?.id) || isRope(e?.id)
  let m = 0
  for (const s of workRows(e)) {
    if (!doneUnits(s)) continue
    if (Number(s.min) > 0) m += Number(s.min)
    else if (cardio && Number(s.sec) > 0) m += Number(s.sec) / 60
  }
  return m
}

/** One entry's cardio: { min, km }, both 0 for an entry that is no cardio. */
export function entryCardio(e) {
  const cardio = isCardio(e?.id)
  let km = 0
  for (const s of workRows(e)) {
    if (!doneUnits(s)) continue
    km += distanceKmOf(s)
    if (cardio && !(Number(s.km) > 0) && Number(s.m) > 0) km += Number(s.m) / 1000
  }
  return { min: cardioMinOf(e), km }
}

/**
 * Whether an entry of a workout is cardio that was done ('cardio'), other work with a set done
 * ('other', a lifting warm-up included, so lifting time never passes for cardio), or neither (null).
 */
export function cardioRole(e, S) {
  const { min, km } = entryCardio(e)
  if (exOfEntry(S, e?.id)?.bp !== 'cardio' && !isCardio(e?.id) && !(min > 0) && !(km > 0)) return rowsOf(e).some(s => doneUnits(s)) ? 'other' : null
  return workRows(e).some(s => doneUnits(s)) ? 'cardio' : null
}

/**
 * The minutes of a workout that was cardio only and logged by distance or reps, with no minutes
 * anywhere (#2196, first by @tuandinh0801 in #2200): how long the workout took. 0 for every other.
 */
export function untimedCardioMin(w, S) {
  let cardio = false
  for (const e of Array.isArray(w?.entries) ? w.entries : []) {
    const role = cardioRole(e, S)
    if (role === 'other') return 0
    if (role !== 'cardio') continue
    if (cardioMinOf(e) > 0) return 0
    cardio = true
  }
  return cardio ? workoutDuration(w) / 60000 : 0
}
