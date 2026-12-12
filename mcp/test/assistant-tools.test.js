// The date and time a hosted server writes under: the person's own when the profile says their
// time zone, the server's (marked inexact) when it does not.
import { test, expect } from 'vitest'
import { personNow, logBodyweightTool, getTrainingSummaryTool, createProgrammeTool } from '../src/assistant-tools.js'
import { _resetWriteWindow } from '../src/write-tools.js'
import { _seedStateForTests } from '../src/state.js'

// 2026-12-06 22:10 UTC: Sunday evening in London, Monday 07:10 in Tokyo, Sunday 14:10 in Los Angeles.
const NOW = new Date('2026-12-06T22:10:00Z')

test('with the profile\'s time zone, today and the clock are the person\'s', () => {
  expect(personNow({ reminder: { on: true, tz: 'Asia/Tokyo' } }, NOW)).toEqual({ today: '2026-12-07', clock: '07:10', exact: true, time_zone: 'Asia/Tokyo' })
  expect(personNow({ reminder: { on: true, tz: 'America/Los_Angeles' } }, NOW)).toEqual({ today: '2026-12-06', clock: '14:10', exact: true, time_zone: 'America/Los_Angeles' })
  // Midnight is 00, never 24.
  expect(personNow({ reminder: { on: true, tz: 'UTC' } }, new Date('2026-12-07T00:05:00Z'))).toMatchObject({ today: '2026-12-07', clock: '00:05' })
})

test('without one, or with one the runtime does not know, the server\'s clock is used and marked inexact', () => {
  // Reminders switched off keep the zone they were switched off in, which after a trip is not the person's.
  for (const S of [{}, { reminder: {} }, { reminder: { on: true, tz: null } }, { reminder: { on: true, tz: 'Mars/Olympus' } }, { reminder: { on: true, tz: 7 } }, { reminder: { on: false, tz: 'America/Los_Angeles' } }, null]) {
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
  // Rotation chosen, no loop built yet: the grid is dormant all the same.
  _seedStateForTests({ ...base, scheduleMode: 'rotation' })
  expect(getTrainingSummaryTool.handler({ weeks: 1 })).toMatchObject({ schedule: 'rotation', planned_training_days_per_week: null })
  _seedStateForTests({ unit: 'kg', workouts: [] })
  expect(getTrainingSummaryTool.handler({ weeks: 1 })).toMatchObject({ schedule: null, planned_training_days_per_week: null })
})

// A UTC server on Sunday evening; the person is in Tokyo, where it is Monday and they have trained.
test('the summary\'s weeks are the person\'s, and a workout is in the week of its own date', () => {
  const workouts = [{ id: 'w1', d: '2026-12-07', start: Date.parse('2026-12-06T21:00:00Z'), end: Date.parse('2026-12-06T22:00:00Z'), entries: [] }, { id: 'w0', d: '2026-11-30', entries: [] }]
  _seedStateForTests({ unit: 'kg', workouts, reminder: { on: true, tz: 'Asia/Tokyo' } })
  const s = getTrainingSummaryTool.handler({ weeks: 2 }, { now: NOW })
  expect(s.today).toBe('2026-12-07')
  expect(s.by_week[0]).toMatchObject({ from: '2026-12-01', to: '2026-12-07', sessions: 1, minutes: 60, days_trained: ['2026-12-07'] })
  expect(s.by_week[1]).toMatchObject({ from: '2026-11-24', to: '2026-11-30', sessions: 1 })
  expect(s.last_workout).toBe('2026-12-07')
  expect(s.streak.this_week_done).toBe(true)
})

// The user deletes the weigh-in on their phone while the assistant is correcting it: the save meets a
// conflict, and the newer document no longer has the reading. Nothing is added in its place.
test('a correction whose reading was deleted in the meantime saves nothing', async () => {
  _resetWriteWindow()
  const day = { d: '2026-12-01', w: 81, t: 1, ins: [{ id: 'x', at: '07:00', w: 81, t: 1 }] }
  const puts = []
  const fetchImpl = async (url, opts) => {
    if (url.endsWith('/api/me')) return new Response(JSON.stringify({ user: { id: 'test-uid' } }))
    if (opts.method === 'GET') return new Response(JSON.stringify({ state: { unit: 'kg', bodyweight: [day] }, rev: 1 }))
    puts.push(JSON.parse(opts.body))
    return new Response(JSON.stringify({ state: { unit: 'kg', bodyweight: [] }, rev: 2 }), { status: 409 })
  }
  const r = await logBodyweightTool.handler({ weight: 80, date: '2026-12-01', replace: true }, { env: { OPENGYM_URL: 'https://example.invalid', OPENGYM_TOKEN: 'synthetic' }, fetchImpl, now: new Date('2026-12-06T12:00:00') })
  expect(puts).toHaveLength(1)
  expect(puts[0].state.bodyweight[0].ins).toEqual([expect.objectContaining({ id: 'x', w: 80 })])
  expect(r).toMatchObject({ saved: false, problems: [{ field: 'replace' }] })
})

// The same Monday in Tokyo, reminders off: the server only has its own Sunday. A workout dated the
// day after the server's is how it can tell the person is ahead.
test('without a time zone, a workout dated tomorrow moves the summary\'s today to that day', () => {
  const workouts = [{ id: 'w1', d: '2026-12-07', start: Date.parse('2026-12-06T21:00:00Z'), end: Date.parse('2026-12-06T22:00:00Z'), entries: [] }]
  _seedStateForTests({ unit: 'kg', workouts })
  const serverToday = personNow({}, NOW).today
  const s = getTrainingSummaryTool.handler({ weeks: 1 }, { now: NOW })
  if (serverToday === '2026-12-06') {
    expect(s).toMatchObject({ today: '2026-12-07', today_from: 'latest workout date', totals: { sessions: 1, minutes: 60 } })
    expect(s.by_week[0].days_trained).toEqual(['2026-12-07'])
  } else {
    // A test machine east of UTC is on Monday already: nothing to move.
    expect(s).toMatchObject({ today: serverToday, today_from: 'server date', totals: { sessions: 1 } })
  }
  _seedStateForTests({ unit: 'kg', workouts: [] })
  expect(getTrainingSummaryTool.handler({ weeks: 1 }, { now: NOW })).toMatchObject({ today: serverToday, today_from: 'server date' })
})

// The person starts a one-week block on Sunday 6 December; the server is already on Monday the 7th,
// a new calendar week. The block has just begun: week 1, not done.
test('a programme just started is in week 1 even when the server is a week boundary ahead', async () => {
  _resetWriteWindow()
  const state = { unit: 'kg', routines: [{ id: 'r1', name: 'A', ex: [{ id: '0025', sets: 3, reps: 5 }] }], week: { 1: ['r1'] } }
  const fetchImpl = async (url, opts) => {
    if (url.endsWith('/api/me')) return new Response(JSON.stringify({ user: { id: 'test-uid' } }))
    if (opts.method === 'GET') return new Response(JSON.stringify({ state, rev: 1 }))
    return new Response(JSON.stringify({ rev: 2 }))
  }
  const r = await createProgrammeTool.handler({ name: 'One week', weeks: 1, start: true, start_date: '2026-12-06' }, { env: { OPENGYM_URL: 'https://example.invalid', OPENGYM_TOKEN: 'synthetic' }, fetchImpl, now: new Date('2026-12-07T08:00:00') })
  expect(r).toMatchObject({ saved: true, started: true, running: { week: 1, weeks: 1, started_on: '2026-12-06', done: false } })
})

// R7: a block whose weeks move on by sessions done says so, and where its count stands.
test('a programme that moves on by sessions starts at week 1 with none of its sessions done', async () => {
  _resetWriteWindow()
  const state = { unit: 'kg', routines: [{ id: 'r1', name: 'A', ex: [{ id: '0025', sets: 3, reps: 5 }] }, { id: 'r2', name: 'B', ex: [{ id: '0025', sets: 3, reps: 5 }] }], week: { 1: ['r1'], 4: ['r2'] } }
  const fetchImpl = async (url, opts) => {
    if (url.endsWith('/api/me')) return new Response(JSON.stringify({ user: { id: 'test-uid' } }))
    if (opts.method === 'GET') return new Response(JSON.stringify({ state, rev: 1 }))
    return new Response(JSON.stringify({ rev: 2 }))
  }
  const r = await createProgrammeTool.handler({ name: 'Count', weeks: 3, advance: 'sessions', start: true, start_date: '2026-12-07' }, { env: { OPENGYM_URL: 'https://example.invalid', OPENGYM_TOKEN: 'synthetic' }, fetchImpl, now: new Date('2026-12-07T08:00:00') })
  expect(r).toMatchObject({ saved: true, started: true, programme: { advance: 'sessions' }, running: { week: 1, weeks: 3, sessions_done: 0, sessions_per_week: 2 } })
})

// B10: the registered tool has to offer the mode the engine knows. Left out of the schema, an
// assistant asking for it is turned away before the helper that supports it is ever reached.
test('the create_programme schema offers every way a programme can advance', () => {
  for (const mode of ['calendar', 'sessions', 'sessions_each']) {
    expect(createProgrammeTool.schema.advance.safeParse(mode).success, mode).toBe(true)
  }
  expect(createProgrammeTool.schema.advance.safeParse('nonsense').success).toBe(false)
  expect(createProgrammeTool.description, 'and says what the new one means').toMatch(/sessions_each/)
})

test('a programme created through the tool keeps the each-scheduled-routine mode', async () => {
  _resetWriteWindow()
  const state = { unit: 'kg', routines: [{ id: 'r1', name: 'A', ex: [{ id: '0025', sets: 3, reps: 5 }] }, { id: 'r2', name: 'B', ex: [{ id: '0025', sets: 3, reps: 5 }] }], week: { 1: ['r1'], 4: ['r2'] } }
  const fetchImpl = async (url, opts) => {
    if (url.endsWith('/api/me')) return new Response(JSON.stringify({ user: { id: 'test-uid' } }))
    if (opts.method === 'GET') return new Response(JSON.stringify({ state, rev: 1 }))
    return new Response(JSON.stringify({ rev: 2 }))
  }
  const r = await createProgrammeTool.handler({ name: 'Each', weeks: 3, advance: 'sessions_each', start: true, start_date: '2026-12-07' }, { env: { OPENGYM_URL: 'https://example.invalid', OPENGYM_TOKEN: 'synthetic' }, fetchImpl, now: new Date('2026-12-07T08:00:00') })
  expect(r).toMatchObject({ saved: true, started: true, programme: { advance: 'sessions_each' }, running: { week: 1, weeks: 3 } })
})

// The reverse case: the person and the server are on the same Sunday, and a workout imported from a
// zone ahead is dated Monday. The date the assistant gives is the person's, and wins.
test('a today the caller gives wins over a workout dated ahead, and has to be a possible today', () => {
  const serverToday = personNow({}, NOW).today
  const next = d => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + 1); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}` }
  _seedStateForTests({ unit: 'kg', workouts: [{ id: 'imp', d: next(serverToday), entries: [] }] })
  expect(getTrainingSummaryTool.handler({ weeks: 1 }, { now: NOW })).toMatchObject({ today: next(serverToday), today_from: 'latest workout date', totals: { sessions: 1 } })
  const s = getTrainingSummaryTool.handler({ weeks: 1, today: serverToday }, { now: NOW })
  expect(s).toMatchObject({ today: serverToday, today_from: 'given', totals: { sessions: 0 } })
  expect(s.by_week[0].to).toBe(serverToday)
  expect(getTrainingSummaryTool.handler({ weeks: 1, today: '2026-01-01' }, { now: NOW }).error).toMatch(/within a day/)
  // With the profile's zone known, its today is the answer; another date is refused, the same one accepted.
  _seedStateForTests({ unit: 'kg', workouts: [], reminder: { on: true, tz: 'Asia/Tokyo' } })
  expect(getTrainingSummaryTool.handler({ weeks: 1, today: '2026-12-06' }, { now: NOW }).error).toMatch(/time zone/)
  expect(getTrainingSummaryTool.handler({ weeks: 1, today: '2026-12-07' }, { now: NOW })).toMatchObject({ today: '2026-12-07', today_from: 'profile time zone' })
})
