// The day plan: which routines a date holds (the override, the coach week's next session, the
// weekday's own routines), and the next day with something to train.
import { todayISO, isoOf } from '../format.ts'
import { queueNext, pinState, queueLiveOn, loopIds } from '../queue.ts'
import { dayPick, dayPickList } from '../day-pick.ts'
import { weekIdsOn } from '../week-from.ts'
import type { ISODate, Routine, State } from '../../types/model.ts'
import type { NextTrainingDay } from '../../types/history.ts'
import { routinesOnDay } from '../day-edit.ts'

/**
 * The routines planned for a date, in merge order. Plural is the primary form now that a
 * weekday can hold several routines (`S.week[wd]` is `string[]`); the singular helpers below
 * are thin wrappers. `[]` — a stray empty array, or a key that is absent — all mean rest, so
 * "is this a rest day?" is `effectiveRoutineIds(S, iso).length === 0`.
 *
 * `S.dayPlan[iso]` stays scalar (a routine id, the `'rest'` sentinel, or undefined), so every
 * older app reads it as before. A date given several routines (1.4.7) keeps the whole list in
 * `S.dayPlanIds[iso]`, read only while its first id is still `S.dayPlan[iso]` (lib/day-pick.ts).
 * Such a combined pick is the day: the weekday's routines do not ride along, queue sessions in
 * it are pins like a single one, and a fulfilled one drops out. When nothing of it is left to
 * train (every routine gone or done), the day reads as its single first id would.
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
  const ov = S.dayPlan?.[iso]
  if (ov === 'rest') return []
  const list = dayPickList(S, iso)
  if (list) {
    const left = list.filter(id => S.routines.some(r => r.id === id) && pinState(S, id, today, iso) !== 'done')
    if (left.length) return left
  }
  const pin = pinState(S, ov, today, iso)
  if (!pin && ov && S.routines.some(r => r.id === ov)) return [ov]
  // A routine in the loop this app runs has no weekday of its own, whichever segment is running
  // (#1913): its old fixed-week days would otherwise come back beside the rotation.
  const loop = loopIds(S)
  const weekday = weekIdsOn(S, iso).filter(id => S.routines.some(r => r.id === id) && !loop.has(id))
  const q = pin === 'open' ? ov : queueNext(S, iso, today)
  // The planner's weekday pointers stay hidden on the queue's day even when it has no session for
  // it (every remaining one pinned to another day): those sessions have their days.
  const own = q || queueLiveOn(S, iso, today) ? weekday.filter(id => !S.queue!.ids.includes(id)) : weekday
  return q ? [q, ...own] : own
}
/**
 * Whether a date's own pick is in force (the "changed for this day" / "rescheduled" marks): a
 * rest marker, or a pick with something not yet fulfilled. A pinned queue session done since
 * reads as no override, and so does a combined pick whose every session is.
 */
export function dayOverridden(S: State, iso: ISODate, today: ISODate = todayISO()): boolean {
  const ov = S.dayPlan?.[iso]
  if (ov === undefined) return false
  if (ov === 'rest') return true
  // A combined pick counts by the routines it still holds; with none left, as its first id alone.
  const held = dayPick(S, iso).filter(id => S.routines.some(r => r.id === id))
  return (held.length > 1 ? held : [ov]).some(id => pinState(S, id, today, iso) !== 'done')
}
/**
 * The plan a date has without its own pick: the weekday's routines, with the coach week's session
 * on its day. The day sheet's "Weekly plan:" line, and what a pick is compared with.
 */
export function weeklyRoutineIds(S: State, iso: ISODate, today: ISODate = todayISO()): string[] {
  const rest: Record<string, unknown> = { ...(S.dayPlan || {}) }
  delete rest[iso]
  return effectiveRoutineIds({ ...S, dayPlan: rest } as State, iso, today)
}
/**
 * What the day sheet stores for a date given exactly `ids` (setDayPick's pick): 'rest' for none,
 * null when they are the weekly plan in its order (the date's override goes), else the list. The
 * MCP's set_day_plan writes through this too, so the two cannot store a day differently.
 */
export function dayPickFor(S: State, iso: ISODate, ids: string[], today: ISODate = todayISO()): string[] | 'rest' | null {
  if (!ids.length) return 'rest'
  return ids.join('\n') === weeklyRoutineIds(S, iso, today).join('\n') ? null : ids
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
    const routines = routinesOnDay(S, effectiveRoutines(S, nextIso), nextIso)
    if (routines.some(r => (r.ex || []).length)) {
      return { iso: nextIso, weekday: d.getDay(), routines, routine: routines[0] }
    }
  }
  return null
}
