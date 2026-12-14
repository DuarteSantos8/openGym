import { describe, it, expect } from 'vitest'
import { oneRmRepsOf, bestSetOf, estimate1RM } from './onerm.ts'

// A rest-pause row's `r` is its whole total, bursts included; the estimate must read the set in
// front of the bursts, and a cluster set its biggest mini-set, never the total as one straight set.
describe('oneRmRepsOf', () => {
  it('reads a plain row as it is', () => {
    expect(oneRmRepsOf({ w: 100, r: 5 })).toBe(5)
  })
  it('reads a rest-pause row by its activation set', () => {
    const row = { w: 60, r: 16, type: 'restpause', act: true, clusters: [{ r: 4 }, { r: 2 }, { r: 1 }, { r: 1 }] }
    expect(oneRmRepsOf(row)).toBe(8)
  })
  it('reads bursts added live (no act flag) the same way', () => {
    const row = { w: 60, r: 13, type: 'restpause', clusters: [{ r: 3 }, { r: 2 }] }
    expect(oneRmRepsOf(row)).toBe(8)
  })
  it('reads a cluster set by its biggest mini-set', () => {
    const row = { w: 80, r: 9, type: 'restpause', cluster: true, clusters: [{ r: 3 }, { r: 3 }, { r: 3 }] }
    expect(oneRmRepsOf(row)).toBe(3)
  })
  it('falls back to the biggest burst when the total is only the bursts', () => {
    const row = { w: 60, r: 6, type: 'restpause', clusters: [{ r: 3 }, { r: 2 }, { r: 1 }] }
    expect(oneRmRepsOf(row)).toBe(3)
  })
  it('takes the caller reps (a partly done row) as the total', () => {
    const row = { w: 60, r: 16, type: 'restpause', act: true, clusters: [{ r: 4 }, { r: 2 }] }
    expect(oneRmRepsOf(row, 10)).toBe(4)
  })
})

describe('bestSetOf with rest-pause', () => {
  it('does not inflate the estimate with the bursts', () => {
    const entry = { id: '0025', sets: [{ w: 60, r: 16, done: true, type: 'restpause', act: true, clusters: [{ r: 4 }, { r: 2 }, { r: 1 }, { r: 1 }] }] }
    const best = bestSetOf(entry)
    expect(best.r).toBe(8)
    expect(best.est).toBe(estimate1RM(60, 8))
    expect(best.est).toBeLessThan(estimate1RM(60, 16) ?? Infinity)
  })
})
