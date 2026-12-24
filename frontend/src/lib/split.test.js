import { describe, expect, it } from 'vitest'
import { splitOfLoad } from './split.js'

describe('which kind of day', () => {
  it('goes to the side holding more than half of the load', () => {
    expect(splitOfLoad({ chest: 6, triceps: 3, biceps: 1 })).toBe('push')
    expect(splitOfLoad({ lats: 5, biceps: 3, chest: 2 })).toBe('pull')
    expect(splitOfLoad({ quadriceps: 4, gluteal: 4, abs: 1 })).toBe('legs')
  })
  it('is mixed for a full body day, an even split, or nothing', () => {
    expect(splitOfLoad({ chest: 3, lats: 3, quadriceps: 3 })).toBe('mixed')
    expect(splitOfLoad({ chest: 5, lats: 5 })).toBe('mixed')
    expect(splitOfLoad({})).toBe('mixed')
    expect(splitOfLoad(null)).toBe('mixed')
  })
})
