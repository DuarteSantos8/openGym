import { describe, expect, it } from 'vitest'
import { gearTotals, gearSummary } from './gear-totals.js'
import { withActivity } from './activities.js'

// Gear life, each session once. A run the watch saved and the same run logged as a workout are one
// session: the sums count it once, by the same rule that keeps it out of the period goals and out
// of an import (lib/activities.js overlapsWorkout). Distance and time stay two separate counts, and
// neither is ever worked out from the other.
const at = (d, h = 7, m = 0) => new Date(`${d}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00`).getTime()
const done = o => ({ ...o, done: true })
const DAY = '2026-11-06'
// A workout from 07:00 for `mins` minutes, linked to `gear` when given.
const wo = (id, entries, mins, gear, h = 7, m = 0, d = DAY) => ({ id, d, start: at(d, h, m), end: at(d, h, m) + mins * 60000, entries, ...(gear ? { gear } : {}) })
const act = (min, km, gear, h = 7, m = 0, extra = {}) => ({ d: DAY, sport: 'run', min, ...(km ? { km } : {}), at: at(DAY, h, m), ...(gear ? { gear } : {}), src: 'hc', _ts: 1, ...extra })
const treadmill = (min, km) => [{ id: '0685', sets: [done({ min, km })] }]
const lift = () => [{ id: '0025', sets: [done({ w: 100, r: 5 })] }]
const profile = (activities, workouts, extra = {}) => ({
  unit: 'kg',
  gear: { road: { name: 'Road shoes', kind: 'shoes', startKm: 100, lifeKm: 700, startMin: 600, lifeMin: 6000, _ts: 1 }, bike: { name: 'Road bike', kind: 'bike', _ts: 1 }, ...(extra.gear || {}) },
  activities, workouts,
})

describe('one session recorded twice', () => {
  it('a watch run over the same run logged as a workout, in the same shoes, counts once', () => {
    const S = profile({ a1: act(35, 4.1, 'road', 7, 2) }, [wo('w1', treadmill(35, 4), 35, 'road')])
    expect(gearTotals(S).road).toEqual({ km: 4, min: 35, n: 1 })
    expect(gearSummary(S)[0]).toMatchObject({ id: 'road', km: 104, min: 635, n: 1 })
  })
  it('the same when the activity is the one that started first or lasted longer', () => {
    const S = profile({ a1: act(60, 5, 'road', 6, 50) }, [wo('w1', treadmill(30, 4.5), 30, 'road', 7, 5)])
    expect(gearTotals(S).road).toEqual({ km: 4.5, min: 30, n: 1 })
  })
  it('several activities over one workout add nothing for what the workout already counts', () => {
    const S = profile({ a1: act(20, 3, 'road', 7, 0), a2: act(15, 2, 'road', 7, 20) }, [wo('w1', treadmill(35, 5), 35, 'road')])
    expect(gearTotals(S).road).toEqual({ km: 5, min: 35, n: 1 })
  })
  it('only what the workout leaves out comes from the activity: a lift has no distance, the run beside it does', () => {
    const S = profile({ a1: act(20, 3, 'road', 7, 0) }, [wo('w1', lift(), 60, 'road')])
    expect(gearTotals(S).road).toEqual({ km: 3, min: 60, n: 1 })
  })
  it('a timer left running adds no time, so the activity keeps its minutes; the distance is counted once', () => {
    const S = profile({ a1: act(35, 4.1, 'road', 7, 2) }, [wo('w1', treadmill(35, 4), 600, 'road')])
    expect(gearTotals(S).road).toEqual({ km: 4, min: 35, n: 1 })
  })
  it('counts the minutes once even when neither record has a distance', () => {
    const S = profile({ a1: act(30, 0, 'road', 7, 0, { sport: 'yoga' }) }, [wo('w1', lift(), 45, 'road')])
    expect(gearTotals(S).road).toEqual({ km: 0, min: 45, n: 1 })
  })
})

describe('what is not the same session', () => {
  it('an activity next to a workout, ending as it starts, is its own session', () => {
    const S = profile({ a1: act(20, 3, 'road', 7, 35) }, [wo('w1', treadmill(35, 4), 35, 'road')])
    expect(gearTotals(S).road).toEqual({ km: 7, min: 55, n: 2 })
  })
  it('an activity over a workout that is linked to other gear, or to none, counts in full for its own gear', () => {
    const over = (gear) => profile({ a1: act(35, 4.1, 'road', 7, 2) }, [wo('w1', treadmill(35, 4), 35, gear)])
    expect(gearTotals(over('bike')).road).toEqual({ km: 4.1, min: 35, n: 1 })
    expect(gearTotals(over('bike')).bike).toEqual({ km: 4, min: 35, n: 1 })
    expect(gearTotals(over(null)).road).toEqual({ km: 4.1, min: 35, n: 1 })
    expect(gearTotals(over(null)).bike).toBeUndefined()
  })
  it('an activity with no start time cannot be placed over a workout, so it counts as it always did', () => {
    const noStart = { d: DAY, sport: 'run', min: 35, km: 4.1, gear: 'road', src: 'manual', _ts: 1 }
    const S = profile({ a1: noStart }, [wo('w1', treadmill(35, 4), 35, 'road')])
    expect(gearTotals(S).road).toEqual({ km: 8.1, min: 70, n: 2 })
  })
  it('two workouts, or two activities, over each other are what the person logged: nothing is merged', () => {
    const W = profile({}, [wo('w1', treadmill(30, 4), 30, 'road'), wo('w2', treadmill(30, 4), 30, 'road', 7, 10)])
    expect(gearTotals(W).road).toEqual({ km: 8, min: 60, n: 2 })
    const A = profile({ a1: act(30, 4, 'road', 7, 0), a2: act(30, 4, 'road', 7, 10, { src: 'import' }) }, [])
    expect(gearTotals(A).road).toEqual({ km: 8, min: 60, n: 2 })
  })
})

describe('the sums follow the sessions when one is edited or removed', () => {
  const S0 = () => profile({ a1: act(35, 4.1, 'road', 7, 2), a2: act(50, 10, 'road', 9, 0) }, [wo('w1', treadmill(35, 4), 35, 'road')])
  const totals = S => gearTotals(S).road
  it('removing the workout makes the activity over it count again; removing the activity leaves the workout', () => {
    const S = S0()
    expect(totals(S)).toEqual({ km: 14, min: 85, n: 2 })
    expect(totals({ ...S, workouts: [] })).toEqual({ km: 14.1, min: 85, n: 2 })
    expect(totals({ ...S, activities: withActivity(S.activities, 'a1', null, 5) })).toEqual({ km: 14, min: 85, n: 2 })
  })
  it('removing an activity drops its distance and its time from the gear', () => {
    const S = S0()
    const T = totals({ ...S, activities: withActivity(S.activities, 'a2', null, 5) })
    expect(T).toEqual({ km: 4, min: 35, n: 1 })
  })
  it('editing an activity changes the total: its distance, its minutes, and the gear it is linked to', () => {
    const S = S0()
    const a2 = S.activities.a2
    expect(totals({ ...S, activities: withActivity(S.activities, 'a2', { ...a2, km: 12 }, 5) })).toEqual({ km: 16, min: 85, n: 2 })
    expect(totals({ ...S, activities: withActivity(S.activities, 'a2', { ...a2, min: 80 }, 5) })).toEqual({ km: 14, min: 115, n: 2 })
    const moved = { ...S, activities: withActivity(S.activities, 'a2', { ...a2, gear: 'bike' }, 5) }
    expect(totals(moved)).toEqual({ km: 4, min: 35, n: 1 })
    expect(gearTotals(moved).bike).toEqual({ km: 10, min: 50, n: 1 })
  })
  it('editing a workout changes the total: its length, its distance, and the gear it is linked to', () => {
    const S = S0()
    const longer = { ...S, workouts: [wo('w1', treadmill(35, 6), 50, 'road')] }
    expect(totals(longer)).toEqual({ km: 16, min: 100, n: 2 })
    const unlinked = { ...S, workouts: [{ ...S.workouts[0], gear: undefined }] }
    expect(totals(unlinked)).toEqual({ km: 14.1, min: 85, n: 2 })
    // A workout that now runs over the second activity takes its place there.
    const later = { ...S, workouts: [wo('w1', treadmill(50, 9), 50, 'road', 9, 0)] }
    expect(totals(later)).toEqual({ km: 13.1, min: 85, n: 2 })
  })
})

describe('distance and time are never made from one another', () => {
  it('time without distance adds no distance, and distance with a runaway timer adds no time', () => {
    const S = profile({ s: act(45, 0, 'road', 7, 0, { sport: 'swim' }) }, [wo('w', treadmill(20, 3), 600, 'road', 12, 0)])
    expect(gearTotals(S).road).toEqual({ km: 3, min: 45, n: 2 })
  })
  it('a piece with an hours life only is counted in distance as well, and the two lives are separate', () => {
    const S = { gear: { belt: { name: 'Treadmill belt', kind: 'other', lifeMin: 6000, _ts: 1 } }, activities: { a: act(60, 10, 'belt') }, workouts: [] }
    const [row] = gearSummary(S)
    expect(row).toMatchObject({ id: 'belt', km: 10, min: 60, lifeMin: 6000 })
    expect(row).not.toHaveProperty('lifeKm')
  })
})
