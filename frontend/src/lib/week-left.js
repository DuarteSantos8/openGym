// Workouts left this week (#753, thanks @unabomberlive): "2 of 4 left this week" on Home and in
// the widget snapshot, so the week's plan reads as a countdown and not only as a tally.
//
//  - Fixed week (and a planner's coach week): the streak card's own fraction (queue.js
//    weekTally), planned minus done, so the two lines never disagree.
//  - Rotation: a loop runs by order, not by weekday, so it has no week of its own. With a target
//    set (Settings → Plan & schedule → Workouts per week, S.weekTarget, 1 to 7) it is that target
//    minus this calendar week's workouts; with none, nothing is said (the loop's own progress row
//    already shows where it stands).
//
//    weekTally counts a fixed week day by day (#2205), so two workouts on one day never use up a
//    day that is still ahead.
//
//  - Today's planned routine still open keeps at least one left: extra workouts earlier in the
//    week can reach the planned count, but "All done this week" over a Friday whose Legs is
//    still waiting reads wrong (QA2 1.4.5). Open = not named by a workout logged today, the rule
//    Home's Today row uses.
//
// Nothing is stored here; null means "nothing to say" (no plan, or no target).
import { weekTally, queueOf } from './queue.ts'
import { scheduleModeOf } from './rotation.js'
import { weekKey, weekStartOf, todayISO } from './format.ts'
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
  const left = Math.max(0, tally.planned - tally.done, todayOpen(st, today) ? 1 : 0)
  return { left, of: tally.planned, done: tally.done }
}

/**
 * How many workouts the week had when `w`, trained today, was the last one of it, else 0. A week of
 * one planned day is no feat, and an extra workout after the plan was done finishes nothing.
 */
export function weekDoneBy(S, w, today = todayISO()) {
  if (!w || w.d !== today) return 0
  const others = (S?.workouts || []).filter(x => x?.id !== w.id)
  const now = workoutsLeft({ ...S, workouts: [...others, w] }, today)
  if (!now || now.of < 2 || now.left > 0) return 0
  return workoutsLeft({ ...S, workouts: others }, today)?.left > 0 ? now.of : 0
}

// Whether today has a planned routine that no workout logged today covers. A coach week's session
// is never covered by another workout (the queue only names one it does not count as done yet).
function todayOpen(S, today) {
  let ids
  try { ids = effectiveRoutineIds({ dayPlan: {}, ...S }, today, today) } catch { return false }
  if (!ids.length) return false
  // A coach week that starts later has no say today (weekTally): its Monday can repeat today's routine.
  const q = queueOf(S)
  const queueIds = q && today >= q.startsOn ? q.ids : []
  const logged = S.workouts.filter(w => w && w.d === today)
  const covered = id => !queueIds.includes(id) && logged.some(w => (Array.isArray(w.routineIds) ? w.routineIds : [w.routineId]).includes(id))
  return !ids.every(covered)
}
