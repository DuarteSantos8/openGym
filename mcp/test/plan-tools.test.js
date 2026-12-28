import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest'
import { z } from 'zod'
import { setCoachWeekTool, setDayPlanTool } from '../src/plan-tools.js'
import { _resetWriteWindow } from '../src/write-tools.js'
import { stub } from './helpers/api-stub.js'
import { setDayPick } from '../../frontend/src/lib/day-pick.ts'
import { dayPickFor } from '../../frontend/src/lib/history.ts'

// Tuesday 8 December 2026, 07:30 local.
const NOW = new Date('2026-12-08T07:30:00').getTime()
const ex = [{ id: '0025', sets: 3, reps: 8 }]
const doc = (over = {}) => ({
  unit: 'kg', weekStart: 1,
  routines: [{ id: 'r1', name: 'Push', ex }, { id: 'r2', name: 'Pull', ex }, { id: 'r3', name: 'Legs', ex }],
  week: { 2: ['r1'], 4: ['r2'] }, dayPlan: {}, workouts: [], queue: null,
  ...over,
})

beforeEach(() => { _resetWriteWindow(); vi.useFakeTimers({ now: NOW, toFake: ['Date'] }) })
afterEach(() => vi.useRealTimers())

describe('set_coach_week', () => {
  test('a week of sessions in order, from today, saved over the revision read', async () => {
    const { s, env, fetchImpl } = stub(doc())
    const r = await setCoachWeekTool.handler({ sessions: ['r1', 'r2', 'r3'], label: 'W1' }, { env, fetchImpl })
    expect(r).toMatchObject({ saved: true, revision: 5, coach_week: { label: 'W1', starts_on: '2026-12-08', waiting: false } })
    expect(r.coach_week.sessions.map(x => [x.routine_id, x.state])).toEqual([['r1', 'next'], ['r2', 'later'], ['r3', 'later']])
    expect(r.days[0]).toMatchObject({ date: '2026-12-08', routine_ids: ['r1'], planned_by: 'coach' })
    expect(s.puts[0].baseRev).toBe(4)
    expect(s.doc.queue).toEqual({ ids: ['r1', 'r2', 'r3'], since: NOW, startsOn: '2026-12-08', label: 'W1' })
  })

  test('a week that starts later waits, and counts from the start of its first day', async () => {
    const { s, env, fetchImpl } = stub(doc())
    const r = await setCoachWeekTool.handler({ sessions: ['r2', 'r1'], starts_on: '2026-12-14' }, { env, fetchImpl })
    expect(r.coach_week).toMatchObject({ starts_on: '2026-12-14', waiting: true })
    expect(s.doc.queue).toMatchObject({ ids: ['r2', 'r1'], startsOn: '2026-12-14', since: new Date('2026-12-14T00:00:00').getTime(), label: '' })
  })

  test('a dry run saves nothing and shows the week', async () => {
    const { s, env, fetchImpl } = stub(doc())
    const r = await setCoachWeekTool.handler({ sessions: ['r1'], dry_run: true }, { env, fetchImpl })
    expect(r).toMatchObject({ saved: false, dry_run: true, revision: 4, would_save: { coach_week: { sessions: [{ routine_id: 'r1', state: 'next' }] } } })
    expect(s.puts).toHaveLength(0)
  })

  test('unknown or repeated routines, a past start or one too far ahead are refused, nothing saved', async () => {
    const { s, env, fetchImpl } = stub(doc())
    expect((await setCoachWeekTool.handler({ sessions: ['r1', 'nope'] }, { env, fetchImpl })).problems[0]).toMatchObject({ field: 'sessions', problem: expect.stringContaining('nope') })
    expect((await setCoachWeekTool.handler({ sessions: ['r1', 'r1'] }, { env, fetchImpl })).problems[0].field).toBe('sessions')
    expect((await setCoachWeekTool.handler({ sessions: [] }, { env, fetchImpl })).problems[0].field).toBe('sessions')
    expect((await setCoachWeekTool.handler({ sessions: ['r1'], starts_on: '2026-12-07' }, { env, fetchImpl })).problems[0].field).toBe('starts_on')
    expect((await setCoachWeekTool.handler({ sessions: ['r1'], starts_on: '2027-01-06' }, { env, fetchImpl })).problems[0].field).toBe('starts_on')
    expect(z.object(setCoachWeekTool.schema).safeParse({ sessions: ['r1'], starts_on: '2026-02-30' }).success).toBe(false)
    expect(s.puts).toHaveLength(0)
  })

  test('a running week with sessions left, or the user\'s own rotation, is replaced only on replace: true', async () => {
    const running = { ids: ['r1', 'r2'], since: NOW - 86400000, startsOn: '2026-12-07', label: 'W0' }
    const { s, env, fetchImpl } = stub(doc({ queue: running }))
    const no = await setCoachWeekTool.handler({ sessions: ['r3'] }, { env, fetchImpl })
    expect(no.problems[0]).toMatchObject({ field: 'replace', problem: expect.stringContaining('W0') })
    expect(s.puts).toHaveLength(0)
    const yes = await setCoachWeekTool.handler({ sessions: ['r3'], replace: true }, { env, fetchImpl })
    expect(yes).toMatchObject({ saved: true, replaced: { label: 'W0', rotation: false, sessions_left: 2 } })
    const own = stub(doc({ rotation: { id: 'rot1', sequence: ['r1', 'r2'] }, queue: { ...running, rotationId: 'rot1' } }))
    expect((await setCoachWeekTool.handler({ sessions: ['r3'] }, { env: own.env, fetchImpl: own.fetchImpl })).problems[0].problem).toMatch(/rotation/)
  })

  test('end: true ends the running week', async () => {
    const { s, env, fetchImpl } = stub(doc({ queue: { ids: ['r1'], since: NOW - 1000, startsOn: '2026-12-08', label: 'W0' } }))
    const r = await setCoachWeekTool.handler({ end: true }, { env, fetchImpl })
    expect(r).toMatchObject({ saved: true, ended: { label: 'W0' }, coach_week: null })
    expect(s.doc.queue).toBe(null)
    expect((await setCoachWeekTool.handler({ end: true }, { env, fetchImpl })).problems[0].field).toBe('end')
  })

  test('expected_revision: a profile that moved is a conflict to read again, never a retry', async () => {
    const { s, env, fetchImpl } = stub(doc())
    const r = await setCoachWeekTool.handler({ sessions: ['r1'], expected_revision: 3 }, { env, fetchImpl })
    expect(r).toMatchObject({ saved: false, conflict: true, revision: 4 })
    expect(r.message).toContain('get_week_plan')
    expect(s.puts).toHaveLength(0)
  })

  test('without expected_revision a 409 is built again on the current document', async () => {
    const { s, env, fetchImpl } = stub(doc(), { conflicts: 1 })
    const r = await setCoachWeekTool.handler({ sessions: ['r1'] }, { env, fetchImpl })
    expect(r).toMatchObject({ saved: true, revision: 6 })
    expect(s.puts.map(p => p.baseRev)).toEqual([4, 5])
  })
})

describe('set_day_plan', () => {
  test('routines on a date: the first in dayPlan, the whole pick in dayPlanIds', async () => {
    const { s, env, fetchImpl } = stub(doc())
    const r = await setDayPlanTool.handler({ date: '2026-12-10', plan: ['r2', 'r3'] }, { env, fetchImpl })
    expect(r).toMatchObject({ saved: true, day: { date: '2026-12-10', routine_ids: ['r2', 'r3'], rest: false, changed_for_this_day: true, weekly_plan: ['Pull'] } })
    expect(s.doc.dayPlan['2026-12-10']).toBe('r2')
    expect(s.doc.dayPlanIds['2026-12-10']).toEqual(['r2', 'r3'])
  })

  test('the weekly plan again clears the date; rest is rest', async () => {
    const { s, env, fetchImpl } = stub(doc({ dayPlan: { '2026-12-15': 'rest' } }))
    await setDayPlanTool.handler({ date: '2026-12-15', plan: ['r1'] }, { env, fetchImpl })
    expect('2026-12-15' in s.doc.dayPlan).toBe(false)
    await setDayPlanTool.handler({ date: '2026-12-15', plan: 'rest' }, { env, fetchImpl })
    expect(s.doc.dayPlan['2026-12-15']).toBe('rest')
  })

  test('an emptied dayPlanIds goes as {}, so the server cannot keep a stale list', async () => {
    // Thursday's weekly plan is r2: r3 alone is a pick of one, so the list goes and dayPlan stays.
    const { s, env, fetchImpl } = stub(doc({ dayPlan: { '2026-12-10': 'r3' }, dayPlanIds: { '2026-12-10': ['r3', 'r1'] } }))
    await setDayPlanTool.handler({ date: '2026-12-10', plan: ['r3'] }, { env, fetchImpl })
    expect(s.puts[0].state.dayPlan['2026-12-10']).toBe('r3')
    expect(s.puts[0].state.dayPlanIds).toEqual({})
    await setDayPlanTool.handler({ date: '2026-12-10', plan: 'clear' }, { env, fetchImpl })
    expect('2026-12-10' in s.doc.dayPlan).toBe(false)
  })

  test('the same day the app\'s lib stores for the same input', async () => {
    for (const plan of [['r3'], ['r1', 'r3'], ['r2'], 'rest', 'clear']) {
      const start = doc({ dayPlan: { '2026-12-10': 'r1' }, dayPlanIds: { '2026-12-10': ['r1', 'r2'] } })
      const { s, env, fetchImpl } = stub(start)
      await setDayPlanTool.handler({ date: '2026-12-10', plan }, { env, fetchImpl })
      const app = structuredClone(start)
      setDayPick(app, '2026-12-10', plan === 'rest' ? 'rest' : plan === 'clear' ? null : dayPickFor(app, '2026-12-10', plan, '2026-12-08'))
      expect(s.doc.dayPlan, JSON.stringify(plan)).toEqual(app.dayPlan)
      expect(s.doc.dayPlanIds, JSON.stringify(plan)).toEqual(app.dayPlanIds ?? {})
    }
  })

  test('a coach-week session picked for a date pins it there', async () => {
    const { env, fetchImpl } = stub(doc({ queue: { ids: ['r2', 'r3'], since: NOW - 1000, startsOn: '2026-12-08', label: 'W1' } }))
    const r = await setDayPlanTool.handler({ date: '2026-12-11', plan: ['r3'] }, { env, fetchImpl })
    expect(r.day.routine_ids).toEqual(['r3'])
  })

  test('a routine edited for that date only is named, and its edit is left alone', async () => {
    const dayEdits = { '2026-12-10': { r3: { ex: [{ id: '0025', sets: 5, reps: 5 }], at: NOW - 1000 } } }
    const { s, env, fetchImpl } = stub(doc({ dayEdits }))
    const r = await setDayPlanTool.handler({ date: '2026-12-10', plan: ['r2', 'r3'] }, { env, fetchImpl })
    expect(r.day.edited_for_day).toEqual(['r3'])
    expect(s.doc.dayEdits).toEqual(dayEdits)
  })

  test('a past date, one over a year ahead and an unknown routine are refused, nothing saved', async () => {
    const { s, env, fetchImpl } = stub(doc())
    expect((await setDayPlanTool.handler({ date: '2026-12-07', plan: 'rest' }, { env, fetchImpl })).problems[0].field).toBe('date')
    expect((await setDayPlanTool.handler({ date: '2027-12-10', plan: 'rest' }, { env, fetchImpl })).problems[0].field).toBe('date')
    expect((await setDayPlanTool.handler({ date: '2026-12-10', plan: ['nope'] }, { env, fetchImpl })).problems[0]).toMatchObject({ field: 'plan', problem: expect.stringContaining('nope') })
    expect(z.object(setDayPlanTool.schema).safeParse({ date: '2026-12-10', plan: 'skip' }).success).toBe(false)
    expect(z.object(setDayPlanTool.schema).safeParse({ date: '2026-12-10', plan: [] }).success).toBe(false)
    expect(s.puts).toHaveLength(0)
  })

  test('dry run and conflict', async () => {
    const { s, env, fetchImpl } = stub(doc())
    expect(await setDayPlanTool.handler({ date: '2026-12-10', plan: 'rest', dry_run: true }, { env, fetchImpl })).toMatchObject({ saved: false, dry_run: true, would_save: { day: { rest: true } } })
    expect(await setDayPlanTool.handler({ date: '2026-12-10', plan: 'rest', expected_revision: 2 }, { env, fetchImpl })).toMatchObject({ saved: false, conflict: true })
    expect(s.puts).toHaveLength(0)
  })

  test('20 saves an hour, then nothing more is saved', async () => {
    const { s, env, fetchImpl } = stub(doc())
    for (let i = 0; i < 20; i++) await setDayPlanTool.handler({ date: '2026-12-10', plan: i % 2 ? 'rest' : ['r3'] }, { env, fetchImpl })
    await expect(setDayPlanTool.handler({ date: '2026-12-11', plan: 'rest' }, { env, fetchImpl })).rejects.toMatchObject({ code: 'ERATE' })
    expect(s.puts).toHaveLength(20)
  })
})
