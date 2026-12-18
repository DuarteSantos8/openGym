import { describe, expect, it } from 'vitest'
import { percentLoad, recordTarget } from './training-tools.js'

describe('percentage of the estimated max', () => {
  const rack = [{ w: 20, n: 1 }, { w: 5, n: 1 }]
  it('keeps the calculation separate from the loadable bar', () => {
    expect(percentLoad(110, 75, 'pairs', 20, rack)).toEqual({
      target: 82.5, total: 70, plates: [20, 5],
    })
  })
  it('allows both plates of a pair on a single stack', () => {
    expect(percentLoad(100, 50, 'single', 0, rack)).toEqual({
      target: 50, total: 50, plates: [20, 20, 5, 5],
    })
  })
  it('distinguishes an empty bar, an impossible load and a non-plate lift', () => {
    expect(percentLoad(40, 50, 'pairs', 20, rack).total).toBe(20)
    expect(percentLoad(30, 50, 'pairs', 20, rack).total).toBeNull()
    expect(percentLoad(30, 50, 'single', 0, []).total).toBeNull()
    expect(percentLoad(90, 85, 'none')).toEqual({ target: 76.5 })
  })
  it('never rounds a fractional target up to the next plate', () => {
    expect(percentLoad(99.99, 50, 'pairs', 40, rack).total).toBe(40)
  })
  it('skips missing estimates and invalid percentages', () => {
    for (const args of [[null, 80], [Infinity, 70], [100, 0], [100, 101], [50, NaN]]) {
      expect(percentLoad(...args)).toBeNull()
    }
  })
})

describe('draft goal from a rep record in display units', () => {
  const row = { r: 5, best: { w: 100, r: 7 } }
  it('uses the selected threshold even when the original set had more reps', () => {
    expect(recordTarget(row, 2.5, false)).toEqual({ w: 102.5, r: 5 })
    expect(recordTarget(row, 5, true)).toEqual({ w: 95, r: 5 })
    expect(row.best.w).toBe(100)
  })
  it('never uses estimates or creates zero-assistance weight goals', () => {
    expect(recordTarget({ r: 3, possible: 85 }, 5, false)).toBeNull()
    expect(recordTarget(row, 100, true)).toBeNull()
  })
})

it('rejects implausible estimates and caps imported counts to usable stock', () => {
  expect(percentLoad(1e10, 80, 'pairs')).toBeNull()
  expect(percentLoad(100, 80, 'pairs', 20, [{ w: 5, n: 1e10 }])).toMatchObject({ total: 80, plates: Array(6).fill(5) })
})

it('preserves custom sizes and large pair counts after single-stack conversion', () => {
  const inventory = Array.from({ length: 40 }, (_, i) => ({ w: i + 1, n: 201 }))
  expect(percentLoad(100, 80, 'single', 0, inventory)).toEqual({ target: 80, total: 80, plates: [40, 40] })
  expect(percentLoad(210, 100, 'single', 0, [{ w: 1, n: 105 }]).plates).toHaveLength(210)
})
