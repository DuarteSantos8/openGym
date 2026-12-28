import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest'
import { z } from 'zod'
import { setCoachWeekTool } from '../src/plan-tools.js'
import { _resetWriteWindow } from '../src/write-tools.js'
import { stub } from './helpers/api-stub.js'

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
