import { describe, expect, it } from 'vitest'
import { asLogged, recordPlates } from './record-plates.js'

const entry = (id, w) => ({ id, target: { id }, sets: [{ w, r: 5, done: true }] })
const workout = (d, prs, entries) => ({ id: d, d, start: 1, end: 2, prs, entries })

describe('record plates', () => {
  it('has nothing for a new user', () => {
    expect(recordPlates({ workouts: [] })).toEqual([])
    expect(recordPlates({})).toEqual([])
  })
  it('keeps the standing record of each exercise, newest first', () => {
    const S = { unit: 'kg', workouts: [
      workout('2026-11-01', ['0025'], [entry('0025', 80)]),
      workout('2026-12-01', ['0025', '0043'], [entry('0025', 85), entry('0043', 120)]),
      workout('2026-11-15', ['0032'], [entry('0032', 140)]),
    ] }
    expect(recordPlates(S).map(r => [r.exId, r.load, r.w.d])).toEqual([
      ['0025', 85, '2026-12-01'], ['0043', 120, '2026-12-01'], ['0032', 140, '2026-11-15'],
    ])
  })
  it('skips a record with no weight behind it and stops at the limit', () => {
    const S = { unit: 'kg', workouts: [
      workout('2026-12-02', ['0025', '0043'], [entry('0025', 0), entry('0043', 120)]),
      workout('2026-12-01', ['0032'], [entry('0032', 140)]),
    ] }
    expect(recordPlates(S).map(r => r.exId)).toEqual(['0043', '0032'])
    expect(recordPlates(S, 1).map(r => r.exId)).toEqual(['0043'])
  })
  it('reads a dumbbell record in the exercise\'s current meaning, as the rest of the app does', () => {
    const BENCH = '0289' // dumbbell bench press: two bells
    const logged = { ...entry(BENCH, 40), target: { id: BENCH, dbLoad: 'total' } }
    const S = { unit: 'kg', dbLoad: { [BENCH]: { mode: 'each', _ts: 5 } }, workouts: [workout('2026-11-01', [BENCH], [logged])] }
    // 40 kg for both bells is 20 kg a hand once the exercise is read per bell.
    expect(recordPlates(S).map(r => [r.exId, r.load])).toEqual([[BENCH, 20]])
    // With no meaning to read in, the number is as it was saved, and the workout is not rewritten.
    const plain = { ...S, dbLoad: {} }
    expect(recordPlates(plain).map(r => r.load)).toEqual([40])
    expect(logged.sets[0].w).toBe(40)
  })
  it('opens the workout as the log keeps it, not as the statistics cut it down', () => {
    const full = workout('2026-11-01', ['0025'], [entry('0025', 80), entry('0099', 12)])
    const counted = { ...full, entries: [full.entries[0]] } // the second exercise is left out of the statistics
    expect(asLogged({ workouts: [workout('2026-10-01', [], []), full] }, counted)).toBe(full)
    // A workout the log no longer holds opens as it came.
    expect(asLogged({ workouts: [] }, counted)).toBe(counted)
    expect(asLogged({}, counted)).toBe(counted)
  })
})
