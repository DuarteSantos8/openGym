// The first weight of an exercise nobody has logged yet. The workout then says in plain words how
// to pick one, and a set ticked without one gets a quiet line to add it. Nothing here suggests a
// number, blocks a tick or changes what is stored: it only decides whether those words show.
import { exerciseOf, isAssisted } from './exercises.ts'
import { isBw, modeOf } from './history/modes.ts'
import { usesBands } from './bands.js'
import { baseWeightFor } from './plates.ts'
import { usesBar } from './bar.ts'
import { isSideSet, isWarmupRow } from './workout-model.ts'
import { gymSplitView, isGymSplit } from './gym-split.js'
import type { State } from '../types/model.ts'

// Kit that is not loaded with a weight, though it is no body weight exercise in the catalogue.
const NO_LOAD = new Set(['stability ball', 'bosu ball', 'roller', 'wheel roller', 'massage ball', 'rope', 'suspension trainer', 'assisted'])

interface Side { w?: number | null; done?: boolean }
interface Row extends Side { sides?: { L: Side; R: Side } }
interface FirstEntry { id: string; target?: Record<string, unknown> | null; plan?: { kind?: string } | null; sets?: Row[] }
type Logged = { entries?: { id?: string; sets?: Row[] }[] }

const ticked = (s: Row): boolean => !!(s.done || s.sides?.L?.done || s.sides?.R?.done)

/**
 * Whether this is a weighted exercise without a weight to go by: rep sets with a real load, no
 * weight in the plan, and never done before. `S` is the state as its history counts for the
 * session (lib/backfill.js sessionHistory), in the exercise's own unit.
 */
export function needsFirstWeight(S: State, entry: FirstEntry | null | undefined): boolean {
  if (!entry) return false
  const cfg = { ...(entry.target || {}), id: entry.id } as Record<string, unknown> & { id: string }
  if (Number(cfg.weight) > 0 || modeOf(cfg) !== 'reps' || isBw(cfg)) return false
  // A programme, a deload week or a training max has worked its own numbers out.
  if (entry.plan?.kind && entry.plan.kind !== 'first' && entry.plan.kind !== 'off') return false
  if (isAssisted(entry.id) || NO_LOAD.has(String(exerciseOf(entry.id)?.eq || '')) || usesBands(S, entry.id, cfg as never)) return false
  // Kept per gym (lib/gym-split.js): a first time at this gym, and the kept weight is another's.
  if (!isGymSplit(S, entry.id) && Number(S.exWeights?.[entry.id]?.w) > 0) return false
  return !((gymSplitView(S, entry.id).workouts || []) as Logged[]).some(w => (w.entries || []).some(e => e?.id === entry.id && (e.sets || []).some(ticked)))
}

/** The empty bar this exercise starts from, in the person's own unit; 0 without a bar. */
export const firstBar = (S: State, id: string): number => (usesBar(id) ? Number(baseWeightFor(S, id)) || 0 : 0)

const sideOpen = (x: Side | undefined): boolean => !!x?.done && !(Number(x.w) > 0)

/** The first work set ticked without a weight: `{ i, side }` (side only on a per-side set), or null. */
export function tickedWithoutWeight(sets: Row[] | null | undefined): { i: number; side: 'L' | 'R' | null } | null {
  const list = sets || []
  for (let i = 0; i < list.length; i++) {
    const s = list[i]!
    if (isWarmupRow(s as never)) continue
    if (isSideSet(s as never)) {
      const side = sideOpen(s.sides?.L) ? 'L' : sideOpen(s.sides?.R) ? 'R' : null
      if (side) return { i, side }
    } else if (sideOpen(s)) return { i, side: null }
  }
  return null
}
