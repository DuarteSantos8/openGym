// Narrowing the history to one exercise, a workout name or a note, to some days, or both (#2024). Only the view: nothing here
// changes a workout. The rows are History's own (views/History.jsx historyRows): workouts, and
// between them notes, recovery sessions and activities, which count for a day but have no exercise.
import { exOr, matchExercise, normalizeStr } from './exercises.ts'
import { dateLocale, exerciseNameFor } from './i18n-core.ts'
import { workoutDay } from './history.ts'
import { setNoteOf } from './set-notes.js'
import type { ISODate, Workout } from '../types/model.ts'

export interface HistoryFilter {
  exId?: string
  /** Workouts with this name. */
  name?: string
  /** Everything whose notes have these words. */
  note?: string
  from?: ISODate
  to?: ISODate
}
export interface HistoryRow { d: ISODate; w?: Workout; [key: string]: unknown }
export interface LoggedExercise { id: string; name: string; count: number }

export const historyFilterOn = (f: HistoryFilter): boolean => !!(f.exId || f.name || f.note || f.from || f.to)

const nameKey = (s: unknown): string => normalizeStr(typeof s === 'string' ? s : '').trim()
const hasWords = (text: string, query: string): boolean => {
  const words = nameKey(query).split(/\s+/).filter(Boolean)
  return !!words.length && words.every(w => text.includes(w))
}
// What was written on a row: on the workout, its exercises and their sets, or on the day, the sauna or the run.
function notesOf(r: HistoryRow): string {
  const own = [r.w, r.note, r.rec, r.act].flatMap(x => (x && typeof x === 'object' ? [(x as { note?: unknown }).note, (x as { text?: unknown }).text] : []))
  const entries = (Array.isArray(r.w?.entries) ? r.w.entries : []).flatMap(e => [e?.note, ...(Array.isArray(e?.sets) ? e.sets.map(setNoteOf) : [])])
  return [...own, ...entries].filter(x => typeof x === 'string').map(x => normalizeStr(x as string)).join('\n')
}

/** The workout names a search finds, most used first, and how many rows have a note with its words. */
export function namesAndNotes(rows: HistoryRow[], query: string, limit = 8): { names: { name: string; count: number }[]; notes: number } {
  const names = new Map<string, { name: string; count: number }>()
  let notes = 0
  if (!nameKey(query)) return { names: [], notes: 0 }
  for (const r of rows) {
    const name = typeof r.w?.name === 'string' ? r.w.name.trim() : ''
    if (name && hasWords(nameKey(name), query)) {
      const key = nameKey(name), at = names.get(key)
      if (at) at.count++
      else names.set(key, { name, count: 1 })
    }
    if (hasWords(notesOf(r), query)) notes++
  }
  return { names: [...names.values()].sort((a, b) => b.count - a.count).slice(0, limit), notes }
}

/** The rows a filter leaves, in the order they came; both dates count themselves. */
export function filterHistoryRows<R extends HistoryRow>(rows: R[], f: HistoryFilter): R[] {
  if (!historyFilterOn(f)) return rows
  // Two dates picked the wrong way round still mean the days between them.
  const [from, to] = f.from && f.to && f.from > f.to ? [f.to, f.from] : [f.from, f.to]
  return rows.filter(r => {
    if (f.exId && !(Array.isArray(r.w?.entries) && r.w.entries.some(e => e?.id === f.exId))) return false
    if (f.name && nameKey(r.w?.name) !== nameKey(f.name)) return false
    if (f.note && !hasWords(notesOf(r), f.note)) return false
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
