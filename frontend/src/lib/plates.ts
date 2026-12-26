// Plate loading for a set row: which plates go on for THIS weight, from the plates you own.
//
// bar.js knows the bar and splits what is beyond it per side. This module turns that number
// into plates ("45 + 5"), and does the same for a single stack (a dip belt, a landmine, a
// plate-loaded machine, a sled). Both read the plate inventory in S.plates: pairs per
// denomination, kept per unit like the bar weight is — a 45 lb plate is a 45 lb plate, a unit
// switch does not turn it into a 20.4 kg one — so a profile with no inventory of its own gets
// the standard set for its unit, six pairs of each, which is a rack, not a home gym.
//
// Logged weights stay the total on the bar (or the added load). Everything here is display.

import { exerciseOf as exOf } from './exercises.ts'
import { usesBar, barTypeWeight } from './bar.ts'
import { isBw } from './history.ts'
import { weightIncrement } from './progression.ts'
import { ownedWeightsFor, ownedFloor, isBellEx, bellsIn, dbLoadFor } from './dumbbells.ts'
import { PLATE_SIZES, Q, UNCOMMON, inventoryFor, loadKindOf, num, ownsPlates, plateShare, plateStack, plateStock, sizesOf, unitOf } from './plate-stock.ts'
import type { PlateState } from './plate-stock.ts'
import type { Millis, SetRow, State, WeightUnit } from '../types/model.ts'
import type { DropGrid, ExerciseCfg } from '../types/training.ts'
import type { ExOrId, LoadKind, PlateInventory, RowLoad } from '../types/library.ts'

export { PLATE_SIZES, DEFAULT_PAIRS, inventoryFor, loadKindOf, ownsPlates, plateStack, plateStock } from './plate-stock.ts'

/** S.plates as the writers below hand it back. */
type PlateLists = NonNullable<State['plates']>

/** Equipment that loads a single stack rather than two sides of a bar. */
const SINGLE_EQ: Set<string | undefined> = new Set(['weighted', 'sled machine'])

// Both choices this module reads are stored with the time they were made, the way a Structural
// Balance override is: S.loadKind[exId] is `{ kind, _ts }` and S.plates[unit] is
// `{ [size]: pairs, …, _ts }`. Going back to the default — the equipment's own loading, the
// standard plate set — is written as a stamped entry too (`kind: null`; a list with no sizes)
// rather than a deleted key, so it wins a sync against the other device's older choice instead
// of coming back from it (lib/sync-merge.js keeps whichever side set a key last).

/**
 * S.plates with `n` pairs of size `w` for the profile's unit, stamped. The first change copies
 * the standard set in, so the list the inventory sheet shows is always the one the rows load from.
 */
export function withPlatePairs(S: PlateState, w: number, n: unknown, now: Millis = Date.now()): PlateLists {
  const unit = unitOf(S)
  const list = ownsPlates(S)
    ? Object.fromEntries(sizesOf(S!.plates![unit]))
    : Object.fromEntries(inventoryFor(S).map(p => [p.w, p.n]))
  list[w] = Math.max(0, Math.round(num(n)))
  return { ...(S?.plates || {}), [unit]: { ...list, _ts: now } }
}

/**
 * The sizes the inventory editor lists for this profile's unit, heaviest first: the usual ones,
 * plus any size of its own (#886: a gym with 3 and 4 kg plates, 0.25 kg micro plates).
 */
export function plateSizesFor(S: PlateState): number[] {
  const unit = unitOf(S)
  const own = sizesOf(S?.plates?.[unit]).map(([k]) => num(k))
  return [...new Set([...PLATE_SIZES[unit], ...own])].sort((a, b) => b - a)
}

/** Whether a size is one a plate can be: positive, under 100, on the quarter grid the loader counts in. */
export const isPlateSize = (w: unknown): boolean => {
  const n = num(w)
  return n > 0 && n < 100 && Math.abs(n * Q - Math.round(n * Q)) < 1e-9
}

/** Whether `w` is one of the usual sizes for the profile's unit (a size of its own can be removed). */
export const isStandardPlate = (S: PlateState, w: unknown): boolean => PLATE_SIZES[unitOf(S)].includes(num(w))

/**
 * S.plates without the size `w` for the profile's unit, stamped (#886). A usual size stays in the
 * editor at 0 pairs; a size of its own leaves the list. The rest of the list is kept as it was, the
 * standard set copied in first like withPlatePairs.
 */
export function withoutPlateSize(S: PlateState, w: unknown, now: Millis = Date.now()): PlateLists {
  const unit = unitOf(S)
  const list = ownsPlates(S)
    ? Object.fromEntries(sizesOf(S!.plates![unit]))
    : Object.fromEntries(inventoryFor(S).map(p => [p.w, p.n]))
  if (isStandardPlate(S, w)) list[num(w)] = 0
  else for (const k of Object.keys(list)) if (num(k) === num(w)) delete list[k]
  // Nothing left at all would read as "the standard set" again; keep one zero so it stays "none".
  if (!Object.keys(list).length) list[PLATE_SIZES[unit][0]!] = 0
  return { ...(S?.plates || {}), [unit]: { ...list, _ts: now } }
}

/** S.plates with the profile's unit back on the standard set: a stamped list with no sizes. */
export const withStandardPlates = (S: PlateState, now: Millis = Date.now()): PlateLists => ({ ...(S?.plates || {}), [unitOf(S)]: { _ts: now } })

/** S.loadKind with the exercise's loading set to `kind`, or back on its equipment's for null. */
export const withLoadKind = (map: State['loadKind'] | null, exId: string, kind: unknown, now: Millis = Date.now()): NonNullable<State['loadKind']> =>
  ({ ...(map || {}), [exId]: { kind: loadKindOf(kind), _ts: now } })

/** The count of one size in this profile's inventory (0 when it has none). */
export const pairsOf = (S: PlateState, w: number): number => inventoryFor(S).find(p => p.w === w)?.n || 0

/**
 * Going from one stack to the next: what comes off and what goes on (multiset difference),
 * each heaviest first. { strip: [w…], add: [w…] } — both empty when nothing changes.
 */
export function plateDelta(prev: number[] | null | undefined, next: number[] | null | undefined): { strip: number[]; add: number[] } {
  const count = (arr: number[] | null | undefined) => { const m = new Map<number, number>(); for (const w of arr || []) m.set(w, (m.get(w) || 0) + 1); return m }
  const a = count(prev), b = count(next)
  const strip: number[] = [], add: number[] = []
  for (const [w, n] of a) for (let i = 0; i < n - (b.get(w) || 0); i++) strip.push(w)
  for (const [w, n] of b) for (let i = 0; i < n - (a.get(w) || 0); i++) add.push(w)
  const desc = (x: number, y: number) => y - x
  return { strip: strip.sort(desc), add: add.sort(desc) }
}

/**
 * How an exercise's weight is loaded: 'pairs' (a bar or a two-post machine — plates split per
 * side beyond the bar), 'single' (one stack: dip belt, landmine, plate-loaded machine, sled — all
 * of it beyond the base weight), 'none' (dumbbells, kettlebells, cables, pin machines, bands).
 * The user's own choice in S.loadKind (loadKindOf) wins; otherwise bar equipment → pairs,
 * body-weight and "weighted" exercises and sleds → single (the added load is what you hang on),
 * the rest → none.
 * A band's "weight" is its tension, not plates, so bands are none even though isBw counts them.
 */
export function loadKindFor(S: PlateState, cfgOrId: string | ExerciseCfg | null | undefined): LoadKind {
  const cfg = typeof cfgOrId === 'string' ? { id: cfgOrId } : (cfgOrId || {})
  const ex = exOf(cfg.id)
  const own = loadKindOf(S?.loadKind?.[cfg.id!])
  if (own) return own
  if (usesBar(ex)) return 'pairs'
  if (ex?.eq === 'band' || ex?.eq === 'resistance band') return 'none'
  if (SINGLE_EQ.has(ex?.eq) || isBw(cfg)) return 'single'
  return 'none'
}

/**
 * The weight that is there before any plate goes on, in the profile unit: the bar for bar
 * exercises (S.barWeights override, 0 = "no bar", else your bar for the type in S.barDefaults,
 * else the built-in), the explicit override for anything else (a sled's own weight), 0 otherwise.
 */
export function baseWeightFor(S: PlateState, exOrId: ExOrId): number {
  const ex = exOf(exOrId)
  if (!ex) return 0
  const own = S?.barWeights?.[ex.id]
  if (typeof own === 'number' && own >= 0) return own
  return barTypeWeight(S, ex.eq) ?? 0
}

/**
 * Everything a plate line of this exercise is worked out from: how it loads, the weight before any
 * plate, the plates there are for it and how many bells the logged weight covers (`of`).
 * Two dumbbells or kettlebells loaded with plates share the ones you counted, so each gets half of
 * them (#2304), and a weight logged as both together is two bells' worth. The standard set stays
 * whole: nobody counted it, it is a rack with plenty.
 */
export function loadingFor(S: PlateState, cfg: ExerciseCfg | null | undefined): { kind: LoadKind; base: number; inv: PlateInventory; of: 1 | 2 } {
  const kind = loadKindFor(S, cfg)
  const inv = inventoryFor(S)
  const two = kind !== 'none' && !!cfg?.id && isBellEx(cfg.id) && !isBw(cfg) && bellsIn(cfg) === 2
  return {
    kind, base: baseWeightFor(S, cfg?.id),
    inv: two && ownsPlates(S) ? plateShare(kind, inv) : inv,
    of: two && dbLoadFor(S, cfg) === 'total' ? 2 : 1,
  }
}

/**
 * The total to log for plates tapped on (components/PlateEntry.jsx), rowLoad the other way round:
 * the base weight plus the plates, counted twice on a bar. Three places, like a base weight shown
 * in an exercise's own unit (lib/ex-unit.js), so an empty bar is exactly the bar. `of` bells
 * loaded alike count that often (loadingFor).
 */
export const plateTotal = (kind: string | null | undefined, base: unknown, plates: number[], of: number = 1): number =>
  Math.round(of * (Math.max(0, num(base)) + (kind === 'pairs' ? 2 : 1) * plates.reduce((sum, w) => sum + w, 0)) * 1000) / 1000

/**
 * The one weight a set row puts on the bar: its own, or for a per-side row the weight its sides
 * share (or the only one that has a number yet). Null when the sides differ: no single load.
 */
export function rowWeight(row: SetRow | null | undefined): number | null {
  if (!row?.sides) return num(row?.w)
  const L = num(row.sides.L?.w), R = num(row.sides.R?.w)
  return L && R && L !== R ? null : L || R
}

/**
 * The load line for one set row: null when there is nothing to load (kind none, no weight);
 * { barOnly: true } when the weight is at or below the base; otherwise the stack for the
 * per-side (pairs) or total (single) load plus what is missing from the inventory.
 *   → { kind, perSide, plates, missing, barOnly }
 * `of` is how many bells the weight covers (loadingFor): the stack is the one on each of them.
 */
export function rowLoad(kind: string | null | undefined, weight: unknown, base: unknown, inv: PlateInventory | null | undefined, of: number = 1): RowLoad | null {
  if (kind !== 'pairs' && kind !== 'single') return null
  const w = num(weight) / of
  if (!(w > 0)) return null
  const b = Math.max(0, num(base))
  // Under the bar is not "bar only": a weight no bar this heavy can show, which usually means the
  // log counts the plates without the bar (Discord, 2026-11-04). `bar` names it for the line.
  if (w <= b) return { kind, barOnly: true, ...(w < b ? { underBar: true, bar: b } : {}), perSide: 0, plates: [], missing: 0 }
  const perSide = Math.round(((w - b) / (kind === 'pairs' ? 2 : 1)) * 100) / 100
  const { plates, missing } = plateStack(perSide, plateStock(kind, inv))
  return { kind, barOnly: false, perSide, plates, missing }
}

/** Two rows load the same when their stacks match, both are (or are not) bar-only, and the same amount is missing. */
export const sameLoad = (a: RowLoad | null | undefined, b: RowLoad | null | undefined): boolean =>
  !!a && !!b && a.barOnly === b.barOnly && !!a.underBar === !!b.underBar && a.missing === b.missing
  && a.plates.length === b.plates.length && a.plates.every((w, i) => w === b.plates[i])

/**
 * Where a drop-set's next weight may land (lib/workout-model.js nextDropWeight): on the dumbbells
 * this profile owns for a dumbbell lift, on the plates
 * this profile owns when it has counted them and the exercise is plate-loaded — the heaviest load
 * at or below the drop that those plates make — else on the exercise's own weight step. A drop
 * rounded to .5 read 48.5 kg on a bar that loads in 2.5s (QA 1.3.9).
 */
export function dropGrid(S: PlateState, cfg: ExerciseCfg | null | undefined): DropGrid {
  // A dumbbell lift with the bells you own listed (issue #376) drops to the heaviest one at or
  // under the drop: a 20% drop from 21 kg is 16.8, and the rack holds a 15.
  const owned = ownedWeightsFor(S, cfg)
  if (owned) return w => ownedFloor(owned, w)
  const { kind, base, inv, of } = loadingFor(S, cfg)
  if (ownsPlates(S) && (kind === 'pairs' || kind === 'single')) {
    const per = kind === 'pairs' ? 2 : 1
    return (w: number) => {
      if (w <= base * of) return base > 0 ? base * of : w
      const { perSide, missing } = rowLoad(kind, w, base, inv, of)!
      return of * (base + per * Math.max(0, perSide - missing))
    }
  }
  return weightIncrement(cfg, S?.unit === 'lb' ? 'lb' : 'kg')
}
