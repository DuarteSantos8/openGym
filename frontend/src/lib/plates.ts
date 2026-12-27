// Plate loading for a set row: which plates go on for THIS weight, from the plates you own.
// Inventory and stack math live in plate-math.ts; this module adds exercise loading semantics.

import { exerciseOf as exOf } from './exercises.ts'
import { usesBar, barTypeWeight } from './bar.ts'
import { isBw } from './history.ts'
import { weightIncrement } from './progression.ts'
import { ownedWeightsFor, ownedFloor, isBellEx, bellsIn, dbLoadFor } from './dumbbells.ts'
import { ownsPlates, inventoryFor, loadKindOf, plateStackShared, plateTarget } from './plate-math.ts'
import type { PlateState } from './plate-math.ts'
import type { DropGrid, ExerciseCfg } from '../types/training.ts'
import type { ExOrId, LoadKind, PlateInventory, RowLoad, DbLoad } from '../types/library.ts'

export {
  PLATE_SIZES, DEFAULT_PAIRS, ownsPlates, inventoryFor, withPlatePairs, plateSizesFor,
  isPlateSize, isStandardPlate, withoutPlateSize, withStandardPlates, loadKindOf,
  withLoadKind, pairsOf, plateStack,
} from './plate-math.ts'

/** Equipment that loads a single stack rather than two sides of a bar. */
const SINGLE_EQ: Set<string | undefined> = new Set(['weighted', 'sled machine'])

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : Number(v) || 0)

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

/** Compare corresponding stacks before combining their moves for display. */
export function stackPlateDelta(prev: number[][] | null | undefined, next: number[][] | null | undefined): { strip: number[]; add: number[] } {
  const a = prev || [], b = next || []
  const strip: number[] = [], add: number[] = []
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = plateDelta(a[i], b[i])
    strip.push(...d.strip)
    add.push(...d.add)
  }
  const desc = (x: number, y: number) => y - x
  return { strip: strip.sort(desc), add: add.sort(desc) }
}

/**
 * An exercise's weight loading: 'pairs' (a bar or a two-post machine — plates split per
 * side beyond the base), 'single' (one stack), 'none' (no plate line).
 * The user's own choice in S.loadKind wins; otherwise bar equipment → pairs,
 * body-weight and "weighted" exercises and sleds → single, the rest → none.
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
 * The load line for one set row: null when there is nothing to load (kind none, no weight);
 * { barOnly: true } when the weight is at or below the base; otherwise the stack for the
 * per-side (pairs) or total (single) load plus what is missing from the inventory.
 * `cfg` lets dumbbell exercises share one plate inventory between all their bells and sides.
 *   → { kind, perSide, plates, missing, barOnly }
 */
export function rowLoad(
  kind: string | null | undefined,
  weight: unknown,
  base: unknown,
  inv: PlateInventory | null | undefined,
  cfg: ExerciseCfg | null | undefined = undefined,
  dbLoad: DbLoad = 'as',
): RowLoad | null {
  if (kind !== 'pairs' && kind !== 'single') return null
  const bells = cfg && isBellEx(cfg.id) && !isBw(cfg) ? bellsIn(cfg) : 1
  const w = num(weight) / (dbLoad === 'total' && bells > 1 ? bells : 1)
  if (!(w > 0)) return null
  const b = Math.max(0, num(base))
  if (w <= b) return { kind, barOnly: true, ...(w < b ? { underBar: true, bar: b } : {}), perSide: 0, plates: [], missing: 0 }
  const perSide = plateTarget(w, b, kind)
  const stacks = kind === 'single' ? bells : bells * 2
  const { plates, missing, stacks: allocations, crossStack } = plateStackShared(perSide, inv, stacks)
  return { kind, barOnly: false, perSide, plates, missing, ...(allocations ? { stacks: allocations } : {}), ...(crossStack ? { crossStack } : {}) }
}

/** Two rows load the same when their stacks match, both are (or are not) bar-only, and the same amount is missing. */
export const sameLoad = (a: RowLoad | null | undefined, b: RowLoad | null | undefined): boolean =>
  !!a && !!b && a.barOnly === b.barOnly && !!a.underBar === !!b.underBar && a.missing === b.missing
  && JSON.stringify(a.stacks || null) === JSON.stringify(b.stacks || null)
  && a.plates.length === b.plates.length && a.plates.every((w, i) => w === b.plates[i])

/**
 * Where a drop-set's next weight may land: on the dumbbells this profile owns for a dumbbell lift,
 * on the plates this profile owns when it has counted them and the exercise is plate-loaded — the
 * heaviest load at or below the drop that those plates make — else on the exercise's own weight step.
 * A dumbbell handle is the minimum feasible load; zero means that no positive shared load fits.
 * `nextDropWeight` turns a handle that cannot make a reduction into zero as well.
 */
export function dropGrid(S: PlateState, cfg: ExerciseCfg | null | undefined): DropGrid {
  const owned = ownedWeightsFor(S, cfg)
  if (owned?.length) return w => ownedFloor(owned, w)
  const kind = loadKindFor(S, cfg)
  if (ownsPlates(S) && (kind === 'pairs' || kind === 'single')) {
    const base = baseWeightFor(S, cfg?.id)
    const inv = inventoryFor(S)
    const per = kind === 'pairs' ? 2 : 1
    const meaning = dbLoadFor(S, cfg)
    const bells = isBellEx(cfg?.id) && !isBw(cfg) ? bellsIn(cfg) : 1
    const factor = meaning === 'total' ? bells : 1
    return (w: number) => {
      const perBellW = factor > 1 ? w / factor : w
      if (perBellW <= base) {
        const handle = Math.round(base * factor * 100) / 100
        // The handle is the lightest feasible dumbbell load. The drop caller turns a
        // handle that cannot make a reduction into zero instead of inventing a load.
        return handle
      }
      const { perSide, missing } = rowLoad(kind, w, base, inv, cfg, meaning)!
      const perBell = base + per * Math.max(0, perSide - missing)
      const candidate = perBell * factor
      // Zero means that the shared inventory cannot make a positive load. Do not
      // replace it with an increment that the plates cannot build either.
      return Math.round(candidate * 1000) / 1000
    }
  }
  return weightIncrement(cfg, S?.unit === 'lb' ? 'lb' : 'kg')
}
