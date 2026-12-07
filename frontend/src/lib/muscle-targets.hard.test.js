// "Count only hard sets" for the weekly targets (#771, S.hardSetsOnly): a work set counts when it
// was rated close to failure, taken to failure, a rest-pause set, or unrated with 15 reps or
// fewer. The muscle shares (primary 1, supporting 0.4, catalogue weights) apply on top as before.
import { describe, expect, test } from 'vitest'
import { weeklyMuscleSets, hardSetsOnly } from './muscle-targets.js'
import { countsAsHardSet, HARD_REPS_UNRATED } from './effort.js'
import { stampEdits } from './sync-merge.js'

const BENCH = '0025'
const TODAY = '2026-10-28'
const day = (sets, d = '2026-10-26') => ({ id: d + sets.length, d, start: 1, entries: [{ id: BENCH, sets: sets.map(s => ({ w: 60, r: 8, done: true, ...s })) }] })
const chest = S => weeklyMuscleSets(S, TODAY).find(r => r.slug === 'chest').sets
const triceps = S => weeklyMuscleSets(S, TODAY).find(r => r.slug === 'triceps').sets

describe('countsAsHardSet', () => {
  test('a rating decides: RIR 3 or fewer, RPE 7 or more', () => {
    expect(countsAsHardSet({ r: 8, rir: 3 })).toBe(true)
    expect(countsAsHardSet({ r: 8, rir: 3.5 })).toBe(false)
    expect(countsAsHardSet({ r: 8, rpe: 7 })).toBe(true)
    expect(countsAsHardSet({ r: 8, rpe: 6.5 })).toBe(false)
    expect(countsAsHardSet({ r: 30, rir: 1 })).toBe(true)
  })
  test('a failure set counts unless a rating says otherwise', () => {
    expect(countsAsHardSet({ r: 20, failure: true })).toBe(true)
    expect(countsAsHardSet({ r: 8, failure: true, rir: 5 })).toBe(false)
  })
  test('a rest-pause set counts', () => {
    expect(countsAsHardSet({ r: 20, type: 'restpause' })).toBe(true)
  })
  test('unrated: 15 reps or fewer counts, more does not, a timed set counts', () => {
    expect(HARD_REPS_UNRATED).toBe(15)
    expect(countsAsHardSet({ r: 15 })).toBe(true)
    expect(countsAsHardSet({ r: 16 })).toBe(false)
    expect(countsAsHardSet({ sec: 45 })).toBe(true)
    expect(countsAsHardSet(null)).toBe(false)
  })
})

describe('weekly targets with hard sets only', () => {
  const sets = [{ rir: 1 }, { rir: 5 }, {}, { r: 20 }, { r: 20, failure: true }]

  test('off counts every work set, exactly as before', () => {
    const S = { weekStart: 1, workouts: [day(sets)] }
    expect(hardSetsOnly(S)).toBe(false)
    expect(chest(S)).toBe(5)
    expect(weeklyMuscleSets({ ...S, hardSetsOnly: false }, TODAY)).toEqual(weeklyMuscleSets(S, TODAY))
  })

  test('on counts the hard ones, with the supporting share on top', () => {
    const S = { weekStart: 1, hardSetsOnly: true, workouts: [day(sets)] }
    expect(chest(S)).toBe(3)            // RIR 1, unrated 8 reps, failure
    expect(triceps(S)).toBeCloseTo(1.2) // the same three at 0.4
  })

  test('only a true value turns it on', () => {
    expect(hardSetsOnly({ hardSetsOnly: 'yes' })).toBe(false)
    expect(hardSetsOnly({ hardSetsOnly: true })).toBe(true)
  })

  test('the setting syncs as its own stamped key', () => {
    const next = stampEdits({ hardSetsOnly: false }, { hardSetsOnly: true }, 1000)
    expect(next.edited.hardSetsOnly).toBe(1000)
  })
})

// A unilateral row keeps the both-sides total in `r` (workout-model.js), so the unrated rule reads
// the reps per limb (review on #210): 12 a side is a hard set, 20 a side is not.
describe('unilateral rows', () => {
  const side = (L, R, extra = {}) => ({ r: L + R, w: 20, done: true, sides: { L: { w: 20, r: L, done: true }, R: { w: 20, r: R, done: true } }, ...extra })
  test('the unrated rule reads reps per side', () => {
    expect(countsAsHardSet(side(12, 12))).toBe(true)
    expect(countsAsHardSet(side(15, 14))).toBe(true)
    expect(countsAsHardSet(side(16, 16))).toBe(false)
  })
  test('a rating still decides', () => {
    expect(countsAsHardSet(side(20, 20, { rir: 1 }))).toBe(true)
    expect(countsAsHardSet(side(8, 8, { rir: 5 }))).toBe(false)
  })
})
