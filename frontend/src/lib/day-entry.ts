// What "Edit for this day" (lib/day-edit.ts) means for the entries a session is built from.
//
// The promise: the day's numbers are trained exactly as typed, and the routine, its progression
// and the next normal session go on as if the day had not been changed. What was lifted is still
// history: volume, records, the calendar and the charts count it like any other set.
//
// An entry of an edited day therefore carries, next to what every entry has:
//   entry.planned   the ROUTINE's own numbers, not the day's. The next session compares it with
//                   the routine to see whether the plan was edited, and nobody edited it.
//   entry.dayEdit   { at, plan?, apart? }
//     at            the edit it was built from. Only while the workout runs (finish drops it).
//     plan          the day's numbers (plannedOf), when they are not the routine's.
//     apart: true   the session was trained at other numbers than the routine asks for, so it is
//                   no baseline for the next one (progression.ts sessionsFor, lookups.ts
//                   lastEntryFor). Only another number of sets is no reason: every set done at the
//                   routine's reps and weight is progress, unless the rule counts sets itself.
//
// Optional and additive: an app before 1.4.8 keeps the field as it came and reads `planned`,
// which tells it that the plan did not change.
import type { Entry, Routine, RoutineSlot } from '../types/model.ts'
import type { ExerciseCfg, Planned } from '../types/training.ts'
import { modeOf, isBw } from './history.ts'
import { plannedOf, policyFor } from './progression.ts'
import { isTmPolicy } from './training-max.ts'
import { isBodyweightEq } from './exercises.ts'

export interface EntryDayEdit { at?: number; plan?: Planned; apart?: boolean }

/** The numbers of a slot the day changed: each opens as typed, whatever the prescription says. */
export interface TypedNumbers {
  weight?: boolean
  reps?: boolean
  sets?: boolean
  sec?: boolean
  m?: boolean
  rest?: boolean
  cardio?: boolean
  /** The exercise is done another way that day (its mode, rule, sides, pyramid, intensifier …). */
  rule?: boolean
  mode?: boolean
}
export interface DayDiff { typed: TypedNumbers; changed: boolean; apart: boolean }

/** The numbers the prescription reads off the slot. */
export const PLAN_NUMBERS = ['sets', 'setsMax', 'reps', 'repsMin', 'sec', 'secMin', 'm', 'weight'] as const
const NUMBER_OF: Record<string, keyof TypedNumbers> = {
  sets: 'sets', reps: 'reps', repsMin: 'reps', sec: 'sec', secMin: 'sec', m: 'm', weight: 'weight',
  min: 'cardio', speed: 'cardio', incline: 'cardio', level: 'cardio', restSec: 'rest', restOff: 'rest',
}
// What a slot can carry without changing what is lifted: its place in a superset, its warm-ups,
// its notes and backups, a set taken to failure and every other rest.
const SAFE = new Set(['id', 'mode', 'note', 'subs', 'subCfg', 'preType', 'autoHold', 'bodyweight', 'lastToFailure', 'failureSets'])
const isSafe = (k: string): boolean => SAFE.has(k) || k.startsWith('sg') || k.startsWith('warmup') || /rest/i.test(k)

// Unset, off, empty and 0 all say "nothing here".
const said = (v: unknown): string => JSON.stringify(v == null || v === false || v === '' || v === 0 ? null : v)

/** What the day changed of the routine's own slot. `own` null: the exercise is there for the day only. */
export function dayDiff(own: RoutineSlot | null, day: RoutineSlot, routine?: Pick<Routine, 'prog'> | null, fallback?: string): DayDiff {
  if (!own) {
    // Not the routine's exercise, so there is no line of its own to keep apart from. It opens at
    // the numbers its row shows; a weight nobody set (0) is left to the history.
    return { changed: false, apart: false, typed: { weight: Number(day.weight) > 0, reps: Number(day.reps) > 0, sets: true, sec: Number(day.sec) > 0, m: true, cardio: true } }
  }
  const typed: TypedNumbers = {}
  let apart = false
  // The sheet writes both of these out where a slot may leave them to the exercise's own default.
  if (isBw(own as ExerciseCfg) !== isBw(day as ExerciseCfg)) { typed.rule = true; apart = true }
  if (modeOf(own) !== modeOf(day)) { typed.mode = true; typed.rule = true; apart = true }
  for (const k of new Set([...Object.keys(own), ...Object.keys(day)])) {
    if (said(own[k]) === said(day[k])) continue
    // The exercise sheet keeps a rep ceiling only where a rule reads it: bodyweight, nothing added.
    if (k === 'repsMax' && (!isBw(own as ExerciseCfg) || Number(own.weight) > 0)) continue
    const n = NUMBER_OF[k]
    if (n) typed[n] = true
    if (n && n !== 'sets' && n !== 'rest') apart = true
    else if (!n && !isSafe(k)) { typed.rule = true; apart = true }
  }
  if (typed.mode) Object.assign(typed, { weight: true, reps: true, sets: true, sec: true, m: true, cardio: true })
  const policy = policyFor(own as ExerciseCfg, routine, modeOf(own), fallback)
  // Rules that move the number of sets, or the rest, read the session's own back.
  if (typed.sets && (policy === 'triple' || isTmPolicy(policy) || (policy !== 'off' && isBodyweightEq(own.id)))) apart = true
  if (typed.rest && policy === 'density') apart = true
  return { typed, apart, changed: Object.values(typed).some(Boolean) }
}

/**
 * The routine's own slot behind each slot of the day: its n-th slot of an exercise is the day's
 * n-th, the way routineSlotIndex reads twins. -1 for one the routine does not have.
 */
export function ownSlotIndexes(ownEx: RoutineSlot[] | null | undefined, dayEx: (RoutineSlot | null | undefined)[] | null | undefined): number[] {
  const own = Array.isArray(ownEx) ? ownEx : []
  const seen = new Map<string, number>()
  return (Array.isArray(dayEx) ? dayEx : []).map(slot => {
    if (!slot) return -1
    let n = seen.get(slot.id) || 0
    seen.set(slot.id, n + 1)
    return own.findIndex(x => x?.id === slot.id && n-- === 0)
  })
}

const markOf = (entry: Partial<Entry> | null | undefined): EntryDayEdit | null => {
  const m = entry?.dayEdit
  return m && typeof m === 'object' && !Array.isArray(m) ? m as EntryDayEdit : null
}

/** The plan the session itself was built from: the day's when it was edited, else the routine's. */
export const dayPlanOf = (entry: Partial<Entry> | null | undefined): Planned | null =>
  (markOf(entry)?.plan as Planned | undefined) ?? (entry?.planned as Planned | null | undefined) ?? null

/** What an entry built from `day` for the routine's `own` slot carries. */
export function dayMark(at: number | undefined, diff: DayDiff, own: RoutineSlot | null, day: RoutineSlot): EntryDayEdit {
  const plan = plannedOf(day as ExerciseCfg)
  const moved = !!own && JSON.stringify(plan) !== JSON.stringify(plannedOf(own as ExerciseCfg))
  return { ...(at != null ? { at } : {}), ...(moved ? { plan } : {}), ...(diff.apart ? { apart: true } : {}) }
}

/** The mark as a finished workout keeps it: without the edit it came from, or nothing to keep. */
export function finishedDayMark(entry: Partial<Entry> | null | undefined): EntryDayEdit | null {
  const m = markOf(entry)
  if (!m || (!m.plan && !m.apart)) return null
  return { ...(m.plan ? { plan: m.plan } : {}), ...(m.apart ? { apart: true } : {}) }
}
