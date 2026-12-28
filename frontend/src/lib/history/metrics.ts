// What an entry counts as: its completed work rows for a metric (reps, time, cardio, distance),
// which metric is the entry's own, and its best load and reps.
import { phaseForSet, modeForSet, modeReader, modeForEntry, isWarmupRow, normalizeMode, hasCompletedWork, isSideSet } from '../workout-model.ts'
import { isAssisted } from '../exercises.ts'
import type { Entry, SetRow, Workout } from '../../types/model.ts'

/** An entry as these read it: older records miss most fields. */
type EntryLike = Partial<Entry>
/** One occurrence of an exercise in a workout, with its metric and the rows that count for it. */
export interface MetricEntry { entry: Entry; mode: string | null; rows: SetRow[] }

const objectOf = (value: unknown): { target?: unknown; sets?: unknown; [key: string]: unknown } => value && typeof value === 'object' && !Array.isArray(value) ? value as { [key: string]: unknown } : {}
// Completed-state-independent work rows whose authoritative mode matches the requested mode.
const workRowsForMode = (entry: unknown = {}, mode: unknown = 'reps'): SetRow[] => {
  const source = objectOf(entry)
  const target = objectOf(source.target || source)
  const expectedMode = normalizeMode(mode, 'reps')
  return (Array.isArray(source.sets) ? source.sets : [])
    .filter(set => phaseForSet(set) === 'work' && modeForSet(set, target) === expectedMode)
}

const METRIC_MODES: string[] = ['reps', 'time', 'cardio', 'distance']
const completedRowsForMode = (entry: unknown, mode: string): SetRow[] => workRowsForMode(entry, mode).filter(s => hasCompletedWork(s) && !isWarmupRow(s))

export function metricRowsForEntry(entry: unknown, mode?: unknown): SetRow[] {
  const requested = typeof mode === 'string' ? mode.trim().toLowerCase() : ''
  const resolved = METRIC_MODES.includes(requested) ? requested : metricModeForEntry(entry)
  return resolved ? completedRowsForMode(entry, resolved) : []
}

/** The authoritative metric for an entry; reps rows take precedence over timed/cardio rows. */

export function metricModeForEntry(entry: unknown, fallback: unknown = null): string | null {
  for (const mode of METRIC_MODES) {
    if (completedRowsForMode(entry, mode).length) return mode
  }
  return modeForEntry(entry, fallback)
}

/** Every saved occurrence of an exercise in one workout, in its stored order. */
export function entriesForExercise(workout: Partial<Workout> | null | undefined, exId: string | null | undefined): Entry[] {
  if (exId == null || exId === '') return []
  return (workout?.entries || []).filter(entry => entry?.id === exId)
}

/** Metric data for every occurrence in one workout, including legacy reps topW-only records. */
export function metricEntriesForExercise(workout: Partial<Workout> | null | undefined, exId: string | null | undefined): MetricEntry[] {
  return entriesForExercise(workout, exId)
    .map(entry => ({ entry, mode: metricModeForEntry(entry) }))
    .map(({ entry, mode }) => ({ entry, mode, rows: mode ? metricRowsForEntry(entry, mode) : [] }))
    .filter(item => item.rows.length || (item.mode === 'reps' && bestWeightForEntry(item.entry) > 0))
}

/** Total reps from one completed row, counting only completed limbs of a per-side row. */
export function completedRepsOf(set: SetRow | null = {}): number {
  if (isSideSet(set)) {
    return [set.sides.L, set.sides.R]
      .filter(side => side?.done === true)
      .reduce((total, side) => total + Math.max(0, Number(side.r) || 0), 0)
  }
  return set?.done === true ? Math.max(0, Number(set.r) || 0) : 0
}

/**
 * A row (or a side of one) logged with 0 reps: ticked, but nothing was lifted, so its weight is no
 * best and no record. Reps left out altogether (old records) say nothing either way.
 */
export const isZeroReps = (row: { r?: unknown } | null | undefined): boolean => row?.r != null && row.r !== '' && Number(row.r) === 0

/** Best load from completed work rows, with a guarded reps-only legacy topW fallback. */

export function bestWeightForEntry(entry: EntryLike = {}): number {
  const target = entry.target || entry
  const sets: SetRow[] = Array.isArray(entry.sets) ? entry.sets : []
  // On an assistance machine the smallest load is the best set, so "best" folds the other way
  // (issue #232). Everything below still returns a plain number — the caller does not branch.
  const assisted = isAssisted(entry.id ? { id: entry.id } : entry)
  const lighter = !!entry.id && assisted
  let best = 0
  let hasUsableWeight = false
  // Reps rows are the authoritative load metric for a mixed entry: the first one drops what other
  // completed work rows gave. Without any, every completed work row counts (timed holds can carry
  // an added load too). One walk over the rows, since lists and Stats ask this for every entry.
  let onReps = false
  let nothingLifted = false
  const modeOfRow = modeReader(target)
  const fold = (row: { w?: unknown } | null | undefined) => {
    const weight = Number(row?.w)
    if (!Number.isFinite(weight)) return
    // A 0 on an assistance machine is a row with no load entered, not a set done with no help
    // at all — folding it in as "the least assistance ever" would invent a record nobody did
    // and then ask for negative help next time. Anyone truly needing none has left the machine
    // behind and should log the unassisted exercise instead.
    if (assisted && !(weight > 0)) return
    best = hasUsableWeight ? (lighter ? Math.min(best, weight) : Math.max(best, weight)) : weight
    hasUsableWeight = true
  }
  for (const set of sets) {
    if (!hasCompletedWork(set) || isWarmupRow(set)) continue
    const reps = modeOfRow(set) === 'reps'
    if (onReps && !reps) continue
    if (reps && !onReps) { onReps = true; best = 0; hasUsableWeight = false }
    for (const x of isSideSet(set) ? [set.sides.L, set.sides.R].filter(side => side.done === true) : [set]) {
      if (reps && isZeroReps(x)) nothingLifted = true
      else fold(x)
    }
  }

  // A real completed row, including an explicit zero for an unloaded bodyweight set, always
  // wins. A manual topW is only useful for old records whose rows did not carry a usable load.
  if (hasUsableWeight) return best
  // Every rep row says 0 reps: a topW saved from them is no best either.
  if (nothingLifted) return 0

  const workRows = sets.filter(s => phaseForSet(s) === 'work')
  const parentMode = modeForSet({}, target)
  const hasNonRepsWorkRow = workRows.some(set => modeForSet(set, target) !== 'reps')
  const hasWarmupRow = Array.isArray(entry.sets) && entry.sets.some(isWarmupRow)
  const topWeight = Number(entry.topW)
  // topW predates phase-tagged warm-ups. It remains a fallback for legacy all-work records,
  // but cannot override resolved work rows once any warm-up marker exists.
  if (parentMode === 'reps' && !hasNonRepsWorkRow && !hasWarmupRow && Number.isFinite(topWeight)
    && (best <= 0 || (assisted ? topWeight > 0 && topWeight < best : topWeight > best))) best = topWeight
  return best
}
