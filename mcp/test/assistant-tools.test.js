// The date and time a hosted server writes under: the person's own when the profile says their
// time zone, the server's (marked inexact) when it does not.
import { test, expect } from 'vitest'
import { personNow, logBodyweightTool, getTrainingSummaryTool } from '../src/assistant-tools.js'
import { _resetWriteWindow } from '../src/write-tools.js'
import { _seedStateForTests } from '../src/state.js'

// 2026-12-06 22:10 UTC: Sunday evening in London, Monday 07:10 in Tokyo, Sunday 14:10 in Los Angeles.
const NOW = new Date('2026-12-06T22:10:00Z')

test('with the profile\'s time zone, today and the clock are the person\'s', () => {
  expect(personNow({ reminder: { tz: 'Asia/Tokyo' } }, NOW)).toEqual({ today: '2026-12-07', clock: '07:10', exact: true, time_zone: 'Asia/Tokyo' })
  expect(personNow({ reminder: { tz: 'America/Los_Angeles' } }, NOW)).toEqual({ today: '2026-12-06', clock: '14:10', exact: true, time_zone: 'America/Los_Angeles' })
  // Midnight is 00, never 24.
  expect(personNow({ reminder: { tz: 'UTC' } }, new Date('2026-12-07T00:05:00Z'))).toMatchObject({ today: '2026-12-07', clock: '00:05' })
})

test('without one, or with one the runtime does not know, the server\'s clock is used and marked inexact', () => {
  for (const S of [{}, { reminder: {} }, { reminder: { tz: null } }, { reminder: { tz: 'Mars/Olympus' } }, { reminder: { tz: 7 } }, null]) {
    const at = personNow(S, NOW)
    expect(at, JSON.stringify(S)).toMatchObject({ exact: false, time_zone: null })
    expect(at.today).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  }
})

// Another device switches the profile from kg to lb between the read and the write: the save meets a
// conflict and is built again on the newer document. The 80 that was said is still 80 kg.
test('a weight said without a unit keeps the unit of the first read through a conflict', async () => {
  _resetWriteWindow()
  const puts = []
  const fetchImpl = async (url, opts) => {
    if (url.endsWith('/api/me')) return new Response(JSON.stringify({ user: { id: 'test-uid' } }))
    if (opts.method === 'GET') return new Response(JSON.stringify({ state: { unit: 'kg', bodyweight: [] }, rev: 1 }))
    puts.push(JSON.parse(opts.body))
    if (puts.length === 1) return new Response(JSON.stringify({ state: { unit: 'lb', bodyweight: [] }, rev: 2 }), { status: 409 })
    return new Response(JSON.stringify({ rev: 3 }))
  }
  const r = await logBodyweightTool.handler({ weight: 80, date: '2026-12-01' }, { env: { OPENGYM_URL: 'https://example.invalid', OPENGYM_TOKEN: 'synthetic' }, fetchImpl, now: new Date('2026-12-06T12:00:00') })
  expect(puts).toHaveLength(2)
  expect(puts[0].state.bodyweight[0].w).toBe(80)
  expect(puts[1].state.bodyweight[0].w).toBe(176.4)
  expect(r).toMatchObject({ saved: true, weigh_in: { weight: 176.4, unit: 'lb' } })
})

test('the summary reports the schedule the profile trains by, and says when the streak could not see notes', () => {
  const week = { 1: ['r1'], 3: ['r1'], 5: ['r1'] }
  const base = { unit: 'kg', workouts: [], routines: [{ id: 'r1', name: 'A', ex: [] }], week }
  _seedStateForTests(base)
  let s = getTrainingSummaryTool.handler({ weeks: 2 })
  expect(s).toMatchObject({ schedule: 'weekdays', planned_training_days_per_week: 3 })
  expect(s.streak.caveat).toMatch(/notes/i)
  // A rotation leaves the weekday grid where it was: its three days are not the plan any more.
  _seedStateForTests({ ...base, scheduleMode: 'rotation', rotation: { sequence: ['r1', 'rest'] }, dayNotes: { '2026-11-20': { text: 'sick' } } })
  s = getTrainingSummaryTool.handler({ weeks: 2 })
  expect(s).toMatchObject({ schedule: 'rotation', planned_training_days_per_week: null })
  expect(s.streak.caveat).toBeUndefined()
  _seedStateForTests({ unit: 'kg', workouts: [] })
  expect(getTrainingSummaryTool.handler({ weeks: 1 })).toMatchObject({ schedule: null, planned_training_days_per_week: null })
})
