// B12: the opt-in all-activity goal scope. A goal that carries the flag counts the workouts and
// the activities of the period as one number; a goal without it counts exactly what it always
// counted, so no existing goal changes its number.
import { describe, expect, it } from 'vitest'
import {
  readPeriodGoal, periodGoalsOf, withPeriodGoal, periodTotals, goalDone, progressOf, scopesFor,
} from './period-goals.js'
import { mergeStates, stampChange } from './sync-merge.js'

const at = (d, h = 10, m = 0) => new Date(`${d}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00`).getTime()
const wo = (id, d, h, mins, entries) => ({ id, d, start: at(d, h), end: at(d, h) + mins * 60000, entries })
const lift = [{ id: '0025', sets: [{ w: 100, r: 5, done: true }] }]
const run = [{ id: '0685', sets: [{ min: 25, km: 4, done: true }] }]
const NOW = at('2027-01-20', 12)
const JAN = ['2027-01-01', '2027-01-31']

// Two workouts and four activities: a run from the phone, a yoga class and a climbing night,
// and a run that lies over the third workout (the treadmill the watch also saved).
const S0 = () => ({
  unit: 'kg',
  workouts: [
    wo('a', '2027-01-03', 10, 50, lift),
    wo('b', '2027-01-10', 18, 30, run),
  ],
  activities: {
    r1: { d: '2027-01-12', sport: 'run', min: 60, km: 12, at: at('2027-01-12', 7), src: 'hc', _ts: 1 },
    y1: { d: '2027-01-13', sport: 'yoga', min: 45, at: at('2027-01-13', 18), src: 'manual', _ts: 1 },
    c1: { d: '2027-01-14', sport: 'climb', min: 60, at: at('2027-01-14', 19), src: 'manual', _ts: 1 },
  },
})
const S1 = () => ({
  ...S0(),
  workouts: [...S0().workouts, wo('c', '2027-01-20', 10, 60, lift)],
  activities: {
    ...S0().activities,
    o1: { d: '2027-01-20', sport: 'run', min: 30, at: at('2027-01-20', 10, 30), src: 'manual', _ts: 1 },
  },
})
const goal = o => readPeriodGoal({ _ts: 1, ...o })

describe('a goal without the flag', () => {
  it('counts exactly what it counted before', () => {
    const T = periodTotals(S0(), ...JAN)
    expect(T.workouts).toBe(2)
    expect(T.min).toBe(80)
    expect(T.kg).toBe(500)
    expect(T.by.run).toEqual({ min: 85, km: 16, n: 2 })
    expect(T.by.any).toEqual({ min: 85, km: 16, n: 2 })
    expect(progressOf(S0(), goal({ period: 'month', metric: 'workouts', target: 10 }), NOW).done).toBe(2)
    expect(progressOf(S0(), goal({ period: 'month', metric: 'duration', target: 600 }), NOW).done).toBe(80)
    expect(progressOf(S0(), goal({ period: 'month', metric: 'workouts', kind: 'run', target: 10 }), NOW).done).toBe(2)
    expect(progressOf(S0(), goal({ period: 'month', metric: 'duration', kind: 'run', target: 600 }), NOW).done).toBe(85)
  })
  it('counts yoga and climbing nowhere, as before', () => {
    const T = periodTotals(S0(), ...JAN)
    expect(Object.keys(T.by).sort()).toEqual(['any', 'run'])
    expect(T.by.yoga).toBeUndefined()
    expect(T.by.climb).toBeUndefined()
  })
})

describe('the all-activity scope', () => {
  it('counts the workouts and the activities as one number', () => {
    const p = progressOf(S0(), goal({ period: 'month', metric: 'workouts', scope: 'all-activity', target: 10 }), NOW)
    expect(p).toMatchObject({ done: 5, target: 10, fraction: 0.5 })
    expect(goalDone(periodTotals(S0(), ...JAN), goal({ period: 'month', metric: 'workouts', scope: 'all-activity', target: 10 }))).toBe(5)
  })
  it('counts the time of the workouts and of the activities together', () => {
    expect(progressOf(S0(), goal({ period: 'month', metric: 'duration', scope: 'all-activity', target: 600 }), NOW).done).toBe(245)
  })
  it('counts yoga and climbing, which count nowhere else', () => {
    const T = periodTotals(S0(), ...JAN)
    expect(T.all.n).toBe(5)
    expect(T.all.min).toBe(245)
  })
  it('does not count an activity that lies over a workout logged here twice', () => {
    const T = periodTotals(S1(), ...JAN)
    // Three workouts and three activities: the run over the third workout is the same session.
    expect(T.workouts).toBe(3)
    expect(T.all.n).toBe(6)
    expect(T.all.min).toBe(305)
  })
  it('leaves a goal without the flag at its own number', () => {
    const S = { ...S0(), periodGoals: withPeriodGoal(withPeriodGoal({}, 'g1', { period: 'month', metric: 'workouts', target: 10 }), 'g2', { period: 'month', metric: 'workouts', scope: 'all-activity', target: 10 }), }
    expect(progressOf(S, goal({ period: 'month', metric: 'workouts', target: 10 }), NOW).done).toBe(2)
    expect(progressOf(S, goal({ period: 'month', metric: 'workouts', scope: 'all-activity', target: 10 }), NOW).done).toBe(5)
  })
})

describe('the all-activity scope across a period boundary', () => {
  it('does not drop an activity because of a workout the period does not count', () => {
    // A workout logged on 31 January that runs past midnight, and a run imported for 1 February
    // that lies over its last half hour. February counts no workout at all, so suppressing the
    // run would drop a session with nothing counted in its place.
    const S = {
      unit: 'kg',
      workouts: [{ id: 'w', d: '2027-01-31', start: at('2027-01-31', 23, 30), end: at('2027-02-01', 0, 30), entries: lift }],
      activities: { r1: { d: '2027-02-01', sport: 'run', min: 30, km: 5, at: at('2027-02-01', 0, 0), src: 'hc', _ts: 1 } },
    }
    const T = periodTotals(S, '2027-02-01', '2027-02-28')
    expect(T.workouts).toBe(0)
    expect(T.all.n).toBe(1)
    expect(T.all.min).toBe(30)
    expect(T.by.run).toEqual({ min: 30, km: 5, n: 1 })
  })
  it('keeps an activity\'s minutes when the workout it lies over contributes none', () => {
    // A timer left running for eight hours: the session counts, its duration does not. The run
    // that lies over it is the same session, so it adds no session, but its minutes are the only
    // time the period has and must not be dropped with nothing counted in their place.
    const S = {
      unit: 'kg',
      workouts: [{ id: 'w', d: '2027-01-05', start: at('2027-01-05', 10), end: at('2027-01-05', 10) + 8 * 3600000, entries: lift }],
      activities: { r1: { d: '2027-01-05', sport: 'run', min: 30, km: 5, at: at('2027-01-05', 10, 30), src: 'hc', _ts: 1 } },
    }
    const T = periodTotals(S, ...JAN)
    expect(T.workouts).toBe(1)
    expect(T.min).toBe(0)
    expect(T.all.n).toBe(1)
    expect(T.all.min).toBe(30)
    expect(T.by.run).toEqual({ min: 30, km: 5, n: 1 })
  })
  it('still does not count an activity twice when the workout it lies over is counted', () => {
    const T = periodTotals(S1(), ...JAN)
    expect(T.workouts).toBe(3)
    expect(T.all.n).toBe(6)
  })
})

describe('the flag on the stored goal', () => {
  it('is read back where it means something, and nowhere else', () => {
    expect(readPeriodGoal({ period: 'month', metric: 'workouts', target: 16, scope: 'all-activity', _ts: 1 }))
      .toEqual({ period: 'month', metric: 'workouts', scope: 'all-activity', target: 16 })
    expect(readPeriodGoal({ period: 'month', metric: 'duration', target: 600, scope: 'all-activity', _ts: 1 }))
      .toEqual({ period: 'month', metric: 'duration', scope: 'all-activity', target: 600 })
    // Load and distance keep their own meaning: the flag never changes them.
    expect(readPeriodGoal({ period: 'year', metric: 'volume', target: 500000, scope: 'all-activity', _ts: 1 }))
      .toEqual({ period: 'year', metric: 'volume', target: 500000 })
    expect(readPeriodGoal({ period: 'year', metric: 'distance', kind: 'run', target: 1000, scope: 'all-activity', _ts: 1 }))
      .toEqual({ period: 'year', metric: 'distance', kind: 'run', target: 1000 })
    expect(readPeriodGoal({ period: 'month', metric: 'workouts', target: 16, scope: 'all-sport', _ts: 1 }))
      .toEqual({ period: 'month', metric: 'workouts', target: 16 })
    expect(scopesFor('workouts')).toEqual(['all-activity'])
    expect(scopesFor('duration')).toEqual(['all-activity'])
    expect(scopesFor('distance')).toEqual([])
    expect(scopesFor('volume')).toEqual([])
  })
  it('is kept as it is, and one goal per period, metric, activity and scope', () => {
    let m = withPeriodGoal({}, 'g1', { period: 'month', metric: 'workouts', scope: 'all-activity', target: 20 }, 10)
    expect(m.g1).toEqual({ period: 'month', metric: 'workouts', scope: 'all-activity', target: 20, _ts: 10 })
    // A plain goal and an all-activity goal for the same month and metric are two goals.
    m = withPeriodGoal(m, 'g2', { period: 'month', metric: 'workouts', target: 16 }, 11)
    expect(periodGoalsOf({ periodGoals: m }).map(({ id, ...g }) => [id, g])).toEqual([
      ['g1', { period: 'month', metric: 'workouts', scope: 'all-activity', target: 20 }],
      ['g2', { period: 'month', metric: 'workouts', target: 16 }],
    ])
    // Two devices set the same all-activity goal: the one set last is the one shown.
    m = withPeriodGoal(m, 'g3', { period: 'month', metric: 'workouts', scope: 'all-activity', target: 30 }, 12)
    expect(periodGoalsOf({ periodGoals: m }).filter(g => g.scope === 'all-activity').map(g => g.target)).toEqual([30])
  })
  it('syncs with the goal it belongs to', () => {
    const base = { _ts: 1000, unit: 'kg', workouts: [], routines: [] }
    const phone = { ...base, periodGoals: withPeriodGoal({}, 'p', { period: 'month', metric: 'workouts', scope: 'all-activity', target: 20 }, 3000) }
    const desk = { ...base, periodGoals: withPeriodGoal({}, 'd', { period: 'year', metric: 'workouts', target: 150 }, 5000) }
    const merged = mergeStates(phone, desk)
    expect(periodGoalsOf(merged).map(g => [g.id, g.scope || null])).toEqual([['p', 'all-activity'], ['d', null]])
  })
})
