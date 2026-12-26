// The plates you own and what they add up to, apart from which exercise loads them (lib/plates.ts,
// which hands all of this on). On its own because lib/dumbbells.ts needs it too: two loadable
// dumbbells are built from one set of plates (#2304), and plates.ts already imports dumbbells.ts.
import type { State, WeightUnit } from '../types/model.ts'
import type { LoadKind, PlateInventory, PlateStack } from '../types/library.ts'

export type PlateState = Partial<State> | null | undefined

/** The plate sizes the inventory editor lists, heaviest first, per unit. The kg list has the
 *  2, 1.5 and 1 kg change plates of gyms that stock whole and half kilos (#510, Discord "1 kg /
 *  2 kg discs"), and the lb list the 1 lb and 0.5 lb fractional plates. */
export const PLATE_SIZES: Record<WeightUnit, number[]> = {
  kg: [25, 20, 15, 10, 5, 2.5, 2, 1.5, 1.25, 1, 0.5],
  lb: [45, 35, 25, 15, 10, 5, 2.5, 1.25, 1, 0.5],
}
/** Sizes a gym without an inventory of its own is assumed NOT to have: the standard set, the
 *  one every profile had before, stays exactly what it was. */
export const UNCOMMON: Record<WeightUnit, Set<number>> = { kg: new Set([2, 1.5, 1, 0.5]), lb: new Set([15, 1.25, 1, 0.5]) }
/** Pairs of each size the default inventory holds — plenty, the way a rack is. */
export const DEFAULT_PAIRS = 6

export const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : Number(v) || 0)
export const unitOf = (S: PlateState): WeightUnit => (S?.unit === 'lb' ? 'lb' : 'kg')

/** The sizes of a stored plate list with their counts, `_ts` and junk keys left out. */
export const sizesOf = (entry: unknown): [string, unknown][] => (entry && typeof entry === 'object' && !Array.isArray(entry)
  ? Object.entries(entry).filter(([k]) => num(k) > 0)
  : [])

/** Whether this profile counts its own plates for its unit, rather than loading the standard set. */
export const ownsPlates = (S: PlateState): boolean => sizesOf(S?.plates?.[unitOf(S)]).length > 0

/**
 * The plates this profile can load, heaviest first: [{ w, n }] with n pairs of each size (a
 * single stack loads both plates of a pair, see rowLoad). S.plates[unit] is { [size]: count, _ts }; absent or without any
 * size → the default set.
 */
export function inventoryFor(S: PlateState): PlateInventory {
  const unit = unitOf(S)
  const own = sizesOf(S?.plates?.[unit])
  const out: PlateInventory = []
  if (own.length) {
    for (const [k, v] of own) {
      const w = num(k), n = Math.floor(num(v))
      if (w > 0 && n > 0) out.push({ w, n })
    }
  } else {
    for (const w of PLATE_SIZES[unit]) if (!UNCOMMON[unit].has(w)) out.push({ w, n: DEFAULT_PAIRS })
  }
  return out.sort((a, b) => b.w - a.w)
}

/**
 * An exercise's own loading as S.loadKind stores it: 'pairs' | 'single' | 'none', or null when
 * the equipment decides. A bare string is how the first builds of plate loading stored it, and
 * still reads as that kind.
 */
export function loadKindOf(value: unknown): LoadKind | null {
  const k = value && typeof value === 'object' ? (value as { kind?: unknown }).kind : value
  return k === 'pairs' || k === 'single' || k === 'none' ? k : null
}

// Everything is done in quarter-units so 1.25 and 2.5 stay exact integers.
export const Q = 4
const q = (w: number) => Math.round(w * Q)

/**
 * Plates for `weight`, from `inv` ([{ w, n }], heaviest first). Heaviest-first greedy when that
 * lands exactly — the way a bar is loaded in practice. When greedy misses (a home gym with one
 * pair of each size, an odd inventory) the fewest plates that hit the weight exactly, biased to
 * heavier plates on ties. When nothing hits it, the closest load BELOW and what is missing.
 *   → { plates: [w, …] heaviest first, missing: number }   (missing 0 = exact)
 */
export function plateStack(weight: unknown, inv: PlateInventory | null | undefined): PlateStack {
  const requested = Math.max(0, num(weight))
  const target = Math.floor(requested * Q)
  if (target === 0) return { plates: [], missing: requested }
  const items = (inv || []).filter(p => p.w > 0 && p.n > 0).sort((a, b) => b.w - a.w)
  // 1. greedy
  const greedy: number[] = []
  let left = target
  for (const p of items) {
    const unit = q(p.w)
    let k = Math.min(p.n, Math.floor(left / unit))
    while (k-- > 0) { greedy.push(p.w); left -= unit }
  }
  // At or beyond everything you own, greedy has already put every plate on and the rest is
  // missing. The search below would only find that again, with a table as long as the target:
  // a typo like 9999 in a weight field built it on every keystroke.
  const all = items.reduce((sum, p) => sum + q(p.w) * p.n, 0)
  if (left === 0 || target >= all) return { plates: greedy, missing: requested - (target - left) / Q }
  // 2. exact fit with the fewest plates: f[i][s] = min plates using sizes i.. to make s
  const n = items.length
  const INF = 1e9
  const f = Array.from({ length: n + 1 }, () => new Int32Array(target + 1).fill(INF))
  f[n]![0] = 0
  for (let i = n - 1; i >= 0; i--) {
    const unit = q(items[i]!.w), cap = items[i]!.n
    for (let s = 0; s <= target; s++) {
      let best = f[i + 1]![s]!
      for (let k = 1; k <= cap && k * unit <= s; k++) {
        const v = f[i + 1]![s - k * unit]!
        if (v + k < best) best = v + k
      }
      f[i]![s] = best
    }
  }
  // The heaviest reachable sum at or below the target (the target itself when it fits).
  let sum = target
  while (sum > 0 && f[0]![sum]! >= INF) sum--
  const plates: number[] = []
  let s = sum
  for (let i = 0; i < n; i++) {
    const unit = q(items[i]!.w), cap = items[i]!.n
    // Largest k that still leaves an optimal remainder → heavier plates on ties.
    for (let k = Math.min(cap, Math.floor(s / unit)); k >= 0; k--) {
      if (f[i + 1]![s - k * unit]! + k === f[i]![s]) {
        for (let j = 0; j < k; j++) plates.push(items[i]!.w)
        s -= k * unit
        break
      }
    }
  }
  return { plates, missing: requested - sum / Q }
}

/**
 * How many of each size go on one side of a bar, or on the one stack. The inventory counts pairs:
 * a bar takes one plate of a pair per side; a single stack can take both, so one pair of 20s is
 * two 20s on a sled, not one.
 */
export const plateStock = (kind: string | null | undefined, inv: PlateInventory | null | undefined): PlateInventory =>
  (inv || []).map(p => (kind === 'single' ? { ...p, n: p.n * 2 } : p))

/**
 * The plates left for each of two dumbbells loaded at once (#2304), as pairs like the inventory:
 * four plates of a size go on two bells one per side, so three pairs still leave one pair each. On
 * a bell loaded as one stack every plate counts, and three pairs are three plates each.
 */
export const plateShare = (kind: string | null | undefined, inv: PlateInventory): PlateInventory =>
  inv.map(p => ({ ...p, n: kind === 'single' ? p.n / 2 : Math.floor(p.n / 2) })).filter(p => p.n > 0)

/** Whether `inv` makes exactly `weight` on a bar or handle of `base`. */
export function canLoad(kind: string, weight: number, base: number, inv: PlateInventory): boolean {
  if (weight < base) return false
  return plateStack((weight - base) / (kind === 'pairs' ? 2 : 1), plateStock(kind, inv)).missing < 1e-6
}
