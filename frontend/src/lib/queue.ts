// The floating coach week (`S.queue`): the week's sessions are an ordered list, and the first
// one not done yet is "today's session" on whatever day you next train. No weekday is attached
// to any of them — the weekday model (`S.week` / `S.dayPlan`) stays for the routines you plan
// yourself, and effectiveRoutineIds (history.js) puts the two side by side.
//
//   S.queue = null | {
//     ids:      string[]      routine ids in slot order = the week's sessions
//     since:    number        ms epoch of the apply; a workout STARTED at/after it is this week's
//     startsOn: 'YYYY-MM-DD'  local date the queue becomes active (the planner's calendar-week rule)
//     label:    string        progress-row title, e.g. 'US W1'
//     strict?:  true        only a workout STARTED at/after `since` counts; the dated name clause of
//                           the DONE RULE is off. Plan's "Start new pass" sets it: the new pass
//                           starts at that moment, and a session logged earlier the same day was
//                           the old pass's, whatever its name says.
//     rotationId?: string   set only by the in-app rotation editor (lib/rotation.js): this pass
//                           is managed here and refills itself when complete. A planner's queue
//                           omits it and is never rewritten by the app.
//   }
//
// The app writes `S.queue` itself only for the in-app rotation feature (lib/rotation.js, marked
// by `rotationId`); otherwise a planner does — any API client that PUTs state with a queue (a
// coaching agent, a script). null = the weekday model alone.
//
// PINS — a session can be given a day. The day sheet writes the per-date override that already
// exists (`S.dayPlan[iso] = <queue routine id>`); nothing new is stored. A pin re-dates the
// session: on its day it is the day's session (the weekday's own routines ride along, as on any
// queue day — effectiveRoutineIds in history.js), on every other day from today on the floating
// rule skips it, and once it is done — on its day or early — the pin is fulfilled and reads as no
// override. A pin on a past date is stale: the session floats again. A pin dated today or later
// on a session the pass already counts done is not fulfilled by that alone: the day trains what
// was picked for it, unless that routine was trained in the pin's own calendar week (the
// profile's week start), on or before its day. Such a pin is not an active pin for the floating
// rule (the pass has nothing left of it to skip); it is read through pinState with the pin's date.
// Pins change which session is NEXT, never what counts as DONE, so weekTally, the reminders'
// tally and whatever a planner reads back are untouched.
//
// DONE RULE — kept word for word with the api's reminder copy (api/queue.js), and the rule a
// planner has to mirror, so nobody disagrees about which session is next: a session is done
// when any FINISHED workout on that routine exists after the week was applied. Missed sets are
// the planner's business. `S.active` is not in `S.workouts`, so a session in progress never
// counts. The name clause is for a "past workout" logged with an early clock: its start predates
// `since`, but it is dated inside the week (on or after `startsOn`) and its name — a merged
// session reads 'US W1 D1 + Core' — says which routines were done. The date bound matters: a
// planner may reuse its routine ids and names every week (W1 again after a restart), so a
// workout from a past week that happens to carry this week's name must never count. `since` is
// a clock only while it is positive: 0 is no apply time at all, and every workout ever logged
// would start after it. And the name clause stops at today: a workout dated later has not
// happened yet. Only a workout the time clause did not count gets this far, so in practice that
// is one an API client wrote, or the one that closed the previous rotation pass on a device whose
// calendar runs ahead (lib/rotation.js steps the new pass's `since` past it). queueDone,
// queueRemaining and pinState take `today`, the clock by default, and the readers that are
// handed a `today` pass it down, so a caller asking about another day gets that day's answer:
// the reminder builder asks each coming date as if it were today (lib/mobile.js).

import { isoOf, todayISO, weekKey, weekStartOf } from './format.ts'
import { dayPick, dayPicks } from './day-pick.ts'
import type { ISODate, State, Workout } from '../types/model.ts'
import type { QueueView, ReadQueue, WeekTally } from '../types/library.ts'

const routineIdsOf = (w: Workout): string[] => (Array.isArray(w.routineIds) ? w.routineIds : (w.routineId ? [w.routineId] : []))
// Does this workout's name name this routine? A combined session joins its routines' names with
// ' + ' (session-merge.js), but a routine can itself be NAMED 'Push + Pull', and then splitting
// the name cannot tell 'Push + Pull + Core' from 'Push', 'Pull', 'Core'. So the name is looked
// for at a ' + ' boundary instead: whole, first, last or in the middle.
const namesRoutine = (w: Workout, name: string | undefined) => {
  if (!name) return false
  const n = String(w.name || '')
  return n === name || n.startsWith(name + ' + ') || n.endsWith(' + ' + name) || n.includes(' + ' + name + ' + ')
}

// Tolerant reader: whole-state sync is last-writer-wins, so a half-written or older-shaped
// queue can arrive from another client. A bad shape reads as "no queue" rather than taking
// Home down with it. A session whose routine no longer exists (deleted in the editor — a
// planner's queue is never rewritten by the app; a rotation-managed one is, by lib/rotation.js)
// is dropped from the week: it could never be started or logged,
// and keeping it would pin the whole week on it; a queue left with no session at all reads as
// no queue. A missing startsOn means active since the day of the apply; with no apply time
// either there is no week to date, and that reads as no queue too. Dating it from 0 put the week
// in 1970, where every workout ever logged is inside it, so it read as finished on arrival.
export const queueOf = (S: Partial<Pick<State, 'queue' | 'routines'>> | null | undefined): ReadQueue | null => {
  const q = S?.queue
  if (!q || typeof q !== 'object' || !Array.isArray(q.ids)) return null
  // A strict pass counts by its clock alone (the name clause is off), so without a positive
  // `since` it could never count a session: unreadable, not a week stuck on its first one.
  if (q.strict === true && !(q.since! > 0)) return null
  const routines = Array.isArray(S!.routines) ? S!.routines : []
  // First valid occurrence of each id: a queue is a set of sessions, and a repeated id would
  // otherwise show twice in the progress row and count twice in the week's tally. The persisted
  // payload is never rewritten — normalizing is a read, not a migration.
  const ids = q.ids.filter((id, i) => q.ids.indexOf(id) === i && routines.some(r => r.id === id))
  if (!ids.length) return null
  const startsOn = typeof q.startsOn === 'string' ? q.startsOn : (q.since! > 0 ? isoOf(new Date(q.since!)) : null)
  if (!startsOn) return null
  return { ...q, ids, startsOn }
}

/**
 * The routines of the loop this app runs (`S.rotation`, lib/rotation.js), as a Set; empty for a
 * fixed week and for a planner's queue. The loop says when they are trained, so a weekday they
 * were planned on before is no day of theirs (#1913). The whole sequence, not `S.queue.ids`: a
 * loop with rest days runs one segment at a time, and rests with none running. Routines outside
 * the loop keep their weekdays beside it. Mirrored in api/queue.js. (Idea and first version by
 * @skrillmurray in #1956.)
 */
export function loopIds(S: Partial<Pick<State, 'queue' | 'routines' | 'rotation' | 'scheduleMode'>> | null | undefined): Set<string> {
  const r = S?.rotation
  if (!r || typeof r !== 'object' || !r.id || !Array.isArray(r.sequence)) return new Set()
  const q = queueOf(S)
  const inCharge = q ? q.rotationId === r.id : S!.scheduleMode === 'rotation'
  return new Set(inCharge ? r.sequence.filter(id => typeof id === 'string' && id !== 'rest') : [])
}

// The DONE RULE for one workout and one session, as of `today` — `isDone` asks it across the log.
const countsFor = (S: State, q: ReadQueue, w: Workout, id: string, today: ISODate): boolean => routineIdsOf(w).includes(id)
  && ((q.since! > 0 && (w.start ?? 0) >= q.since!)
    || (q.strict !== true && String(w.d || '') >= q.startsOn && String(w.d || '') <= today && namesRoutine(w, S.routines.find(r => r.id === id)?.name)))
const isDone = (S: State, q: ReadQueue, id: string, today: ISODate): boolean => S.workouts.some(w => countsFor(S, q, w, id, today))

/** The week's sessions already done as of `today`, in slot order. `[]` without a queue. */
export function queueDone(S: State, today: ISODate = todayISO()): string[] {
  const q = queueOf(S)
  return q ? q.ids.filter(id => isDone(S, q, id, today)) : []
}

/** The sessions still to do as of `today`, in slot order — the first is the next one. `[]` without a queue. */
export function queueRemaining(S: State, today: ISODate = todayISO()): string[] {
  const q = queueOf(S)
  return q ? q.ids.filter(id => !isDone(S, q, id, today)) : []
}

/**
 * The queue's answer for a date: the next undone session, on exactly one day — today, or
 * `startsOn` while that is still ahead (Home's "next week is waiting"). Every other date gets
 * null, so the calendar and the reminders do not paint the same session onto every day.
 * Dates are compared as ISO strings; `today` is passed in so callers and tests agree on it.
 */
export function queueNext(S: State, iso: ISODate, today: ISODate): string | null {
  const q = queueOf(S)
  if (!q) return null
  // The one date the queue answers for is known before any workout is looked at — the calendar
  // asks for thirty dates in a row, so the done-scan runs only for the one that can match.
  const on = today > q.startsOn ? today : q.startsOn
  if (iso !== on) return null
  return nextOn(S, queueRemaining(S, today), on, today)
}

/**
 * Active pins, `[{ iso, id }]`: dated picks naming a session still to do, dated today or later.
 * A date given several routines (lib/day-pick.ts) pins every queue session in its list.
 */
const activePins = (S: State, remaining: string[], today: ISODate): { iso: ISODate; id: string }[] => dayPicks(S)
  .filter(([iso]) => iso >= today)
  .flatMap(([iso, ids]) => ids.filter(id => remaining.includes(id)).map(id => ({ iso, id })))

/** The queue's session for the date `on`: the one pinned there, else the first undone one not pinned to another day. */
const nextOn = (S: State, remaining: string[], on: ISODate, today: ISODate): string | null => {
  const pins = activePins(S, remaining, today)
  const here = pins.find(p => p.iso === on)
  if (here) return here.id
  return remaining.find(id => !pins.some(p => p.id === id)) ?? null
}

/**
 * Is `iso` the day the queue speaks for, with sessions still to do? True even when queueNext is
 * null there because every remaining session is pinned to another day: the planner's weekday
 * pointers stay hidden behind the queue on that day (history.js) whatever it answers.
 */
export function queueLiveOn(S: State, iso: ISODate, today: ISODate): boolean {
  const q = queueOf(S)
  return !!q && iso === (today > q.startsOn ? today : q.startsOn) && queueRemaining(S, today).length > 0
}

/**
 * What a per-date override pointing at `id` on the date `iso` means for the queue as of `today`:
 * 'open': the day trains the session (a session still to do, skipped elsewhere; or one the pass
 * already did, picked again for a day from today on). 'done': a fulfilled pin, to be read as no
 * override. null: not a queue session (or no queue), the plain override rules apply. Without
 * `iso` a done session's pin is fulfilled, the rule for a pin before today.
 */
export function pinState(S: State, id: string | null | undefined, today: ISODate = todayISO(), iso?: ISODate | null): 'open' | 'done' | null {
  const q = queueOf(S)
  if (!q || !id || !q.ids.includes(id)) return null
  if (!isDone(S, q, id, today)) return 'open'
  if (!iso || iso < today) return 'done'
  // Planned for today or later: fulfilled only by training it in that day's own week, up to the day.
  const from = weekKey(iso, weekStartOf(S))
  return S.workouts.some(w => String(w.d || '') >= from && String(w.d || '') <= iso && routineIdsOf(w).includes(id)) ? 'done' : 'open'
}

/**
 * Everything Home's progress row shows, derived once. `items` keep slot order; `state` is
 * 'done', 'next' (the session for the day the queue answers on — pinned there, or the first
 * undone one not pinned to another day — whether or not the queue is active yet), 'pinned'
 * (given another day, carried as `on`; the earliest such day when there are several) or
 * 'later'. `waiting` = the queue is sitting on a future `startsOn`. null without a queue.
 */
export function queueView(S: State, today: ISODate): QueueView | null {
  const q = queueOf(S)
  if (!q) return null
  const remaining = queueRemaining(S, today)
  const on = today > q.startsOn ? today : q.startsOn
  const next = nextOn(S, remaining, on, today)
  const pins = activePins(S, remaining, today).sort((a, b) => (a.iso < b.iso ? -1 : a.iso > b.iso ? 1 : 0))
  // A routine the planner has since retired keeps its id as the name — better than a blank chip.
  const nameOf = (id: string) => S.routines.find(r => r.id === id)?.name ?? id
  return {
    label: q.label || '',
    items: q.ids.map(id => {
      const pin = id !== next && pins.find(p => p.id === id && p.iso !== on)
      return {
        id, name: nameOf(id),
        state: !remaining.includes(id) ? 'done' : id === next ? 'next' : pin ? 'pinned' : 'later',
        ...(pin ? { on: pin.iso } : {}),
      }
    }),
    remaining,
    complete: remaining.length === 0,
    startsOn: q.startsOn,
    waiting: today < q.startsOn,
  }
}

// The routines a date of a fixed week holds, as Home's week strip shows them: the date's own pick
// (a rest day holds none), else the weekday's.
function plannedOn(S: State, iso: ISODate, loop: Set<string>): string[] {
  if (S.dayPlan?.[iso] === 'rest') return []
  const real = (id: string) => S.routines.some(r => r.id === id)
  const picked = dayPick(S, iso).filter(real)
  if (picked.length) return picked
  const wd = new Date(iso + 'T12:00:00').getDay()
  return ([] as string[]).concat(S.week?.[String(wd) as keyof typeof S.week] || []).filter(id => real(id) && !loop.has(id))
}

/**
 * How many days this week's plan holds and how many of them are still to do (#2205). Counted day
 * by day, never workouts against days: two workouts on Monday are one planned day done, and
 * Saturday's plan is still ahead.
 *  - A day gone by with any workout on it is done. Today is done once every routine it holds was
 *    logged today, the rule Home's Today row uses.
 *  - A missed day is made up by a later or earlier workout on its routine, or by any workout on a
 *    day with nothing planned.
 *  - A day still ahead is done early only by its own routine, trained on a day with nothing
 *    planned (Friday's legs on a free Thursday).
 */
function fixedWeek(S: State, today: ISODate, thisWeek: Workout[], loop: Set<string>): { planned: number; left: number } {
  const from = new Date(weekKey(today, weekStartOf(S)) + 'T12:00:00')
  const days: { iso: ISODate; ids: string[]; open: boolean }[] = []
  for (let i = 0; i < 7; i++) {
    const d = new Date(from)
    d.setDate(from.getDate() + i)
    const iso = isoOf(d)
    const ids = plannedOn(S, iso, loop)
    if (ids.length) days.push({ iso, ids, open: true })
  }
  const spare: { w: Workout; free: boolean }[] = []
  for (const iso of new Set(thisWeek.map(w => w.d))) {
    const logged = thisWeek.filter(w => w.d === iso)
    const day = days.find(x => x.iso === iso)
    if (!day) { spare.push(...logged.map(w => ({ w, free: true }))); continue }
    const own = logged.filter(w => routineIdsOf(w).some(id => day.ids.includes(id)))
    const extra = logged.filter(w => !own.includes(w))
    day.open = iso === today && !day.ids.every(id => own.some(w => routineIdsOf(w).includes(id)))
    // A day trained off its plan is done with the first workout; only what came on top is spare.
    if (iso !== today && !own.length) extra.shift()
    spare.push(...extra.map(w => ({ w, free: false })))
  }
  const left: Workout[] = []
  for (const { w, free } of spare) {
    let used = false
    for (const id of routineIdsOf(w)) {
      const day = days.find(x => x.open && x.iso !== today && x.ids.includes(id) && (x.iso < today || free))
      if (day) { day.open = false; used = true }
    }
    if (!used && free) left.push(w)
  }
  for (let i = left.length; i > 0; i--) {
    const missed = days.find(x => x.open && x.iso < today)
    if (missed) missed.open = false
  }
  return { planned: days.length, left: days.filter(x => x.open).length }
}

/**
 * The streak card's fraction, `done / planned`, for the week `today` is in. Without a queue it
 * is the days of this week's plan that are done over the days it holds (fixedWeek below; a
 * combined day is one day), and once nothing is left, every day trained, extra ones too; with
 * nothing planned, simply this week's workouts. With an active queue the coach week is the
 * unit, and your own training counts beside it: `planned` is the queue's sessions plus the
 * weekdays you plan yourself (a weekday whose routines the queue already covers adds nothing),
 * and `done` is the queue's finished sessions plus this calendar week's workouts on top of them
 * — your own days, freestyle sessions, a redo of a session already done, a queue-routine workout
 * from before the apply. A merged 'US W1 D2 + Core' session counts for both sides: the queue's
 * session through the queue, your Core day as training on top, the two units `planned` added.
 * A queue still ahead of its `startsOn` (queueView's `waiting`) is next week's plan, so until
 * then the card is the calendar-week count alone and the progress row speaks for the coming week.
 */
export function weekTally(S: State, today: ISODate): WeekTally {
  const ws = weekStartOf(S)
  const week = weekKey(today, ws)
  const thisWeek = S.workouts.filter(w => weekKey(w.d, ws) === week)
  const q0 = queueOf(S)
  const q = q0 && today >= q0.startsOn ? q0 : null
  // A weekday counts as planned only for routines that still exist (a pointer left behind by a
  // deleted routine shows as rest on the strip, and effectiveRoutineIds drops it). "Covered by
  // the queue" is tested against the raw ids: a queue routine deleted mid-week is gone from
  // `q.ids`, but a weekday pointer to it is still not a day you planned yourself.
  const unqueued = (id: string) => !(q && S.queue!.ids.includes(id))
  // A routine of the loop this app runs has no weekday of its own, whichever segment runs (#1913).
  const loop = loopIds(S)
  const ownIds = (ids: string[] | string | null | undefined) => ([] as string[]).concat(ids || []).filter(id => S.routines.some(r => r.id === id) && unqueued(id) && !loop.has(id))
  const ownDays = Object.values<string[] | undefined>(S.week || {}).filter(ids => ownIds(ids).length).length
  if (!q) {
    const { planned, left } = fixedWeek(S, today, thisWeek, loop)
    if (!planned) return { done: thisWeek.length, planned }
    return { done: left > 0 ? planned - left : Math.max(planned, new Set(thisWeek.map(w => w.d)).size), planned }
  }
  // The workout that earns each session its credit is the earliest one the DONE RULE accepts
  // (by date, not array position — a backfilled log is not always in order); every other
  // workout this week is training on top, and so is a crediting workout's own half.
  const chrono = (a: Workout, b: Workout) => ((a.d || '') < (b.d || '') ? -1 : (a.d || '') > (b.d || '') ? 1 : (a.start || 0) - (b.start || 0))
  const credited = new Set(q.ids.map(id => S.workouts.filter(w => countsFor(S, q, w, id, today)).sort(chrono)[0]).filter(Boolean))
  // (a logged workout keeps its credit even if its routine was deleted since — existence only
  // decides what is PLANNED). Training on top stops at `today`, as the DONE RULE's name clause
  // does: a workout dated later this week counts from its own day on, so the card cannot count
  // one the progress row still shows as to do.
  const other = thisWeek.filter(w => String(w.d || '') <= today && (!credited.has(w) || routineIdsOf(w).some(unqueued))).length
  return { done: queueDone(S, today).length + other, planned: q.ids.length + ownDays }
}
