// "Full workout" on the share sheet (#1698, @jiekun): one long picture with every set on it, for a
// friend or a coach, the way other lifting apps share a session. This file decides what the
// picture lists; lib/share-card.js lays it out and paints it like every other share card.
//
// The sets read exactly as the workout's detail sheet and "Copy as text" write them (setLabel):
// weight × reps with the exercise's own unit, holds in minutes and seconds, cardio as time,
// distance and pace, a per-side set as "L … · R …", a drop-set with its drops. Superset members
// stay together under one group, grouped the way the detail sheet groups them (sessionSections).
// Warm-ups are left out unless asked for, and then marked rather than numbered, so they never
// read as work sets of their own.
import { setLabel, sessionSections } from './history.js'
import { EXIDX } from './exercises.ts'
import { hasCompletedWork, isWarmupRow, isSideSet } from './workout-model.ts'
import { viewEntry, exUnitOf } from './ex-unit.js'
import { capWords } from './format.ts'
import { t, exerciseNameClass } from './i18n-core.ts'
import type { Entry, SetRow, State, WeightUnit, Workout } from '../types/model.ts'

/** One finished set as the picture writes it: its number (null for a warm-up), its label, and whether it set a record. */
export interface FullSet { n: number | null; text: string; warmup: boolean; pr: boolean }
/** One exercise with its finished sets. `pr` when the session saved a record on it. */
export interface FullExercise { id: string; name: string; pr: boolean; sets: FullSet[] }
/** A superset's members together, or one exercise on its own. */
export interface FullGroup { superset: boolean; exercises: FullExercise[] }

export interface FullOptions {
  /** The profile's weight unit. */
  unit?: WeightUnit | string
  /** The exercise's name in the user's language (exerciseNameFor in the app). */
  nameOf: (entry: Entry) => string
  /** The profile: an exercise pinned to a weight unit of its own (#657) is written in that one. */
  state?: State | null
  /** 'kmh' or 'mph' for cardio (lib/speed.js speedUnitOf). */
  speedUnit?: string
  /** List warm-ups too (marked, not numbered). Off by default. */
  warmups?: boolean
  /** The record kinds of each row of a stored entry, by row index (lib/set-records.js savedEntryRecords). */
  recordsOf?: ((entry: Entry) => unknown[][]) | null
}

// A per-side hold is logged as one row per side: it says which, as the detail sheet does.
const holdSide = (s: SetRow): string => ((s.side === 'L' || s.side === 'R') && Number(s.sec) > 0 && !(Number(s.r) > 0) && !isSideSet(s) ? s.side : '')

function exerciseOf(w: Workout, stored: Entry, opts: FullOptions): FullExercise | null {
  const { unit = 'kg', nameOf, state = null, speedUnit, warmups = false, recordsOf = null } = opts
  const entry: Entry = state ? viewEntry(state, stored) : stored
  const unitHere = state ? exUnitOf(state, entry.id) : unit
  const recs = recordsOf ? recordsOf(stored) : []
  const rows = entry.sets || []
  const sets: FullSet[] = []
  let work = 0
  rows.forEach((s, i) => {
    if (!s || !hasCompletedWork(s)) return
    const warm = isWarmupRow(s)
    if (warm && !warmups) return
    let n: number | null = null
    if (!warm) { work++; n = s.side === 'L' || s.side === 'R' ? Math.ceil(work / 2) : work }
    const side = holdSide(s)
    const text = (side ? t(side) + ' ' : '') + setLabel(entry.id, s, entry.target, speedUnit, unitHere)
    sets.push({ n, text, warmup: warm, pr: !warm && (recs[i]?.length ?? 0) > 0 })
  })
  if (!sets.some(s => !s.warmup)) return null
  const name = nameOf(entry)
  return { id: entry.id, name: exerciseNameClass(EXIDX[entry.id]) ? capWords(name) : name, pr: (w.prs || []).includes(entry.id), sets }
}

/**
 * Every exercise of a finished workout with its finished sets, in the order and the superset
 * groups of the detail sheet. An exercise with no finished work set is left out, and a superset
 * whose other members were all skipped reads as a plain exercise.
 */
export function fullWorkoutSets(w: Workout, opts: FullOptions): FullGroup[] {
  const entries = w?.entries || []
  const groups: FullGroup[] = []
  for (const unit of sessionSections(entries).flatMap((section: { units: number[][] }) => section.units)) {
    const exercises = unit.map(i => entries[i]).filter((e): e is Entry => !!e).map(e => exerciseOf(w, e, opts)).filter((e): e is FullExercise => !!e)
    if (exercises.length) groups.push({ superset: exercises.length > 1, exercises })
  }
  return groups
}

/** How many exercises the groups hold. */
export const fullExerciseCount = (groups: FullGroup[]): number => groups.reduce((n, g) => n + g.exercises.length, 0)
