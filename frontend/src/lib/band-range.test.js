// A band's rated range, low to high, kept in S.bandRanges apart from the band, so an older app's
// cleanBand cannot drop it. Setting it writes the band's kg as the midpoint, so every load reader
// (volume, set trends, bandRank) reads the midpoint, and a band with one resistance reads as before.
import { describe, expect, test } from 'vitest'
import { bandRangeInfo, bandRangeKg, withBandRange, cleanBands, setBandLoad, bandRank, nextBandsUp } from './bands.js'
import { workoutVolume, bandCountOf } from './history.ts'

const BANDS = [
  { id: 'y', name: 'Yellow', color: '#f2c94c', kg: 5 },
  { id: 'r', name: 'Red', color: '#eb5757', kg: 15 },
  { id: 'k', name: 'Black', color: '#333333', kg: 13.61 },
  { id: 'n', name: 'None', color: '#8d8d8d' },
]
// Red 10-20 kg, Black 20-40 lb (stored in kg), each with the band's kg as its midpoint.
const RANGES = {
  r: { lo: 10, hi: 20, mid: 15 },
  k: { lo: 9.072, hi: 18.144, mid: 13.608, later: 'kept' },
}
const ROW = 'custom-band-row'

describe('bandRangeInfo', () => {
  test('reads the entry\'s range, a single resistance as both ends, nothing without either', () => {
    expect(bandRangeInfo(BANDS[1], RANGES)).toEqual({ range: [10, 20], stale: false })
    expect(bandRangeInfo(BANDS[0], RANGES)).toEqual({ range: [5, 5], stale: false })
    expect(bandRangeInfo(BANDS[3], RANGES)).toEqual({ range: null, stale: false })
    expect(bandRangeInfo(BANDS[0], undefined)).toEqual({ range: [5, 5], stale: false })
  })

  test('the band\'s kg rounded to a hundredth still matches the midpoint', () => {
    expect(bandRangeInfo(BANDS[2], RANGES)).toEqual({ range: [9.072, 18.144], stale: false })
  })

  test('a resistance an older app changed since wins, and the range is stale', () => {
    expect(bandRangeInfo({ ...BANDS[1], kg: 12 }, RANGES)).toEqual({ range: [12, 12], stale: true })
    const cleared = { id: 'r', name: 'Red', color: '#eb5757' }
    expect(bandRangeInfo(cleared, RANGES)).toEqual({ range: null, stale: true })
  })

  test('an entry without a usable range is ignored', () => {
    expect(bandRangeInfo(BANDS[1], { r: { later: 'x' } })).toEqual({ range: [15, 15], stale: false })
    expect(bandRangeInfo(BANDS[1], { r: { lo: 10, hi: 'x', mid: 15 } })).toEqual({ range: [15, 15], stale: false })
    expect(bandRangeInfo(BANDS[1], { r: 'junk' })).toEqual({ range: [15, 15], stale: false })
  })
})

describe('bandRangeKg', () => {
  test('adds the bands\' ranges up', () => {
    expect(bandRangeKg(['r', 'y'], BANDS, RANGES)).toEqual([15, 25])
    expect(bandRangeKg(['r', 'k'], BANDS, RANGES)).toEqual([19.072, 38.144])
  })
  test('null without bands, or when any band has no resistance or is gone', () => {
    expect(bandRangeKg([], BANDS, RANGES)).toBe(null)
    expect(bandRangeKg(['r', 'n'], BANDS, RANGES)).toBe(null)
    expect(bandRangeKg(['r', 'gone'], BANDS, RANGES)).toBe(null)
  })
})

describe('withBandRange', () => {
  const S = { bands: BANDS, bandRanges: RANGES }
  test('writes low, high and midpoint, and the band\'s kg as the midpoint', () => {
    const out = withBandRange(S, 'y', 2, 8)
    expect(out.bandRanges.y).toEqual({ lo: 2, hi: 8, mid: 5 })
    expect(out.bands.find(b => b.id === 'y').kg).toBe(5)
    expect(out.bandRanges.r).toBe(RANGES.r)
  })
  test('keeps an entry\'s other keys, for a later version\'s fields', () => {
    expect(withBandRange(S, 'k', 10, 20).bandRanges.k).toEqual({ later: 'kept', lo: 10, hi: 20, mid: 15 })
  })
  test('one value is the band\'s kg alone, as before, and a range set before goes', () => {
    for (const [lo, hi] of [[6, null], [null, 6], [6, 6]]) {
      const out = withBandRange(S, 'r', lo, hi)
      expect(out.bands.find(b => b.id === 'r').kg).toBe(6)
      expect('r' in out.bandRanges).toBe(false)
    }
    expect(withBandRange(S, 'k', 6, null).bandRanges.k).toEqual({ later: 'kept' })
  })
  test('a single value is rounded once, as the old Resistance field rounded it', () => {
    const out = withBandRange(S, 'y', 2.7 * 0.45359237, null)
    expect(out.bands.find(b => b.id === 'y').kg).toBe(1.22)
  })
  test('a value over 500 kg counts as none, as cleanBand drops it', () => {
    expect('kg' in withBandRange(S, 'y', 501, null).bands.find(b => b.id === 'y')).toBe(false)
    expect(withBandRange(S, 'y', 10, 501).bandRanges.y).toBeUndefined()
    expect(withBandRange(S, 'y', 10, 501).bands.find(b => b.id === 'y').kg).toBe(10)
  })
  test('a low above the high is turned round', () => {
    expect(withBandRange(S, 'y', 8, 2).bandRanges.y).toEqual({ lo: 2, hi: 8, mid: 5 })
  })
  test('clearing it takes the range and the band\'s kg, and keeps the other keys', () => {
    const out = withBandRange(S, 'k', null, null)
    expect(out.bandRanges.k).toEqual({ later: 'kept' })
    expect('kg' in out.bands.find(b => b.id === 'k')).toBe(false)
    expect('r' in withBandRange(S, 'r', null, null).bandRanges).toBe(false)
  })
  test('kg to a thousandth in the entry, a hundredth on the band, as cleanBand keeps it', () => {
    const lb = 0.45359237
    const out = withBandRange(S, 'y', 20 * lb, 40 * lb)
    expect(out.bandRanges.y).toEqual({ lo: 9.072, hi: 18.144, mid: 13.608 })
    expect(out.bands.find(b => b.id === 'y').kg).toBe(13.61)
    expect(bandRangeInfo(out.bands.find(b => b.id === 'y'), out.bandRanges).stale).toBe(false)
  })
})

describe('an older app', () => {
  test('saving its bands keeps the range: the entry is not in S.bands, and kg is unchanged', () => {
    const out = withBandRange({ bands: BANDS }, 'y', 2, 8)
    const resaved = cleanBands(out.bands.map(b => ({ ...b, name: b.name + '!' })))
    expect(bandRangeInfo(resaved[0], out.bandRanges)).toEqual({ range: [2, 8], stale: false })
  })
  test('reads the midpoint as the band\'s resistance', () => {
    const out = withBandRange({ bands: BANDS }, 'y', 2, 8)
    expect(setBandLoad({ bands: ['y'] }, 'kg', out.bands)).toBe(5)
  })
})

describe('the load is the midpoint', () => {
  const S = { unit: 'kg', bands: BANDS, bandRanges: RANGES }
  test('volume, trends and ranking read a ranged band at its midpoint', () => {
    const w = { entries: [{ id: ROW, target: { mode: 'reps' }, sets: [{ w: 0, r: 10, done: true, bands: ['r', 'y'] }] }] }
    expect(workoutVolume(w, { bands: bandCountOf(S) })).toBe(200)
    expect(setBandLoad({ bands: ['r'] }, 'kg', S.bands)).toBe(15)
    expect(bandRank(['r'], S.bands)).toBe(15)
  })
  test('bands with one resistance give the numbers they always did', () => {
    const plain = BANDS.slice(0, 3)
    expect(setBandLoad({ bands: ['y', 'r'] }, 'lb', plain)).toBe(44.09)
    expect(bandRank(['y'], plain)).toBe(5)
    expect(nextBandsUp(['y'], plain)).toEqual(['k'])
  })
})
