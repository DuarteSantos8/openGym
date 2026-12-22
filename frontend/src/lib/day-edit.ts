// "Edit for this day" (1.4.8): a routine changed for one date only, the routine itself untouched.
//
//   S.dayEdits[iso] = { [routineId]: { ex: RoutineSlot[], at: Millis, unit?: 'kg' | 'lb' } }
//   S.dayEdits[iso] = { [routineId]: { reset: true, at: Millis } }     back to the routine
//
// `unit` is the unit the weights are in. An app before 1.4.8 that switches the profile converts
// every weight it knows and not these, so the profile's unit alone cannot say (dayEditUnit). A
// reset leaves a mark rather than nothing for the same reason: such an app's merge keeps its own
// older copy of a date under the newer stamp, and with nothing there a reset it undid looked just
// like an edit it lost. With the marks, the later `at` tells (joinDayEdit).
//
// `ex` is a whole copy of the routine's exercises as they will start that day, in the routine's
// own slot shape (swaps, added or removed exercises, sets, reps, weights, order). Starting that
// routine on that date builds from the copy (session-merge.js buildCombinedEntries `day`); every
// other date, and every other routine, starts as before. A copy is taken whole, so a routine
// changed or emptied since still starts what the day showed; a routine that is gone is gone, and
// its copy is never started (it ages out with the rest).
//
// Additive only: an app before 1.4.8 knows nothing of the field, keeps it as it came, and simply
// starts the plain routine. It syncs per date like dayPlan (sync-merge.ts / api/sync-stamps.js
// PER_KEY), so a day edited on the phone and another edited on the laptop both hold; two devices
// editing the same date meanwhile: the later one wins that date. Dates older than KEEP_DAYS are
// pruned on every write here.
import type { ISODate, Millis, Routine, RoutineSlot } from '../types/model.ts'
import { isoOf } from './format.ts'
import { convertSlots } from './units.js'

export interface DayEdit { ex: RoutineSlot[]; at: Millis }
type Unit = 'kg' | 'lb'
type DayEditBag = { dayEdits?: Record<string, unknown> | null; routines?: Routine[] | null; unit?: string; unitSet?: unknown }

/** How long a past date's edit is kept (days). */
export const KEEP_DAYS = 30

const isMap = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const isDay = (iso: unknown): iso is ISODate => typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(iso)
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v))

/**
 * The unit an edit's weights are in: its own, else the profile's. A switch that kept the numbers
 * (`unitSet.convert` false) made after the edit renamed its unit too, though an app before 1.4.8
 * could not write that down.
 */
export function dayEditUnit(S: DayEditBag | null | undefined, e: Record<string, unknown>): Unit {
  const now: Unit = S?.unit === 'lb' ? 'lb' : 'kg'
  if ((e.unit !== 'kg' && e.unit !== 'lb') || e.unit === now) return now
  const set = isMap(S?.unitSet) ? S!.unitSet as Record<string, unknown> : null
  if (set?.convert === false && (Number(set.at) || 0) >= (Number(e.at) || 0)) return now
  return e.unit
}

/** The edit of routine `rid` on `iso`, in the profile's unit, when there is a readable one. */
export function dayEditOf(S: DayEditBag | null | undefined, iso: ISODate | null | undefined, rid: string | null | undefined): DayEdit | null {
  if (!isDay(iso) || !rid || !isMap(S?.dayEdits)) return null
  const day = S!.dayEdits![iso]
  if (!isMap(day)) return null
  const e = day[rid]
  if (!isMap(e) || !Array.isArray(e.ex)) return null
  const own = e.ex.filter((x): x is RoutineSlot => isMap(x) && typeof x.id === 'string' && !!x.id)
  const ex = convertSlots(S, own, dayEditUnit(S, e), S?.unit === 'lb' ? 'lb' : 'kg') as RoutineSlot[]
  return { ex, at: Number(e.at) || 0 }
}

/** The routines edited for `iso` (ids), in no particular order. */
export function dayEditedIds(S: DayEditBag | null | undefined, iso: ISODate): string[] {
  const day = isMap(S?.dayEdits) && isDay(iso) ? S!.dayEdits![iso] : null
  return isMap(day) ? Object.keys(day).filter(rid => dayEditOf(S, iso, rid)) : []
}

/**
 * The routine as it starts on `iso`: its day edit's exercises in place of its own, else the
 * routine itself (the same object). `iso` null or undefined: always the routine.
 */
export function routineOnDay<R extends Routine>(S: DayEditBag | null | undefined, r: R, iso: ISODate | null | undefined): R {
  const e = r && iso ? dayEditOf(S, iso, r.id) : null
  return e ? { ...r, ex: e.ex } : r
}

/** Several routines of one date, each as it starts that day. */
export const routinesOnDay = <R extends Routine>(S: DayEditBag | null | undefined, routines: R[], iso: ISODate | null | undefined): R[] =>
  routines.map(r => routineOnDay(S, r, iso))

/** Every slot of every readable day edit: what the media prefetch and the library's sweeps look at. */
export function dayEditSlots(S: DayEditBag | null | undefined): RoutineSlot[] {
  if (!isMap(S?.dayEdits)) return []
  return Object.keys(S!.dayEdits!).flatMap(iso => dayEditedIds(S, iso).flatMap(rid => dayEditOf(S, iso, rid)!.ex))
}

/**
 * `S.dayEdits` with every edit's exercises run through `fn`: what a change of all routines at once
 * (an exercise deleted or merged, the step of every exercise) does to the dates edited on their
 * own. `fn` gets the slots and returns the new ones, or the same list for "nothing to do". Only a
 * date something changed on gets a new object, so only that one is stamped for the sync. Returns
 * the same value when nothing changed at all.
 */
export function mapDayEdits<T extends DayEditBag['dayEdits']>(dayEdits: T, fn: (ex: RoutineSlot[]) => RoutineSlot[]): T {
  if (!isMap(dayEdits)) return dayEdits
  let touched = false
  const out: Record<string, unknown> = {}
  for (const [iso, day] of Object.entries(dayEdits)) {
    out[iso] = day
    if (!isMap(day)) continue
    for (const [rid, e] of Object.entries(day)) {
      if (!isMap(e) || !Array.isArray(e.ex)) continue
      const ex = fn(e.ex as RoutineSlot[])
      if (ex === e.ex) continue
      out[iso] = { ...(out[iso] as Record<string, unknown>), [rid]: { ...e, ex } }
      touched = true
    }
  }
  return touched ? out as T : dayEdits
}

/** Drops every date older than KEEP_DAYS before `today`, and empty dates. Mutates `s`. */
export function pruneDayEdits(s: DayEditBag, today: ISODate): void {
  if (!isMap(s.dayEdits)) { if ('dayEdits' in s) delete s.dayEdits; return }
  const d = new Date(today + 'T12:00:00')
  d.setDate(d.getDate() - KEEP_DAYS)
  const oldest = isoOf(d)
  for (const iso of Object.keys(s.dayEdits)) {
    const day = s.dayEdits[iso]
    if (!isDay(iso) || iso < oldest || !isMap(day) || !Object.keys(day).length) delete s.dayEdits[iso]
  }
  if (!Object.keys(s.dayEdits).length) delete s.dayEdits
}

// The time of a change to an edit: always later than the one it replaces, whatever the clock says.
const after = (was: unknown, now: Millis): Millis => Math.max(now, isMap(was) ? (Number(was.at) || 0) + 1 : 0)

/**
 * Two copies of one date that carry the same sync stamp and still differ: an app before 1.4.8
 * merged in between and kept its older copy (sync-merge.ts applyEdits, the same rule by hand in
 * api/sync-stamps.js). Per routine the later `at` is the real one, and on a tie `x`'s. Returns `x`
 * itself when it has nothing to learn from `y`.
 */
export function joinDayEdit(x: unknown, y: unknown): unknown {
  if (!isMap(y)) return x
  const mine: Record<string, unknown> = isMap(x) ? x : {}
  let out = mine
  for (const [rid, e] of Object.entries(y)) {
    if (!isMap(e)) continue
    const m = mine[rid]
    if (isMap(m) && (Number(m.at) || 0) >= (Number(e.at) || 0)) continue
    if (out === mine) out = { ...mine }
    out[rid] = clone(e)
  }
  return out === mine ? x : out
}

/**
 * Writes routine `rid`'s exercises for `iso`, in place on a store draft. The same exercises as
 * the routine's own (nothing left changed) clear the edit instead. Prunes old dates.
 */
export function setDayEdit(s: DayEditBag, iso: ISODate, rid: string, ex: RoutineSlot[], { now = Date.now(), today }: { now?: Millis; today: ISODate }): void {
  if (!isDay(iso) || !rid) return
  const own = (s.routines || []).find(r => r?.id === rid)
  if (own && JSON.stringify(own.ex || []) === JSON.stringify(ex)) { clearDayEdit(s, iso, rid, { now, today }); return }
  const all: Record<string, unknown> = isMap(s.dayEdits) ? s.dayEdits : (s.dayEdits = {})
  const day = isMap(all[iso]) ? all[iso] : {}
  // A new object per date, so the store's per-date stamp (sync-merge.ts stampEdits) sees it moved.
  all[iso] = { ...day, [rid]: { ex: clone(ex), at: after(day[rid], now), unit: s.unit === 'lb' ? 'lb' : 'kg' } }
  pruneDayEdits(s, today)
}

/**
 * Back to the routine on `iso` (one routine, or every one with `rid` null). Mutates `s`. The edit
 * leaves its reset mark (see the file's header); it goes with the date, like an edit.
 */
export function clearDayEdit(s: DayEditBag, iso: ISODate, rid: string | null, { now = Date.now(), today }: { now?: Millis; today: ISODate }): void {
  if (isMap(s.dayEdits) && isMap(s.dayEdits[iso])) {
    const day = s.dayEdits[iso] as Record<string, unknown>
    const gone = (rid == null ? Object.keys(day) : [rid]).filter(id => isMap(day[id]) && !(day[id] as Record<string, unknown>).reset)
    if (gone.length) s.dayEdits[iso] = { ...day, ...Object.fromEntries(gone.map(id => [id, { reset: true, at: after(day[id], now) }])) }
  }
  pruneDayEdits(s, today)
}

/** The exercises an edit of `rid` on `iso` starts from: the edit's own, else the routine's. */
export function dayEditBase(S: DayEditBag | null | undefined, iso: ISODate, rid: string): RoutineSlot[] | null {
  const e = dayEditOf(S, iso, rid)
  if (e) return clone(e.ex)
  const r = (S?.routines || []).find(x => x?.id === rid)
  return r ? clone(r.ex || []) : null
}
