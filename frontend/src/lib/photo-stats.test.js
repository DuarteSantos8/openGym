import { describe, expect, it } from 'vitest'
import { photoStats, photoStatParts } from './photo-stats.js'

const fmt = n => String(n)
const S = {
  unit: 'kg',
  bodyweight: [{ d: '2026-10-01', w: 82.4, t: 1 }, { d: '2026-11-01', w: 80.1, t: 2 }],
  measurements: [{ d: '2026-10-01', bodyFat: 18.25, waist: 84 }, { d: '2026-12-01', waist: 82 }, { d: '2026-12-02', bodyFat: 0 }],
}

describe('photoStats: what the photo\'s own day recorded (#2015)', () => {
  it('reads the weight and the body fat of that day', () => {
    expect(photoStats(S, '2026-10-01')).toEqual({ weight: 82.4, fat: 18.3 })
  })

  it('gives what there is when only one was recorded', () => {
    expect(photoStats(S, '2026-11-01')).toEqual({ weight: 80.1, fat: null })
    expect(photoStats({ ...S, bodyweight: [] }, '2026-10-01')).toEqual({ weight: null, fat: 18.3 })
  })

  it('never borrows another day\'s value', () => {
    expect(photoStats(S, '2026-10-02')).toEqual({ weight: null, fat: null })
  })

  it('takes a 0% left in the field as no reading, and a check-in without body fat as none', () => {
    expect(photoStats(S, '2026-12-02').fat).toBeNull()
    expect(photoStats(S, '2026-12-01').fat).toBeNull()
  })

  it('copes with a profile that has neither list, or no date', () => {
    expect(photoStats({}, '2026-10-01')).toEqual({ weight: null, fat: null })
    expect(photoStats(S, '')).toEqual({ weight: null, fat: null })
  })
})

describe('photoStatParts: the badge, weight first', () => {
  it('shows both, one, or nothing', () => {
    expect(photoStatParts({ weight: 82.4, fat: 18.3 }, 'kg', fmt)).toEqual(['82.4 kg', 'Body fat 18.3%'])
    expect(photoStatParts({ weight: 181.5, fat: null }, 'lb', fmt)).toEqual(['181.5 lb'])
    expect(photoStatParts({ weight: null, fat: 21 }, 'kg', fmt, 'Körperfett')).toEqual(['Körperfett 21%'])
    expect(photoStatParts({ weight: null, fat: null }, 'kg', fmt)).toEqual([])
  })
})
