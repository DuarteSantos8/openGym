// A set of the running workout held on to while a sheet is open over it. Rows are shown by their
// index, and that index can come to mean another set underneath the sheet (a set ticked, added or
// taken out on the watch, another device's copy coming in), so the sheet names the set itself: by
// its id (lib/watch-sync.ts ensureSetIds), or, in a workout that has none (a saved one being
// edited), by its place for as long as nothing around it changed.
import { clustersOf, dropsOf, isSideSet, isWarmupRow } from './workout-model.ts'
import type { SetRow } from '../types/model.ts'

interface Live { id?: string | null; entries?: { id: string; sets: SetRow[] }[] }
export interface SetRef { workout: string | null; idx: number; exId: string; sid: string | null; i: number; rows: number; warm: boolean; parts: number }

// A drop or a burst more or less changes what the row's numbers mean.
const partsOf = (row: SetRow): number => {
  const x = isSideSet(row) ? row.sides.L : row
  return dropsOf(x).length + clustersOf(x).length
}

export function setRefOf(active: Live | null | undefined, idx: number, i: number): SetRef | null {
  const e = active?.entries?.[idx]
  const row = e?.sets?.[i]
  if (!e || !row) return null
  return { workout: active!.id ?? null, idx, exId: e.id, sid: typeof row.sid === 'string' ? row.sid : null, i, rows: e.sets.length, warm: isWarmupRow(row), parts: partsOf(row) }
}

/** Where the set is now, as a row index of the same exercise; -1 when it is gone or no longer certain. */
export function findSetRef(active: Live | null | undefined, ref: SetRef | null): number {
  const e = ref && active && (active.id ?? null) === ref.workout ? active.entries?.[ref.idx] : null
  if (!ref || !e || e.id !== ref.exId) return -1
  const at = ref.sid ? e.sets.findIndex(r => r?.sid === ref.sid) : e.sets.length === ref.rows ? ref.i : -1
  const row = e.sets[at]
  if (!row || partsOf(row) !== ref.parts || (!ref.sid && isWarmupRow(row) !== ref.warm)) return -1
  return at
}
