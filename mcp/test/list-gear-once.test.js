// list_gear reads the sums the app shows (frontend/src/lib/gear-totals.js): a session recorded twice
// is counted once, a piece with nothing linked reports what it came with, and a piece past its
// expected life reports the numbers and nothing more. Distance and time stay two separate counts.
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
    expect(row('road')).toMatchObject({ distance_km: 114, time_min: 685, sessions: 2, starting_km: 100, starting_min: 600, expected_life_km: 700, expected_life_min: 6000 })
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
