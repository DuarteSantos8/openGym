// The day plan: which routines a date holds (the override, the coach week's next session, the
// weekday's own routines), and the next day with something to train.
import { todayISO, isoOf } from '../format.ts'
import { queueNext, pinState, queueLiveOn } from '../queue.ts'
import type { ISODate, Routine, State, Weekday } from '../../types/model.ts'
import type { NextTrainingDay } from '../../types/history.ts'

/**
 * The routines planned for a date, in merge order. Plural is the primary form now that a
 * weekday can hold several routines (`S.week[wd]` is `string[]`); the singular helpers below
 * are thin wrappers. `[]` — a stray empty array, or a key that is absent — all mean rest, so
 * "is this a rest day?" is `effectiveRoutineIds(S, iso).length === 0`.
 *
 * `S.dayPlan[iso]` stays scalar (a routine id, the `'rest'` sentinel, or undefined): the
 * per-date override and Start-time are single-pick. All array-tolerance is on `S.week`.
 *
 * A coach week (`S.queue`, lib/queue.js) has no weekdays: its sessions are done in order, and
 * the first undone one is today's session — so it goes in front of whatever the weekday
 * holds. The planner's own weekday pointers (a week applied before the queue existed) are
 * hidden behind it; routines you planned yourself ride along as a combined day. `today` is a
 * parameter so tests and the reminder builder can pin the clock; the override still wins.
 *
 * An override naming a queue session is a PIN (queue.js): the session is that day's, with the
 * weekday's own routines riding along as on any queue day, and the floating rule skips it on
 * other days. Once the session is done the pin is fulfilled and the day reads as if unpinned;
 * from today on, only when it was done in the pinned day's own week (pinState).
 */
export function effectiveRoutineIds(S: State, iso: ISODate, today: ISODate = todayISO()): string[] {
  const ov = S.dayPlan![iso]
  if (ov === 'rest') return []
  const pin = pinState(S, ov, today, iso)
  if (!pin && ov && S.routines.some(r => r.id === ov)) return [ov]
  const wd = new Date(iso + 'T12:00:00').getDay()
  const weekday = ([] as string[]).concat(S.week![wd as Weekday] || []).filter(id => S.routines.some(r => r.id === id))
  const q = pin === 'open' ? ov : queueNext(S, iso, today)
  // The planner's weekday pointers stay hidden on the queue's day even when it has no session for
  // it (every remaining one pinned to another day): those sessions have their days.
  const own = q || queueLiveOn(S, iso, today) ? weekday.filter(id => !S.queue!.ids.includes(id)) : weekday
  return q ? [q, ...own] : own
}
export function effectiveRoutines(S: State, iso: ISODate): Routine[] {
  return effectiveRoutineIds(S, iso).map(id => S.routines.find(r => r.id === id)).filter(Boolean) as Routine[]
}
export const effectiveRoutineId = (S: State, iso: ISODate): string | null => effectiveRoutineIds(S, iso)[0] ?? null
export const effectiveRoutine = (S: State, iso: ISODate): Routine | null => effectiveRoutines(S, iso)[0] ?? null

/**
 * The next day that actually has something to train, looking forward from `iso` (exclusive).
 *
 * Takes a date string rather than reading the clock so callers and tests agree on "today".
 * A routine with no exercises does not count: starting one lands you in an empty session, so
 * it is not an answer to "what is next" (the same guard TabBar applies before starting). On a
 * combined day, any one routine with exercises makes the day trainable.
 * Returns null when the whole week is rest.
 *
 * Return shape carries `routines` (the whole day) plus `routine` = `routines[0]` for the
 * "what's next" label.
 */
export function nextTrainingDay(S: State, iso: ISODate): NextTrainingDay | null {
  for (let i = 1; i <= 7; i++) {
    const d = new Date(iso + 'T12:00:00')
    d.setDate(d.getDate() + i)
    const nextIso = isoOf(d)
    const routines = effectiveRoutines(S, nextIso)
    if (routines.some(r => (r.ex || []).length)) {
      return { iso: nextIso, weekday: d.getDay(), routines, routine: routines[0] }
    }
  }
  return null
}
