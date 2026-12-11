// A set's bands count toward the set-trend arrows and the volume (.cognative on Discord) when every
// band on it has a resistance; a band without one leaves the set exactly as it always was. Bands
// on an assisted exercise help. Records are not touched by this (lib/bands.js bandRank as before).
import { describe, expect, test } from 'vitest'
import { setBandLoad, bandLoadUnknown, bandsHelp } from './bands.js'
import { setTrendsFor, trendGlyph, trendLabel } from './set-trend.js'
import { workoutVolume, sessionVolume, lifetimeVolume, bandCountOf } from './history.ts'

const BANDS = [
  { id: 'b-yellow', name: 'Yellow', color: '#f2c94c', kg: 5 },
  { id: 'b-red', name: 'Red', color: '#eb5757', kg: 10 },
  { id: 'b-blue', name: 'Blue', color: '#2f80ed', kg: 20 },
  { id: 'b-mystery', name: 'Mystery', color: '#333333' },
]
const ROW = 'custom-band-row' // not in the catalogue: a plain resisted band exercise
const BAND_PULLUP = '0970' // band assisted pull-up: band equipment, not a machine
const ASSISTED_PULLUP = '0017' // assistance machine
const PULLUP = '0652'
const BENCH = '0025'

const set = (w, r, bands, extra = {}) => ({ w, r, done: true, ...(bands ? { bands } : {}), ...extra })
const trends = (id, cur, prev, opts = {}) =>
  setTrendsFor({ id, target: { mode: 'reps' }, sets: cur }, { sets: prev, target: { mode: 'reps' } }, { bands: BANDS, ...opts })

describe('setBandLoad', () => {
  test('sums the bands when every one has a resistance, in the unit asked', () => {
    expect(setBandLoad(set(0, 10, ['b-red', 'b-yellow']), 'kg', BANDS)).toBe(15)
    expect(setBandLoad(set(0, 10, ['b-red']), 'lb', BANDS)).toBe(22.05)
  })
  test('null for a plain set or when any band has no resistance', () => {
    expect(setBandLoad(set(60, 5), 'kg', BANDS)).toBe(null)
    expect(setBandLoad(set(0, 10, ['b-red', 'b-mystery']), 'kg', BANDS)).toBe(null)
    expect(bandLoadUnknown(set(0, 10, ['b-red', 'b-mystery']), BANDS)).toBe(true)
    expect(bandLoadUnknown(set(0, 10, ['b-red']), BANDS)).toBe(false)
    expect(bandLoadUnknown(set(60, 5), BANDS)).toBe(false)
  })
  test('bands help on an assisted machine and on an exercise named assisted', () => {
    expect(bandsHelp(ASSISTED_PULLUP)).toBe(true)
    expect(bandsHelp({ id: BAND_PULLUP, target: {} })).toBe(true)
    expect(bandsHelp(PULLUP)).toBe(false)
    expect(bandsHelp({ id: ROW, target: {} })).toBe(false)
  })
})

describe('set-trend arrows with bands', () => {
  test('a heavier band for fewer reps is up, not down', () => {
    // Blue 20 × 8 (e1RM about 25) against red 10 × 12 (about 14)
    const out = trends(ROW, [set(0, 8, ['b-blue'])], [set(0, 12, ['b-red'])])
    expect(out[0]).toMatchObject({ dir: 1, by: 'e1rm' })
  })
  test('a heavier band for the same reps says how much more', () => {
    const [tr] = trends(ROW, [set(0, 10, ['b-blue'])], [set(0, 10, ['b-red'])])
    expect(tr).toMatchObject({ dir: 1, by: 'w', delta: 10 })
    expect(trendLabel(tr, 'kg')).toBe('10 kg more than last time')
  })
  test('added weight and bands count together', () => {
    // 5 + red 10 = 15 against 10 + yellow 5 = 15: the same
    expect(trends(ROW, [set(5, 10, ['b-red'])], [set(10, 10, ['b-yellow'])])[0]).toMatchObject({ dir: 0 })
  })
  test('one band without a resistance leaves both sets as they always were', () => {
    // Only the added weight (0 against 0) counts, so fewer reps is down, as before.
    expect(trends(ROW, [set(0, 8, ['b-blue', 'b-mystery'])], [set(0, 12, ['b-red'])])[0]).toMatchObject({ dir: -1, by: 'r' })
    expect(trends(ROW, [set(0, 8, ['b-blue'])], [set(0, 12, ['b-mystery'])])[0]).toMatchObject({ dir: -1, by: 'r' })
  })
  test('in lb the band load is converted to the unit the sets are in', () => {
    const [tr] = trends(ROW, [set(0, 10, ['b-blue'])], [set(0, 10, ['b-red'])], { unit: 'lb' })
    expect(tr.delta).toBeCloseTo(22.05, 1)
  })
  test('on a band assisted pull-up a heavier band is more help, so it is down', () => {
    const [tr] = trends(BAND_PULLUP, [set(0, 8, ['b-blue'])], [set(0, 8, ['b-red'])])
    expect(tr).toMatchObject({ dir: -1, by: 'w', delta: 10 })
    expect(trendLabel(tr, 'kg')).toBe('10 kg more help than last time')
    expect(trends(BAND_PULLUP, [set(0, 8, ['b-yellow'])], [set(0, 8, ['b-red'])])[0]).toMatchObject({ dir: 1 })
  })
  test('on an assistance machine the bands add to the help', () => {
    // 20 machine + yellow 5 = 25 help against 30 machine: less help, up
    expect(trends(ASSISTED_PULLUP, [set(20, 8, ['b-yellow'])], [set(30, 8)])[0]).toMatchObject({ dir: 1, delta: -5 })
  })
  test('sets without bands are unchanged', () => {
    expect(trends(BENCH, [set(80, 6)], [set(75, 8)])[0]).toMatchObject({ dir: 1, by: 'e1rm' })
    expect(trends(BENCH, [set(75, 6)], [set(75, 8)])[0]).toMatchObject({ dir: -1, by: 'r' })
    expect(trends(ASSISTED_PULLUP, [set(30, 8)], [set(25, 8)])[0]).toMatchObject({ dir: -1, by: 'w' })
  })
})

describe('volume with bands', () => {
  const session = (entries, extra = {}) => ({ id: 'w1', d: '2026-12-01', start: Date.parse('2026-12-01T10:00:00'), end: Date.parse('2026-12-01T11:00:00'), entries, vol: 0, ...extra })
  const profile = (workouts, extra = {}) => ({ unit: 'kg', bands: BANDS, workouts, bodyweight: [], routines: [], exWeights: {}, ...extra })

  test('a set counts its bands once every one has a resistance, and not otherwise', () => {
    const w = session([{ id: ROW, target: { mode: 'reps' }, sets: [set(0, 10, ['b-red', 'b-yellow']), set(5, 10, ['b-blue']), set(0, 10, ['b-red', 'b-mystery'])] }])
    // 15 × 10 + (5 + 20) × 10 + 0
    expect(sessionVolume(w, profile([w]))).toBe(400)
    expect(workoutVolume(w, { bands: { list: BANDS, unit: 'kg' } })).toBe(400)
  })
  test('the saved volume and a profile with no bands count as before', () => {
    const w = session([{ id: ROW, target: { mode: 'reps' }, sets: [set(5, 10, ['b-blue'])] }])
    expect(workoutVolume(w)).toBe(50)
    expect(sessionVolume(w, profile([w], { bands: [] }))).toBe(50)
    expect(bandCountOf({ bands: [] })).toBe(null)
  })
  test('warm-ups and sets not done stay out', () => {
    const w = session([{ id: ROW, target: { mode: 'reps' }, sets: [set(0, 10, ['b-red'], { phase: 'warmup', warmup: true }), { w: 0, r: 10, done: false, bands: ['b-red'] }, set(0, 10, ['b-red'])] }])
    expect(sessionVolume(w, profile([w]))).toBe(100)
  })
  test('lb profiles convert the band to pounds', () => {
    const w = session([{ id: ROW, target: { mode: 'reps' }, sets: [set(0, 10, ['b-red'])] }])
    expect(sessionVolume(w, profile([w], { unit: 'lb' }))).toBeCloseTo(220.5, 1)
  })
  test('lifetime volume adds every session counted the same way', () => {
    const a = session([{ id: ROW, target: { mode: 'reps' }, sets: [set(0, 10, ['b-red'])] }])
    const b = session([{ id: BENCH, target: { mode: 'reps' }, sets: [set(60, 5)] }], { id: 'w2', d: '2026-12-02' })
    expect(lifetimeVolume(profile([a, b]))).toBe(400)
  })
  test('assisted: bands never add, and come off the body weight when it counts', () => {
    const band = session([{ id: BAND_PULLUP, target: { mode: 'reps' }, sets: [set(0, 8, ['b-red'])] }])
    expect(sessionVolume(band, profile([band]))).toBe(0)
    const machine = session([{ id: ASSISTED_PULLUP, target: { mode: 'reps' }, sets: [set(20, 8, ['b-yellow'])] }], { bw: 80 })
    // Without body weight: the machine's number as always (20 × 8), the band adds nothing.
    expect(sessionVolume(machine, profile([machine]))).toBe(160)
    // With body weight: (80 - 20 - 5) × 8
    expect(sessionVolume(machine, profile([machine], { volumeBodyweight: true }))).toBe(440)
  })
  test('a weighted pull-up with a resistance band adds it to the body weight and the belt', () => {
    const w = session([{ id: PULLUP, target: { mode: 'reps' }, sets: [set(10, 5, ['b-red'])] }], { bw: 80 })
    // (10 belt) × 5 + (80 + 10 band) × 5
    expect(sessionVolume(w, profile([w], { volumeBodyweight: true }))).toBe(500)
  })
  test('sessions without bands are unchanged', () => {
    const w = session([{ id: BENCH, target: { mode: 'reps' }, sets: [set(60, 5), set(60, 5, null, { phase: 'warmup', warmup: true })] }])
    expect(sessionVolume(w, profile([w]))).toBe(300)
    expect(workoutVolume(w)).toBe(300)
  })
})
