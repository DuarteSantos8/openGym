import { describe, expect, it } from 'vitest'
import { bodyKgFor, FALLBACK_KG } from './active-energy.js'

const at = (h, m = 0) => new Date(2026, 8, 17, h, m).getTime()

describe('bodyKgFor', () => {
  it('takes the workout\'s own body weight, in kg', () => {
    expect(bodyKgFor({ unit: 'kg' }, { bw: 82 })).toBe(82)
    expect(bodyKgFor({ unit: 'lb' }, { bw: 220.46226218 })).toBeCloseTo(100, 5)
  })
  it('else the nearest weigh-in, however old', () => {
    const S = { unit: 'kg', bodyweight: [{ d: '2025-01-01', w: 90, t: new Date(2025, 0, 1).getTime() }] }
    expect(bodyKgFor(S, { start: at(18) })).toBe(90)
  })
  it('else a sane grown-up', () => {
    expect(bodyKgFor({}, { start: at(18) })).toBe(FALLBACK_KG)
  })
})
