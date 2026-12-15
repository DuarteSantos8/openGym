// Where a load lands on what you can make (lib/warmup-snap.js): down for a lift, up for help.
import { describe, it, expect } from 'vitest'
import { snapDown, snapUp } from './warmup-snap.js'

describe('snapping a load to the grid', () => {
  it('rounds down to a step, an owned list or the plates', () => {
    expect(snapDown(72, 2.5)).toBe(70)
    expect(snapDown(16.8, w => (w >= 15 ? 15 : 10))).toBe(15)
  })
  it('rounds up to a step', () => {
    expect(snapUp(55, 2.5)).toBe(55)
    expect(snapUp(22, 2.5)).toBe(22.5)
    expect(snapUp(42.3, 5)).toBe(45)
  })
  it('rounds up to an owned list, null past the top', () => {
    expect(snapUp(52, [45, 50, 55])).toBe(55)
    expect(snapUp(55, [45, 50])).toBeNull()
  })
  it('takes a plate grid only when it makes the load exactly', () => {
    const plates = w => Math.floor(w / 5) * 5
    expect(snapUp(55, plates)).toBe(55)
    expect(snapUp(53, plates)).toBeNull()
  })
  it('nothing for no load', () => {
    expect(snapUp(0, 2.5)).toBe(0)
  })
})
