// Moving a workout that is already in history to another date or start time.
//
// Nothing about what was lifted changes here: the sets, the volume and the notes are the
// record. What changes is when it happened — which means the history has to be re-filed in
// date order, the session has to keep the length it had, and the PR badges have to be
// re-derived, because "this was a personal record" is a claim about what came before it.
//
// Kept pure and separate from backfill.js (which is about logging a session that never
// existed) so the date arithmetic and the badge surgery are testable without the UI.
import { insertChronological, backfillStart } from './backfill.js'
import { bestWeightForEntry, entryExcluded } from './history.ts'
import { entryContext, isGymSplit, matchesContext } from './gym-split.js'
import { beatsWeight } from './exercises.ts'
import { stampWorkout } from './sync-merge.ts'
import { isoOf } from './format.ts'
import { deviceZone } from './finish-workout.ts'
import { entryAs, entryDbLoad } from './dumbbells.ts'
import type { ISODate, Millis, State, Workout } from '../types/model.ts'
import type { DbLoad } from '../types/library.ts'

const MEANINGS: DbLoad[] = ['as', 'each', 'total']
type Bar = Partial<Record<DbLoad, number>>
type Place = { at: ReturnType<typeof entryContext>; bar: Bar }

/** What tells two copies of a workout apart: its id, or a legacy record's day and start. */
type WorkoutKeyed = { id?: string | null; d?: ISODate; start?: Millis } | null | undefined

// Before ids existed a workout was keyed for sync by its day and start time
// (`workoutKey` in sync-merge.js). That is exactly what this edit changes, so moving such a
// record would give it a new key and the other device's untouched copy would come back from
// the merge as a second workout. Freezing the old key as the id keeps both sides agreeing on
// which record this is, and the union-by-id then lets the newer copy win.
export const legacySyncKey = (w: WorkoutKeyed): string => `${w?.d}|${w?.start}`

// What the clocks in `zone` read at `ms`, written as if it were UTC. NaN for a zone Intl does not know.
const wallClock = (ms: Millis, zone: string): number => {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(new Date(ms))
    const g = (type: string) => Number(parts.find(p => p.type === type)?.value)
    return Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'))
  } catch { return NaN }
}

// Epoch of `iso` at `time` on the clocks of `zone`, the zone a workout was done in (`w.tz`). Without
// one, or with one this device does not know, it is this device's clock (backfillStart).
export function startIn(iso: ISODate, time: string | undefined, zone?: string | null): Millis {
  const want = Date.parse(`${iso}T${time || '18:00'}:00Z`)
  if (!zone || !Number.isFinite(want)) return backfillStart(iso, time)
  // The offset of the day before, then of the day after: the clocks may change in between. A time that
  // comes twice is its first one and a time that is skipped moves on an hour, as Date has it.
  const from = (near: number) => want - (wallClock(near, zone) - near)
  const before = from(want - 86400000), after = from(want + 86400000)
  if (!Number.isFinite(before)) return backfillStart(iso, time)
  return wallClock(before, zone) !== want && wallClock(after, zone) === want ? after : before
}

// The start time beside the workout's date: on the clocks of the place it was done in, since `d` is
// that place's day. Read on this device's clock, a workout from a trip shows the wrong time, and
// saving that time with `d` moved it by a day.
export const startTimeOf = (w: (WorkoutKeyed & { tz?: string | null }) | null | undefined): string => {
  const pad = (n: number) => String(n).padStart(2, '0')
  const wall = w?.tz ? wallClock(w.start || 0, w.tz) : NaN
  if (Number.isFinite(wall)) return new Date(wall).toISOString().slice(11, 16)
  const d = new Date(w?.start || 0)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

// The day it is now in `zone`: the last one a workout done there can be moved to. This device's day
// without a zone, or with one it does not know.
export const todayIn = (zone?: string | null, now: Millis = Date.now()): ISODate => {
  const wall = zone ? wallClock(now, zone) : NaN
  return Number.isFinite(wall) ? new Date(wall).toISOString().slice(0, 10) : isoOf(new Date(now))
}

// Which workout an edit is about. Ids are the identity everywhere else, but a legacy record
// has none and `x.id === undefined` would happily match the wrong one, so it is compared by the
// key the sync gives it (`workoutKey` in sync-merge.js). That is also what a move or an edit
// freezes as its id — so a sheet still holding the copy from before that (the detail sheet, when
// a sync brings the frozen record in while it is open) still finds its workout.
const syncKeyOf = (w: WorkoutKeyed) => (w?.id != null ? w.id : legacySyncKey(w))
export const sameWorkout = (a: WorkoutKeyed, b: WorkoutKeyed): boolean => syncKeyOf(a) === syncKeyOf(b)

// The workout as it is after the move: same session, new position in time. The duration is
// carried rather than recomputed, so a session that ran 47 minutes still ran 47 minutes.
export function retimeWorkout(w: Workout, iso: ISODate, time?: string): Workout {
  const duration = Math.max(0, (w.end ?? w.start)! - w.start!)
  const start = startIn(iso, time, w.tz)
  const moved = { ...w, d: iso, start, end: start + duration }
  if (w.id == null) moved.id = legacySyncKey(w)
  return moved
}

// `prs` is written once, at finish, against the all-time best (bestWeightFor) — which reads as
// chronological only because history normally grows forwards. Once a session moves, a badge it
// was given may no longer be true.
//
// The rule is deliberately asymmetric: a move can take a badge away from any session whose
// claim the new order breaks, but only the session that moved can gain one. Imported and
// backfilled history is filed with `prs: []` for every session on purpose, so awarding badges
// by pure chronology would make a year of imported workouts sprout trophies the user never
// earned the first time one date was nudged. Revoking a claim the order has falsified is a
// correction; handing out new ones is an invention.
//
// A dumbbell weight is compared in the meaning its own session logged it in, as the finish does
// (lib/dumbbells.ts): 22 in each hand beats last week's 40 for both together, and stays the record
// when one of the two is corrected later.
//
// An exercise kept per gym (`exGym`, lib/gym-split.js) leads what came before it at its own place.
//
// Only `exerciseIds` are reconsidered — every other badge in history is left exactly as it was.
export function rebuildPrHistory(workouts: Workout[], exerciseIds: Iterable<string> | null | undefined, moved: object | null = null, exGym: State['exGym'] = undefined): Workout[] {
  const ids = new Set(exerciseIds || [])
  if (!ids.size) return workouts
  const best = new Map<string, Bar>()   // the bar to beat, per meaning
  // For an exercise kept per gym, the bar at each place so far: one pass, however long the log is.
  const placed = new Map<string, Map<string, Place>>()
  return workouts.map(w => {
    const had = w.prs || []
    const kept = []
    let trains = false
    for (const e of w.entries || []) {
      if (!ids.has(e.id)) continue
      trains = true
      const top = bestWeightForEntry(e)
      const as = entryDbLoad(e)
      // Leads everything dated before it. The running best grows whether or not a badge is
      // written, so a session that cannot gain one still raises the bar for the next. "Leads"
      // is the finish sheet's own test (beatsWeight): on an assistance machine the record is the
      // least help, so there a lighter load leads (issue #232).
      const bar = best.get(e.id) || {}
      const bars = [bar]
      let toBeat = bar[as] || 0, first = false
      if (isGymSplit({ exGym }, e.id)) {
        // The places that count as this one, as gymSplitView reads them: the matching ones, else
        // the sessions from before there were gyms.
        const at = entryContext(w, e), key = at.gym + '|' + at.brand.toLocaleLowerCase()
        const places = placed.get(e.id) || new Map<string, Place>()
        const same = [...places.values()].filter(p => matchesContext(p.at, at))
        const here = same.length ? same : [...places.values()].filter(p => p.at.gym == null && !p.at.brand)
        first = !here.length && places.size > 0
        toBeat = here.reduce((b, p) => (beatsWeight(e.id, p.bar[as] || 0, b) ? p.bar[as]! : b), 0)
        if (!places.has(key)) places.set(key, { at, bar: {} })
        bars.push(places.get(key)!.bar)
        placed.set(e.id, places)
      }
      const leads = !first && beatsWeight(e.id, top, toBeat)
      for (const to of MEANINGS) {
        const w = as === to ? top : bestWeightForEntry(entryAs(e, to))
        for (const b of bars) if (beatsWeight(e.id, w, b[to] || 0)) b[to] = w
      }
      best.set(e.id, bar)
      // Kept out of progression (#2138): it raises the bar like any lift, and wears no badge.
      if (leads && (w === moved || had.includes(e.id)) && !entryExcluded(w, e)) kept.push(e.id)
    }
    if (!trains) return w
    const prs = [...new Set([...had.filter(id => !ids.has(id)), ...kept])]
    if (prs.length === had.length && prs.every((id, i) => id === had[i])) return w
    return { ...w, prs }
  })
}

// The history after a workout has been moved: the old copy is gone, the moved one sits where
// its new date and start time put it, and every exercise it touches has its badges rebuilt.
// Returns the new array, or `null` when there is nothing to move. The caller stores it.
//
// The moved workout carries the time of the move (stampWorkout): a conflict with a copy that
// still holds it where it was keeps the version edited last, not whichever copy is newer as a
// whole — a phone that logged a weigh-in since would otherwise put it back.
export function moveWorkout(workouts: Workout[] | null | undefined, ref: WorkoutKeyed, iso: ISODate, time?: string, now: Millis = Date.now(), zone: string | null = deviceZone(), exGym: State['exGym'] = undefined): Workout[] | null {
  const list = Array.isArray(workouts) ? workouts : []
  const current = list.find(w => sameWorkout(w, ref))
  if (!current) return null
  // The time is on the clocks of the workout's own zone (startTimeOf), so it keeps that zone. One
  // without a zone, or with one this device cannot read, was timed on this device's clock and takes
  // its zone, or none: a wrong zone would shift the start (#1594).
  const { tz: own, ...retimed } = retimeWorkout(current, iso, time)
  const tz = own && Number.isFinite(wallClock(retimed.start!, own)) ? own : zone
  const moved = stampWorkout({ ...retimed, ...(tz ? { tz } : {}) }, now)
  const filed = insertChronological(list.filter(w => w !== current), moved)
  return rebuildPrHistory(filed, (current.entries || []).map(e => e.id), moved, exGym)
}

// The longest a session can be said to have run: a day. Past that it is a typo (99999 read as
// 1666 hours), and a session ending weeks from now throws off every stat that sums time.
export const MAX_DURATION_MIN = 24 * 60

// Whether a session started on `iso` at `time` and running `minutes` would still be going on at
// `now`. Today's date with a later time passed the date check and filed the workout hours ahead.
export const endsInFuture = (iso: ISODate, time: string | undefined, minutes: unknown, now: Millis = Date.now(), zone: string | null = null): boolean =>
  startIn(iso, time, zone) + Math.max(0, Number(minutes) || 0) * 60000 > now

// How long a saved session ran, in whole minutes — what the duration row starts from. At least a
// minute, the way a logged past session is at least one (backfillEnd).
export const durationMinOf = (w: WorkoutKeyed & { end?: Millis }): number => Math.max(1, Math.round(Math.max(0, (w?.end ?? w?.start ?? 0) - (w?.start ?? 0)) / 60000))

// The history after a session's length is corrected — the workout nobody ended until they got
// home, and that now reads three hours. The start stays where it was and the end follows it;
// nothing else changes, since neither the order of history nor any badge depends on the length.
// Stamped like every edit of a saved workout (stampWorkout), for a conflict to keep it. Returns
// the new array, or `null` when the workout is not there or already runs that long.
export function setWorkoutDuration(workouts: Workout[] | null | undefined, ref: WorkoutKeyed, minutes: unknown, now: Millis = Date.now()): Workout[] | null {
  const list = Array.isArray(workouts) ? workouts : []
  const current = list.find(w => sameWorkout(w, ref))
  const min = Math.min(MAX_DURATION_MIN, Math.max(1, Math.round(Number(minutes) || 0)))
  if (!current || !Number.isFinite(current.start) || (current.end != null && min === durationMinOf(current))) return null
  // A record from before ids is keyed by its day and start, and neither moves here.
  const edited = stampWorkout({ ...current, end: current.start! + min * 60000 }, now)
  return list.map(w => (w === current ? edited : w))
}
