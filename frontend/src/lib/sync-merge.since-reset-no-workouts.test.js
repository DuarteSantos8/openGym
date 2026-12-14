import { describe, expect, it } from 'vitest'
import { sinceReset } from './sync-merge.ts'

describe('sinceReset with the reset\'s ids', () => {
  it('takes a copy that has no workouts list without throwing', () => {
    const out = sinceReset({ routines: [{ id: 'r1', _ts: 5 }] }, 10, { routines: ['r1'] })
    expect(out.routines).toEqual([])
    expect(out.exWeights).toEqual({})
  })
})
