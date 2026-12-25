// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import { photoStatsOf, photoStatsShown, setPhotoStatsShown } from './photo-stats.ts'
import type { State } from '../types/model.ts'

const S = {
  bodyweight: [{ d: '2026-10-01', w: 82.4 }, { d: '2026-11-01', w: 80.1 }],
  measurements: [{ d: '2026-10-01', bodyFat: 18.3, waist: 84 }, { d: '2026-12-01', waist: 82 }, { d: '2026-12-02', bodyFat: 0 }],
} as unknown as State

describe('photoStatsOf (#2015)', () => {
  it('reads that day, and only that day', () => {
    expect(photoStatsOf(S, '2026-10-01')).toEqual({ weight: 82.4, fat: 18.3 })
    expect(photoStatsOf(S, '2026-11-01')).toEqual({ weight: 80.1, fat: null })
    expect(photoStatsOf(S, '2026-10-02')).toEqual({ weight: null, fat: null })
  })
  it('a zero, a check-in without it and an empty profile are no reading', () => {
    for (const d of ['2026-12-01', '2026-12-02', undefined]) expect(photoStatsOf(S, d)).toEqual({ weight: null, fat: null })
    expect(photoStatsOf(null, '2026-10-01')).toEqual({ weight: null, fat: null })
  })
})

describe('showing them is a choice of this device', () => {
  beforeEach(() => localStorage.clear())
  it('is on until switched off', () => {
    expect(photoStatsShown()).toBe(true)
    setPhotoStatsShown(false)
    expect(photoStatsShown()).toBe(false)
    setPhotoStatsShown(true)
    expect(photoStatsShown()).toBe(true)
  })
})
