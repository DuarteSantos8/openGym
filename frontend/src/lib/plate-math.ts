// Inventory and plate-stack math shared by plate rows and dumbbell recommendations.
// This module deliberately has no exercise or progression imports, so both of those
// higher-level modules can use it without a dependency cycle.

import type { Millis, State, WeightUnit } from '../types/model.ts'
import type { LoadKind, PlateInventory, PlateStack } from '../types/library.ts'

export type PlateState = Partial<State> | null | undefined
type PlateLists = NonNullable<State['plates']>

/** The plate sizes the inventory editor lists, heaviest first, per unit. */
export const PLATE_SIZES: Record<WeightUnit, number[]> = {
  kg: [25, 20, 15, 10, 5, 2.5, 2, 1.5, 1.25, 1, 0.5],
  lb: [45, 35, 25, 15, 10, 5, 2.5, 1.25, 1, 0.5],
}
/** Sizes a gym without an inventory of its own is assumed NOT to have. */
const UNCOMMON: Record<WeightUnit, Set<number>> = { kg: new Set([2, 1.5, 1, 0.5]), lb: new Set([15, 1.25, 1, 0.5]) }
/** Pairs of each size the default inventory holds. */
export const DEFAULT_PAIRS = 6

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : Number(v) || 0)
const unitOf = (S: PlateState): WeightUnit => (S?.unit === 'lb' ? 'lb' : 'kg')

/** The sizes of a stored plate list with their counts, `_ts` and junk keys left out. */
const sizesOf = (entry: unknown): [string, unknown][] => (entry && typeof entry === 'object' && !Array.isArray(entry)
  ? Object.entries(entry).filter(([k]) => num(k) > 0)
  : [])

/** Whether this profile counts its own plates for its unit, rather than loading the standard set. */
export const ownsPlates = (S: PlateState): boolean => sizesOf(S?.plates?.[unitOf(S)]).length > 0

/**
 * The plates this profile can load, heaviest first: [{ w, n }] with n pairs of each size.
 * Absent or without any size → the default set.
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

/** S.plates with `n` pairs of size `w` for the profile's unit, stamped. */
export function withPlatePairs(S: PlateState, w: number, n: unknown, now: Millis = Date.now()): PlateLists {
  const unit = unitOf(S)
  const list = ownsPlates(S)
    ? Object.fromEntries(sizesOf(S!.plates![unit]))
    : Object.fromEntries(inventoryFor(S).map(p => [p.w, p.n]))
  list[w] = Math.max(0, Math.round(num(n)))
  return { ...(S?.plates || {}), [unit]: { ...list, _ts: now } }
}

/** The sizes the inventory editor lists for this profile's unit, heaviest first. */
export function plateSizesFor(S: PlateState): number[] {
  const unit = unitOf(S)
  const own = sizesOf(S?.plates?.[unit]).map(([k]) => num(k))
  return [...new Set([...PLATE_SIZES[unit], ...own])].sort((a, b) => b - a)
}

// Everything is done in quarter-units so 1.25 and 2.5 stay exact integers.
const Q = 4
const q = (w: number) => Math.round(w * Q)

/** Whether `w` is one of the sizes a plate can be. */
export const isPlateSize = (w: unknown): boolean => {
  const n = num(w)
  return n > 0 && n < 100 && Math.abs(n * Q - Math.round(n * Q)) < 1e-9
}

/** Whether `w` is one of the usual sizes for the profile's unit. */
export const isStandardPlate = (S: PlateState, w: unknown): boolean => PLATE_SIZES[unitOf(S)].includes(num(w))

/** S.plates without the size `w` for the profile's unit, stamped. */
export function withoutPlateSize(S: PlateState, w: number, now: Millis = Date.now()): PlateLists {
  const unit = unitOf(S)
  const list = ownsPlates(S)
    ? Object.fromEntries(sizesOf(S!.plates![unit]))
    : Object.fromEntries(inventoryFor(S).map(p => [p.w, p.n]))
  if (isStandardPlate(S, w)) list[num(w)] = 0
  else for (const k of Object.keys(list)) if (num(k) === num(w)) delete list[k]
  if (!Object.keys(list).length) list[PLATE_SIZES[unit][0]!] = 0
  return { ...(S?.plates || {}), [unit]: { ...list, _ts: now } }
}

/** S.plates with the profile's unit back on the standard set: a stamped list with no sizes. */
export const withStandardPlates = (S: PlateState, now: Millis = Date.now()): PlateLists => ({ ...(S?.plates || {}), [unitOf(S)]: { _ts: now } })

/** An exercise's own loading as S.loadKind stores it. */
export function loadKindOf(value: unknown): LoadKind | null {
  const k = value && typeof value === 'object' ? (value as { kind?: unknown }).kind : value
  return k === 'pairs' || k === 'single' || k === 'none' ? k : null
}

/** S.loadKind with the exercise's loading set to `kind`, or back on its equipment's for null. */
export const withLoadKind = (map: State['loadKind'] | null, exId: string, kind: unknown, now: Millis = Date.now()): NonNullable<State['loadKind']> =>
  ({ ...(map || {}), [exId]: { kind: loadKindOf(kind), _ts: now } })

/** The count of one size in this profile's inventory (0 when it has none). */
export const pairsOf = (S: PlateState, w: number): number => inventoryFor(S).find(p => p.w === w)?.n || 0

/**
 * Plates for `weight`, from `inv` ([{ w, n }], heaviest first). Heaviest-first greedy when that
 * lands exactly; otherwise the fewest plates that hit the weight exactly, biased to heavier
 * plates on ties. When nothing hits it, the closest load BELOW and what is missing.
 */
export function plateStack(weight: unknown, inv: PlateInventory | null | undefined): PlateStack {
  const requested = Math.max(0, num(weight))
  const target = Math.floor(requested * Q)
  if (target === 0) return { plates: [], missing: requested }
  const items = (inv || []).filter(p => p.w > 0 && p.n > 0).sort((a, b) => b.w - a.w)
  const greedy: number[] = []
  let left = target
  for (const p of items) {
    const unit = q(p.w)
    let k = Math.min(p.n, Math.floor(left / unit))
    while (k-- > 0) { greedy.push(p.w); left -= unit }
  }
  const all = items.reduce((sum, p) => sum + q(p.w) * p.n, 0)
  if (left === 0 || target >= all) return { plates: greedy, missing: requested - (target - left) / Q }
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
  let sum = target
  while (sum > 0 && f[0]![sum]! >= INF) sum--
  const plates: number[] = []
  let s = sum
  for (let i = 0; i < n; i++) {
    const unit = q(items[i]!.w), cap = items[i]!.n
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

/** The per-stack target shared by plate rows and dumbbell feasibility checks. */
export function plateTarget(weight: unknown, base: unknown, kind: 'pairs' | 'single'): number {
  const w = num(weight), b = Math.max(0, num(base))
  return Math.round(Math.max(0, (w - b) / (kind === 'pairs' ? 2 : 1)) * 100) / 100
}

/** Find an exact allocation for several stacks, allowing different plate mixes per stack. */
const exactSharedStack = (target: number, inv: PlateInventory | null | undefined, stacks: number): number[][] | null => {
  const items = (inv || []).filter(p => p.w > 0 && p.n > 0).sort((a, b) => b.w - a.w)
  const total = items.reduce((sum, p) => sum + q(p.w) * p.n * 2, 0)
  if (total < target * stacks) return null
  const failed = new Set<string>()
  let visits = 0
  const search = (left: number, counts: number[], remaining: number, index: number, current: number[]): number[][] | null => {
    if (remaining === 0) {
      if (left === 1) return [current]
      const rest = search(left - 1, counts, target, 0, [])
      return rest ? [current, ...rest] : null
    }
    if (left <= 0 || index >= items.length || ++visits > 100000) return null
    const key = `${left}|${index}|${remaining}|${counts.join(',')}`
    if (failed.has(key)) return null
    let suffix = 0
    for (let j = index; j < items.length; j++) suffix += q(items[j]!.w) * counts[j]!
    if (suffix < remaining) {
      failed.add(key)
      return null
    }
    const p = items[index]!, unit = q(p.w)
    const max = Math.min(counts[index]!, Math.floor(remaining / unit))
    for (let k = max; k >= 0; k--) {
      const nextCounts = counts.slice()
      nextCounts[index] = nextCounts[index]! - k
      const nextCurrent = k ? [...current, ...Array(k).fill(p.w)] : current
      const result = search(left, nextCounts, remaining - k * unit, index + 1, nextCurrent)
      if (result) return result
    }
    failed.add(key)
    return null
  }
  return search(stacks, items.map(p => p.n * 2), target, 0, [])
}

/**
 * The same stack calculation when `stacks` identical stacks share one inventory.
 * A pair contains two plates, so each stack gets an equal floor of the total plate count.
 * One bar has two stacks (its sides); one single-stack exercise has one.
 * If equal shares are not exact, an exact cross-stack allocation is tried before falling back.
 */
export function plateStackShared(weight: unknown, inv: PlateInventory | null | undefined, stacks: number = 1): PlateStack {
  const count = Math.max(1, Math.floor(Number(stacks) || 1))
  const stock = (inv || []).map(p => ({ ...p, n: Math.floor((p.n * 2) / count) }))
  const fallback = plateStack(weight, stock)
  const withStacks = (result: PlateStack): PlateStack => count > 1 && result.plates.length
    ? { ...result, stacks: Array.from({ length: count }, () => result.plates.slice()) }
    : result
  if (count <= 1) return fallback
  if (fallback.missing === 0) return withStacks(fallback)
  const requested = Math.max(0, num(weight))
  const target = Math.floor(requested * Q)
  if (target === 0) return withStacks(fallback)
  // The equal-share fallback is a feasible lower bound. Search downward from the requested
  // target so a cross-stack allocation can be heavier than that fallback without overshooting.
  const lowest = Math.max(1, Math.round((requested - fallback.missing) * Q))
  const total = (inv || []).reduce((sum, p) => p.w > 0 && p.n > 0 ? sum + q(p.w) * p.n * 2 : sum, 0)
  const highest = Math.min(target, Math.floor(total / count))
  for (let candidate = highest; candidate >= lowest; candidate--) {
    const exact = exactSharedStack(candidate, inv, count)
    if (!exact) continue
    return { plates: exact[0]!, missing: requested - candidate / Q, stacks: exact, crossStack: true }
  }
  return withStacks(fallback)
}
