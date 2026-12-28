import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest'
import { listActivities, getRecovery } from '../src/activity-tools.js'
import { withProfile } from '../src/state.js'
import { profileFatigue } from '../../frontend/src/lib/profile-fatigue.ts'

const NOW = new Date('2026-12-08T07:30:00').getTime()
const at = (iso, h) => new Date(`${iso}T${String(h).padStart(2, '0')}:00:00`).getTime()
// `scopes` as a scoped token holds them (api/tokens.js); none is the data folder or a paired session.
const read = (state, fn, scopes = null) => withProfile({ state, user: { id: 'u1', name: 'Test' }, scopes }, fn)
const sets = n => Array.from({ length: n }, () => ({ w: 60, r: 8, done: true }))
const acts = () => ({
  a1: { d: '2026-12-08', sport: 'run', min: 45, km: 8.1, at: at('2026-12-08', 6), src: 'manual', _ts: 10 },
  a2: { d: '2026-12-05', sport: 'climb', min: 90, title: 'Bouldering', note: 'fingers tired', src: 'hc', _ts: 10 },
  a3: { d: '2026-11-20', sport: 'ride', min: 60, src: 'import', _ts: 10 },
  gone: { _ts: 20 },
})

beforeEach(() => vi.useFakeTimers({ now: NOW, toFake: ['Date'] }))
afterEach(() => vi.useRealTimers())

describe('list_activities', () => {
  test('the last seven days by default, newest first, cleared ones left out, with the revision', () => {
    const r = read({ unit: 'kg', activities: acts(), _rev: 9 }, () => listActivities.handler({}))
    expect(r).toMatchObject({ from: '2026-12-02', to: '2026-12-08', revision: 9, activity_recovery: true })
    expect(r.activities).toEqual([
      { id: 'a1', date: '2026-12-08', sport: 'run', sport_name: 'Run', minutes: 45, distance: 8.1, distance_unit: 'km', start: '06:00', source: 'manual' },
      { id: 'a2', date: '2026-12-05', sport: 'climb', sport_name: 'Climbing', minutes: 90, title: 'Bouldering', note: 'fingers tired', source: 'hc' },
    ])
  })

  test('from and to, distances in miles on a lb profile', () => {
    const r = read({ unit: 'lb', activities: acts() }, () => listActivities.handler({ from: '2026-11-15', to: '2026-12-08' }))
    expect(r.activities.map(a => a.id)).toEqual(['a1', 'a2', 'a3'])
    expect(r.activities[0]).toMatchObject({ distance: 5.03, distance_unit: 'mi' })
    expect(read({ unit: 'lb', activities: acts() }, () => listActivities.handler({ distance_unit: 'km' })).activities[0].distance_unit).toBe('km')
  })

  test('more than 31 days, or from after to, is refused', () => {
    expect(() => read({ activities: acts() }, () => listActivities.handler({ from: '2026-11-01', to: '2026-12-08' }))).toThrow(/31 days/)
    expect(() => read({ activities: acts() }, () => listActivities.handler({ from: '2026-12-08', to: '2026-12-01' }))).toThrow()
    expect(read({ activities: acts() }, () => listActivities.handler({ from: '2026-11-08', to: '2026-12-08' })).activities).toHaveLength(3)
  })

  test('activity_recovery is false when the profile turned it off', () => {
    expect(read({ activities: acts(), activityRecovery: false }, () => listActivities.handler({})).activity_recovery).toBe(false)
  })
})

describe('get_recovery', () => {
  const S = {
    unit: 'kg', bodyweight: [{ d: '2026-12-01', w: 80 }], customEx: [],
    workouts: [{ id: 'w1', d: '2026-12-07', start: at('2026-12-07', 18), end: at('2026-12-07', 19), name: 'Push', entries: [{ id: '0025', sets: sets(4) }] }],
    activities: { a1: { d: '2026-12-08', sport: 'run', min: 45, at: at('2026-12-08', 6), src: 'manual', _ts: 1 } },
  }

  test('the numbers the app\'s recovery view shows, for a workout and an activity', () => {
    const r = read(S, () => getRecovery.handler({}))
    const app = profileFatigue(S, NOW)
    expect(r).toMatchObject({ date: '2026-12-08', at: '2026-12-08 07:30', activities_counted: true, bodyweight: 'last_weigh_in' })
    expect(r.bodyweight_note).toBeUndefined()
    for (const m of r.muscles) expect(m.fatigue, m.muscle).toBeCloseTo(app[m.muscle], 2)
    for (const [slug, v] of Object.entries(app)) if (v >= 0.005) expect(r.muscles.some(m => m.muscle === slug), slug).toBe(true)
    const calves = r.muscles.find(m => m.muscle === 'calves')
    expect(calves).toMatchObject({ name: expect.any(String), state: expect.stringMatching(/^(ready|recovering|fatigued)$/) })
    expect(r.muscles.map(m => m.fatigue)).toEqual([...r.muscles.map(m => m.fatigue)].sort((a, b) => b - a))
  })

  test('a later date is the model run forward with no new training; a past one is refused', () => {
    const today = read(S, () => getRecovery.handler({}))
    const later = read(S, () => getRecovery.handler({ date: '2026-12-10' }))
    expect(later.at).toBe('2026-12-10 08:00')
    const f = (r, slug) => r.muscles.find(m => m.muscle === slug)?.fatigue ?? 0
    expect(f(later, 'calves')).toBeLessThan(f(today, 'calves'))
    expect(() => read(S, () => getRecovery.handler({ date: '2026-12-07' }))).toThrow(/today or a later date/)
    expect(() => read(S, () => getRecovery.handler({ date: '2026-12-23' }))).toThrow(/14 days/)
    expect(read(S, () => getRecovery.handler({ date: '2026-12-22' })).date).toBe('2026-12-22')
  })

  test('a token that cannot read body weight says so; the numbers are the app\'s without a weigh-in', () => {
    // What /api/token/data hands a Workouts-only token: no bodyweight key (the read fills in []).
    const { bodyweight, ...noBw } = S
    const r = read(noBw, () => getRecovery.handler({}), { workouts: 'view' })
    expect(r.bodyweight).toBe('not_readable')
    expect(r.bodyweight_note).toMatch(/Body weight: See/)
    const app = profileFatigue(noBw, NOW)
    for (const m of r.muscles) expect(m.fatigue).toBeCloseTo(app[m.muscle], 2)
    expect(read(S, () => getRecovery.handler({}), { workouts: 'view', bodyweight: 'view' })).toMatchObject({ bodyweight: 'last_weigh_in' })
    expect(read({ ...S, bodyweight: [] }, () => getRecovery.handler({})).bodyweight).toBe('none_logged')
    expect(read({ ...S, bodyweight: [] }, () => getRecovery.handler({})).bodyweight_note).toBeUndefined()
  })

  test('activities stay out when the profile turned them off', () => {
    const r = read({ ...S, activityRecovery: false }, () => getRecovery.handler({}))
    expect(r.activities_counted).toBe(false)
    const app = profileFatigue({ ...S, activities: {} }, NOW)
    for (const m of r.muscles) expect(m.fatigue).toBeCloseTo(app[m.muscle], 2)
  })
})
