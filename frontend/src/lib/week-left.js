// Workouts left this week (#753, thanks @unabomberlive): "2 of 4 left this week" on Home and in
// the widget snapshot, so the week's plan reads as a countdown and not only as a tally.
//
//  - Fixed week (and a planner's coach week): the streak card's own fraction (queue.js
//    weekTally), planned minus done, with a floor for scheduled training still to do.
//  - Rotation: a loop runs by order, not by weekday, so it has no week of its own. With a target
//    set (Settings → Plan & schedule → Workouts per week, S.weekTarget, 1 to 7) it is that target
//    minus this calendar week's workouts; with none, nothing is said (the loop's own progress row
//    already shows where it stands).
//
//  - Extra workouts can reach the planned count before the last scheduled day. Keep at least
//    the number of still-open days in a fixed week from today onwards (#2205), up to the planned
//    weekday count, or one for today's open session in an active coach week (QA2 1.4.5): its
//    floating next session has no fixed weekday. Open = not named by a workout logged that day.
//    Overrides can move a day's training but don't redefine the streak card's planned count.
//
// Nothing is stored here; null means "nothing to say" (no plan, or no target).
import { weekTally, queueOf } from './queue.ts'
import { scheduleModeOf } from './rotation.js'
import { isoOf, weekKey, weekStartOf, todayISO } from './format.ts'
import { effectiveRoutineIds } from './history.ts'

export const WEEK_TARGET_MAX = 7

/** The rotation's weekly target, 1 to 7, or null when none is set. */
export function weekTargetOf(S) {
  const n = Math.round(Number(S?.weekTarget))
  return n >= 1 && n <= WEEK_TARGET_MAX ? n : null
}

/** `{ left, of, done }` for the week `today` is in, or null when there is no plan to count down. */
export function workoutsLeft(S, today = todayISO()) {
  if (!S) return null
  const st = { ...S, routines: S.routines || [], workouts: S.workouts || [], week: S.week || {} }
  const q = queueOf(st)
  const managed = !!q && !!st.rotation && q.rotationId === st.rotation.id
  if (scheduleModeOf(st) === 'rotation' && (managed || !q)) {
    const of = weekTargetOf(st)
    if (!of) return null
    const ws = weekStartOf(st)
    const wk = weekKey(today, ws)
    const done = st.workouts.filter(w => w && weekKey(w.d, ws) === wk).length
    return { left: Math.max(0, of - done), of, done }
  }
  let tally
  try { tally = weekTally(st, today) } catch { return null }
  if (!(tally?.planned > 0)) return null
  // Like weekTally, a coach queue that hasn't started belongs to the upcoming plan, not this
  // fixed one. Don't let its future session or pins, or a stale rotation flag, affect this count.
  const open = q && today >= q.startsOn
    ? Number(dayOpen(st, today, today))
    : openWeekDays(q ? { ...st, queue: null, scheduleMode: 'week' } : st, today)
  const left = Math.max(0, tally.planned - tally.done, Math.min(tally.planned, open))
  return { left, of: tally.planned, done: tally.done }
}

// Count scheduled days only through this week's end, not the next week's plan.
function openWeekDays(S, today) {
  const ws = weekStartOf(S)
  const week = weekKey(today, ws)
  const date = new Date(today + 'T12:00:00')
  let count = 0
  for (let i = 0; i < 7 && weekKey(isoOf(date), ws) === week; i++, date.setDate(date.getDate() + 1)) {
    if (dayOpen(S, isoOf(date), today)) count++
  }
  return count
}

// Whether a day's planned routines are not all covered by workouts logged that day. A coach week's
// session is never covered by another workout (the queue only names one it does not count as done yet).
function dayOpen(S, date, today) {
  let ids
  try { ids = effectiveRoutineIds({ dayPlan: {}, ...S }, date, today) } catch { return false }
  if (!ids.length) return false
  const queueIds = queueOf(S)?.ids || []
  const logged = S.workouts.filter(w => w && w.d === date)
  const covered = id => !queueIds.includes(id) && logged.some(w => (Array.isArray(w.routineIds) ? w.routineIds : [w.routineId]).includes(id))
  return !ids.every(covered)
}
