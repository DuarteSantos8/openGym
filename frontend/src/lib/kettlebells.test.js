// The kettlebells you own, with a count per size (lib/kettlebells.ts): the lists a single bell, a
// matched pair and any pair can be loaded at.
import { describe, expect, it } from 'vitest'
import {
  cleanBells, kettlebellsOf, ownsKettlebells, withKettlebells, withBellCount, ownsNoKettlebells,
  withNoKettlebells, singleLoads, matchedLoads, pairTotals, kbLoadsFor, pairFor, presetBells,
  parseBellList, MAX_PER_SIZE,
} from './kettlebells.ts'

const bells = (...pairs) => pairs.map(([n, w]) => ({ w, n }))
// The two home sets from the request.
const THREE_PAIRS = bells([2, 16], [2, 20], [2, 24])
const HOME = bells([2, 16], [2, 24], [2, 32], [1, 40])

describe('the list', () => {
  it('is sorted, one entry per size, whole counts, no junk', () => {
    expect(cleanBells([{ w: 24, n: 2 }, { w: '16', n: 2.9 }, { w: 40, n: 0 }, { w: -8, n: 1 }, { w: 'x', n: 1 }, 12]))
      .toEqual([{ w: 12, n: 1 }, { w: 16, n: 2 }, { w: 24, n: 2 }])
    // A size named twice adds up, and a count has a ceiling.
    expect(cleanBells([16, 16, { w: 16, n: 1 }])).toEqual([{ w: 16, n: 3 }])
    expect(cleanBells([{ w: 8, n: 500 }])).toEqual([{ w: 8, n: MAX_PER_SIZE }])
    expect(cleanBells(null)).toEqual([])
  })

  it('is kept per unit and stamped', () => {
    const S = { unit: 'kg', kettlebells: { lb: { bells: [{ w: 35, n: 2 }], _ts: 1 } } }
    const next = withKettlebells(S, [{ w: 24, n: 2 }, { w: 16, n: 2 }], 7)
    expect(next.kg).toEqual({ bells: [{ w: 16, n: 2 }, { w: 24, n: 2 }], _ts: 7 })
    expect(next.lb).toEqual({ bells: [{ w: 35, n: 2 }], _ts: 1 })
    expect(kettlebellsOf({ ...S, kettlebells: next })).toEqual([{ w: 16, n: 2 }, { w: 24, n: 2 }])
    // A profile in lb sees its lb list, not a conversion of the kg one.
    expect(kettlebellsOf({ unit: 'lb', kettlebells: next })).toEqual([{ w: 35, n: 2 }])
    // An empty list is no list again, stamped so the clear wins a sync too.
    const cleared = withKettlebells({ ...S, kettlebells: next }, [], 8)
    expect(cleared.kg).toEqual({ bells: [], _ts: 8 })
    expect(ownsKettlebells({ unit: 'kg', kettlebells: cleared })).toBe(false)
    expect(ownsKettlebells({ unit: 'kg' })).toBe(false)
  })

  it('changes one size at a time, and a count of 0 takes it off', () => {
    const S = { unit: 'kg', kettlebells: withKettlebells({ unit: 'kg' }, HOME, 1) }
    expect(withBellCount(S, 40, 2, 5).kg).toEqual({ bells: bells([2, 16], [2, 24], [2, 32], [2, 40]), _ts: 5 })
    expect(withBellCount(S, 12, 1, 5).kg.bells[0]).toEqual({ w: 12, n: 1 })
    expect(withBellCount(S, 24, 0, 5).kg.bells).toEqual(bells([2, 16], [2, 32], [1, 40]))
  })

  it('owning none is its own switch, whatever the unit', () => {
    expect(ownsNoKettlebells({ unit: 'kg', kettlebells: {} })).toBe(false)
    const on = withNoKettlebells({ unit: 'kg', kettlebells: { kg: { bells: HOME, _ts: 1 } } }, true, 9)
    expect(on.none).toEqual({ on: true, _ts: 9 })
    expect(on.kg.bells).toEqual(HOME)
    expect(ownsNoKettlebells({ unit: 'lb', kettlebells: on })).toBe(true)
    expect(withNoKettlebells({ kettlebells: on }, false, 10).none).toEqual({ on: false, _ts: 10 })
  })

  it('offers a starter set per unit, one of each', () => {
    expect(presetBells('kg').map(b => b.w)).toEqual([8, 12, 16, 20, 24, 28, 32])
    expect(presetBells('lb').map(b => b.w)).toEqual([10, 15, 20, 25, 30, 35, 40, 45, 50])
    expect(presetBells('kg').every(b => b.n === 1)).toBe(true)
  })
})

describe('what the bells can make', () => {
  it('one bell is any size you own', () => {
    expect(singleLoads(HOME)).toEqual([16, 24, 32, 40])
  })

  it('a matched pair needs two of a size', () => {
    expect(matchedLoads(HOME)).toEqual([16, 24, 32])
  })

  it('two bells together walk the totals of matched pairs and of neighbouring sizes', () => {
    expect(pairTotals(THREE_PAIRS)).toEqual([32, 36, 40, 44, 48])
    // One 40 pairs with the 32 beside it but never with itself: no 80.
    expect(pairTotals(HOME)).toEqual([32, 40, 48, 56, 64, 72])
    // Sizes further apart than neighbours are not a pair anyone lifts: no 16 + 32, no 16 + 40.
    expect(pairTotals(bells([2, 16], [1, 24], [2, 32], [1, 40]))).toEqual([32, 40, 56, 64, 72])
    expect(pairTotals(bells([1, 16], [1, 20], [1, 24]))).toEqual([36, 44])
    expect(pairTotals(bells([1, 16]))).toEqual([])
    expect(pairTotals(bells([1, 16], [1, 20]))).toEqual([36])
    expect(pairTotals(bells([2, 12.5]))).toEqual([25])
  })

  it('picks the list for the meaning and the number of bells', () => {
    expect(kbLoadsFor(THREE_PAIRS, 'total', 2)).toEqual([32, 36, 40, 44, 48])
    expect(kbLoadsFor(HOME, 'each', 2)).toEqual([16, 24, 32])
    expect(kbLoadsFor(HOME, 'as', 2)).toEqual([16, 24, 32, 40])
    // One arm holds one bell, whatever the meaning.
    expect(kbLoadsFor(HOME, 'total', 1)).toEqual([16, 24, 32, 40])
    expect(kbLoadsFor(HOME, 'each', 1)).toEqual([16, 24, 32, 40])
    // No list: the increment decides.
    expect(kbLoadsFor([], 'as', 1)).toBe(null)
    expect(kbLoadsFor([], 'each', 2)).toBe(null)
    // "Each" with no two alike: the sizes themselves, so the row still lands on a bell you own.
    expect(kbLoadsFor(bells([1, 16], [1, 24]), 'each', 2)).toEqual([16, 24])
    // A total has no such stand-in: one 16 is not a pair weighing 16, so the increment decides.
    expect(kbLoadsFor(bells([1, 16]), 'total', 2)).toBe(null)
    // One pair is a pair: "Each" stays on it and does not wander off to the singles.
    expect(kbLoadsFor(bells([2, 16], [1, 24], [1, 32]), 'each', 2)).toEqual([16])
  })

  it('names the two bells behind a total, a matched pair first', () => {
    expect(pairFor(THREE_PAIRS, 36)).toEqual([16, 20])
    expect(pairFor(THREE_PAIRS, 40)).toEqual([20, 20])
    // 16 and 24 with a 20 between them are not a pair, so nothing here makes 40.
    expect(pairFor(bells([2, 16], [1, 20], [2, 24]), 40)).toBe(null)
    expect(pairFor(bells([2, 16], [2, 24]), 40)).toEqual([16, 24])
    expect(pairFor(HOME, 72)).toEqual([32, 40])
    expect(pairFor(HOME, 80)).toBe(null)
    expect(pairFor(HOME, 33)).toBe(null)
    expect(pairFor(HOME, 0)).toBe(null)
  })
})

describe('typing several at once', () => {
  it('reads the list the dumbbells take, and a size named twice is two of it', () => {
    expect(parseBellList('16, 16, 24, 24, 32, 32, 40')).toEqual(HOME)
    expect(parseBellList('16 kg\n16 kg\n20 20\n24; 24')).toEqual(THREE_PAIRS)
    expect(parseBellList('35 lb; 53lbs 53lbs')).toEqual(bells([1, 35], [2, 53]))
    // In any order, and three of a size is three.
    expect(parseBellList('24, 16, 24, 16, 16')).toEqual(bells([3, 16], [2, 24]))
    expect(parseBellList('abc, -4, 0, 2x16')).toEqual([])
    expect(parseBellList('')).toEqual([])
  })

  it('reads a decimal comma where the language writes one', () => {
    expect(parseBellList('12,5; 12,5; 16', true)).toEqual(bells([2, 12.5], [1, 16]))
    expect(parseBellList('12,5, 16', true)).toEqual(bells([1, 12.5], [1, 16]))
    expect(parseBellList('12.5, 16')).toEqual(bells([1, 12.5], [1, 16]))
  })
})
