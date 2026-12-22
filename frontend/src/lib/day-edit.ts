// "Edit for this day" (1.4.8): a routine changed for one date only, the routine itself untouched.
//
//   S.dayEdits[iso] = { [routineId]: { ex: RoutineSlot[], at: Millis } }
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

export interface DayEdit { ex: RoutineSlot[]; at: Millis }
type DayEditBag = { dayEdits?: Record<string, unknown> | null; routines?: Routine[] | null }

/** How long a past date's edit is kept (days). */
export const KEEP_DAYS = 30

const isMap = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const isDay = (iso: unknown): iso is ISODate => typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(iso)
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v))

/** The edit of routine `rid` on `iso`, when there is a readable one. */
export function dayEditOf(S: DayEditBag | null | undefined, iso: ISODate | null | undefined, rid: string | null | undefined): DayEdit | null {
  if (!isDay(iso) || !rid || !isMap(S?.dayEdits)) return null
  const day = S!.dayEdits![iso]
  if (!isMap(day)) return null
  const e = day[rid]
  if (!isMap(e) || !Array.isArray(e.ex)) return null
  const ex = e.ex.filter((x): x is RoutineSlot => isMap(x) && typeof x.id === 'string' && !!x.id)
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

/**
 * Writes routine `rid`'s exercises for `iso`, in place on a store draft. The same exercises as
 * the routine's own (nothing left changed) clear the edit instead. Prunes old dates.
 */
export function setDayEdit(s: DayEditBag, iso: ISODate, rid: string, ex: RoutineSlot[], { now = Date.now(), today }: { now?: Millis; today: ISODate }): void {
  if (!isDay(iso) || !rid) return
  const own = (s.routines || []).find(r => r?.id === rid)
  if (own && JSON.stringify(own.ex || []) === JSON.stringify(ex)) { clearDayEdit(s, iso, rid, { today }); return }
  const all: Record<string, unknown> = isMap(s.dayEdits) ? s.dayEdits : (s.dayEdits = {})
  // A new object per date, so the store's per-date stamp (sync-merge.ts stampEdits) sees it moved.
  all[iso] = { ...(isMap(all[iso]) ? all[iso] : {}), [rid]: { ex: clone(ex), at: now } }
  pruneDayEdits(s, today)
}

/** Back to the routine on `iso` (one routine, or every one with `rid` null). Mutates `s`. */
export function clearDayEdit(s: DayEditBag, iso: ISODate, rid: string | null, { today }: { today: ISODate }): void {
  if (isMap(s.dayEdits) && isMap(s.dayEdits[iso])) {
    if (rid == null) delete s.dayEdits[iso]
    else {
      const { [rid]: _gone, ...rest } = s.dayEdits[iso] as Record<string, unknown>
      if (Object.keys(rest).length) s.dayEdits[iso] = rest; else delete s.dayEdits[iso]
    }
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
