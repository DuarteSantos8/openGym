import { describe, expect, it } from 'vitest'
import { EXDB, EXIDX } from './exercises.ts'
import { muscleShares } from './muscle-shares.ts'

const of = id => muscleShares(EXIDX[id]).map(s => `${s.name} ${s.pct}`)

describe('muscleShares', () => {
  it('puts the main muscle first, with everything that helps after it', () => {
    expect(of('0025')).toEqual(['Chest 56', 'Triceps 22', 'Front delts 22'])
    // Curated in the app's own index: the three that do most first.
    expect(of('0043').slice(0, 3)).toEqual(['Quads 20', 'Glutes 20', 'Adductors 20'])
    expect(of('0043')).toHaveLength(8)
  })
  it('holds for the whole catalogue: sorted, named, about 100 in all, the first at full tone', () => {
    for (const { id } of EXDB) {
      const ex = EXIDX[id]
      const list = muscleShares(ex)
      if (!list.length) continue
      expect(list[0].tone).toBe(1)
      expect(Math.abs(list.reduce((a, s) => a + s.pct, 0) - 100), ex.id).toBeLessThanOrEqual(6)
      for (const [i, s] of list.entries()) { expect(s.name, ex.id).toBeTruthy(); if (i) expect(s.tone).toBeLessThanOrEqual(list[i - 1].tone) }
    }
  })
  it('has nothing to say about an exercise without muscles', () => {
    expect(muscleShares(null)).toEqual([])
    expect(muscleShares({ id: 'x', n: 'x' })).toEqual([])
  })
})
