// The fatigue the app's recovery view shows (Stats → Muscles → Fatigue), in one lib function the
// MCP's get_recovery calls too.
import { describe, expect, it } from 'vitest'
import { profileFatigue, profileBodyweightKg } from './profile-fatigue.ts'
import { fatigueOf, LB_TO_KG } from './recovery.ts'
import { activityStimuli } from './activities.js'

const at = (iso, h) => new Date(`${iso}T${String(h).padStart(2, '0')}:00:00`).getTime()
const NOW = at('2026-12-08', 18)
const sets = n => Array.from({ length: n }, () => ({ w: 60, r: 8, done: true }))
const S = {
  unit: 'kg',
  bodyweight: [{ d: '2026-12-01', w: 80 }, { d: '2026-11-01', w: 90 }],
  workouts: [{ id: 'w1', d: '2026-12-07', start: at('2026-12-07', 18), end: at('2026-12-07', 19), name: 'Push', entries: [{ id: '0025', sets: sets(4) }] }],
  activities: { a1: { d: '2026-12-08', sport: 'run', min: 45, at: at('2026-12-08', 7), src: 'manual', _ts: 1 } },
}
// A pound profile training a bodyweight exercise (0129, bench dip) with and without added load:
// the body mass is part of each set's load, so the weigh-in and the unit both move the numbers.
const dips = (d, rows) => ({ id: d, d, start: at(d, 18), end: at(d, 19), name: 'Dips', entries: [{ id: '0129', sets: rows.map(([w, r]) => ({ w, r, done: true })) }] })
const L = {
  unit: 'lb',
  bodyweight: [{ d: '2026-12-01', w: 176 }, { d: '2026-11-01', w: 200 }],
  workouts: [dips('2026-12-05', [[40, 5]]), dips('2026-12-07', [[0, 8], [20, 4]])],
  activities: {},
}

describe('profileFatigue', () => {
  it('the last weigh-in by date, in kg', () => {
    expect(profileBodyweightKg(S)).toBe(80)
    expect(profileBodyweightKg({ unit: 'lb', bodyweight: [{ d: '2026-12-01', w: 176 }] })).toBeCloseTo(79.83, 2)
    expect(profileBodyweightKg({ bodyweight: [] })).toBe(null)
    expect(profileBodyweightKg({})).toBe(null)
  })
  it('the workouts and the activities, as fatigueOf takes them', () => {
    expect(profileFatigue(S, NOW)).toEqual(fatigueOf(S.workouts, NOW, { bodyweightKg: 80, unit: 'kg', activities: activityStimuli(S, NOW) }))
    expect(profileFatigue(S, NOW).calves).toBeGreaterThan(profileFatigue({ ...S, activities: {} }, NOW).calves)
  })
  it('a bodyweight exercise on a pound profile: the weigh-in in kg, the sets in pounds', () => {
    const want = fatigueOf(L.workouts, NOW, { bodyweightKg: 176 * LB_TO_KG, unit: 'lb', activities: activityStimuli(L, NOW) })
    expect(profileFatigue(L, NOW)).toEqual(want)
    // The fixture reaches both: without the weigh-in, with it unconverted, or with the sets read as
    // kg, the numbers differ.
    expect(fatigueOf(L.workouts, NOW, { bodyweightKg: null, unit: 'lb' }).triceps).not.toBeCloseTo(want.triceps, 4)
    expect(fatigueOf(L.workouts, NOW, { bodyweightKg: 176, unit: 'lb' }).triceps).not.toBeCloseTo(want.triceps, 4)
    expect(fatigueOf(L.workouts, NOW, { bodyweightKg: 176 * LB_TO_KG, unit: 'kg' }).triceps).not.toBeCloseTo(want.triceps, 4)
  })
  it('activities stay out when the profile turns them off', () => {
    expect(profileFatigue({ ...S, activityRecovery: false }, NOW)).toEqual(profileFatigue({ ...S, activities: {} }, NOW))
  })
})
