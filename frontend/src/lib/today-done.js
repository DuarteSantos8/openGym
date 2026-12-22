// Whether today's planned routines are all done already: one Home and the Start button share, so
// a tap on Start after the day's session does not quietly begin the same routine again.
import { effectiveRoutines } from './history.ts'
import { todayISO } from './format.ts'
import { queueOf } from './queue.ts'
import { routinesOnDay } from './day-edit.ts'

/** Whether a workout logged on `day` covers routine `id`. A queue session never counts as covered. */
export function coveredOn(S, id, day = todayISO()) {
  const queueIds = queueOf(S)?.ids || []
  if (queueIds.includes(id)) return false
  return (S.workouts || []).some(w => w && w.d === day && (Array.isArray(w.routineIds) ? w.routineIds : [w.routineId]).includes(id))
}

/** Every routine planned for `day` (with exercises) is covered by a workout logged that day. */
export function planDoneOn(S, day = todayISO()) {
  const planned = routinesOnDay(S, effectiveRoutines(S, day), day).filter(r => r.ex.length)
  return planned.length > 0 && planned.every(r => coveredOn(S, r.id, day))
}
