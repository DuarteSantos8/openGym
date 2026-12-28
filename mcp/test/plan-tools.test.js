import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest'
import { z } from 'zod'
import { setCoachWeekTool, setDayPlanTool, setWeekPlanTool } from '../src/plan-tools.js'
import { _resetWriteWindow } from '../src/write-tools.js'
import { stub } from './helpers/api-stub.js'
import { withProfile } from '../src/state.js'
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
    expect(s.doc.queue).toEqual({ ids: ['r1', 'r2', 'r3'], since: NOW, startsOn: '2026-12-08', label: 'W1', strict: true })
  })

  test('a week from today does not count a same-name workout logged earlier today (strict, as startNewPass)', async () => {
    const morning = { id: 'w1', d: '2026-12-08', start: NOW - 3 * 3600000, end: NOW - 2 * 3600000, name: 'Push', routineId: 'r1', entries: [] }
    const { s, env, fetchImpl } = stub(doc({ workouts: [morning] }))
    const r = await setCoachWeekTool.handler({ sessions: ['r1', 'r2'] }, { env, fetchImpl })
    expect(r.coach_week.sessions[0]).toMatchObject({ routine_id: 'r1', state: 'next' })
    expect(s.doc.queue.strict).toBe(true)
  })

  test('the label is trimmed', async () => {
    const { s, env, fetchImpl } = stub(doc())
    await setCoachWeekTool.handler({ sessions: ['r1'], label: '  Base W1  ' }, { env, fetchImpl })
    expect(s.doc.queue.label).toBe('Base W1')
  })

  test('a week that starts later waits, and counts from the start of its first day', async () => {
    const { s, env, fetchImpl } = stub(doc())
    const r = await setCoachWeekTool.handler({ sessions: ['r2', 'r1'], starts_on: '2026-12-14' }, { env, fetchImpl })
    expect(r.coach_week).toMatchObject({ starts_on: '2026-12-14', waiting: true })
    expect(s.doc.queue).toMatchObject({ ids: ['r2', 'r1'], startsOn: '2026-12-14', since: new Date('2026-12-14T00:00:00').getTime(), label: '' })
    // A later start keeps the name clause: the server's midnight is not the user's.
    expect('strict' in s.doc.queue).toBe(false)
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

  test('a finished planner week is replaced without replace; one not started yet needs it', async () => {
    const done = { id: 'w1', d: '2026-12-07', start: NOW - 86400000 + 1000, end: NOW - 86400000 + 3600000, name: 'Push', routineId: 'r1', entries: [] }
    const finished = stub(doc({ workouts: [done], queue: { ids: ['r1'], since: NOW - 86400000, startsOn: '2026-12-07', label: 'W0' } }))
    expect(await setCoachWeekTool.handler({ sessions: ['r2'] }, { env: finished.env, fetchImpl: finished.fetchImpl })).toMatchObject({ saved: true, replaced: { label: 'W0', sessions_left: 0 } })
    const waiting = stub(doc({ queue: { ids: ['r1'], since: new Date('2026-12-14T00:00:00').getTime(), startsOn: '2026-12-14', label: 'Next' } }))
    expect((await setCoachWeekTool.handler({ sessions: ['r2'] }, { env: waiting.env, fetchImpl: waiting.fetchImpl })).problems[0].field).toBe('replace')
    expect(waiting.s.puts).toHaveLength(0)
  })

  test('a replace sweeps the old week\'s pins dated ahead, and an emptied map goes as {}', async () => {
    const running = { ids: ['r1', 'r2'], since: NOW - 86400000, startsOn: '2026-12-07', label: 'W0' }
    const { s, env, fetchImpl } = stub(doc({ queue: running, dayPlan: { '2026-12-05': 'r2', '2026-12-10': 'r2', '2026-12-11': 'r2' }, dayPlanIds: { '2026-12-11': ['r2', 'r3'] } }))
    const r = await setCoachWeekTool.handler({ sessions: ['r3'], replace: true }, { env, fetchImpl })
    expect(r.saved).toBe(true)
    // The past date is history and stays; 12-10 is gone; 12-11 keeps the routine that was not the week's.
    expect(s.puts[0].state.dayPlan).toEqual({ '2026-12-05': 'r2', '2026-12-11': 'r3' })
    expect(s.puts[0].state.dayPlanIds).toEqual({})
    expect(s.doc.queue.ids).toEqual(['r3'])
  })

  test('end: true ends the running week, and sweeps its pins dated ahead', async () => {
    const { s, env, fetchImpl } = stub(doc({ queue: { ids: ['r1'], since: NOW - 1000, startsOn: '2026-12-08', label: 'W0' }, dayPlan: { '2026-12-10': 'r1' } }))
    const r = await setCoachWeekTool.handler({ end: true }, { env, fetchImpl })
    expect(r).toMatchObject({ saved: true, ended: { label: 'W0' }, coach_week: null })
    expect(s.doc.queue).toBe(null)
    expect(s.puts[0].state.dayPlan).toEqual({})
    // Thursday reads the weekly plan again, not the old pin as an override.
    expect(r.days.find(d => d.date === '2026-12-10')).toMatchObject({ routine_ids: ['r2'], planned_by: 'weekday' })
    expect((await setCoachWeekTool.handler({ end: true }, { env, fetchImpl })).problems[0].field).toBe('end')
  })

  test('end takes nothing else: sessions, starts_on and label are refused with the reason', async () => {
    const { s, env, fetchImpl } = stub(doc({ queue: { ids: ['r1'], since: NOW - 1000, startsOn: '2026-12-08', label: 'W0' } }))
    for (const extra of [{ sessions: ['r2'] }, { starts_on: '2026-12-09' }, { label: 'W1' }]) {
      const r = await setCoachWeekTool.handler({ end: true, ...extra }, { env, fetchImpl })
      expect(r.problems[0], JSON.stringify(extra)).toMatchObject({ field: 'end', problem: expect.stringContaining(Object.keys(extra)[0]) })
    }
    expect(s.puts).toHaveLength(0)
  })

  test('ending the user\'s own rotation needs replace: true; then it ends and sweeps the loop\'s pins', async () => {
    const rot = { rotation: { id: 'rot1', sequence: ['r1', 'r2', 'r3'] }, queue: { ids: ['r1', 'r2'], since: NOW - 1000, startsOn: '2026-12-08', label: 'Loop', rotationId: 'rot1' }, dayPlan: { '2026-12-12': 'r3' } }
    const { s, env, fetchImpl } = stub(doc(rot))
    const no = await setCoachWeekTool.handler({ end: true }, { env, fetchImpl })
    expect(no.problems[0]).toMatchObject({ field: 'replace', problem: expect.stringMatching(/rotation/) })
    expect(s.puts).toHaveLength(0)
    const yes = await setCoachWeekTool.handler({ end: true, replace: true }, { env, fetchImpl })
    expect(yes).toMatchObject({ saved: true, ended: { label: 'Loop', rotation: true } })
    expect(s.doc.queue).toBe(null)
    expect(s.doc.dayPlan).toEqual({})
  })

  test('end and replace list every date the sweep clears, a user\'s own date past the 7 days shown too, in the dry run and the save', async () => {
    // Legs on 12-28 was the user's own override before the coach week held it.
    const week = { ids: ['r1', 'r2', 'r3'], since: NOW - 1000, startsOn: '2026-12-08', label: 'W0' }
    const plan = { dayPlan: { '2026-12-05': 'r3', '2026-12-11': 'r2', '2026-12-28': 'r3' }, dayPlanIds: { '2026-12-11': ['r2', 'r1x'] } }
    const routines = [...doc().routines, { id: 'r1x', name: 'Core', ex }]
    const cleared = [
      { date: '2026-12-11', routine_ids: ['r2'], routine_names: ['Pull'] },
      { date: '2026-12-28', routine_ids: ['r3'], routine_names: ['Legs'] },
    ]
    const end = stub(doc({ routines, queue: week, ...plan }))
    const dry = await setCoachWeekTool.handler({ end: true, dry_run: true }, { env: end.env, fetchImpl: end.fetchImpl })
    expect(dry.would_save.ended.cleared).toEqual(cleared)
    expect(dry.would_save.days.some(d => d.date === '2026-12-28')).toBe(false)
    const saved = await setCoachWeekTool.handler({ end: true }, { env: end.env, fetchImpl: end.fetchImpl })
    expect(saved).toMatchObject({ saved: true, ended: { label: 'W0', cleared } })
    expect(end.s.doc.dayPlan).toEqual({ '2026-12-05': 'r3', '2026-12-11': 'r1x' })
    const rep = stub(doc({ routines, queue: week, ...plan }))
    const dryRep = await setCoachWeekTool.handler({ sessions: ['r1'], replace: true, dry_run: true }, { env: rep.env, fetchImpl: rep.fetchImpl })
    expect(dryRep.would_save.replaced.cleared).toEqual(cleared)
    expect(await setCoachWeekTool.handler({ sessions: ['r1'], replace: true }, { env: rep.env, fetchImpl: rep.fetchImpl })).toMatchObject({ saved: true, replaced: { cleared } })
    // Nothing swept is an empty list, not a missing key.
    const bare = stub(doc({ queue: week }))
    expect((await setCoachWeekTool.handler({ end: true }, { env: bare.env, fetchImpl: bare.fetchImpl })).ended.cleared).toEqual([])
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

  test('another device writes a coach week in between: the retry meets the replace guard', async () => {
    const theirs = { ids: ['r2', 'r3'], since: NOW - 1000, startsOn: '2026-12-08', label: 'Theirs' }
    const { s, env, fetchImpl } = stub(doc(), { conflicts: st => { if (st.puts.length > 1) return false; st.doc = { ...st.doc, queue: theirs }; return true } })
    const r = await setCoachWeekTool.handler({ sessions: ['r1'] }, { env, fetchImpl })
    expect(r).toMatchObject({ saved: false, problems: [{ field: 'replace', problem: expect.stringContaining('Theirs') }] })
    expect(s.puts).toHaveLength(1)
    expect(s.doc.queue).toEqual(theirs)
  })

  test('a profile that keeps changing gives up after three attempts (ECONFLICT)', async () => {
    const { s, env, fetchImpl } = stub(doc(), { conflicts: 3 })
    await expect(setCoachWeekTool.handler({ sessions: ['r1'] }, { env, fetchImpl })).rejects.toMatchObject({ code: 'ECONFLICT' })
    expect(s.puts).toHaveLength(3)
  })
})

describe('a token that reads Plans but not Workouts', () => {
  const plansOnly = over => { const d = doc(over); delete d.workouts; return d }
  const running = { ids: ['r2', 'r3'], since: NOW - 2 * 86400000, startsOn: '2026-12-06', label: 'W1' }

  test('set_day_plan stores the routines given, since it cannot know what is done', async () => {
    const { s, env, fetchImpl } = stub(plansOnly({ queue: running }))
    const r = await setDayPlanTool.handler({ date: '2026-12-08', plan: ['r2'] }, { env, fetchImpl })
    expect(r).toMatchObject({ saved: true, history: 'not_readable', history_note: expect.stringMatching(/Workouts/) })
    expect(s.doc.dayPlan['2026-12-08']).toBe('r2')
    expect('workouts' in s.puts[0].state).toBe(false)
  })

  test('set_day_plan goes by the token\'s scopes too, as the answer does: an empty history it cannot read is not none done', async () => {
    const { s, env, fetchImpl } = stub(doc({ queue: running, workouts: [] }))
    const r = await withProfile({ state: null, user: { id: 'u1', name: 'Test' }, scopes: { plans: 'apply' } }, () => setDayPlanTool.handler({ date: '2026-12-08', plan: ['r2', 'r1'] }, { env, fetchImpl }))
    expect(r).toMatchObject({ saved: true, history: 'not_readable' })
    // Read as none done, ['r2', 'r1'] is today's plan (the session and Tuesday's routine) and the
    // sheet's rule would store nothing; stored as given, it holds whatever the history says.
    expect(s.doc.dayPlan['2026-12-08']).toBe('r2')
    expect(s.doc.dayPlanIds['2026-12-08']).toEqual(['r2', 'r1'])
  })

  test('set_day_plan without a coach week still clears a pick equal to the weekly plan', async () => {
    const { s, env, fetchImpl } = stub(plansOnly({ dayPlan: { '2026-12-15': 'rest' } }))
    const r = await setDayPlanTool.handler({ date: '2026-12-15', plan: ['r1'] }, { env, fetchImpl })
    expect(r.history).toBe('not_readable')
    expect('2026-12-15' in s.doc.dayPlan).toBe(false)
  })

  test('set_coach_week replacing a week gives no sessions_left it cannot count', async () => {
    const { env, fetchImpl } = stub(plansOnly({ queue: running }))
    const r = await setCoachWeekTool.handler({ sessions: ['r1'], replace: true }, { env, fetchImpl })
    expect(r).toMatchObject({ saved: true, replaced: { label: 'W1', rotation: false } })
    expect('sessions_left' in r.replaced).toBe(false)
  })

  test('set_coach_week and set_week_plan say the history was not readable', async () => {
    const coach = stub(plansOnly())
    expect(await setCoachWeekTool.handler({ sessions: ['r1'] }, { env: coach.env, fetchImpl: coach.fetchImpl })).toMatchObject({ saved: true, history: 'not_readable' })
    const week = stub(plansOnly())
    expect(await setWeekPlanTool.handler({ days: { monday: ['r1'] }, dry_run: true }, { env: week.env, fetchImpl: week.fetchImpl })).toMatchObject({ would_save: { history: 'not_readable' } })
  })

  test('the replace refusal states no count of sessions left it cannot know', async () => {
    const { s, env, fetchImpl } = stub(plansOnly({ queue: running }))
    const r = await setCoachWeekTool.handler({ sessions: ['r1'] }, { env, fetchImpl })
    expect(r.problems[0].field).toBe('replace')
    expect(r.problems[0].problem).not.toMatch(/\d+ session/)
    expect(r.problems[0].problem).toMatch(/may have sessions still to do.*cannot see workouts/)
    expect(s.puts).toHaveLength(0)
  })

  test('with workouts readable none of them says so', async () => {
    const { env, fetchImpl } = stub(doc())
    expect((await setDayPlanTool.handler({ date: '2026-12-10', plan: 'rest' }, { env, fetchImpl })).history).toBeUndefined()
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

  test('a repeated routine is refused as set_coach_week and set_week_plan refuse it, and a date takes as many routines as the day sheet', async () => {
    const { s, env, fetchImpl } = stub(doc())
    const day = await setDayPlanTool.handler({ date: '2026-12-10', plan: ['r1', 'r2', 'r1'] }, { env, fetchImpl })
    const week = await setWeekPlanTool.handler({ days: { monday: ['r3', 'r3'] } }, { env, fetchImpl })
    const coach = await setCoachWeekTool.handler({ sessions: ['r2', 'r2'] }, { env, fetchImpl })
    expect(day.problems[0]).toEqual({ field: 'plan', problem: coach.problems[0].problem })
    expect(week.problems[0]).toEqual({ field: 'days.monday', problem: coach.problems[0].problem })
    expect(s.puts).toHaveLength(0)
    // The day sheet and the weekday sheet put no limit on a combined day; neither do the tools.
    const many = Array.from({ length: 12 }, (_, i) => 'x' + i)
    expect(z.object(setDayPlanTool.schema).safeParse({ date: '2026-12-10', plan: many }).success).toBe(true)
    expect(z.object(setWeekPlanTool.schema).safeParse({ days: { monday: many } }).success).toBe(true)
  })

  test('set_day_plan: dry run and conflict', async () => {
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

describe('set_week_plan', () => {
  test('only the weekdays given change, as Plan\'s weekday sheet stores them', async () => {
    const { s, env, fetchImpl } = stub(doc())
    const r = await setWeekPlanTool.handler({ days: { monday: ['r1', 'r3'], tuesday: 'rest', friday: ['r2'] } }, { env, fetchImpl })
    expect(r.saved).toBe(true)
    expect(s.doc.week).toEqual({ 1: ['r1', 'r3'], 4: ['r2'], 5: ['r2'] })
    expect(r.weekdays.find(w => w.weekday === 1).routine_names).toEqual(['Push', 'Legs'])
    expect(r.programme_running).toBeUndefined()
  })

  test('refused under a coach week or a rotation, with where to go instead', async () => {
    const coach = stub(doc({ queue: { ids: ['r1'], since: NOW - 1000, startsOn: '2026-12-08', label: 'W1' } }))
    const r = await setWeekPlanTool.handler({ days: { monday: ['r1'] } }, { env: coach.env, fetchImpl: coach.fetchImpl })
    expect(r.problems[0]).toMatchObject({ field: 'days', problem: expect.stringContaining('set_coach_week') })
    const rot = stub(doc({ scheduleMode: 'rotation' }))
    expect((await setWeekPlanTool.handler({ days: { monday: ['r1'] } }, { env: rot.env, fetchImpl: rot.fetchImpl })).problems[0].field).toBe('days')
    expect(coach.s.puts.length + rot.s.puts.length).toBe(0)
  })

  test('under a finished coach week the refusal says end: true puts the weekly plan back', async () => {
    const done = { id: 'w1', d: '2026-12-07', start: NOW - 86400000 + 1000, end: NOW - 86400000 + 3600000, name: 'Push', routineId: 'r1', entries: [] }
    const { s, env, fetchImpl } = stub(doc({ workouts: [done], queue: { ids: ['r1'], since: NOW - 86400000, startsOn: '2026-12-07', label: 'W0' } }))
    const r = await setWeekPlanTool.handler({ days: { monday: ['r2'] } }, { env, fetchImpl })
    expect(r.problems[0]).toMatchObject({ field: 'days', problem: expect.stringMatching(/finished.*set_coach_week with end: true/) })
    expect(s.puts).toHaveLength(0)
  })

  test('under a finished coach week with Rotation chosen, the refusal says Use Fixed Week is needed too', async () => {
    const done = { id: 'w1', d: '2026-12-07', start: NOW - 86400000 + 1000, end: NOW - 86400000 + 3600000, name: 'Push', routineId: 'r1', entries: [] }
    const { s, env, fetchImpl } = stub(doc({ scheduleMode: 'rotation', workouts: [done], queue: { ids: ['r1'], since: NOW - 86400000, startsOn: '2026-12-07', label: 'W0' } }))
    const r = await setWeekPlanTool.handler({ days: { monday: ['r2'] } }, { env, fetchImpl })
    expect(r.problems[0].problem).toMatch(/end: true.*Use Fixed Week/)
    expect(r.problems[0].problem).not.toMatch(/puts the weekly plan back/)
    expect(s.puts).toHaveLength(0)
  })

  test('an unknown routine, no weekday, or a key that is no weekday is refused, and nothing is saved', async () => {
    const { s, env, fetchImpl } = stub(doc())
    expect((await setWeekPlanTool.handler({ days: { monday: ['nope'] } }, { env, fetchImpl })).problems[0]).toMatchObject({ field: 'days.monday' })
    expect((await setWeekPlanTool.handler({ days: {} }, { env, fetchImpl })).problems[0].field).toBe('days')
    // A misspelt weekday beside a good one: the whole call is refused, not Monday alone saved.
    const typo = await setWeekPlanTool.handler({ days: { monday: ['r1'], tueday: ['r1'] } }, { env, fetchImpl })
    expect(typo.problems[0]).toMatchObject({ field: 'days.tueday', problem: expect.stringContaining('tuesday') })
    expect((await setWeekPlanTool.handler({ days: { monday: ['r1'], '': ['r1'] } }, { env, fetchImpl })).problems[0].field).toBe('days.')
    expect(s.puts).toHaveLength(0)
  })

  test('a running programme is named: the days hold until it ends', async () => {
    const { env, fetchImpl } = stub(doc({
      programmes: { p1: { id: 'p1', name: 'Block', at: 1, weeks: [{}, {}, {}, {}], days: { 2: ['r1'] } } },
      programme: { id: 'p1', startedOn: '2026-12-07', cycle: 1, bump: 0, saved: { week: { 3: ['r2'] }, scheduleMode: null, rotation: null, pass: false } },
    }))
    const r = await setWeekPlanTool.handler({ days: { thursday: ['r3'] } }, { env, fetchImpl })
    expect(r).toMatchObject({ saved: true, programme_running: 'Block' })
    expect(r.note).toMatch(/until it ends/)
  })

  test('a weekday that counts from a later date says so, and weekFrom is left as it is', async () => {
    const { s, env, fetchImpl } = stub(doc({ weekFrom: { 1: '2026-12-21', 5: '2026-12-01' } }))
    const r = await setWeekPlanTool.handler({ days: { monday: ['r3'], friday: ['r1'] } }, { env, fetchImpl })
    expect(r.counts_from).toEqual({ monday: '2026-12-21' })
    expect(s.doc.weekFrom).toEqual({ 1: '2026-12-21', 5: '2026-12-01' })
  })

  test('set_week_plan: dry run and conflict', async () => {
    const { s, env, fetchImpl } = stub(doc())
    expect(await setWeekPlanTool.handler({ days: { sunday: ['r3'] }, dry_run: true }, { env, fetchImpl })).toMatchObject({ saved: false, dry_run: true })
    expect(await setWeekPlanTool.handler({ days: { sunday: ['r3'] }, expected_revision: 1 }, { env, fetchImpl })).toMatchObject({ saved: false, conflict: true })
    expect(s.puts).toHaveLength(0)
  })
})
