// list_gear reads the sums the app shows (frontend/src/lib/gear-totals.js): a session recorded twice
// is counted once, with the larger distance and the longer time of its records, a piece with nothing
// linked reports what it came with, and a piece past its expected life reports the numbers and
// nothing more. Distance and time stay two separate counts.
import { beforeEach, describe, expect, test } from 'vitest'
import { _seedStateForTests } from '../src/state.js'
import { TOOLS } from '../src/tools.js'

const byName = Object.fromEntries(TOOLS.map(t => [t.name, t.handler]))
const call = (name, params = {}) => byName[name](params)

const T0 = Date.UTC(2026, 10, 6, 7, 0)
const minutes = n => n * 60000
const treadmill = (min, km) => [{ id: '0685', sets: [{ min, km, done: true }] }]
const state = (extra = {}) => ({
  unit: 'kg',
  routines: [],
  gear: {
    road: { name: 'Road shoes', kind: 'shoes', startKm: 100, lifeKm: 700, startMin: 600, lifeMin: 6000, _ts: 1 },
    belt: { name: 'Treadmill belt', kind: 'other', lifeMin: 6000, _ts: 1 },
    new: { name: 'New shoes', kind: 'shoes', startKm: 12.5, startMin: 90, lifeKm: 700, lifeMin: 3000, _ts: 1 },
  },
  activities: {
    // The watch's copy of the treadmill run below, a few minutes into it, in the same shoes.
    a1: { d: '2026-11-06', sport: 'run', min: 35, km: 4.1, at: T0 + minutes(2), gear: 'road', src: 'hc', _ts: 1 },
    // A ride of its own, later the same day.
    a2: { d: '2026-11-06', sport: 'ride', min: 50, km: 10, at: T0 + minutes(120), gear: 'road', src: 'import', _ts: 1 },
  },
  workouts: [{ id: 'w1', d: '2026-11-06', start: T0, end: T0 + minutes(35), gear: 'road', entries: treadmill(35, 4) }],
  ...extra,
})
const row = id => call('list_gear').gear.find(g => g.id === id)

describe('list_gear counts each session once', () => {
  beforeEach(() => _seedStateForTests(state()))

  test('a watch run over the same run logged as a workout is one session in the same shoes', () => {
    // 100 km it came with, the run once at the watch's 4.1 km (the workout says 4), and the ride's 10 km.
    expect(row('road')).toMatchObject({ distance_km: 114.1, time_min: 685, sessions: 2, starting_km: 100, starting_min: 600, expected_life_km: 700, expected_life_min: 6000 })
  })
  test('removing the workout lets the activity count; removing the activity leaves the workout', () => {
    _seedStateForTests(state({ workouts: [] }))
    expect(row('road')).toMatchObject({ distance_km: 114.1, time_min: 685, sessions: 2 })
    _seedStateForTests(state({ activities: { a2: state().activities.a2 } }))
    expect(row('road')).toMatchObject({ distance_km: 114, time_min: 685, sessions: 2 })
  })
  test('an activity over a workout linked to other gear counts for its own gear', () => {
    const S = state()
    S.workouts[0].gear = 'belt'
    _seedStateForTests(S)
    expect(row('road')).toMatchObject({ distance_km: 114.1, time_min: 685, sessions: 2 })
    expect(row('belt')).toMatchObject({ distance_km: 4, time_min: 35, sessions: 1 })
  })
})

// The half rule is the app's (frontend/src/lib/gear-totals.js): the activity is the same session
// as a workout only when at least half of its own length lies inside it.
describe('list_gear, a run that only overlaps the end of a workout', () => {
  const T1 = Date.UTC(2026, 10, 10, 18, 0)
  const lift = { id: 'w2', d: '2026-11-10', start: T1, end: T1 + minutes(60), gear: 'road', entries: [{ id: '0025', sets: [{ w: 100, r: 5, done: true }] }] }
  const run = (min, from) => ({ d: '2026-11-10', sport: 'run', min, km: 6, at: T1 + minutes(from), gear: 'road', src: 'gpx', _ts: 1 })

  test('18:00 to 19:00 lifting, then 18:50 to 19:30 running in the same shoes: two sessions, all the distance and time', () => {
    _seedStateForTests(state({ activities: { r: run(40, 50) }, workouts: [lift] }))
    // What it came with (100 km, 600 min) plus the run's 6 km and 40 min and the lift's 60 min.
    expect(row('road')).toMatchObject({ distance_km: 106, time_min: 700, sessions: 2 })
  })
  test('the same run inside a treadmill run of the same hour is that workout, counted once', () => {
    const treadmillHour = { ...lift, entries: treadmill(60, 8) }
    _seedStateForTests(state({ activities: { r: run(40, 10) }, workouts: [treadmillHour] }))
    expect(row('road')).toMatchObject({ distance_km: 108, time_min: 660, sessions: 1 })
  })
  test('exactly half inside is that workout; a minute under is a session of its own', () => {
    const treadmillHour = { ...lift, entries: treadmill(60, 8) }
    _seedStateForTests(state({ activities: { r: run(40, 40) }, workouts: [treadmillHour] }))   // 18:40 to 19:20
    expect(row('road')).toMatchObject({ distance_km: 108, time_min: 660, sessions: 1 })
    _seedStateForTests(state({ activities: { r: run(40, 41) }, workouts: [treadmillHour] }))   // 18:41 to 19:21
    expect(row('road')).toMatchObject({ distance_km: 114, time_min: 700, sessions: 2 })
  })
})

// A joined pair gives the shoes the larger distance and the longer time of the two, each on its own,
// and not always the workout's: an app timer started late or stopped early leaves the workout the
// shorter record (frontend/src/lib/gear-totals.js).
describe('list_gear, the larger distance and the longer time of records that are one session', () => {
  const run = (min, km, from) => ({ d: '2026-11-06', sport: 'run', min, km, at: T0 + minutes(from), gear: 'road', src: 'hc', _ts: 1 })
  const logged = (id, min, km, from) => ({ id, d: '2026-11-06', start: T0 + minutes(from), end: T0 + minutes(from + min), gear: 'road', entries: treadmill(min, km) })
  const only = (activities, workouts) => _seedStateForTests(state({ activities, workouts }))

  test('a 40 minute, 8 km watch run from 7:00 and a 3 km workout from 7:25 to 7:40 are 8 km, 40 minutes, one session', () => {
    only({ a: run(40, 8, 0) }, [logged('w', 15, 3, 25)])
    expect(row('road')).toMatchObject({ distance_km: 108, time_min: 640, sessions: 1 })
  })
  test('a 90 minute, 12 km watch run from 6:30 and a 4 km workout from 7:00 to 7:30 are 12 km, 90 minutes, one session', () => {
    only({ a: run(90, 12, -30) }, [logged('w', 30, 4, 0)])
    expect(row('road')).toMatchObject({ distance_km: 112, time_min: 690, sessions: 1 })
  })
  test('the distance and the time each go to the larger of the two', () => {
    only({ a: run(30, 5, 0) }, [logged('w', 50, 4, 0)])
    expect(row('road')).toMatchObject({ distance_km: 105, time_min: 650, sessions: 1 })
  })
  test('several records of one session count once: the parts of one run, or two workouts under one run', () => {
    // The watch saved the run in two parts, 6.5 km together, over one 6 km workout.
    only({ a: run(20, 3.2, 0), b: run(20, 3.3, 20) }, [logged('w', 40, 6, 0)])
    expect(row('road')).toMatchObject({ distance_km: 106.5, time_min: 640, sessions: 1 })
    // One watch run over two workouts logged back to back: both stay sessions, and the run's 20 km is the larger.
    only({ a: run(80, 20, 10) }, [logged('w1', 30, 4, 0), logged('w2', 30, 4, 30)])
    expect(row('road')).toMatchObject({ distance_km: 120, time_min: 680, sessions: 2 })
  })
  test('the order the records come in changes nothing', () => {
    const activities = { a: run(80, 20, 10) }
    const workouts = [logged('w1', 30, 4, 0), logged('w2', 30, 4, 30)]
    only(activities, workouts)
    const first = row('road')
    only(activities, [...workouts].reverse())
    expect(row('road')).toEqual(first)
    expect(first).toMatchObject({ distance_km: 120, time_min: 680, sessions: 2 })
  })
})

// In a workout's group, activities that are the same session as each other are one run (the same run
// from two sources) and count once at their larger figures; parts that do not lie over each other add
// up. An activity over no workout counts in full, as it always did (frontend/src/lib/gear-totals.js).
describe('list_gear, the same run from two sources, and a run in two parts', () => {
  const run = (min, km, from, src = 'hc') => ({ d: '2026-11-06', sport: 'run', min, km, at: T0 + minutes(from), gear: 'road', src, _ts: 1 })
  const logged = (id, min, km, from) => ({ id, d: '2026-11-06', start: T0 + minutes(from), end: T0 + minutes(from + min), gear: 'road', entries: treadmill(min, km) })
  const only = (activities, workouts) => _seedStateForTests(state({ activities, workouts }))

  test('an 8 km run from two sources over a workout is 8 km and one session', () => {
    only({ a: run(40, 8, 0), b: run(40, 8, 0, 'import') }, [logged('w', 40, 5, 0)])
    expect(row('road')).toMatchObject({ distance_km: 108, time_min: 640, sessions: 1 })
  })
  test('the same with slightly different distances gives the larger', () => {
    only({ a: run(40, 8, 0), b: run(38, 8.2, 2, 'import') }, [logged('w', 40, 5, 0)])
    expect(row('road')).toMatchObject({ distance_km: 108.2, time_min: 640, sessions: 1 })
  })
  test('the two parts of a run, 7:00 to 7:20 and 7:25 to 7:45, 4 km each, inside a 7 km workout are 8 km', () => {
    only({ a: run(20, 4, 0), b: run(20, 4, 25) }, [logged('w', 45, 7, 0)])
    expect(row('road')).toMatchObject({ distance_km: 108, time_min: 645, sessions: 1 })
  })
  test('an hour with no distance does not merge two 5 km runs into one distance', () => {
    const hour = { ...run(60, 0, 0), sport: 'other' }
    delete hour.km
    only({ hour, first: run(30, 5, 0), second: run(30, 5, 30, 'import') },
      [{ ...logged('w', 60, 0, 0), entries: [] }])
    expect(row('road')).toMatchObject({ distance_km: 110, time_min: 660, sessions: 1 })
  })
  test('with no workout over them, two sources stay two sessions, as before', () => {
    only({ a: run(40, 8, 0), b: run(40, 8, 0, 'import') }, [])
    expect(row('road')).toMatchObject({ distance_km: 116, time_min: 680, sessions: 2 })
  })
  test('the order the records come in changes nothing', () => {
    const activities = { a: run(20, 4, 0), b: run(20, 4, 0, 'import'), c: run(20, 4, 25), d: run(20, 4, 25, 'import') }
    const workouts = [logged('w', 45, 7, 0)]
    only(activities, workouts)
    const first = row('road')
    only(Object.fromEntries(Object.entries(activities).reverse()), workouts)
    expect(row('road')).toEqual(first)
    expect(first).toMatchObject({ distance_km: 108, time_min: 645, sessions: 1 })
  })
})

describe('list_gear, zero use, exceeded life and the two bases', () => {
  beforeEach(() => _seedStateForTests(state()))

  test('a piece with nothing linked reports what it came with, in distance and in time', () => {
    expect(row('new')).toEqual({
      id: 'new', name: 'New shoes', kind: 'shoes', distance_km: 12.5, time_min: 90, sessions: 0, starting_km: 12.5, starting_min: 90,
      expected_life_km: 700, expected_life_min: 3000, in_use_since: null, default_for: null, retired: false,
    })
  })
  test('a piece with an hours life only reports no km life, and its distance is just what was logged', () => {
    const belt = row('belt')
    expect(belt).toMatchObject({ distance_km: 0, time_min: 0, sessions: 0, starting_km: 0, expected_life_km: null, expected_life_min: 6000 })
  })
  test('a piece past its expected life, in km and in hours, reports the numbers and no verdict', () => {
    _seedStateForTests({
      unit: 'kg', routines: [],
      gear: { worn: { name: 'Worn shoes', kind: 'shoes', startKm: 800, lifeKm: 700, startMin: 7500, lifeMin: 6000, _ts: 1 } },
      activities: {}, workouts: [],
    })
    expect(call('list_gear').gear).toEqual([{
      id: 'worn', name: 'Worn shoes', kind: 'shoes', distance_km: 800, time_min: 7500, sessions: 0, starting_km: 800, starting_min: 7500,
      expected_life_km: 700, expected_life_min: 6000, in_use_since: null, default_for: null, retired: false,
    }])
  })
  test('distance is never worked out from time, nor time from distance', () => {
    _seedStateForTests({
      unit: 'kg', routines: [],
      gear: { g: { name: 'Gear', kind: 'other', lifeKm: 700, lifeMin: 6000, _ts: 1 } },
      activities: { swim: { d: '2026-11-06', sport: 'swim', min: 45, gear: 'g', src: 'manual', _ts: 1 } },
      // A timer left running all night: its distance counts, its time does not.
      workouts: [{ id: 'w', d: '2026-11-07', start: T0, end: T0 + minutes(600), gear: 'g', entries: treadmill(20, 3) }],
    })
    expect(call('list_gear').gear[0]).toMatchObject({ distance_km: 3, time_min: 45, sessions: 2 })
  })
})
