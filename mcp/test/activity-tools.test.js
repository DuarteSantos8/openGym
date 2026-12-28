import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest'
import { z } from 'zod'
import { listActivities, getRecovery, logActivity, updateActivity } from '../src/activity-tools.js'
import { _resetWriteWindow } from '../src/write-tools.js'
import { stub } from './helpers/api-stub.js'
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

  test('a bodyweight exercise on a pound profile, read as a token with Workouts and Body weight reads it: the recovery view\'s numbers', () => {
    // 0129 is the bench dip: the body mass is part of each set's load, so the weigh-in (in pounds)
    // and the unit both move the numbers (frontend lib/profile-fatigue.test.js).
    const dips = (d, rows) => ({ id: d, d, start: at(d, 18), end: at(d, 19), name: 'Dips', entries: [{ id: '0129', sets: rows.map(([w, r]) => ({ w, r, done: true })) }] })
    const L = { unit: 'lb', bodyweight: [{ d: '2026-12-01', w: 176 }, { d: '2026-11-01', w: 200 }], workouts: [dips('2026-12-05', [[40, 5]]), dips('2026-12-07', [[0, 8], [20, 4]])], activities: {}, customEx: [] }
    const r = read(L, () => getRecovery.handler({}), { workouts: 'view', bodyweight: 'view' })
    expect(r.bodyweight).toBe('last_weigh_in')
    const app = profileFatigue(L, NOW)
    const shown = Object.entries(app).filter(([, v]) => v >= 0.005)
    expect(shown.length).toBeGreaterThan(0)
    expect(Object.fromEntries(r.muscles.map(m => [m.muscle, m.fatigue]))).toEqual(Object.fromEntries(shown.map(([k, v]) => [k, Math.round(v * 100) / 100])))
    // The fixture reaches the weigh-in: without it the triceps read otherwise.
    const { bodyweight, ...noBw } = L
    expect(read(noBw, () => getRecovery.handler({}), { workouts: 'view' }).muscles.find(m => m.muscle === 'triceps').fatigue).not.toBe(r.muscles.find(m => m.muscle === 'triceps').fatigue)
  })

  test('activities stay out when the profile turned them off', () => {
    const r = read({ ...S, activityRecovery: false }, () => getRecovery.handler({}))
    expect(r.activities_counted).toBe(false)
    const app = profileFatigue({ ...S, activities: {} }, NOW)
    for (const m of r.muscles) expect(m.fatigue).toBeCloseTo(app[m.muscle], 2)
  })
})

describe('log_activity', () => {
  beforeEach(() => _resetWriteWindow())

  test('logged as the activity sheet logs one, stamped, over the revision read', async () => {
    const { s, env, fetchImpl } = stub({ unit: 'kg', activities: acts() })
    const r = await logActivity.handler({ sport: 'run', minutes: 45, start: '06:30', distance: 8.1, title: 'Easy run' }, { env, fetchImpl })
    expect(r).toMatchObject({ saved: true, revision: 5, activity: { date: '2026-12-08', sport: 'run', minutes: 45, distance: 8.1, distance_unit: 'km', start: '06:30', title: 'Easy run', source: 'manual' } })
    expect(r.activity.id).toMatch(/^m/)
    expect(s.doc.activities[r.activity.id]).toEqual({ d: '2026-12-08', sport: 'run', min: 45, km: 8.1, at: at('2026-12-08', 6) + 30 * 60000, title: 'Easy run', src: 'manual', _ts: NOW })
    for (const id of ['a1', 'a2', 'a3', 'gone']) expect(s.doc.activities[id]).toEqual(acts()[id])
  })

  test('miles on a lb profile are stored as km', async () => {
    const { s, env, fetchImpl } = stub({ unit: 'lb', activities: {} })
    const r = await logActivity.handler({ sport: 'ride', minutes: 60, distance: 10 }, { env, fetchImpl })
    expect(s.doc.activities[r.activity.id].km).toBe(16.09)
    expect(r.activity).toMatchObject({ distance: 10, distance_unit: 'mi' })
  })

  test('the same session again is refused with its id; a different start is another one', async () => {
    const { s, env, fetchImpl } = stub({ unit: 'kg', activities: acts() })
    const dup = await logActivity.handler({ sport: 'run', minutes: 45, start: '06:00' }, { env, fetchImpl })
    expect(dup.saved).toBe(false)
    expect(dup.problems[0]).toMatchObject({ field: 'activity', activity_id: 'a1' })
    expect(s.puts).toHaveLength(0)
    expect((await logActivity.handler({ sport: 'run', minutes: 45, start: '07:00' }, { env, fetchImpl })).saved).toBe(true)
  })

  test('the duplicate rule compares what is stored, not what was sent: a stored entry an older device wrote loosely still matches', async () => {
    // Minutes as text and no src: readActivity reads them back as 30 and 'manual'.
    const loose = { o1: { d: '2026-12-07', sport: 'swim', min: '30', at: at('2026-12-07', 7), _ts: 3 } }
    const { s, env, fetchImpl } = stub({ unit: 'kg', activities: loose })
    const r = await logActivity.handler({ sport: 'swim', minutes: 30, date: '2026-12-07', start: '07:00' }, { env, fetchImpl })
    expect(r.problems?.[0]).toMatchObject({ field: 'activity', activity_id: 'o1' })
    // A title or note does not make it another session.
    expect((await logActivity.handler({ sport: 'swim', minutes: 30, date: '2026-12-07', start: '07:00', title: 'Pool', note: 'easy' }, { env, fetchImpl })).problems?.[0].activity_id).toBe('o1')
    expect(s.puts).toHaveLength(0)
  })

  test('a start stored with seconds, as a health import keeps it, matches the minute the tools list and take', async () => {
    const imported = { h1: { d: '2026-12-08', sport: 'run', min: 45, at: at('2026-12-08', 6) + 30123, src: 'hc', _ts: 3 } }
    const { s, env, fetchImpl } = stub({ unit: 'kg', activities: imported })
    const listed = read({ unit: 'kg', activities: imported }, () => listActivities.handler({})).activities[0]
    expect(listed.start).toBe('06:00')
    const r = await logActivity.handler({ sport: 'run', minutes: 45, start: listed.start }, { env, fetchImpl })
    expect(r.problems?.[0]).toMatchObject({ field: 'activity', activity_id: 'h1' })
    expect(s.puts).toHaveLength(0)
  })

  test('a future day or start, and a sport the app does not know, are refused', async () => {
    const { s, env, fetchImpl } = stub({ unit: 'kg', activities: {} })
    expect((await logActivity.handler({ sport: 'run', minutes: 30, date: '2026-12-09' }, { env, fetchImpl })).problems[0].field).toBe('date')
    expect((await logActivity.handler({ sport: 'run', minutes: 30, start: '09:00' }, { env, fetchImpl })).problems[0].field).toBe('start')
    expect((await logActivity.handler({ sport: 'run', minutes: 30, distance: 1000 }, { env, fetchImpl })).problems[0].field).toBe('distance')
    expect(z.object(logActivity.schema).safeParse({ sport: 'grappling', minutes: 60 }).success).toBe(false)
    expect(z.object(logActivity.schema).safeParse({ sport: 'run', minutes: 0 }).success).toBe(false)
    expect(s.puts).toHaveLength(0)
  })

  test('a distance that rounds to nothing, or to 1000 km, is refused with the reason rather than dropped', async () => {
    const { s, env, fetchImpl } = stub({ unit: 'kg', activities: {} })
    expect((await logActivity.handler({ sport: 'run', minutes: 30, distance: 999.996 }, { env, fetchImpl })).problems?.[0].field).toBe('distance')
    expect((await logActivity.handler({ sport: 'run', minutes: 30, distance: 0.001 }, { env, fetchImpl })).problems?.[0].field).toBe('distance')
    expect(s.puts).toHaveLength(0)
    expect((await logActivity.handler({ sport: 'run', minutes: 30, distance: 0.01 }, { env, fetchImpl })).saved).toBe(true)
  })

  test('a dry run saves nothing; a 409 files the same activity once, with the same id', async () => {
    const dry = stub({ unit: 'kg', activities: {} })
    expect(await logActivity.handler({ sport: 'yoga', minutes: 60, dry_run: true }, { env: dry.env, fetchImpl: dry.fetchImpl })).toMatchObject({ saved: false, dry_run: true, would_save: { activity: { sport: 'yoga' } } })
    expect(dry.s.puts).toHaveLength(0)
    const { s, env, fetchImpl } = stub({ unit: 'kg', activities: {} }, { conflicts: 1 })
    const r = await logActivity.handler({ sport: 'yoga', minutes: 60 }, { env, fetchImpl })
    expect(r.saved).toBe(true)
    expect(s.puts).toHaveLength(2)
    expect(Object.keys(s.puts[0].state.activities)).toEqual(Object.keys(s.puts[1].state.activities))
  })

  test('another device logging the same session between the read and the save: the retry refuses it', async () => {
    const other = { d: '2026-12-08', sport: 'yoga', min: 60, src: 'hc', _ts: 50 }
    const { s, env, fetchImpl } = stub({ unit: 'kg', activities: {} }, { conflicts: st => st.puts.length === 1 && Object.assign(st.doc, { activities: { h1: other } }) })
    const r = await logActivity.handler({ sport: 'yoga', minutes: 60 }, { env, fetchImpl })
    expect(r).toMatchObject({ saved: false, problems: [{ activity_id: 'h1' }] })
    expect(s.doc.activities).toEqual({ h1: other })
  })

  test('expected_revision: a profile that moved since the preview is a conflict, nothing saved', async () => {
    const { s, env, fetchImpl } = stub({ unit: 'kg', activities: {} })
    const r = await logActivity.handler({ sport: 'yoga', minutes: 60, expected_revision: 3 }, { env, fetchImpl })
    expect(r).toMatchObject({ saved: false, conflict: true, revision: 4 })
    expect(r.message).toContain('list_activities')
    expect(s.puts).toHaveLength(0)
  })
})

describe('update_activity', () => {
  test('expected_revision says where it comes from, and list_activities names both tools that take its revision', () => {
    expect(updateActivity.schema.expected_revision.description).toMatch(/list_activities/)
    expect(listActivities.description).toMatch(/log_activity and update_activity take as expected_revision/)
  })

  beforeEach(() => _resetWriteWindow())

  test('changes only the entry it names, stamped, and keeps where it came from', async () => {
    const { s, env, fetchImpl } = stub({ unit: 'kg', activities: acts() })
    const r = await updateActivity.handler({ activity_id: 'a2', minutes: 75, title: '' }, { env, fetchImpl })
    expect(r).toMatchObject({ saved: true, activity: { id: 'a2', minutes: 75, source: 'hc' }, was: { minutes: 90, title: 'Bouldering' } })
    expect(r.activity.title).toBeUndefined()
    expect(s.doc.activities.a2).toEqual({ d: '2026-12-05', sport: 'climb', min: 75, note: 'fingers tired', src: 'hc', _ts: NOW })
    for (const id of ['a1', 'a3', 'gone']) expect(s.doc.activities[id]).toEqual(acts()[id])
  })

  test('the stamp goes past the entry\'s own, whatever this clock says', async () => {
    const later = { ...acts(), a1: { ...acts().a1, _ts: NOW + 60000 } }
    const { s, env, fetchImpl } = stub({ unit: 'kg', activities: later })
    await updateActivity.handler({ activity_id: 'a1', distance: 0, start: '' }, { env, fetchImpl })
    expect(s.doc.activities.a1).toEqual({ d: '2026-12-08', sport: 'run', min: 45, src: 'manual', _ts: NOW + 60001 })
  })

  test('a new date keeps the start\'s clock time', async () => {
    const { s, env, fetchImpl } = stub({ unit: 'kg', activities: acts() })
    await updateActivity.handler({ activity_id: 'a1', date: '2026-12-07' }, { env, fetchImpl })
    expect(s.doc.activities.a1).toMatchObject({ d: '2026-12-07', at: at('2026-12-07', 6) })
  })

  test('an unknown or removed id, nothing to change, or no change at all is refused', async () => {
    const { s, env, fetchImpl } = stub({ unit: 'kg', activities: acts() })
    expect((await updateActivity.handler({ activity_id: 'nope', minutes: 10 }, { env, fetchImpl })).problems[0].field).toBe('activity_id')
    expect((await updateActivity.handler({ activity_id: 'gone', minutes: 10 }, { env, fetchImpl })).problems[0].field).toBe('activity_id')
    const nothing = await updateActivity.handler({ activity_id: 'a1' }, { env: {} })
    expect(nothing).toMatchObject({ saved: false, problems: [{ field: 'activity', problem: expect.stringMatching(/nothing to change/) }], next: expect.stringMatching(/Nothing was saved/) })
    expect((await updateActivity.handler({ activity_id: 'a1', minutes: 45 }, { env, fetchImpl })).problems[0].problem).toMatch(/already/)
    expect(s.puts).toHaveLength(0)
  })

  test('a correction that makes it the same session as another is refused with that one\'s id; a note alone is not', async () => {
    const both = { ...acts(), b1: { d: '2026-12-08', sport: 'run', min: 30, at: at('2026-12-08', 6), src: 'manual', _ts: 10 } }
    const { s, env, fetchImpl } = stub({ unit: 'kg', activities: both })
    const r = await updateActivity.handler({ activity_id: 'b1', minutes: 45 }, { env, fetchImpl })
    expect(r).toMatchObject({ saved: false, problems: [{ field: 'activity', activity_id: 'a1' }] })
    expect(s.puts).toHaveLength(0)
    expect((await updateActivity.handler({ activity_id: 'a1', note: 'windy' }, { env, fetchImpl })).saved).toBe(true)
  })

  test('two sessions the Log activity sheet stored as twins (no start): a note on one of them saves', async () => {
    const yoga = { d: '2026-12-06', sport: 'yoga', min: 30, src: 'manual', _ts: 10 }
    const { s, env, fetchImpl } = stub({ unit: 'kg', activities: { y1: { ...yoga }, y2: { ...yoga } } })
    expect(await updateActivity.handler({ activity_id: 'y1', note: 'morning class' }, { env, fetchImpl })).toMatchObject({ saved: true })
    expect(s.doc.activities.y1).toMatchObject({ note: 'morning class', _ts: NOW })
    expect(s.doc.activities.y2).toEqual(yoga)
    expect((await updateActivity.handler({ activity_id: 'y2', title: 'Evening' }, { env, fetchImpl })).saved).toBe(true)
    // A start given now tells them apart; one that keeps them the same session (none) is no change.
    expect((await updateActivity.handler({ activity_id: 'y2', start: '' }, { env, fetchImpl })).problems?.[0].problem).toMatch(/already/)
  })

  test('a distance correction that rounds to nothing, or to 1000 km, is refused with the reason', async () => {
    const { s, env, fetchImpl } = stub({ unit: 'kg', activities: acts() })
    expect((await updateActivity.handler({ activity_id: 'a1', distance: 999.996 }, { env, fetchImpl })).problems?.[0].field).toBe('distance')
    expect((await updateActivity.handler({ activity_id: 'a1', distance: 0.001 }, { env, fetchImpl })).problems?.[0].field).toBe('distance')
    expect(s.puts).toHaveLength(0)
  })

  test('a stored start in the future (a health store\'s clock ahead) still takes a note; a start or date passed is checked', async () => {
    const ahead = { ...acts(), h1: { d: '2026-12-08', sport: 'run', min: 20, at: NOW + 3600000, src: 'hc', _ts: 10 } }
    const { s, env, fetchImpl } = stub({ unit: 'kg', activities: ahead })
    expect((await updateActivity.handler({ activity_id: 'h1', note: 'watch clock ahead' }, { env, fetchImpl })).saved).toBe(true)
    expect(s.doc.activities.h1).toMatchObject({ note: 'watch clock ahead', at: NOW + 3600000 })
    expect((await updateActivity.handler({ activity_id: 'h1', date: '2026-12-08' }, { env, fetchImpl })).problems?.[0].field).toBe('start')
    expect((await updateActivity.handler({ activity_id: 'a1', start: '09:00' }, { env, fetchImpl })).problems?.[0].field).toBe('start')
  })

  test('dry run, and a conflict to read again from list_activities', async () => {
    const { s, env, fetchImpl } = stub({ unit: 'kg', activities: acts() })
    expect(await updateActivity.handler({ activity_id: 'a1', minutes: 50, dry_run: true }, { env, fetchImpl })).toMatchObject({ saved: false, dry_run: true, would_save: { activity: { minutes: 50 } } })
    const c = await updateActivity.handler({ activity_id: 'a1', minutes: 50, expected_revision: 3 }, { env, fetchImpl })
    expect(c).toMatchObject({ saved: false, conflict: true })
    expect(c.message).toContain('list_activities')
    expect(s.puts).toHaveLength(0)
  })
})
