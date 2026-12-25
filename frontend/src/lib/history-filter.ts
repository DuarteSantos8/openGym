// Narrowing the history to one exercise, to some days, or both (#2024). Only the view: nothing here
// changes a workout. The rows are History's own (views/History.jsx historyRows): workouts, and
// between them notes, recovery sessions and activities, which count for a day but have no exercise.
import { exOr, matchExercise, normalizeStr } from './exercises.ts'
import { dateLocale, exerciseNameFor } from './i18n-core.ts'
import { workoutDay } from './history.ts'
import type { ISODate, Workout } from '../types/model.ts'

export interface HistoryFilter { exId?: string; from?: ISODate; to?: ISODate }
export interface HistoryRow { d: ISODate; w?: Workout; [key: string]: unknown }
export interface LoggedExercise { id: string; name: string; count: number }

export const historyFilterOn = (f: HistoryFilter): boolean => !!(f.exId || f.from || f.to)

/** The rows a filter leaves, in the order they came; both dates count themselves. */
export function filterHistoryRows<R extends HistoryRow>(rows: R[], f: HistoryFilter): R[] {
  if (!historyFilterOn(f)) return rows
  // Two dates picked the wrong way round still mean the days between them.
  const [from, to] = f.from && f.to && f.from > f.to ? [f.to, f.from] : [f.from, f.to]
  return rows.filter(r => {
    if (f.exId && !(Array.isArray(r.w?.entries) && r.w.entries.some(e => e?.id === f.exId))) return false
    if (!from && !to) return true
    // An old record without a readable day is filed by its start, as the calendar files it.
    const d = r.w ? workoutDay(r.w) : r.d
    return !!d && (!from || d >= from) && (!to || d <= to)
  })
}

/** Every exercise in the logged workouts, by name, with how many workouts it is in. */
export function loggedExercises(workouts: Workout[] | null | undefined): LoggedExercise[] {
  const seen = new Map<string, { saved: string; count: number }>()
  for (const w of workouts || []) {
    const here = new Set<string>()
    for (const e of Array.isArray(w?.entries) ? w.entries : []) {
      if (typeof e?.id !== 'string' || !e.id) continue
      const row = seen.get(e.id) || { saved: '', count: 0 }
      // A deleted exercise of your own is known only by the name its workouts kept.
      if (!row.saved && typeof e.n === 'string') row.saved = e.n.trim()
      if (!here.has(e.id)) row.count++
      here.add(e.id)
      seen.set(e.id, row)
    }
  }
  const name = (id: string, saved: string) => { const ex = exOr(id); return ex.missing && saved ? saved : exerciseNameFor(ex) }
  return [...seen].map(([id, { saved, count }]) => ({ id, name: name(id, saved), count }))
    .sort((a, b) => a.name.localeCompare(b.name, dateLocale()))
}

/** Whether a search finds it: as the exercise library does (other names, typos), or by the name shown. */
export function matchLogged(e: LoggedExercise, query: string): boolean {
  const q = normalizeStr(query).trim()
  if (!q) return true
  const ex = exOr(e.id)
  return (!ex.missing && matchExercise(ex, query)) || q.split(/\s+/).every(word => normalizeStr(e.name).includes(word))
}
