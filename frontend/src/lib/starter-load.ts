// A starter plan on its way into your week (1.4.9): which weekdays it starts on, what loading it
// writes, and the Undo that takes back exactly that.
//
// The days used to be the catalogue's own (Monday, Wednesday, Friday), so someone who installed the
// app on a Wednesday began with "Full Body B" and had a missed Monday. Now the first routine is on
// the first chosen day from `start` on, and the days before `start` have no plan (lib/week-from.ts).
import { isoOf } from './format.ts'
import { contentHash } from './coach-undo.ts'
import { deleteRoutine } from './routines.ts'
import type { ISODate, Routine, State, Weekday } from '../types/model.ts'

type Key = `${Weekday}`
const wdOf = (iso: ISODate): number => new Date(iso + 'T12:00:00').getDay()
const plusDays = (iso: ISODate, n: number): ISODate => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return isoOf(d) }
const idsOn = (S: State, day: number): string[] =>
  ([] as string[]).concat(S.week?.[String(day) as Key] || []).filter(id => S.routines.some(r => r.id === id))
const fromStart = (days: number[], start: ISODate): number[] => {
  const s = wdOf(start)
  return [...new Set(days)].sort((a, b) => ((a - s + 7) % 7) - ((b - s + 7) % 7))
}

/** The hour from which today is over for a first workout. */
const LATE = 21
/** The day a new plan can begin: today, or tomorrow once today is trained or nearly over. */
export function planStart(S: State, today: ISODate, hour: number): ISODate {
  return hour >= LATE || S.workouts.some(w => w.d === today) ? plusDays(today, 1) : today
}

/**
 * The weekdays the picker opens on, for a plan written for `written` (its catalogue weekdays): the
 * same rhythm from `start` on. A week that already holds as many training days keeps those.
 */
export function presetDays(S: State, written: number[], start: ISODate): number[] {
  const mine = [0, 1, 2, 3, 4, 5, 6].filter(d => idsOn(S, d).length)
  if (mine.length === written.length) return fromStart(mine, start)
  const first = written[0] ?? 0
  return written.map(d => (wdOf(start) + ((d - first + 7) % 7)) % 7)
}

/** The routines on the chosen days, the first on the first day from `start` on, then in turns. */
export function scheduleOn(routines: Routine[], days: number[], start: ISODate): { day: number; routineId: string }[] {
  if (!routines.length) return []
  return fromStart(days, start).map((day, i) => ({ day, routineId: routines[i % routines.length]!.id }))
}

/** What one load did, for its Undo. */
export interface LoadRecord {
  added: { id: string; hash: string }[]
  days: { day: Key; was: string[] | null; now: string; from: ISODate | null }[]
}

/**
 * Adds the plan's routines and puts them on their weekdays, in the store's draft `s`. A routine you
 * already have under the same name with the same exercises is used as it is; none is ever changed.
 */
export function loadPlan(s: State, routines: Routine[], schedule: { day: number; routineId: string }[], start: ISODate): LoadRecord {
  const idOf: Record<string, string> = {}
  const sameLift = (a: Routine, b: Routine) => a.ex.length === b.ex.length && a.ex.every((e, i) => e.id === b.ex[i]!.id)
  const rec: LoadRecord = { added: [], days: [] }
  for (const r of routines) {
    const have = s.routines.find(x => x.name === r.name && sameLift(x, r))
    idOf[r.id] = have ? have.id : r.id
    if (!have) { s.routines.push(r); rec.added.push({ id: r.id, hash: contentHash(r) }) }
  }
  s.week = s.week || {}
  for (const { day, routineId } of schedule) {
    const d = String(day) as Key, id = idOf[routineId]!
    const was = s.week[d] == null ? null : ([] as string[]).concat(s.week[d]!)
    // The same routine on the same day already: nothing to write, and its past stays as it was.
    if (was?.length === 1 && was[0] === id) continue
    rec.days.push({ day: d, was, now: id, from: s.weekFrom?.[d] ?? null })
    s.week[d] = [id]
    s.weekFrom = { ...s.weekFrom, [d]: start }
  }
  return rec
}

/**
 * Takes a load back, in the draft `s`: the routines it added and the weekdays it changed. A routine
 * edited since, or trained already, stays with its days, and so does a weekday planned again since.
 * Returns the names of the routines that stayed.
 */
export function undoLoad(s: State, rec: LoadRecord): string[] {
  const usedIn = (w: { routineId?: string | null; routineIds?: string[] } | null | undefined, id: string) =>
    !!w && ((w.routineIds || []).includes(id) || w.routineId === id)
  const kept = rec.added
    .map(a => ({ a, r: s.routines.find(r => r.id === a.id) }))
    .filter(({ a, r }) => r && (contentHash(r) !== a.hash || usedIn(s.active, a.id) || s.workouts.some(w => usedIn(w, a.id))))
    .map(({ r }) => r!)
  const week = s.week || (s.week = {})
  for (const { day, was, now, from } of rec.days) {
    const cur = ([] as string[]).concat(week[day] || [])
    if (cur.length !== 1 || cur[0] !== now || kept.some(r => r.id === now)) continue
    const back = (was || []).filter(id => s.routines.some(r => r.id === id))
    if (back.length) week[day] = back; else delete week[day]
    const since = { ...s.weekFrom }
    if (from) since[day] = from; else delete since[day]
    if (Object.keys(since).length) s.weekFrom = since; else delete s.weekFrom
  }
  for (const { id } of rec.added) if (!kept.some(r => r.id === id)) deleteRoutine(s, id)
  return kept.map(r => r.name)
}
