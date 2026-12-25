// Tool-layer tests for mcp/src/tools.js, seeded from frontend/src/lib/demoSeed.js — the same
// deterministic fixture the public demo runs on. The pure lib functions have their own 92
// tests in frontend/src/lib/*.test.js; here we pin JSON shape + the user-facing edge cases
// (rest-day override, missing routine, zero-workout history, no synced state, superset links).
import { describe, beforeAll, afterAll, beforeEach, test, expect, vi } from 'vitest'
import { z } from 'zod'
import { buildDemoState } from '../../frontend/src/lib/demoSeed.js'
import { EXDB, exOr } from '../../frontend/src/lib/exercises.ts'
import { _seedStateForTests } from '../src/state.js'
import { TOOLS } from '../src/tools.js'
import { bestSetOf } from '../../frontend/src/lib/onerm.ts'

// Re-stated here so the assertions stand alone without reaching into lib internals to learn
// the demo state's exact values.
const FAKE_TODAY_ISO = '2026-07-27'                         // Monday — Push Day is scheduled
const GOAL_WEIGHT = 77
// Re-pinned against the v1.2.4 seed, which moved when the demo learned about bodyweight work
// and effort. Hand-checked rather than copied off a failing run: 18412.5 is the sum of w×r
// over the twenty completed sets, and 1.3 is 78.3 − 77.
const NEWEST_WORKOUT = { date: '2026-07-24', name: 'Leg Day', volume: 18412.5, bw: 78.4, sets_done: 20, sets_total: 20, duration: '1h 11m' }
const LATEST_BW = { date: '2026-07-27', weight: 78.3, delta: 1.3 }
const LEG_PRESS_ID = '0739'                                 // sled 45° leg press in the demo data
const LEG_PRESS_BEST = { w: 152.5, r: 12, epley: 213.5, brzycki: 219.6 }

const byName = Object.fromEntries(TOOLS.map(t => [t.name, t.handler]))

let S = null

function call(name, params = {}) {
  const h = byName[name]
  if (!h) throw new Error(`unknown tool ${name}`)
  return h(params)
}

function freshState() {
  const s = buildDemoState()
  s.unit = 'kg'
  return s
}

// Pin "today" before building state so dayPlan/week alignment matches the assertions below.
// `toFake: ['Date']` only — keeps fs.watch and the rest of the event loop real.
// Local noon, not UTC noon: the demo seed's evening check reads local hours, and UTC noon is
// already evening east of UTC+6 (#732).
beforeAll(() => {
  vi.useFakeTimers({ now: new Date(FAKE_TODAY_ISO + 'T12:00:00'), toFake: ['Date'] })
  S = freshState()
  _seedStateForTests(S)
})

afterAll(() => {
  vi.useRealTimers()
})

// Fresh state per test — tests that mutate dayPlan can't leak into siblings.
beforeEach(() => {
  S = freshState()
  _seedStateForTests(S)
})

/* ---------- list_routines ---------- */

describe('list_routines', () => {
  test('returns the three starter routines with names + counts', () => {
    const r = call('list_routines')
    expect(r.unit).toBe('kg')
    expect(r.routines.length).toBe(3)
    expect(r.routines.map(x => x.name).sort()).toEqual(['Leg Day', 'Pull Day', 'Push Day'])
    r.routines.forEach(rn => {
      expect(typeof rn.id).toBe('string')
      expect(rn.exercise_count).toBeGreaterThan(0)
      expect(typeof rn.superset_groups).toBe('number')
      expect(['off', 'linear', 'greyskull', 'double', 'time']).toContain(rn.policy)
    })
  })

  test('reports progression exclusion in routine summaries and details', () => {
    S.routines[0].excludeFromProgression = true
    const summary = call('list_routines').routines.find(r => r.id === S.routines[0].id)
    const detail = call('get_routine', { routine_id: S.routines[0].id })

    expect(summary.exclude_from_progression).toBe(true)
    expect(detail.exclude_from_progression).toBe(true)
  })

  test('list_routines entries line up with get_routine (no id drift)', () => {
    const list = call('list_routines').routines
    list.forEach(summary => {
      const detail = call('get_routine', { routine_id: summary.id })
      expect(detail.id).toBe(summary.id)
      expect(detail.name).toBe(summary.name)
      expect(detail.exercises.length).toBe(summary.exercise_count)
    })
  })
})

/* ---------- get_routine ---------- */

describe('get_routine', () => {
  test('returns the full exercise list for Push Day with per-exercise summaries', () => {
    const push = call('list_routines').routines.find(x => x.name === 'Push Day')
    const r = call('get_routine', { routine_id: push.id })
    expect(r.name).toBe('Push Day')
    expect(r.exercises.length).toBe(push.exercise_count)
    expect(r.policy_name).toBeTruthy()
    r.exercises.forEach(e => {
      expect(['reps', 'time', 'cardio']).toContain(e.mode)
      // Every summary has "N × M" with a non-ASCII × (the lib uses U+00D7, not ASCII 'x')
      expect(e.summary).toMatch(/\d+\s*×\s*\d+/)
      expect(e.superset_group === null || typeof e.superset_group === 'string').toBe(true)
    })
  })

  test('resolves custom exercises from the current profile state', () => {
    const custom = { id: 'cx-sled-drag', n: 'Sled drag', bp: 'upper legs' }
    S.customEx = [custom]
    S.routines[0].ex.push({ id: custom.id, sets: 3, reps: 20 })

    const r = call('get_routine', { routine_id: S.routines[0].id })
    expect(r.exercises.at(-1)).toMatchObject({
      id: custom.id,
      name: 'Sled drag',
      body_part: 'upper legs'
    })
  })

  test('returns both bounds of a reps range', () => {
    const cfg = S.routines[0].ex[0]
    Object.assign(cfg, { mode: 'reps', reps: 8, repsMin: 8, repsMax: 12 })

    const r = call('get_routine', { routine_id: S.routines[0].id })
    expect(r.exercises[0]).toMatchObject({ reps: 8, reps_min: 8, reps_max: 12 })
  })

  test('summarises a double-progression range as the range, not as its top', () => {
    Object.assign(S.routines[0].ex[0], { mode: 'reps', sets: 3, reps: 12, repsMin: 8, weight: 40 })
    const r = call('get_routine', { routine_id: S.routines[0].id })
    expect(r.exercises[0].summary).toBe('3 × 8–12 · 40 kg')
  })

  test('reports pyramid sets as the per-set targets, not as sets × reps', () => {
    const cfg = S.routines[0].ex[0]
    Object.assign(cfg, { mode: 'reps', sets: 5, reps: 12, weight: 0, pyramid: [12, 8, 6, 'max', 12] })
    delete cfg.repsMin
    const r = call('get_routine', { routine_id: S.routines[0].id })
    expect(r.exercises[0]).toMatchObject({ pyramid: [12, 8, 6, 'max', 12], policy: 'off', summary: '12 · 8 · 6 · Max · 12' })
  })

  test('reports a pyramid\'s planned weight per set, and leaves it out when none is planned (#445)', () => {
    const cfg = S.routines[0].ex[0]
    Object.assign(cfg, { mode: 'reps', sets: 3, reps: 12, weight: 0, pyramid: [12, 8, 6], pyramidWeight: [40, 0, 60] })
    delete cfg.repsMin
    expect(call('get_routine', { routine_id: S.routines[0].id }).exercises[0].pyramid_weight).toEqual([40, 0, 60])
    delete cfg.pyramidWeight
    expect(call('get_routine', { routine_id: S.routines[0].id }).exercises[0].pyramid_weight).toBeUndefined()
  })

  test('reports an exercise\'s own rest, and leaves it out when it inherits the timer', () => {
    S.routines[0].ex[0].restSec = 180
    delete S.routines[0].ex[1]?.restSec

    const r = call('get_routine', { routine_id: S.routines[0].id })
    expect(r.exercises[0].rest_sec).toBe(180)
    // An exercise with no rest of its own inherits the global timer. Absent says that;
    // a zero would read as "no rest at all", which is a different prescription.
    expect(JSON.parse(JSON.stringify(r)).exercises[1]).not.toHaveProperty('rest_sec')
  })

  test('projects routine and exercise progression rules from prog', () => {
    S.routines[0].prog = 'greyskull'
    S.routines[0].ex[0].prog = 'double'

    const r = call('get_routine', { routine_id: S.routines[0].id })
    expect(r).toMatchObject({ policy: 'greyskull', policy_name: 'Greyskull LP' })
    expect(r.exercises[0].policy_override).toBe('double')
  })

  test('a routine with no prog reports the policy the app actually runs, not off', () => {
    delete S.routines[0].prog
    delete S.routines[0].ex[0].prog

    // policyFor defaults reps to linear (progression.js:73) and RoutineEdit.jsx:59 shows
    // that same default, so reporting 'off' here would misdescribe every untouched routine.
    const r = call('get_routine', { routine_id: S.routines[0].id })
    expect(r.policy).toBe('linear')
    expect(r.exercises[0].policy).toBe('linear')
    expect(r.exercises[0].policy_override).toBeNull()
  })

  test('a routine with no prog reports the profile’s default rule when there is one', () => {
    delete S.routines[0].prog
    delete S.routines[0].ex[0].prog
    S.progDefault = 'off'
    const r = call('get_routine', { routine_id: S.routines[0].id })
    expect(r.policy).toBe('off')
    expect(r.exercises[0].policy).toBe('off')
    expect(call('list_routines').routines[0].policy).toBe('off')
  })

  test('a policy the mode cannot run is clamped, not echoed back raw', () => {
    S.routines[0].prog = 'greyskull'                       // reps-only policy
    S.customEx = [{ id: 'cx-plank', n: 'Plank', bp: 'waist' }]
    S.routines[0].ex.push({ id: 'cx-plank', mode: 'time', sets: 3, sec: 60 })

    const view = call('get_routine', { routine_id: S.routines[0].id }).exercises.at(-1)
    expect(view.mode).toBe('time')
    expect(view.policy).toBe('off')      // POLICIES_FOR.time excludes greyskull
  })

  test('reports the effective cardio speed when a legacy slot stores zero', () => {
    const push = S.routines.find(r => r.name === 'Push Day')
    push.ex.push({ id: 'synth-treadmill-zero', sets: 1, min: 20, speed: 0, mode: 'cardio' })
    const c = call('get_routine', { routine_id: push.id }).exercises.at(-1)
    expect(c.speed).toBe(8)
    expect(c.summary).toContain('8 km/h')
  })

  test('throws ENOENT on a bogus routine id', () => {
    expect(() => call('get_routine', { routine_id: 'bogus' })).toThrow()
  })

  test('reports superset links when an adjacent pair shares an sg id', () => {
    // Inject a superset pair into a clone, since the starter plan has none.
    S.routines[0].ex[0].sg = 'A'
    S.routines[0].ex[1].sg = 'A'
    const r = call('get_routine', { routine_id: S.routines[0].id })
    expect(r.exercises[0].superset_group).toBe('A')
    expect(r.exercises[1].superset_group).toBe('A')
    expect(r.exercises[2].superset_group).toBeNull()
  })

  test('get_workout shows which exercises were a superset (#2082)', () => {
    const w = S.workouts[S.workouts.length - 1]
    w.entries[0].sg = w.entries[1].sg = 'sg-0'
    const r = call('get_workout', { workout_id: w.id })
    expect(r.entries.slice(0, 2).map(e => e.superset_group)).toEqual(['sg-0', 'sg-0'])
    expect('superset_group' in r.entries[2]).toBe(false)
  })

  test('get_routine and preview_session carry the notes kept for an exercise (#2209)', () => {
    const push = S.routines.find(r => r.name === 'Push Day')
    const [a, b] = push.ex
    S.exNotes = { [a.id]: ' Elbows in ' }
    S.equipProfiles = [{ id: 'g1', name: 'Home' }, { id: 'g2', name: 'City' }]
    S.activeEquipId = 'g2'
    S.gymNotes = { ['g1|' + a.id]: { text: 'Bench 2', _ts: 1 }, ['g2|' + a.id]: { text: 'Hook 7', _ts: 1 }, ['g2|' + b.id]: { _ts: 2 }, 'g2|*': { text: 'Locker', _ts: 1 } }
    const last = S.workouts.findLast(w => w.entries.some(e => e.id === a.id))
    Object.assign(last.entries.find(e => e.id === a.id), { note: 'Go narrower', notePin: true })
    for (const tool of ['get_routine', 'preview_session']) {
      const [x, y] = call(tool, { routine_id: push.id }).exercises
      expect(x).toMatchObject({
        standing_note: 'Elbows in',
        next_time_note: { note: 'Go narrower', date: last.d },
        gym_notes: [{ gym: 'Home', note: 'Bench 2' }, { gym: 'City', note: 'Hook 7', current: true }]
      })
      for (const k of ['standing_note', 'next_time_note', 'gym_notes']) expect(k in y).toBe(false)
    }
  })

  test('preserves mode + per-mode fields for a timed entry and a cardio entry', () => {
    // Append synthetic entries the starter plan doesn't ship: a timed plank (sec, no w) and a
    // cardio treadmill block (min + speed). These exercise ids don't exist in EXDB, so exOr
    // returns a placeholder named "Unknown exercise" — that's fine, we test the cfg fields.
    const push = S.routines.find(r => r.name === 'Push Day')
    push.ex.push({ id: 'synth-plank', sets: 3, sec: 60, weight: 0, mode: 'time' })
    push.ex.push({ id: 'synth-treadmill', sets: 1, min: 20, speed: 8, incline: 7, mode: 'cardio' })
    const r = call('get_routine', { routine_id: push.id })
    const t = r.exercises[r.exercises.length - 2]
    const c = r.exercises[r.exercises.length - 1]
    expect(t.mode).toBe('time')
    expect(t.sec).toBe(60)
    expect(t.reps).toBeUndefined()
    expect(c.mode).toBe('cardio')
    expect(c.min).toBe(20)
    expect(c.minutes).toBe(20)
    expect(c.speed).toBe(8)
    expect(c.speed_unit).toBe('kmh')
    expect(c.incline).toBe(7)
  })

  test('resolves custom cardio mode without explicit mode and formats distance summaries cleanly', () => {
    S.customEx = [{ id: 'c-run', n: 'Hill Sprint', custom: true, bp: 'cardio' }]
    S.routines[0].ex.push({ id: 'c-run', sets: 1 })
    S.routines[0].ex.push({ id: '1234', mode: 'distance', sets: 3, m: 40, weight: 50 })
    const r = call('get_routine', { routine_id: S.routines[0].id })
    const customCardio = r.exercises[r.exercises.length - 2]
    const distance = r.exercises[r.exercises.length - 1]
    expect(customCardio.mode).toBe('cardio')
    expect(distance.mode).toBe('distance')
    expect(distance.summary).toBe('3 × 40 m · 50 kg')
    expect(exOr('c-run').missing).toBe(true)
  })
})

/* ---------- get_week_plan ---------- */

describe('get_week_plan', () => {
  test('reports each weekday in getDay() order (Sunday=0 … Saturday=6) with names', () => {
    const r = call('get_week_plan')
    expect(r.weekdays.length).toBe(7)
    expect(r.weekdays.map(d => d.weekday)).toEqual([0, 1, 2, 3, 4, 5, 6])
    expect(r.weekdays.map(d => d.weekday_name))
      .toEqual(['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'])
  })

  test('today is the pinned Monday, and Push Day is scheduled', () => {
    const r = call('get_week_plan')
    expect(r.today).toBe(FAKE_TODAY_ISO)
    const push = S.routines.find(x => x.name === 'Push Day')
    expect(r.today_routine_id).toBe(push.id)
    expect(r.today_routine_name).toBe('Push Day')
  })

  test('week[1]/[3]/[5] map to Push/Pull/Leg, other weekdays are rest', () => {
    const r = call('get_week_plan')
    const byWd = Object.fromEntries(r.weekdays.map(d => [d.weekday, d]))
    expect(byWd[1].routine_name).toBe('Push Day')
    expect(byWd[3].routine_name).toBe('Pull Day')
    expect(byWd[5].routine_name).toBe('Leg Day')
    ;[0, 2, 4, 6].forEach(wd => {
      expect(byWd[wd].routine_id).toBeNull()
      expect(byWd[wd].routine_name).toBeNull()
    })
  })

  test('a "rest" override on today cancels the scheduled routine', () => {
    // Sanity check first — without the override, today has a routine.
    const before = call('get_week_plan')
    expect(before.today_routine_id).not.toBeNull()
    S.dayPlan[FAKE_TODAY_ISO] = 'rest'
    const after = call('get_week_plan')
    expect(after.today_routine_id).toBeNull()
    expect(after.today_routine_name).toBeNull()
    // The override is surfaced on the matching weekday entry.
    const todayWd = new Date(FAKE_TODAY_ISO + 'T12:00:00').getDay()
    expect(after.weekdays.find(d => d.weekday === todayWd).override_for_today_or_null).toBe('rest')
  })

  test('a routine-id override on today replaces the weekday default', () => {
    const legs = S.routines.find(r => r.name === 'Leg Day')
    S.dayPlan[FAKE_TODAY_ISO] = legs.id
    const r = call('get_week_plan')
    expect(r.today_routine_id).toBe(legs.id)
    expect(r.today_routine_name).toBe('Leg Day')
  })

  test('empty week + no override → today has no routine (a quiet Sunday)', () => {
    S.week = {}
    S.dayPlan = {}
    const r = call('get_week_plan')
    expect(r.today_routine_id).toBeNull()
    expect(r.today_routine_name).toBeNull()
    r.weekdays.forEach(d => expect(d.routine_id).toBeNull())
  })
})

/* ---------- get_week_plan — coach week (S.queue) and pins ---------- */

describe('get_week_plan — coach week and pins', () => {
  // Today is the pinned Monday 2026-07-27. The planner's queue reuses the demo routines as its
  // three sessions; the queue was applied that morning.
  const rid = name => S.routines.find(x => x.name === name).id
  const SINCE = () => Date.parse('2026-07-27T08:00:00')
  const coachWeek = (over = {}) => {
    S.queue = { ids: [rid('Push Day'), rid('Pull Day'), rid('Leg Day')], since: SINCE(), startsOn: FAKE_TODAY_ISO, label: 'W1', ...over }
    S.week = {}
  }
  const logged = (name, d = FAKE_TODAY_ISO) => ({ id: 'w-' + name, d, start: SINCE() + 3600000, end: SINCE() + 7200000, routineIds: [rid(name)], routineId: rid(name), name, entries: [] })

  test('without a coach week: coach_week is null, days run seven dates from today by the weekday plan', () => {
    const r = call('get_week_plan')
    expect(r.coach_week).toBeNull()
    expect(r.days.map(d => d.date)).toEqual(['2026-07-27', '2026-07-28', '2026-07-29', '2026-07-30', '2026-07-31', '2026-08-01', '2026-08-02'])
    expect(r.days[0]).toMatchObject({ weekday: 1, weekday_name: 'Monday', routine_names: ['Push Day'], planned_by: 'weekday' })
    expect(r.days[1]).toMatchObject({ routine_ids: [], routine_names: [], planned_by: 'rest' })
    expect(r.days[2]).toMatchObject({ routine_names: ['Pull Day'], planned_by: 'weekday' })
    expect(r.today_routine_ids).toEqual([rid('Push Day')])
    expect(r.today_routine_names).toEqual(['Push Day'])
  })

  test('a date given several routines in the app (dayPlanIds) lists them all as an override; a stale list is ignored', () => {
    S.dayPlan = { '2026-07-29': rid('Leg Day') }
    S.dayPlanIds = { '2026-07-29': [rid('Leg Day'), rid('Push Day')] }
    let r = call('get_week_plan')
    expect(r.days[2]).toMatchObject({ routine_names: ['Leg Day', 'Push Day'], planned_by: 'override' })
    S.dayPlan = { '2026-07-29': rid('Pull Day') }   // an older app changed the day
    r = call('get_week_plan')
    expect(r.days[2]).toMatchObject({ routine_names: ['Pull Day'], planned_by: 'override' })
    delete S.dayPlanIds
    S.dayPlan = {}
  })

  test('a weekday holding several routines (combine routines) lists them all; the singular fields keep the first', () => {
    S.week[2] = [rid('Pull Day'), rid('Leg Day')]
    const r = call('get_week_plan')
    const tue = r.weekdays.find(d => d.weekday === 2)
    expect(tue.routine_ids).toEqual([rid('Pull Day'), rid('Leg Day')])
    expect(tue.routine_names).toEqual(['Pull Day', 'Leg Day'])
    expect(tue.routine_id).toBe(rid('Pull Day'))
    expect(tue.routine_name).toBe('Pull Day')
    expect(r.days[1]).toMatchObject({ routine_names: ['Pull Day', 'Leg Day'], planned_by: 'weekday' })
    // …and a legacy single id still reads as a one-item list.
    expect(r.weekdays.find(d => d.weekday === 1).routine_ids).toEqual([rid('Push Day')])
  })

  test('a coach week: today is the first undone session, the other days carry nothing, and the week is described', () => {
    coachWeek()
    const r = call('get_week_plan')
    expect(r.coach_week).toMatchObject({ label: 'W1', starts_on: FAKE_TODAY_ISO, waiting: false, complete: false })
    expect(r.coach_week.sessions.map(x => x.state)).toEqual(['next', 'later', 'later'])
    expect(r.coach_week.sessions.map(x => x.pinned_to)).toEqual([null, null, null])
    expect(r.today_routine_name).toBe('Push Day')
    expect(r.days[0]).toMatchObject({ routine_names: ['Push Day'], planned_by: 'coach' })
    r.days.slice(1).forEach(d => expect(d).toMatchObject({ routine_ids: [], planned_by: 'rest' }))
    // The weekday table is the user's own plan only — empty here.
    r.weekdays.forEach(d => expect(d.routine_ids).toEqual([]))
  })

  test('a done session moves today to the next one; the rest of the week still floats', () => {
    coachWeek()
    S.workouts.push(logged('Push Day'))
    const r = call('get_week_plan')
    expect(r.coach_week.sessions.map(x => x.state)).toEqual(['done', 'next', 'later'])
    expect(r.today_routine_name).toBe('Pull Day')
    expect(r.days[0].planned_by).toBe('coach')
  })

  test('a pass of the app\'s own rotation is named as one; a planner\'s week is not', () => {
    // A pass the app manages (rotation.js: queue.rotationId === rotation.id) refills itself when
    // it completes; a planner's week does not. The label cannot tell them apart: a pass carries
    // the rotation's label, often empty.
    coachWeek({ label: '', rotationId: 'rot-abc' })
    S.rotation = { id: 'rot-abc', sequence: [rid('Push Day'), rid('Pull Day'), rid('Leg Day')], label: '' }
    _seedStateForTests(S)
    const rot = call('get_week_plan').coach_week
    expect(rot).toMatchObject({ label: '', kind: 'rotation' })
    expect(rot.sessions.map(x => x.state)).toEqual(['next', 'later', 'later'])
    // A planner's queue carries no rotationId...
    coachWeek()
    S.rotation = null
    _seedStateForTests(S)
    expect(call('get_week_plan').coach_week).toMatchObject({ label: 'W1', kind: 'coach' })
    // ...and a rotationId that no longer names the saved rotation is no rotation pass.
    coachWeek({ rotationId: 'rot-gone' })
    S.rotation = { id: 'rot-abc', sequence: [rid('Push Day')], label: '' }
    _seedStateForTests(S)
    expect(call('get_week_plan').coach_week.kind).toBe('coach')
  })

  test('a session pinned to a date sits there, is skipped today, and the pin is fulfilled once done', () => {
    coachWeek()
    S.dayPlan['2026-07-29'] = rid('Leg Day')
    let r = call('get_week_plan')
    expect(r.coach_week.sessions[2]).toMatchObject({ state: 'pinned', pinned_to: '2026-07-29' })
    expect(r.days[2]).toMatchObject({ date: '2026-07-29', routine_names: ['Leg Day'], planned_by: 'pinned' })
    expect(r.today_routine_name).toBe('Push Day')
    // Done early: the pin reads as no override and Wednesday goes back to floating (nothing there).
    S.workouts.push(logged('Leg Day'))
    r = call('get_week_plan')
    expect(r.coach_week.sessions[2].state).toBe('done')
    expect(r.days[2]).toMatchObject({ routine_ids: [], planned_by: 'rest' })
  })

  test('a coach week waiting for its start day: today is the weekday plan, the week says when it starts', () => {
    coachWeek({ startsOn: '2026-08-03' })
    S.week = { 1: rid('Push Day') }
    const r = call('get_week_plan')
    expect(r.coach_week).toMatchObject({ waiting: true, starts_on: '2026-08-03' })
    expect(r.days[0]).toMatchObject({ routine_names: ['Push Day'], planned_by: 'weekday' })
  })

  test('the user\'s own weekday routine rides along beside the coach session', () => {
    coachWeek({ ids: [rid('Push Day'), rid('Pull Day')] })
    S.week = { 1: [rid('Leg Day')] }
    const r = call('get_week_plan')
    expect(r.today_routine_names).toEqual(['Push Day', 'Leg Day'])
    expect(r.today_routine_name).toBe('Push Day')
    expect(r.days[0].planned_by).toBe('coach')
    expect(r.weekdays.find(d => d.weekday === 1).routine_names).toEqual(['Leg Day'])
  })

  test('rest and routine overrides are named as such', () => {
    coachWeek()
    S.dayPlan[FAKE_TODAY_ISO] = 'rest'
    S.dayPlan['2026-07-28'] = rid('Leg Day')   // a coach id → a pin, not an override
    let r = call('get_week_plan')
    expect(r.days[0]).toMatchObject({ routine_ids: [], planned_by: 'rest_override' })
    expect(r.days[1].planned_by).toBe('pinned')
    S.queue = null
    S.week = { 1: rid('Push Day') }
    S.dayPlan = { '2026-07-28': rid('Leg Day') }
    r = call('get_week_plan')
    expect(r.days[1]).toMatchObject({ routine_names: ['Leg Day'], planned_by: 'override' })
  })
})

/* ---------- list_workouts ---------- */

describe('list_workouts', () => {
  test('newest first, with computed volume/duration matching hand-calculated values', () => {
    const r = call('list_workouts', {})
    expect(r.returned_count).toBeGreaterThan(0)
    expect(r.total_count).toBeGreaterThanOrEqual(r.returned_count)
    // newest-first check
    const dates = r.workouts.map(w => w.date)
    expect([...dates].sort().reverse()).toEqual(dates)
    // The newest workout is the Friday before the pinned Monday today.
    expect(r.workouts[0].date).toBe(NEWEST_WORKOUT.date)
    expect(r.workouts[0].routine_name).toBe(NEWEST_WORKOUT.name)
    expect(r.workouts[0].volume).toBe(NEWEST_WORKOUT.volume)
    expect(r.workouts[0].sets_done).toBe(NEWEST_WORKOUT.sets_done)
    expect(r.workouts[0].sets_planned).toBe(NEWEST_WORKOUT.sets_total)
    expect(r.workouts[0].sets_ratio).toBe(`${NEWEST_WORKOUT.sets_done}/${NEWEST_WORKOUT.sets_total}`)
    // Past the hour the lib switches format, so the expectation carries the rendered string
    // rather than assuming a "N min" shape that only held while the session was shorter.
    expect(r.workouts[0].duration).toBe(NEWEST_WORKOUT.duration)
    expect(r.workouts[0].bodyweight_at_workout).toBe(NEWEST_WORKOUT.bw)
    r.workouts.forEach(w => {
      expect(w.sets_done).toBeLessThanOrEqual(w.sets_planned)
      expect(typeof w.volume).toBe('number')
      expect(w.sets_ratio).toMatch(/^\d+\/\d+$/)
    })
  })

  // A unilateral set is one row carrying both sides, and setsDone() counts each side that was
  // done, so the planned count has to count sides too — the app pairs it with setUnitsTotal().
  // Counting rows read a fully done per-side session as twice the plan (#691).
  test('a per-side session counts planned sets in the same units as done ones', () => {
    const CURL = '0294'
    const side = rDone => ({
      w: 20, r: 16, done: rDone,
      sides: { L: { w: 20, r: 8, done: true }, R: { w: 20, r: 8, done: rDone } }
    })
    S.workouts = [{
      id: 'w1', d: '2026-07-06', start: Date.parse('2026-07-06T10:00:00'), end: Date.parse('2026-07-06T11:00:00'), name: 'S',
      entries: [{ id: CURL, target: { sets: 3, reps: 8, weight: 20, perSide: true }, sets: [side(true), side(true), side(false)] }]
    }]
    _seedStateForTests(S)
    const listed = call('list_workouts').workouts[0]
    expect(listed.sets_done).toBe(5)
    expect(listed.sets_planned).toBe(6)
    expect(listed.sets_ratio).toBe('5/6')
    expect(call('get_workout', { workout_id: 'w1' }).sets_planned).toBe(6)
  })

  // Equipment per gym (#808): a workout says which gym it was done at, one from before says nothing.
  test('a workout names the gym it was done at', () => {
    const at = d => ({ id: 'g' + d, d, start: Date.parse(d + 'T10:00:00'), end: Date.parse(d + 'T11:00:00'), name: 'S', entries: [] })
    S.workouts = [{ ...at('2026-07-06'), gym: { id: 'eqhome', name: 'Home gym' } }, at('2026-07-03')]
    _seedStateForTests(S)
    const listed = call('list_workouts').workouts
    expect(listed.find(w => w.id === 'g2026-07-06').gym).toBe('Home gym')
    expect(listed.find(w => w.id === 'g2026-07-03').gym).toBe(null)
    expect(call('get_workout', { workout_id: 'g2026-07-06' }).gym).toBe('Home gym')
  })

  test('date range filter narrows results (closed interval, both endpoints inclusive)', () => {
    const all = call('list_workouts')
    expect(all.workouts.length).toBeGreaterThan(2)
    const earliest = all.workouts[all.workouts.length - 1].date
    // closed on both ends — earliest's own date should still appear
    const restricted = call('list_workouts', { from: earliest, to: earliest })
    expect(restricted.returned_count).toBe(1)
    expect(restricted.workouts[0].date).toBe(earliest)
  })

  test('a from > to range yields zero workouts (not an error, not silently everything)', () => {
    const r = call('list_workouts', { from: '2026-07-27', to: '2026-01-01' })
    expect(r.returned_count).toBe(0)
    expect(r.workouts).toEqual([])
    expect(r.total_count).toBeGreaterThan(0)  // total still reflects the real history
  })

  test('respects limit (caps returned_count, never total_count)', () => {
    const r = call('list_workouts', { limit: 3 })
    expect(r.returned_count).toBeLessThanOrEqual(3)
    expect(r.total_count).toBeGreaterThanOrEqual(r.returned_count)
  })

  test('"how many did I do in March" is answerable: matching_count and truncated', () => {
    const wk = (id, d) => ({
      id, d, start: Date.parse(d + 'T10:00:00'), end: Date.parse(d + 'T11:00:00'), name: 'S', routineId: S.routines[0].id,
      entries: [{ id: '0025', target: { sets: 1, reps: 5, weight: 100 }, sets: [{ done: true, w: 100, r: 5 }] }]
    })
    S.workouts = []
    for (let i = 1; i <= 40; i++) S.workouts.push(wk('mar' + i, '2026-03-' + String((i % 28) + 1).padStart(2, '0')))
    for (let i = 1; i <= 300; i++) S.workouts.push(wk('jan' + i, '2026-01-' + String((i % 28) + 1).padStart(2, '0')))
    _seedStateForTests(S)
    const r = call('list_workouts', { from: '2026-03-01', to: '2026-03-31' })
    expect(r.total_count).toBe(340)          // unchanged meaning: all-time, before the filter
    expect(r.matching_count).toBe(40)        // in the range asked for
    expect(r.returned_count).toBe(25)        // and how many came back
    expect(r.truncated).toBe(true)
    expect(r.workouts.every(w => w.date.startsWith('2026-03'))).toBe(true)
    const whole = call('list_workouts', { from: '2026-03-01', to: '2026-03-31', limit: 200 })
    expect(whole.returned_count).toBe(40)
    expect(whole.truncated).toBe(false)
  })
})

/* ---------- get_workout ---------- */

describe('get_workout', () => {
  test('a carry set gives its metres, and each exercise when its first set was ticked', () => {
    const keep = S.workouts
    const at = Date.parse('2026-12-10T10:00:00Z')
    S.workouts = [{ id: 'carry-w', d: '2026-12-10', name: 'Legs', start: at, end: at + 3600e3, entries: [
      { id: '1452', sets: [{ w: 30, r: 15, done: true, at: at + 60e3 }, { w: 30, r: 12, done: true, at: at + 30e3 }] },
      { id: '3576', target: { id: '3576', mode: 'distance', m: 90, sets: 3 }, sets: [{ w: 56, m: 90, done: true, at: at + 600e3 }, { w: 56, m: 90, done: false }] },
    ] }]
    _seedStateForTests(S)
    try {
      const r = call('get_workout', { workout_id: 'carry-w' })
      expect(r.entries[0].first_set_done_at).toBe(new Date(at + 30e3).toISOString())
      expect(r.entries[1].first_set_done_at).toBe(new Date(at + 600e3).toISOString())
      expect(r.entries[1].sets[0]).toMatchObject({ distance_m: 90, w: 56, label: '90 m · 56' })
      expect('distance_m' in r.entries[0].sets[0]).toBe(false)
    } finally {
      S.workouts = keep
      _seedStateForTests(S)
    }
  })

  test('matches the newest workout from list_workouts, every set has a readable label', () => {
    const list = call('list_workouts', {}).workouts
    const w = call('get_workout', { date: list[0].date })
    expect(w.date).toBe(list[0].date)
    expect(w.entries.length).toBe(list[0].exercise_count)
    expect(w.volume).toBe(list[0].volume)
    w.entries.forEach(e => {
      expect(['reps', 'time', 'cardio']).toContain(e.mode)
      e.sets.forEach(s => {
        expect(typeof s.label).toBe('string')
        expect(s.label.length).toBeGreaterThan(0)
      })
    })
  })

  test('throws ENOENT on a date with no workout', () => {
    expect(() => call('get_workout', { date: '1900-01-01' })).toThrow()
  })

  test('two sessions on one day are both reachable, and the date alone never picks one silently', () => {
    // Lifting in the morning, a run in the evening: ordinary, and it used to make the second
    // session unreachable while questions about it were answered with the first one's numbers.
    const day = '2026-07-26'
    S.workouts.push(
      { id: 'w-morning', d: day, name: 'Pull', start: 1000, end: 1000 + 40 * 60000, vol: 0, prs: [], entries: [] },
      { id: 'w-evening', d: day, name: 'Cardio', start: 2000, end: 2000 + 55 * 60000, vol: 0, prs: [], entries: [] }
    )
    _seedStateForTests(S)

    const amb = call('get_workout', { date: day })
    expect(amb.ambiguous).toBe(true)
    expect(amb.workouts.map(w => w.id).sort()).toEqual(['w-evening', 'w-morning'])

    // Each is retrievable by the id the ambiguous answer handed back.
    expect(call('get_workout', { workout_id: 'w-evening' }).routine_name).toBe('Cardio')
    expect(call('get_workout', { workout_id: 'w-morning' }).routine_name).toBe('Pull')
    // And list_workouts carries the id, or nothing above could ask for one.
    expect(call('list_workouts', {}).workouts.every(w => 'id' in w)).toBe(true)
  })

  test('an unknown workout_id is an error, not the wrong workout', () => {
    expect(() => call('get_workout', { workout_id: 'nope' })).toThrow()
    expect(() => call('get_workout', {})).toThrow()
  })

  test('renders reps/time/cardio set labels in the lib format on a synthetic workout', () => {
    // The starter routine has only reps-mode exercises — synthesise a workout that includes a
    // timed plank and a cardio row so the label rendering is actually exercised.
    S.workouts = [{
      id: 'synth-1', d: '2026-07-25', start: 0, end: 1800000, routineId: 'x', name: 'Synth',
      bw: 78, vol: 0, prs: [],
      entries: [
        { id: 'squat', target: { mode: 'reps' }, sets: [{ w: 60, r: 5, done: true }] },
        { id: 'plank', target: { mode: 'time' }, sets: [{ sec: 90, w: 0, done: true }] },
        { id: 'plank-w', target: { mode: 'time' }, sets: [{ sec: 90, w: 20, done: true }] },
        { id: 'row', target: { mode: 'cardio' }, sets: [{ min: 20, speed: 8, done: true }] }
      ]
    }]
    const w = call('get_workout', { date: '2026-07-25' })
    expect(w.entries[0].sets[0].label).toBe('60×5')             // reps
    // 90 sec → 1 min 30 sec → mm:ss label is "1:30" (fmtSec in history.js)
    expect(w.entries[1].sets[0].label).toBe('1:30')             // 90 s in mm:ss, no weight
    expect(w.entries[2].sets[0].label).toBe('1:30 · 20')        // weighted plank
    expect(w.entries[3].sets[0].label).toBe('20 min @ 8 km/h')   // cardio
  })

  test('a set taken to failure says so, in its label and as a flag', () => {
    S.workouts = [{
      id: 'synth-f', d: '2026-07-25', start: 0, end: 1800000, routineId: 'x', name: 'Synth',
      bw: 78, vol: 0, prs: [],
      entries: [{ id: 'squat', target: { mode: 'reps' }, sets: [{ w: 60, r: 5, done: true }, { w: 60, r: 9, done: true, failure: true }] }]
    }]
    const [plain, failed] = call('get_workout', { date: '2026-07-25' }).entries[0].sets
    expect(plain.label).toBe('60×5')
    expect('failure' in plain).toBe(false)
    expect(failed.label).toBe('60×9 F')
    expect(failed.failure).toBe(true)
  })

  test('infers cardio mode from the exercise id when the target has no mode key', () => {
    // Reproduces the review bug: the sheet saves a cardio target as {sets, min, speed} with
    // no mode and no id. modeOf must fall through to isCardio(id), which needs the id on the
    // cfg — entryView has to spread id into the cfg the way every app call site does.
    const CARDIO_ID = EXDB.find(e => e.bp === 'cardio').id
    S.workouts = [{
      id: 'synth-cardio', d: '2026-07-25', start: 0, end: 1800000, routineId: 'x', name: 'Synth',
      bw: 78, vol: 0, prs: [],
      entries: [
        { id: CARDIO_ID, target: { sets: 1, min: 20, speed: 8 }, sets: [{ min: 20, speed: 8, done: true }] }
      ]
    }]
    const w = call('get_workout', { date: '2026-07-25' })
    expect(w.entries[0].mode).toBe('cardio')
    expect(w.entries[0].sets[0].label).toBe('20 min @ 8 km/h')
  })

  test('indexes custom exercises when reading workout entries and set labels', () => {
    S.customEx = [
      { id: 'c-bw', n: 'Ring Dip', custom: true, bp: 'chest', eq: 'body weight' },
      { id: 'c-run', n: 'Hill Sprint', custom: true, bp: 'cardio' },
    ]
    S.workouts = [{
      id: 'w-custom', d: '2026-07-25', start: 0, end: 1800000, routineId: 'x', name: 'Custom',
      bw: 78, vol: 0, prs: [],
      entries: [
        { id: 'c-bw', target: { sets: 2, reps: 10 }, sets: [{ w: 0, r: 10, done: true }] },
        { id: 'c-run', target: { sets: 1, min: 20, speed: 9 }, sets: [{ min: 20, speed: 9, done: true }] },
      ]
    }]
    const w = call('get_workout', { workout_id: 'w-custom' })
    expect(w.entries[0].sets[0].label).toBe('10')
    expect(w.entries[1].mode).toBe('cardio')
    expect(w.entries[1].sets[0].label).toBe('20 min @ 9 km/h')
    expect(exOr('c-bw').missing).toBe(true)
  })
})

/* ---------- get_bodyweight ---------- */

describe('get_bodyweight', () => {
  test('returns weigh-ins with the goal, the latest entry, and exact delta vs goal', () => {
    const r = call('get_bodyweight')
    expect(r.goal).toBe(GOAL_WEIGHT)
    expect(r.entries.length).toBeGreaterThan(0)
    // Newest is the LATEST_BW entry (deterministic from the demo seed at the pinned time).
    expect(r.latest).toBeTruthy()
    expect(r.latest.date).toBe(LATEST_BW.date)
    expect(r.latest.weight).toBe(LATEST_BW.weight)
    expect(r.latest.delta_vs_goal).toBe(LATEST_BW.delta)
    // entries are chronological
    const dates = r.entries.map(e => e.date)
    expect([...dates].sort()).toEqual(dates)
  })

  test('closed date range returns a single matching entry on the boundary', () => {
    const all = call('get_bodyweight')
    expect(all.entries.length).toBeGreaterThan(1)
    const earliest = all.entries[0].date
    const restricted = call('get_bodyweight', { from: earliest, to: earliest })
    expect(restricted.entries.length).toBe(1)
    expect(restricted.entries[0].date).toBe(earliest)
  })

  test('no goal set → delta_vs_goal is null, not NaN, not zero', () => {
    S.targetW = null
    const r = call('get_bodyweight')
    expect(r.goal).toBeNull()
    r.entries.forEach(e => expect(e.delta_vs_goal).toBeNull())
    expect(r.latest.delta_vs_goal).toBeNull()
  })

  // #859: a day with several weigh-ins lists them with their times; its weight is the profile's daily value.
  test('lists a day\'s weigh-ins with their times, and names the daily value', () => {
    S.bodyweight.push({ d: '2099-01-02', w: 80.8, t: 3, ins: [{ id: 'a', at: '07:05', w: 80.2, t: 1 }, { id: 'b', at: '21:40', w: 81.4, t: 3, src: 'hc' }] })
    S.bwDaily = 'avg'
    const r = call('get_bodyweight', { from: '2099-01-02', to: '2099-01-02' })
    expect(r.daily_value).toBe('avg')
    expect(r.entries).toEqual([{ date: '2099-01-02', weight: 80.8, delta_vs_goal: expect.any(Number), readings: [{ time: '07:05', weight: 80.2 }, { time: '21:40', weight: 81.4, source: 'hc' }] }])
    const old = call('get_bodyweight').entries[0]
    expect(old.readings).toHaveLength(1)
    expect(old.readings[0].weight).toBe(old.weight)
  })
})

/* ---------- estimate_1rm ---------- */

describe('estimate_1rm', () => {
  // #2138: a session kept out of progression sets no record here, as in the app (Stats, counted-log.js).
  test('a session kept out of progression is no record, in the table, the best or a workout’s PRs', () => {
    const CURL = LEG_PRESS_ID
    const at = (id, d, w, extra = {}, entry = {}) => ({ id, d, start: Date.parse(d + 'T10:00:00'), end: Date.parse(d + 'T11:00:00'), name: 'S',
      entries: [{ id: CURL, target: { sets: 1, reps: 5 }, sets: [{ w, r: 5, done: true }], ...entry }], ...extra })
    S.workouts = [at('a', '2026-07-01', 100), at('b', '2026-07-03', 200, { prs: [CURL] }, { noProg: true })]
    _seedStateForTests(S)
    expect(call('estimate_1rm', { exercise_id: CURL }).best.w).toBe(100)
    expect(call('estimate_1rm', {}).pr_table.find(p => p.exId === CURL).w).toBe(100)
    expect(call('get_workout', { workout_id: 'b' }).prs).toEqual([])
    expect(call('list_workouts').workouts.find(w => w.id === 'b').prs).toBe(0)
    // nothing counted at all: said as such, not as "every set was above the rep cap"
    // a new copy, as the server's next write is: countedS keeps its answer per copy of the state
    S = { ...S, workouts: [at('b', '2026-07-03', 200, {}, { noProg: true })] }
    _seedStateForTests(S)
    const only = call('estimate_1rm', { exercise_id: CURL })
    expect(only.best).toBeNull()
    expect(only.no_estimate_reason).toMatch(/kept out of progression/)
    // a deload routine's session counts as training in Stats, never as a record
    S = { ...S, routines: [...S.routines, { id: 'dl', name: 'Deload', excludeFromProgression: true, ex: [] }],
      workouts: [at('a', '2026-07-01', 100), at('d', '2026-07-03', 200, { routineIds: ['dl'] }, { noProg: true, rid: 'dl' })] }
    _seedStateForTests(S)
    expect(call('estimate_1rm', { exercise_id: CURL }).best.w).toBe(100)
    // one limb done on a counted row is logged work: the reason is the rep cap, not the exclusion
    const limb = { w: 50, r: 30, done: false, sides: { L: { w: 50, r: 15, done: true }, R: { w: 50, r: 15, done: false } } }
    S = { ...S, workouts: [{ ...at('l', '2026-07-01', 50), entries: [{ id: CURL, target: { sets: 1, reps: 15, perSide: true }, sets: [limb] }] }, at('b', '2026-07-03', 200, {}, { noProg: true })] }
    _seedStateForTests(S)
    expect(call('estimate_1rm', { exercise_id: CURL }).no_estimate_reason).not.toMatch(/kept out of progression/)
  })

  test('PR table across all reps-mode exercises; epley formula is the default', () => {
    const r = call('estimate_1rm', {})
    expect(r.formula).toBe('epley')
    expect(Array.isArray(r.pr_table)).toBe(true)
    expect(r.pr_table.length).toBeGreaterThan(0)
    r.pr_table.forEach(p => {
      expect(typeof p.est).toBe('number')
      expect(p.est).toBeGreaterThan(0)
      expect(typeof p.exName).toBe('string')
      expect(typeof p.exId).toBe('string')   // exId surfaced (regression test for the bug where callers passed exName as id)
    })
    // sort order: descending by est
    for (let i = 1; i < r.pr_table.length; i++) {
      expect(r.pr_table[i].est).toBeLessThanOrEqual(r.pr_table[i - 1].est)
    }
  })

  test('top-of-table values exactly match the hand-computed Epley for the demo seed', () => {
    const r = call('estimate_1rm', {})
    const top = r.pr_table[0]
    // Demo seed's hardest set: sled 45° leg press at 152.5×12 (r=12 hits estimate1RM's REP_CAP).
    expect(top.exId).toBe(LEG_PRESS_ID)
    expect(top.w).toBe(LEG_PRESS_BEST.w)
    expect(top.r).toBe(LEG_PRESS_BEST.r)
    expect(top.est).toBeCloseTo(LEG_PRESS_BEST.epley, 1)
  })

  test('per-exercise trend + best, with formula honours (Epley vs Brzycki numbers diverge)', () => {
    const epley = call('estimate_1rm', { exercise_id: LEG_PRESS_ID, formula: 'epley' })
    expect(epley.exercise.id).toBe(LEG_PRESS_ID)
    expect(epley.formula).toBe('epley')
    expect(Array.isArray(epley.trend)).toBe(true)
    expect(epley.best).toBeTruthy()
    expect(epley.best.w).toBe(LEG_PRESS_BEST.w)
    expect(epley.best.r).toBe(LEG_PRESS_BEST.r)
    expect(epley.best.est).toBeCloseTo(LEG_PRESS_BEST.epley, 1)
    const brz = call('estimate_1rm', { exercise_id: LEG_PRESS_ID, formula: 'brzycki' })
    expect(brz.formula).toBe('brzycki')
    expect(brz.best.est).toBeCloseTo(LEG_PRESS_BEST.brzycki, 1)
    // Distinct formulas must produce distinct estimates for this set.
    expect(epley.best.est).not.toBeCloseTo(brz.best.est, 1)
  })

  // Both halves of this tool are one reading of one history. A unilateral set is a single row
  // carrying both sides, so the row's own `r` is L+R and goes over the rep cap while each side's
  // reps do not; before the PR table asked bestSetOf() the same way the per-exercise answer does,
  // the exercise had a 1RM and no line in the table at the same time.
  test('the PR table and the per-exercise best agree on a per-side exercise', () => {
    const CURL = '0294'
    const side = (w, r, rDone, lDone = true) => ({
      w, r: r * 2, done: lDone && rDone,
      sides: { L: { w, r, done: lDone }, R: { w, r, done: rDone } }
    })
    S.workouts = [{
      id: 'w1', d: '2026-07-06', start: Date.parse('2026-07-06T10:00:00'), end: Date.parse('2026-07-06T11:00:00'), name: 'S',
      entries: [{ id: CURL, target: { sets: 3, reps: 8, weight: 20, perSide: true }, sets: [side(20, 8, true), side(20, 8, true), side(22, 8, false)] }]
    }]
    _seedStateForTests(S)
    const one = call('estimate_1rm', { exercise_id: CURL })
    const row = call('estimate_1rm', {}).pr_table.find(p => p.exId === CURL)
    expect(one.best).toBeTruthy()
    expect(row).toBeTruthy()
    expect(row.est).toBeCloseTo(one.best.est, 3)
    expect(row.w).toBe(one.best.w)
    expect(row.r).toBe(one.best.r)
  })

  // The app keeps an assistance machine out of the estimate, the curve and the strength list
  // (bestSetOf, issue #232): the load is the help you were given, so Epley on it would rise as
  // you got weaker and call that a record. The PR table scanned the rows itself and listed it.
  test('an assistance machine is not in the PR table, the same as in the app', () => {
    const ASSISTED_PULL_UP = '0017'
    S.workouts = [{
      id: 'w1', d: '2026-07-06', start: Date.parse('2026-07-06T10:00:00'), end: Date.parse('2026-07-06T11:00:00'), name: 'S',
      entries: [{ id: ASSISTED_PULL_UP, target: { sets: 2, reps: 8, weight: 30 }, sets: [{ done: true, w: 30, r: 8 }, { done: true, w: 25, r: 8 }] }]
    }]
    _seedStateForTests(S)
    expect(bestSetOf(S.workouts[0].entries[0])).toBeNull()
    expect(call('estimate_1rm', {}).pr_table.find(p => p.exId === ASSISTED_PULL_UP)).toBeUndefined()
    expect(call('estimate_1rm', { exercise_id: ASSISTED_PULL_UP }).best).toBeNull()
  })

  test('excludes custom assisted exercises from estimate_1rm and pr_table', () => {
    S.customEx = [{ id: 'c-dip', n: 'Assisted Dip', custom: true, assisted: true, bp: 'chest' }]
    S.workouts = [{
      id: 'w1', d: '2026-07-06', start: Date.parse('2026-07-06T10:00:00'), end: Date.parse('2026-07-06T11:00:00'), name: 'S',
      entries: [{ id: 'c-dip', target: { id: 'c-dip' }, sets: [{ done: true, w: 30, r: 8 }, { done: true, w: 25, r: 8 }] }]
    }]
    _seedStateForTests(S)
    const one = call('estimate_1rm', { exercise_id: 'c-dip' })
    expect(one.best).toBeNull()
    expect(one.trend).toEqual([])
    expect(call('estimate_1rm', {}).pr_table.find(p => p.exId === 'c-dip')).toBeUndefined()
    expect(exOr('c-dip').missing).toBe(true)
  })

  test('exercises with no reps-mode history get null best + empty trend (not a 0 estimate)', () => {
    S.workouts = []
    _seedStateForTests(S)
    const r = call('estimate_1rm', { exercise_id: LEG_PRESS_ID })
    expect(r.best).toBeNull()
    expect(r.trend).toEqual([])
    const table = call('estimate_1rm', {}).pr_table
    expect(table).toEqual([])
  })

  test('an id that does not exist says so, and is not confused with "never trained"', () => {
    const r = call('estimate_1rm', { exercise_id: 'not-an-exercise-at-all' })
    expect(r.best).toBeNull()
    expect(r.exercise.unknown).toBe(true)
    expect(r.no_estimate_reason).toMatch(/No exercise with id "not-an-exercise-at-all" exists/)
    expect(r.no_estimate_reason).not.toMatch(/No completed sets logged/)
    // a real exercise with no history keeps the answer about the training, not about the id
    S.workouts = []
    _seedStateForTests(S)
    const real = call('estimate_1rm', { exercise_id: LEG_PRESS_ID })
    expect(real.exercise.unknown).toBeUndefined()
    expect(real.no_estimate_reason).toBe('No completed sets logged for this exercise.')
  })

  test('an empty exercise_id is a validation error, not the whole PR table', async () => {
    const { McpServer } = await import('@modelcontextprotocol/sdk/server/mcp.js')
    const { Client } = await import('@modelcontextprotocol/sdk/client/index.js')
    const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js')
    const t = TOOLS.find(x => x.name === 'estimate_1rm')
    const server = new McpServer({ name: 'opengym', version: '0.1.0' })
    server.tool(t.name, t.description, t.schema, async p => ({ content: [{ type: 'text', text: JSON.stringify(t.handler(p || {})) }] }))
    const client = new Client({ name: 'tools-test', version: '1' })
    const [ct, st] = InMemoryTransport.createLinkedPair()
    await Promise.all([server.connect(st), client.connect(ct)])
    const r = await client.callTool({ name: 'estimate_1rm', arguments: { exercise_id: '' } }).then(
      x => ({ ok: !x.isError, text: x.content?.[0]?.text || '' }),
      e => ({ code: e.code, text: String(e.message) })
    )
    expect(r.ok).not.toBe(true)
    expect(String(r.code ?? r.text)).toContain('-32602')
    expect(r.text).not.toContain('pr_table')
  })

  test('a heavy warm-up is never a PR — the table matches the app, which excludes warm-ups', () => {
    // The app scans with bestSetOf(), which skips warm-ups (onerm.js). prTable used to gate on
    // s.done alone, so a ramp row heavier than the work set became a record the coach reported
    // and the athlete never saw — for the same exercise, from the same state.
    S.workouts = [{
      id: 'w-ramp', d: '2026-07-26', name: 'Legs', start: 1000, end: 1000 + 30 * 60000,
      vol: 0, prs: [],
      entries: [{
        id: LEG_PRESS_ID, target: { sets: 2, reps: 5, mode: 'reps' },
        sets: [
          { w: 200, r: 5, done: true, phase: 'warmup' },  // mistyped/greedy ramp row
          { w: 100, r: 5, done: true }                     // the only real work set
        ]
      }]
    }]
    _seedStateForTests(S)

    const app = bestSetOf(S.workouts[0].entries[0])
    expect(app.w).toBe(100)                                // the app ignores the 200 kg warm-up

    const best = call('estimate_1rm', { exercise_id: LEG_PRESS_ID }).best
    expect(best.w).toBe(100)
    expect(best.est).toBeCloseTo(app.est, 1)

    const row = call('estimate_1rm', {}).pr_table.find(p => p.exId === LEG_PRESS_ID)
    expect(row.w).toBe(100)
    expect(row.est).toBeCloseTo(app.est, 1)
  })

  test('a null estimate says which kind of null it is', () => {
    // "Never trained" and "trained, but always above the rep cap" are opposite facts that both
    // arrive as best: null. Undistinguished, the second one reads as the first and an assistant
    // reports "no records" for an exercise in the log every week.
    S.workouts = [{
      id: 'w-highrep', d: '2026-07-26', name: 'Accessories', start: 1000, end: 1000 + 20 * 60000,
      vol: 0, prs: [],
      entries: [{
        id: LEG_PRESS_ID, target: { sets: 2, reps: 20, mode: 'reps' },
        sets: [{ w: 40, r: 20, done: true }, { w: 40, r: 18, done: true }]
      }]
    }]
    _seedStateForTests(S)

    const capped = call('estimate_1rm', { exercise_id: LEG_PRESS_ID })
    expect(capped.best).toBeNull()
    expect(capped.no_estimate_reason).toMatch(/above the \d+-rep cap/)

    // An exercise that genuinely has no sets must not borrow that explanation.
    const never = call('estimate_1rm', { exercise_id: '0684' })
    expect(never.best).toBeNull()
    expect(never.no_estimate_reason).toMatch(/No completed sets/)

    // And the cap is stated on this branch at all, which it never used to be.
    expect(capped.formula_note).toMatch(/Cap at/)
  })

  test('all three formulas are accepted', () => {
    ['epley', 'brzycki', 'lombardi'].forEach(f => {
      const r = call('estimate_1rm', { exercise_id: LEG_PRESS_ID, formula: f })
      expect(r.formula).toBe(f)
      expect(r.best).not.toBeNull()
    })
  })
})

/* ---------- muscle_balance ---------- */

describe('muscle_balance', () => {
  test('reports worked + neglected muscles in head-to-toe order over all time', () => {
    const r = call('muscle_balance', { period: 'all' })
    expect(r.period).toBe('all')
    expect(r.workouts_in_period).toBeGreaterThan(0)
    expect(Array.isArray(r.worked)).toBe(true)
    expect(Array.isArray(r.neglected)).toBe(true)
    expect(r.muscle_order_head_to_toe[0]).toBe('trapezius')
    expect(r.muscle_order_head_to_toe.at(-1)).toBe('tibialis')
    r.worked.forEach(w => {
      expect(w.level).toBeGreaterThanOrEqual(1)
      expect(w.level).toBeLessThanOrEqual(4)
      expect(typeof w.name).toBe('string')
      expect(typeof w.effective_sets).toBe('number')
    })
  })

  test('worked + neglected partition every muscle exactly once', () => {
    const r = call('muscle_balance', { period: 'all' })
    const all = new Set(r.muscle_order_head_to_toe)
    const worked = new Set(r.worked.map(w => w.slug))
    const neg = new Set(r.neglected.map(n => n.slug))
    expect(worked.size + neg.size).toBe(all.size)
    expect([...worked].every(s => all.has(s))).toBe(true)
    expect([...neg].every(s => all.has(s))).toBe(true)
  })

  test('counts custom exercises — they resolve from state, not from the catalogue', () => {
    const total = r => r.worked.reduce((n, w) => n + w.effective_sets, 0)
    const before = call('muscle_balance', { period: 'all' })

    // A custom exercise is absent from EXIDX in this process: the app merges S.customEx in
    // via registerCustom() at store load, the MCP server does not. Its sets used to vanish
    // from the muscle map entirely.
    S.customEx = [{ id: 'cx-hollow-hold', n: 'Hollow hold', bp: 'waist', tg: 'abs' }]
    S.workouts[0].entries.push({
      id: 'cx-hollow-hold',
      sets: [{ sec: 45, done: true }, { sec: 45, done: true }]
    })

    const after = call('muscle_balance', { period: 'all' })
    expect(total(after)).toBeGreaterThan(total(before))
    expect(after.worked.find(w => w.slug === 'abs')?.effective_sets)
      .toBeGreaterThan(before.worked.find(w => w.slug === 'abs')?.effective_sets || 0)
  })

  test('still counts a DELETED custom, from the snapshot left on the entry', () => {
    const total = r => r.worked.reduce((n, w) => n + w.effective_sets, 0)
    const before = total(call('muscle_balance', { period: 'all' }))

    // Exactly what sheets.jsx:421-426 leaves behind when a custom exercise is deleted: the
    // customEx row is gone, the history entry keeps `n` + `muscleSnapshot`. loadOf reads that
    // snapshot off the entry — so nothing may be attached over the top of it.
    S.customEx = []
    S.workouts[0].entries.push({
      id: 'cx-deleted-hold',
      n: 'Hollow hold',
      muscleSnapshot: { n: 'Hollow hold', bp: 'waist', muscleWeights: { abs: 1 } },
      sets: [{ sec: 45, done: true }, { sec: 45, done: true }]
    })

    const after = call('muscle_balance', { period: 'all' })
    expect(total(after)).toBeGreaterThan(before)
    expect(after.worked.find(w => w.slug === 'abs')?.effective_sets).toBeGreaterThan(0)
  })

  test('period windows are inclusive: week ≤ month ≤ all', () => {
    const all = call('muscle_balance', { period: 'all' }).workouts_in_period
    const month = call('muscle_balance', { period: 'month' }).workouts_in_period
    const week = call('muscle_balance', { period: 'week' }).workouts_in_period
    expect(week).toBeLessThanOrEqual(month)
    expect(month).toBeLessThanOrEqual(all)
  })

  test('"last 7 days" is 7 calendar dates, including for workouts that carry no clock', () => {
    // Imported or hand-added sessions have no w.start and fall back to their date at local noon.
    // Against an instant 7x24h back, noon on the 7th day ago is still inside the window, so the
    // week spanned 8 dates.
    const iso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
    S.workouts = Array.from({ length: 40 }, (_, i) => ({
      id: 'd' + i, d: iso(new Date(Date.now() - i * 86400000)),
      entries: [{ id: '0025', sets: [{ done: true, w: 100, r: 5 }] }]
    }))
    _seedStateForTests(S)
    expect(call('muscle_balance', { period: 'week' }).workouts_in_period).toBe(7)
    expect(call('muscle_balance', { period: 'month' }).workouts_in_period).toBe(30)
    // and the reported cutoff is the oldest date in the window
    expect(call('muscle_balance', { period: 'week' }).cutoff_iso).toBe(iso(new Date(Date.now() - 6 * 86400000)))
  })

  // TZ east of Greenwich: there the UTC date of the cutoff instant is a day behind the local one,
  // which is the bug. Node re-reads process.env.TZ, so this block owns its own zone and clock.
  describe('the reported cutoff is a local date, like every other date in this API', () => {
    const TZ = process.env.TZ
    beforeAll(() => { process.env.TZ = 'Asia/Tokyo'; vi.setSystemTime(new Date('2026-07-27T08:00:00')) })
    afterAll(() => { process.env.TZ = TZ; vi.setSystemTime(new Date(FAKE_TODAY_ISO + 'T12:00:00')) })

    // Workouts imported without a clock (no w.start) fall back to their date at local noon, so
    // they are the probe for which calendar dates the window really accepts.
    const dated = (id, iso) => ({ id, d: iso, entries: [{ id: '0025', sets: [{ done: true, w: 100, r: 5 }] }] })
    const dayBefore = iso => {
      const [y, m, d] = iso.split('-').map(Number)
      const p = new Date(y, m - 1, d - 1)
      return p.getFullYear() + '-' + String(p.getMonth() + 1).padStart(2, '0') + '-' + String(p.getDate()).padStart(2, '0')
    }

    for (const period of ['week', 'month']) {
      test(`${period}: cutoff_iso is the first date the filter accepts`, () => {
        const iso = call('muscle_balance', { period }).cutoff_iso
        expect(iso).toMatch(/^\d{4}-\d{2}-\d{2}$/)
        S.workouts = [dated('on-the-cutoff', iso), dated('the-day-before', dayBefore(iso))]
        _seedStateForTests(S)
        const r = call('muscle_balance', { period })
        expect(r.cutoff_iso).toBe(iso)
        expect(r.workouts_in_period).toBe(1)   // the reported day counts; the one before it does not
      })
    }
  })

  test('zero-workout state still returns all 18 muscles as neglected (not empty)', () => {
    S.workouts = []
    const r = call('muscle_balance', { period: 'all' })
    expect(r.workouts_in_period).toBe(0)
    expect(r.worked).toEqual([])
    expect(r.neglected.length).toBe(r.muscle_order_head_to_toe.length)
    expect(r.neglected.length).toBe(21)  // 18 muscles, the shoulder in three heads and the lats on their own since 1.4.5 (#638)
  })
})

/* ---------- shared: no-state fallback ---------- */

describe('shared: no-state fallback', () => {
  test('every tool answers gracefully when state is null (fresh account, never signed in)', () => {
    _seedStateForTests(null)
    // Each tool gets the minimum args its zod schema mandates; under real LLM-client use the
    // SDK rejects missing ones before the handler runs, so we only test the post-validation path.
    const calls = {
      list_routines: {},
      get_routine: { routine_id: '0031' },
      get_week_plan: {},
      list_workouts: {},
      get_workout: { date: '2026-07-26' },
      get_bodyweight: {},
      estimate_1rm: {},
      muscle_balance: { period: 'all' }
    }
    // search_exercises reads the library, which is there without any profile.
    for (const t of TOOLS.filter(t => t.name !== 'search_exercises')) {
      const r = t.handler(calls[t.name] || {})
      expect(r).toHaveProperty('error')
    }
  })

  // Restore state after the no-state detour so a future test that forgets to seed sees the
  // failure rather than inherits null silently.
  afterAll(() => { _seedStateForTests(S = freshState()) })
})

/* ---------- preview_session ---------- */

// The gap this tool exists to close: a routine stores sets/reps/weight, but those are the
// LAST fallback the session builder consults. These tests pin the precedence — progression
// beats the confirmed working weight, which beats the routine's own number — because getting
// it backwards is how a coach ends up telling someone to squat a weight the app never shows.
describe('preview_session', () => {
  const WD = new Date(FAKE_TODAY_ISO + 'T12:00:00').getDay()

  // One routine, one exercise, scheduled for the pinned "today". Nothing from the demo seed,
  // so the arithmetic below is checkable by hand.
  // Linear by default: with progression off the app opens the routine's own numbers (see the
  // two tests at the end), so history-vs-plan precedence is only observable under a policy.
  function only(cfg, { prog = 'linear', workouts = [], exWeights = {}, routine = {} } = {}) {
    S.routines = [{ id: 'r-preview', name: 'Preview', emoji: 'barbell', prog, ex: [cfg], ...routine }]
    S.week = { [WD]: 'r-preview' }
    S.dayPlan = {}
    S.workouts = workouts
    S.exWeights = exWeights
    _seedStateForTests(S)
  }

  // The session builder reads equipment and body part from the global exercise index, which holds
  // no custom exercises here (see customOf in tools.js). A custom leg lift then ramped on the small
  // load step, where the app, which registers its customs, takes the larger one for legs.
  test('a custom leg lift ramps on the same load step as in the app, and the index is left as it was', () => {
    const custom = { id: 'c-hack', n: 'Hack Squat (mine)', bp: 'upper legs', eq: 'barbell', tg: 'quads', sm: [], custom: true }
    S.customEx = [custom]
    only({ id: 'c-hack', sets: 3, reps: 8, weight: 90, warmupSets: 2 }, { prog: 'off' })
    try {
      const r = call('preview_session')
      expect(r.exercises[0].opening_sets.filter(x => x.phase === 'warmup').map(x => x.w)).toEqual([45, 65])
      expect(exOr('c-hack').missing).toBe(true)   // taken back out of the index
    } finally {
      S.customEx = []
      _seedStateForTests(S)
    }
  })

  test('a routine edited in the app for this date only (dayEdits) previews as edited, and get_week_plan names it', () => {
    only({ id: '0025', sets: 3, reps: 8, weight: 60 }, { prog: 'off' })
    S.dayEdits = { [FAKE_TODAY_ISO]: { 'r-preview': { ex: [{ id: '0027', sets: 4, reps: 6, weight: 50 }], at: 1 } } }
    try {
      const r = call('preview_session')
      expect(r.edited_for_day).toBe(true)
      expect(r.exercises.map(e => e.id)).toEqual(['0027'])
      expect(r.exercises[0].opening_sets.filter(x => x.phase !== 'warmup')).toHaveLength(4)
      expect(call('preview_session', { date: '2026-07-30' }).edited_for_day).toBeUndefined()
      expect(call('get_week_plan').days[0].edited_for_day).toEqual(['r-preview'])
      expect(S.routines[0].ex.map(e => e.id)).toEqual(['0025'])
    } finally {
      delete S.dayEdits
      _seedStateForTests(S)
    }
  })

  test('a weight typed for this date only opens as typed, not at what progression has due', () => {
    only({ id: '0025', sets: 3, reps: 8, weight: 60 }, { prog: 'linear' })
    S.dayEdits = { [FAKE_TODAY_ISO]: { 'r-preview': { ex: [{ id: '0025', sets: 3, reps: 8, weight: 42.5 }], at: 1 } } }
    const had = S.workouts
    S.workouts = [{ id: 'w1', d: '2026-07-20', start: 1, routineIds: ['r-preview'], entries: [{ id: '0025', rid: 'r-preview', target: { sets: 3, reps: 8, weight: 100, mode: 'reps' }, planned: { sets: 3, reps: 8, weight: 60 }, sets: [1, 2, 3].map(() => ({ w: 100, r: 8, done: true })) }] }]
    try {
      const [e] = call('preview_session').exercises
      expect(e.opening_sets.filter(x => x.phase !== 'warmup').map(x => x.w)).toEqual([42.5, 42.5, 42.5])
      expect(e.weight_source).toBe('routine_plan')
      expect(call('preview_session', { routine_id: 'r-preview', date: '2026-07-30' }).exercises[0].opening_sets.at(-1).w).toBe(102.5)
    } finally {
      S.workouts = had
      delete S.dayEdits
      _seedStateForTests(S)
    }
  })

  test('triple progression previews its per-set aims and failure plan', () => {
    only({ id: '0025', sets: 3, setsMax: 5, reps: 12, repsMin: 8, weight: 50, lastToFailure: true }, { prog: 'triple' })
    const e = call('preview_session').exercises[0]
    expect(e.prescription).toMatchObject({ kind: 'first', sets: 3, reps: 8, row_reps: [8, 8, 8] })
    expect(e.opening_sets.map(s => s.r)).toEqual([8, 8, 8])
    expect(e.opening_sets.map(s => !!s.failure)).toEqual([false, false, true])
    // The plan line marks a set to failure (history.js failureSuffix): "(+)" when only some sets go there.
    expect(e.planned.summary).toBe('3–5 × 8–12(+) · 50 kg')
  })

  test('a per-side timed hold opens as a left and a right set, and says which is which', () => {
    // buildSets writes a per-side hold as an L row and an R row, each the whole hold. Without the
    // side, one set of a 30 s side stretch read as two identical 30 s sets.
    S.routines = [{ id: 'r-preview', name: 'Preview', emoji: 'barbell', prog: 'off', ex: [
      { id: '0025', sets: 3, reps: 8, weight: 50, restSec: 90 },
      { id: '3544', mode: 'time', sets: 1, sec: 30, side: true },
      { id: '1424', mode: 'time', sets: 1, sec: 35 },
    ] }]
    S.week = { [WD]: 'r-preview' }
    S.dayPlan = {}
    _seedStateForTests(S)
    const [bench, hold, plain] = call('preview_session').exercises
    expect(hold.opening_sets.map(s => [s.phase, s.sec, s.side])).toEqual([['work', 30, 'L'], ['work', 30, 'R']])
    // Only a row with a side says one.
    expect(plain.opening_sets.some(s => 'side' in s)).toBe(false)
    expect(bench.opening_sets.some(s => 'side' in s)).toBe(false)
  })

  test('defaults to the routine scheduled for today', () => {
    only({ id: '0025', sets: 3, reps: 8, weight: 50 })
    const r = call('preview_session')
    expect(r.date).toBe(FAKE_TODAY_ISO)
    expect(r.routine_name).toBe('Preview')
    expect(r.exercises).toHaveLength(1)
    expect(r.exercises[0].name).toBe('barbell bench press')
  })

  test('with no history and no confirmed weight, the routine\'s own number is what opens', () => {
    only({ id: '0025', sets: 3, reps: 8, weight: 50 })
    const e = call('preview_session').exercises[0]
    expect(e.weight_source).toBe('routine_plan')
    expect(e.opening_sets.map(s => s.w)).toEqual([50, 50, 50])
    expect(e.opening_sets.map(s => s.r)).toEqual([8, 8, 8])
    expect(e.differs_from_plan).toBe(false)
    expect(call('preview_session').overridden_count).toBe(0)
  })

  test('a confirmed working weight beats the routine\'s number', () => {
    only({ id: '0025', sets: 2, reps: 8, weight: 50 }, { exWeights: { '0025': { w: 72.5, d: '2026-07-20' } } })
    const e = call('preview_session').exercises[0]
    expect(e.weight_source).toBe('confirmed_weight')
    expect(e.opening_sets.every(s => s.w === 72.5)).toBe(true)
    expect(e.changed).toEqual(['weight'])
  })

  // #988: the confirmed weight is one number for every gym, so an exercise kept per gym opens at the plan.
  test('an exercise kept per gym opens at the routine\'s number, not at a confirmed weight', () => {
    S.exGym = { '0025': { split: true, _ts: 1 } }
    try {
      only({ id: '0025', sets: 2, reps: 8, weight: 50 }, { exWeights: { '0025': { w: 72.5, d: '2026-07-20' } } })
      const e = call('preview_session').exercises[0]
      expect(e.weight_source).toBe('routine_plan')
      expect(e.opening_sets.every(s => s.w === 50)).toBe(true)
    } finally { delete S.exGym }
  })

  test('the progression policy beats both, and its reason is reported', () => {
    // Every rep hit at 60 last time under linear progression → +2.5, regardless of the 100
    // the routine stores.
    only({ id: '0025', sets: 3, reps: 5, weight: 100 }, {
      prog: 'linear',
      exWeights: { '0025': { w: 100, d: '2026-07-20' } },
      workouts: [{
        id: 'w1', d: '2026-07-20', routineId: 'r-preview', name: 'Preview',
        entries: [{
          id: '0025',
          target: { id: '0025', sets: 3, reps: 5, weight: 60 },
          sets: [{ w: 60, r: 5, done: true }, { w: 60, r: 5, done: true }, { w: 60, r: 5, done: true }]
        }]
      }]
    })
    const out = call('preview_session')
    const e = out.exercises[0]
    expect(e.prescription.kind).toBe('up')
    expect(e.weight_source).toBe('progression')
    expect(e.opening_sets.every(s => s.w === 62.5)).toBe(true)
    expect(e.prescription.why).toMatch(/Every rep last time/)
    expect(e.changed).toEqual(['weight'])

    expect(out.overridden_count).toBe(1)
    expect(out.overridden[0]).toMatchObject({
      name: 'barbell bench press', planned_weight: 100, opening_weight: 62.5
    })
    expect(out.overridden[0].reason).toMatch(/Every rep last time/)
  })

  const fiveLastTime = [{
    id: 'w1', d: '2026-07-20', routineId: 'r-preview', name: 'Preview',
    entries: [{
      id: '0025',
      target: { id: '0025', sets: 2, reps: 5, weight: 60 },
      sets: [{ w: 60, r: 5, done: true }, { w: 60, r: 5, done: true }]
    }]
  }]

  test('reps are the routine\'s own by default, whatever was logged last time', () => {
    only({ id: '0025', sets: 2, reps: 12, weight: 60 }, { workouts: fiveLastTime })
    const out = call('preview_session')
    const e = out.exercises[0]
    expect(out.starts_from).toBe('plan')
    expect(e.opening_sets.map(s => s.r)).toEqual([12, 12])
    expect(e.reps_source).toBe('routine_plan')
    expect(e.changed).not.toContain('reps')
  })

  test('reps carry from the last session when the profile starts planned sessions from it', () => {
    only({ id: '0025', sets: 2, reps: 12, weight: 60 }, { workouts: fiveLastTime })
    S.startFrom = 'last'
    _seedStateForTests(S)
    const out = call('preview_session')
    const e = out.exercises[0]
    expect(out.starts_from).toBe('last_session')
    expect(e.opening_sets.map(s => s.r)).toEqual([5, 5])   // not the 12 the routine stores
    expect(e.reps_source).toBe('last_session')
    expect(e.changed).toContain('reps')
  })

  test('a skill ladder\'s first session opens at the bottom of the range, and says the policy set it (#1436)', () => {
    only({ id: '0662', sets: 3, reps: 12, repsMin: 5, weight: 0, bodyweight: true, prog: 'ladder' })
    const e = call('preview_session').exercises[0]
    expect(e.prescription.kind).toBe('first')
    expect(e.opening_sets.map(s => s.r)).toEqual([5, 5, 5])
    expect(e.reps_source).toBe('progression')
    expect(e.changed).toContain('reps')
  })

  test('the weight comes from this routine\'s own last session, not another routine\'s (#216)', () => {
    only({ id: '0025', sets: 2, reps: 10, weight: 60 }, {
      workouts: [
        { id: 'w1', d: '2026-07-20', routineIds: ['r-preview'], name: 'Preview', entries: [{ id: '0025', rid: 'r-preview', target: { sets: 2, reps: 10, weight: 60 }, sets: [{ w: 60, r: 10, done: true }, { w: 60, r: 10, done: true }] }] },
        { id: 'w2', d: '2026-07-22', routineIds: ['r-light'], name: 'Light', entries: [{ id: '0025', rid: 'r-light', target: { sets: 2, reps: 15, weight: 40 }, sets: [{ w: 40, r: 15, done: true }, { w: 40, r: 15, done: true }] }] },
      ]
    })
    const e = call('preview_session').exercises[0]
    expect(e.opening_sets.map(s => [s.w, s.r])).toEqual([[62.5, 10], [62.5, 10]])
    expect(e.weight_source).toBe('progression')
  })

  test('an edited routine restarts from its new reps, and says why (#275)', () => {
    only({ id: '0025', sets: 2, reps: 10, weight: 60 }, {
      workouts: [{
        id: 'w1', d: '2026-07-20', routineIds: ['r-preview'], name: 'Preview',
        entries: [{
          id: '0025', rid: 'r-preview',
          planned: { sets: 2, reps: 15, weight: 60 },
          target: { sets: 2, reps: 15, weight: 60 },
          sets: [{ w: 60, r: 15, done: true }, { w: 60, r: 15, done: true }]
        }]
      }]
    })
    const e = call('preview_session').exercises[0]
    expect(e.prescription.kind).toBe('hold')
    expect(e.prescription.why).toBe('Plan changed, so starting from your new target.')
    expect(e.opening_sets.map(s => [s.w, s.r])).toEqual([[60, 10], [60, 10]])
    expect(e.reps_source).toBe('routine_plan')
    expect(e.differs_from_plan).toBe(false)
  })

  test('planned drop sets show up on the opening rows', () => {
    only({ id: '0025', sets: 2, reps: 10, weight: 50, intensifier: { type: 'dropset', count: 1, pct: 20 } })
    const e = call('preview_session').exercises[0]
    expect(e.opening_sets.every(s => s.type === 'dropset')).toBe(true)
  })

  test('an explicit routine_id overrides the schedule', () => {
    only({ id: '0025', sets: 3, reps: 8, weight: 50 })
    const other = { id: 'r-other', name: 'Other', prog: 'off', ex: [{ id: '0043', sets: 5, reps: 5, weight: 80 }] }
    S.routines.push(other)
    _seedStateForTests(S)
    expect(call('preview_session', { routine_id: 'r-other' }).routine_name).toBe('Other')
  })

  test('a rest day returns no exercises rather than an error', () => {
    only({ id: '0025', sets: 3, reps: 8, weight: 50 })
    S.week = {}
    _seedStateForTests(S)
    const r = call('preview_session')
    expect(r.rest_day).toBe(true)
    expect(r.exercises).toEqual([])
  })

  test('with progression off the routine\'s own numbers open, whatever history says (matches session-start.js)', () => {
    only({ id: '0025', sets: 3, reps: 8, weight: 50 }, {
      prog: 'off',
      exWeights: { '0025': { w: 72.5, d: '2026-07-20' } },
      workouts: [{
        id: 'w1', d: '2026-07-20', routineId: 'r-preview', name: 'Preview',
        entries: [{ id: '0025', target: { id: '0025', sets: 3, reps: 5, weight: 60 }, sets: [{ w: 60, r: 5, done: true }] }]
      }]
    })
    const out = call('preview_session')
    const e = out.exercises[0]
    expect(e.prescription.kind).toBe('off')
    expect(e.opening_sets.map(s => [s.w, s.r])).toEqual([[50, 8], [50, 8], [50, 8]])
    expect(e.weight_source).toBe('routine_plan')
    expect(e.reps_source).toBe('routine_plan')
    expect(e.differs_from_plan).toBe(false)
    expect(out.overridden_count).toBe(0)
  })

  test('progression off under "start from your last session" reports last time as the source (#217)', () => {
    only({ id: '0025', sets: 2, reps: 8, weight: 50 }, {
      prog: 'off',
      workouts: [{
        id: 'w1', d: '2026-07-20', routineId: 'r-preview', name: 'Preview',
        entries: [{ id: '0025', target: { id: '0025', sets: 2, reps: 8, weight: 50 }, sets: [{ w: 60, r: 6, done: true }, { w: 60, r: 6, done: true }] }]
      }]
    })
    S.startFrom = 'last'
    _seedStateForTests(S)
    try {
      const e = call('preview_session').exercises[0]
      expect(e.prescription.kind).toBe('off')
      expect(e.opening_sets.map(s => [s.w, s.r])).toEqual([[60, 6], [60, 6]])
      expect(e.weight_source).toBe('last_session')
      expect(e.reps_source).toBe('last_session')
    } finally {
      delete S.startFrom
      _seedStateForTests(S)
    }
  })

  test('a deload routine (excludeFromProgression) opens its own numbers even under a policy', () => {
    only({ id: '0025', sets: 3, reps: 5, weight: 50 }, {
      prog: 'linear', routine: { excludeFromProgression: true },
      workouts: [{
        id: 'w1', d: '2026-07-20', routineId: 'r-preview', name: 'Preview',
        entries: [{ id: '0025', target: { id: '0025', sets: 3, reps: 5, weight: 60 }, sets: [{ w: 60, r: 5, done: true }, { w: 60, r: 5, done: true }, { w: 60, r: 5, done: true }] }]
      }]
    })
    const e = call('preview_session').exercises[0]
    expect(e.prescription.kind).toBe('off')
    expect(e.opening_sets.every(s => s.w === 50 && s.r === 5)).toBe(true)
    expect(e.weight_source).toBe('routine_plan')
  })

  test('a timed exercise that progressed is listed as overridden too', () => {
    only({ id: '0025', mode: 'time', sets: 3, sec: 30, inc: 10 }, {
      prog: 'time',
      workouts: [{
        id: 'w1', d: '2026-07-20', routineId: 'r-preview', name: 'Preview',
        entries: [{ id: '0025', target: { id: '0025', mode: 'time', sets: 3, sec: 30 }, sets: [{ sec: 45, done: true }, { sec: 45, done: true }, { sec: 45, done: true }] }]
      }]
    })
    const out = call('preview_session')
    const e = out.exercises[0]
    expect(e.prescription.kind).toBe('up')
    expect(e.changed).toEqual(['sec'])
    expect(e.differs_from_plan).toBe(true)
    expect(out.overridden[0].opening_sec).toBeGreaterThan(30)
  })

  test('an unknown routine_id is an error, not an empty session', () => {
    only({ id: '0025', sets: 3, reps: 8, weight: 50 })
    expect(() => call('preview_session', { routine_id: 'nope' })).toThrow(/no routine with id/)
  })

  test('keeps custom exercises indexed through preview mapping and formats distance and mph cardio labels', () => {
    S.customEx = [{ id: 'c-run', n: 'Hill Sprint', custom: true, bp: 'cardio' }]
    S.unit = 'lb'
    S.speedUnit = 'mph'
    S.routines = [{
      id: 'r-preview', name: 'Preview', emoji: 'barbell', prog: 'off',
      ex: [
        { id: 'c-run', sets: 1 },
        { id: '1234', mode: 'distance', sets: 3, m: 40, weight: 50 },
        { id: '3666', mode: 'cardio', sets: 1, min: 20, speed: 9.66 },
      ]
    }]
    S.week = { [WD]: 'r-preview' }
    S.dayPlan = {}
    S.workouts = []
    S.exWeights = {}
    _seedStateForTests(S)
    const out = call('preview_session')
    expect(out.exercises[0].mode).toBe('cardio')
    expect(out.exercises[1].planned.summary).toBe('3 × 40 m · 50 lb')
    expect(out.exercises[2].planned.summary).toBe('1 × 20 min @ 6 mph')
    expect(out.exercises[2].opening_sets[0].label).toBe('20 min @ 6 mph')
    expect(exOr('c-run').missing).toBe(true)
  })
})

/* ---------- a workout's photos and videos ---------- */

// workouts[].media — progress photos and form-check clips — are the owner's own files. The MCP
// bridge answers from the same state file, so it must not pass on a single hash, poster or even
// the key: an LLM client has nothing to do with them.
describe('workout photos and videos never leave through MCP', () => {
  const HASH = 'a1'.repeat(32), POSTER = 'b2'.repeat(32)
  test('no tool answer carries them', () => {
    for (const w of S.workouts) {
      w.media = [{ kind: 'video', hash: HASH, mime: 'video/mp4', size: 900000, width: 720, height: 1280, dur: 9, codec: 'avc1', poster: { hash: POSTER, mime: 'image/webp', size: 9000, width: 270, height: 480 }, at: 1 }]
    }
    _seedStateForTests(S)
    const newest = call('list_workouts', {}).workouts[0]
    const answers = [
      call('list_workouts', {}),
      call('get_workout', newest.id ? { workout_id: newest.id } : { date: newest.date }),
      call('muscle_balance', { period: 'all' }),
      call('muscle_balance', { period: 'month' }),
    ]
    for (const a of answers) {
      const json = JSON.stringify(a)
      for (const leak of [HASH, POSTER, '"media"', '"poster"', 'video/mp4']) expect(json).not.toContain(leak)
    }
  })
})

/* ---------- the documented `to` default ---------- */

describe('`to` defaults to today, as documented', () => {
  test('a workout and a weigh-in dated in the future are not "the most recent"', () => {
    // Another device with a wrong clock writes a 2099 row. Both tools document `to` as
    // "Defaults to today" and had no default at all, so that row was listed first and read as
    // the latest weight.
    S.workouts.push({ id: 'w-future', d: '2099-01-01', name: 'Time Machine', routineId: S.routines[0].id, start: 1, end: 2, entries: [] })
    S.bodyweight.push({ d: '2099-01-01', w: 1 })
    _seedStateForTests(S)
    const lw = call('list_workouts')
    expect(lw.workouts.map(w => w.date)).not.toContain('2099-01-01')
    expect(lw.workouts[0].date).toBe(NEWEST_WORKOUT.date)
    const bw = call('get_bodyweight')
    expect(bw.entries.map(e => e.date)).not.toContain('2099-01-01')
    expect(bw.latest.date).toBe(LATEST_BW.date)
    expect(bw.latest.weight).toBe(LATEST_BW.weight)
    // …and asking for them explicitly still works
    expect(call('list_workouts', { to: '2099-12-31' }).workouts[0].date).toBe('2099-01-01')
    expect(call('get_bodyweight', { to: '2099-12-31' }).latest.date).toBe('2099-01-01')
  })
})

/* ---------- argument validation at the real SDK boundary ---------- */

// Driven through McpServer + an in-memory transport with the registration loop from src/index.js,
// because the thing under test is what zod does to the arguments BEFORE a handler ever runs.
describe('date arguments must be dates the calendar has', () => {
  let client

  beforeAll(async () => {
    const { McpServer } = await import('@modelcontextprotocol/sdk/server/mcp.js')
    const { Client } = await import('@modelcontextprotocol/sdk/client/index.js')
    const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js')
    const server = new McpServer({ name: 'opengym', version: '0.1.0' })
    for (const t of TOOLS) {
      server.tool(t.name, t.description, t.schema, async (params) => {
        try {
          return { content: [{ type: 'text', text: JSON.stringify(t.handler(params || {}), null, 2) }] }
        } catch (err) {
          return { isError: true, content: [{ type: 'text', text: `${err.code || 'ERROR'}: ${err.message}` }] }
        }
      })
    }
    client = new Client({ name: 'tools-test', version: '1' })
    const [ct, st] = InMemoryTransport.createLinkedPair()
    await Promise.all([server.connect(st), client.connect(ct)])
  })

  const shot = (name, args) => client.callTool({ name, arguments: args }).then(
    r => ({ ok: !r.isError, text: r.content?.[0]?.text || '' }),
    e => ({ rejected: true, code: e.code, message: String(e.message) })
  )

  test('February 30th is refused, not answered for March 2nd', async () => {
    for (const [tool, args] of [
      ['preview_session', { date: '2026-02-30' }],
      ['get_workout', { date: '2026-02-30' }],
      ['list_workouts', { from: '2026-13-45' }],
      ['list_workouts', { to: '0000-00-00' }],
      ['get_bodyweight', { to: '2026-02-30' }],
      ['get_bodyweight', { from: '2025-02-29' }]      // 2024 had one, 2025 did not
    ]) {
      const r = await shot(tool, args)
      const where = `${tool} ${JSON.stringify(args)}`
      // The SDK answers an invalid-params rejection either as a throw or as an error result
      // carrying the same code; both are the -32602 the client sees, neither runs the handler.
      expect(r.ok, `${where} must be refused`).not.toBe(true)
      expect(String(r.code ?? r.text), where).toContain('-32602')
      expect(String(r.message ?? r.text), where).toMatch(/not a date the calendar has|must be YYYY-MM-DD/)
    }
  })

  test('real dates, including a leap day, still get through', async () => {
    for (const args of [{ from: '2026-02-28', to: '2026-07-27' }, { from: '2024-02-29' }]) {
      const r = await shot('list_workouts', args)
      expect(r.rejected).toBeUndefined()
      expect(r.ok).toBe(true)
    }
  })
})

/* ---------- get_programme (#159) ---------- */

describe('get_programme', () => {
  const block = () => ({ id: 'P', name: 'Block', at: 1, days: { 1: [S.routines[0].id] }, weeks: [{ rpe: 7, t: { '0025': { pct: 75 } } }, { deload: true }] })

  test('lists the programmes and nothing running by default', () => {
    S.programmes = { P: block() }
    _seedStateForTests(S)
    const r = call('get_programme')
    expect(r.running).toBeNull()
    expect(r.programmes).toHaveLength(1)
    expect(r.programmes[0]).toMatchObject({ id: 'P', weeks: 2, schedule: { kind: 'weekdays', days: { Monday: ['Push Day'] } } })
    expect(r.programmes[0].week_targets[0]).toEqual({ deload: false, rpe: 7, targets: [{ exercise_id: '0025', exercise_name: 'barbell bench press', routine_id: null, pct_1rm: 75, rpe: null }] })
  })

  test('the running one: its week and this week\'s targets, and preview_session opens at them', () => {
    S.programmes = { P: block() }
    S.week = { 1: [S.routines[0].id] }
    S.programme = { id: 'P', startedOn: FAKE_TODAY_ISO, cycle: 1, bump: 0, saved: { week: {} } }
    _seedStateForTests(S)
    const r = call('get_programme')
    expect(r.running).toMatchObject({ id: 'P', week: 1, weeks: 2, paused: false, done: false })
    expect(r.running.this_week.rpe).toBe(7)
    const bench = call('preview_session').exercises.find(e => e.id === '0025')
    expect(bench.prescription).toMatchObject({ kind: 'programme', programme: { week: 1, weeks: 2, pct_1rm: 75, target_rpe: 7 } })
    expect(bench.weight_source).toBe('programme')
    expect(bench.reps_source).toBe('routine_plan')
  })

  test('a profile without programmes answers empty', () => {
    const r = call('get_programme')
    expect(r).toMatchObject({ running: null, programmes: [] })
  })
})

/* ---------- form videos (v1.4.4): a count, never the videos ---------- */

describe('get_workout and form videos', () => {
  const HASH = 'ab'.repeat(32)
  const POSTER = 'cd'.repeat(32)
  const ref = { kind: 'video', hash: HASH, mime: 'video/mp4', size: 4000000, width: 720, height: 1280, dur: 9, poster: { hash: POSTER, mime: 'image/webp', size: 9000, width: 270, height: 480 }, at: 1 }
  test('says how many sets were filmed, and nothing else about them', () => {
    const w = S.workouts.find(x => x.d === NEWEST_WORKOUT.date)
    w.entries[0].sets[0].media = [ref]
    w.entries[1].sets[1].media = [{ ...ref, hash: 'ef'.repeat(32), local: true }]
    _seedStateForTests(S)
    const out = call('get_workout', { workout_id: w.id })
    expect(out.form_videos).toBe(2)
    expect(out.entries[0].form_videos).toBe(1)
    expect(out.entries[1].form_videos).toBe(1)
    const text = JSON.stringify(out)
    for (const leak of [HASH, POSTER, 'ef'.repeat(32), 'video/mp4', '"media"']) expect(text).not.toContain(leak)
    // And the summaries do not mention them at all.
    expect(JSON.stringify(call('list_workouts', {}))).not.toContain(HASH)
  })
  test('a workout without any has no form_videos field', () => {
    const w = S.workouts.find(x => x.d === NEWEST_WORKOUT.date)
    const out = call('get_workout', { workout_id: w.id })
    expect('form_videos' in out).toBe(false)
    expect(out.entries.every(e => !('form_videos' in e))).toBe(true)
  })
})

/* ---------- a note on one set (v1.4.5) ---------- */

describe('get_workout set notes', () => {
  test('a set with a note carries it, one without has no note field', () => {
    const w0 = S.workouts.find(w => (w.entries || []).some(e => (e.sets || []).length > 1))
    const prev = w0.entries[0].sets[0].note
    w0.entries[0].sets[0].note = '  grip slipped '
    _seedStateForTests(S)
    try {
      const w = call('get_workout', { workout_id: w0.id })
      expect(w.entries[0].sets[0].note).toBe('grip slipped')
      expect('note' in w.entries[0].sets[1]).toBe(false)
    } finally {
      if (prev === undefined) delete w0.entries[0].sets[0].note; else w0.entries[0].sets[0].note = prev
      _seedStateForTests(S)
    }
  })
})

describe('search_exercises (sub-connect-146)', () => {
  test('finds catalogue exercises with ids, filters by body part and equipment, and is allowed to any reading token', async () => {
    const { searchExercises } = await import('../src/tools.js')
    const { toolAllowed } = await import('../src/server.js')
    const r = searchExercises.handler({ query: 'barbell bench press', limit: 5 })
    expect(r.exercises.length).toBeGreaterThan(0)
    expect(r.exercises[0].id).toBeTruthy()
    expect(r.exercises[0].name).toMatch(/bench press/)
    const legs = searchExercises.handler({ body_part: 'upper legs', equipment: 'body weight', limit: 50 })
    expect(legs.exercises.every(e => e.body_part === 'upper legs' && /body weight/.test(e.equipment))).toBe(true)
    expect(toolAllowed('search_exercises', { workouts: 'off', plans: 'view' })).toBe(true)
    expect(toolAllowed('search_exercises', { workouts: 'view', plans: 'off' })).toBe(true)
    expect(toolAllowed('search_exercises', { workouts: 'off', plans: 'off', bodyweight: 'view' })).toBe(false)
  })
})

/* ---------- list_favourites (idea and first version by @mark-major in #1577) ---------- */

describe('list_favourites', () => {
  afterAll(() => { _seedStateForTests(S = freshState()) })
  test('the starred exercises in star order, merges followed once, gone ones marked, own ones flagged', async () => {
    const { listFavourites } = await import('../src/tools.js')
    const { toolAllowed } = await import('../src/server.js')
    _seedStateForTests(S = {
      ...freshState(),
      customEx: [{ id: 'c_band_row', n: 'band row at the door', bp: 'back', tg: 'lats', eq: 'band', custom: true }],
      exMerged: { '0027': { into: '0025', at: 1 } },
      favEx: ['0031', 'c_band_row', '0025', '0027', 'no-such-id', 42],
    })
    const r = listFavourites.handler({})
    expect(r.exercises.map(e => e.id)).toEqual(['0031', 'c_band_row', '0025', 'no-such-id'])
    expect(r.total).toBe(4)
    expect(r.exercises[0]).toMatchObject({ id: '0031', name: exOr('0031').n, body_part: exOr('0031').bp })
    expect(r.exercises[1]).toMatchObject({ name: 'band row at the door', own: true })
    expect(r.exercises[3].missing).toBe(true)
    expect(r.exercises[0].missing).toBeUndefined()
    expect(toolAllowed('list_favourites', { workouts: 'view', plans: 'off' })).toBe(true)
    expect(toolAllowed('list_favourites', { workouts: 'off', plans: 'view' })).toBe(true)
    expect(toolAllowed('list_favourites', { workouts: 'off', plans: 'off', bodyweight: 'view' })).toBe(false)
  })
  test('nothing starred is an empty list, and no profile is the usual error', async () => {
    const { listFavourites } = await import('../src/tools.js')
    _seedStateForTests(S = { ...freshState(), favEx: undefined })
    expect(listFavourites.handler({})).toEqual({ total: 0, exercises: [] })
    _seedStateForTests(null)
    expect(listFavourites.handler({})).toHaveProperty('error')
  })
})

/* ---------- muscle_balance: a window of dates (#1099, the idea of @danpetrv's #1099) ---------- */

describe('muscle_balance from/to', () => {
  const iso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
  const daysAgo = n => iso(new Date(Date.now() - n * 86400000))
  const seed = () => {
    S.workouts = Array.from({ length: 20 }, (_, i) => ({ id: 'd' + i, d: daysAgo(i), entries: [{ id: '0025', sets: [{ done: true, w: 100, r: 5 }] }] }))
    _seedStateForTests(S)
  }
  test('a past window counts its own whole days, both ends included', () => {
    seed()
    const r = call('muscle_balance', { from: daysAgo(13), to: daysAgo(7) })
    expect(r.workouts_in_period).toBe(7)
    expect(r).toMatchObject({ from: daysAgo(13), to: daysAgo(7), cutoff_iso: daysAgo(13) })
    expect(r.period).toBeUndefined()
    expect(r.worked.length).toBeGreaterThan(0)
  })
  test('from alone runs to today and agrees with period week; to alone has no lower bound', () => {
    seed()
    expect(call('muscle_balance', { from: daysAgo(6) }).workouts_in_period).toBe(call('muscle_balance', { period: 'week' }).workouts_in_period)
    const upTo = call('muscle_balance', { to: daysAgo(10) })
    expect(upTo.workouts_in_period).toBe(10)
    expect(upTo.cutoff_iso).toBeNull()
  })
  test('the window is checked: one of period or dates, and from before to', () => {
    seed()
    expect(() => call('muscle_balance', {})).toThrow(/period/)
    expect(() => call('muscle_balance', { period: 'week', from: daysAgo(3) })).toThrow(/not both/)
    expect(() => call('muscle_balance', { from: daysAgo(1), to: daysAgo(3) })).toThrow(/after/)
  })
})

/* ---------- get_measurements (#1205, the idea of @aleixalonso's #1205) ---------- */

describe('get_measurements', () => {
  const seed = () => {
    S.customMeasurements = [{ id: 'cm1', name: 'Neck relaxed', unit: 'in' }, { id: 'cm2', name: 'Grip', unit: 'kg' }, { id: 'cm3', name: 'Sleep score', unit: 'none' }]
    S.measurements = [
      { d: '2026-07-01', waist: 86.4, bodyFat: 18.2, bpSys: 128, bpDia: 82, other: [{ id: 'cm1', name: 'Neck relaxed', value: 38.1, unit: 'in' }, { id: 'cm3', value: 7 }] },
      { d: '2026-07-10', waist: 85.1, note: 'after the holidays', other: [{ id: 'cm2', value: 41.5, unit: 'kg' }] },
      // A second row for the same day: one check-in, folded the way the screen folds it.
      { d: '2026-07-10', chest: 101 },
      { d: '2026-07-20', waist: 84.0, bodyFat: 17.5 },
    ]
    _seedStateForTests(S)
  }
  test('entries per day, units and labels per field, the change over the window', () => {
    seed()
    const r = call('get_measurements')
    expect(r.count).toBe(3)
    expect(r.entries.map(e => e.date)).toEqual(['2026-07-01', '2026-07-10', '2026-07-20'])
    expect(r.entries[1]).toEqual({ date: '2026-07-10', values: { chest: 101, waist: 85.1, 'other:cm2': 41.5 }, note: 'after the holidays' })
    expect(r.units).toMatchObject({ waist: 'cm', bodyFat: '%', bpSys: 'mmHg', 'other:cm1': 'cm', 'other:cm2': 'kg', 'other:cm3': null })
    expect(r.labels).toMatchObject({ waist: 'Waist', bodyFat: 'Body fat', 'other:cm1': 'Neck relaxed' })
    expect(r.change.waist).toEqual({ from: { date: '2026-07-01', value: 86.4 }, to: { date: '2026-07-20', value: 84 }, delta: -2.4 })
    expect(r.change.bodyFat.delta).toBe(-0.7)
    expect(r.change.chest).toBeUndefined()   // one reading is no change
    expect(r.latest).toEqual({ date: '2026-07-20', values: { waist: 84, bodyFat: 17.5 } })
    // Absent, not 0, where nothing was measured.
    expect('bodyFat' in r.entries[1].values).toBe(false)
  })
  test('a window and a choice of fields, by key or by name', () => {
    seed()
    const r = call('get_measurements', { from: '2026-07-05', to: '2026-07-15', fields: ['waist', 'grip'] })
    expect(r.entries).toEqual([{ date: '2026-07-10', values: { waist: 85.1, 'other:cm2': 41.5 }, note: 'after the holidays' }])
    expect(r.fields).toEqual(['waist', 'other:cm2'])
  })
  test('nothing in the window says so; from after to is refused', () => {
    seed()
    expect(call('get_measurements', { from: '2099-01-01' })).toMatchObject({ count: 0, entries: [], latest: null, note: expect.any(String) })
    expect(() => call('get_measurements', { from: '2026-07-10', to: '2026-07-01' })).toThrow(/after/)
  })
})

/* ---------- notes and attached media (#1585) ---------- */

describe('get_workout notes and attached media (#1585)', () => {
  const ref = h => ({ kind: 'image', hash: h.repeat(32), mime: 'image/webp', size: 90000, width: 720, height: 960, at: 1 })
  test('the session note, each exercise note with its pin, and a count of the photos', () => {
    const w0 = S.workouts.find(w => (w.entries || []).length > 1)
    w0.note = '  Gym was packed  '
    w0.entries[0].note = 'Swapped for the plate-loaded row machine'
    w0.entries[0].notePin = true
    w0.entries[1].note = 'RIR 0'
    delete w0.entries[1].notePin
    w0.media = [ref('a1'), ref('c3'), ref('a1')]
    _seedStateForTests(S)
    const w = call('get_workout', { workout_id: w0.id })
    expect(w.note).toBe('Gym was packed')
    expect(w.entries[0]).toMatchObject({ note: 'Swapped for the plate-loaded row machine', note_pinned: true })
    expect(w.entries[1].note).toBe('RIR 0')
    expect('note_pinned' in w.entries[1]).toBe(false)
    // The same file twice is one photo, as the app shows it; nothing to fetch it by.
    expect(w.attached_media).toBe(2)
    const json = JSON.stringify(w)
    for (const leak of ['a1a1a1', 'c3c3c3', '"media"', 'image/webp']) expect(json).not.toContain(leak)
  })
  test('blank notes and no media add no fields', () => {
    const w0 = S.workouts.find(w => (w.entries || []).length > 0)
    w0.note = '   '
    w0.entries[0].note = ''
    w0.entries[0].notePin = true
    delete w0.media
    _seedStateForTests(S)
    const w = call('get_workout', { workout_id: w0.id })
    expect('note' in w).toBe(false)
    expect('note' in w.entries[0]).toBe(false)
    expect('note_pinned' in w.entries[0]).toBe(false)
    expect('attached_media' in w).toBe(false)
  })
})

/* ---------- heart rate and per-set timestamps (#1837) ---------- */

describe('get_workout tick times and heart rate (#1837)', () => {
  test('a set carries its tick time and reading; the session its window and hr', () => {
    const w0 = S.workouts.find(w => (w.entries || []).some(e => (e.sets || []).length > 1))
    const [s0, s1] = w0.entries[0].sets
    s0.at = 1764885600000
    s0.hr = { avg: 132.4, max: 151.6 }
    delete s1.at; delete s1.hr
    w0.start = 1764885000000
    w0.end = 1764889200000
    w0.hr = { avg: 118, max: 158, src: 'watch', n: 640 }
    _seedStateForTests(S)
    const w = call('get_workout', { workout_id: w0.id })
    expect(w.entries[0].sets[0]).toMatchObject({ at: 1764885600000, hr: { avg: 132, max: 152 } })
    expect('at' in w.entries[0].sets[1]).toBe(false)
    expect('hr' in w.entries[0].sets[1]).toBe(false)
    expect(w).toMatchObject({ started_at: 1764885000000, finished_at: 1764889200000, hr: { avg: 118, max: 158, src: 'watch', n: 640 } })
  })
  test('an implausible reading is dropped, as the app drops it', () => {
    const w0 = S.workouts.find(w => (w.entries || []).some(e => (e.sets || []).length > 0))
    w0.entries[0].sets[0].hr = { avg: 300, max: 310 }
    w0.hr = { avg: 150, max: 120 }
    _seedStateForTests(S)
    const w = call('get_workout', { workout_id: w0.id })
    expect('hr' in w.entries[0].sets[0]).toBe(false)
    expect('hr' in w).toBe(false)
  })
})

/* ---------- per side and bodyweight in get_routine (#1614) ---------- */

describe('get_routine says per side and bodyweight (#1614)', () => {
  test('a per-side slot reads as the total with the split, a bodyweight one as such', () => {
    const cfg = S.routines[0].ex[0]
    Object.assign(cfg, { mode: 'reps', sets: 3, reps: 24, repsMin: 16, side: true, bodyweight: true, weight: 10, inc: 2.5 })
    delete cfg.pyramid
    _seedStateForTests(S)
    const ex = call('get_routine', { routine_id: S.routines[0].id }).exercises[0]
    expect(ex).toMatchObject({ side: true, reps: 24, reps_min: 16, reps_per_side: 12, bodyweight: true, weight: 10, increment: 2.5 })
    expect(ex.summary).toMatch(/side/)
    delete cfg.side
    cfg.bodyweight = false
    _seedStateForTests(S)
    const off = call('get_routine', { routine_id: S.routines[0].id }).exercises[0]
    expect(off.side).toBeUndefined()
    expect(off.bodyweight).toBe(false)
  })
})

/* ---------- routine folders (#1740) ---------- */

describe('list_routines and get_routine say the folder (#1740)', () => {
  test('each routine\'s folder in Plan\'s spelling, and the folders in use', () => {
    S.routines[0].folder = 'ABF'
    if (S.routines[1]) S.routines[1].folder = ' abf '
    if (S.routines[2]) S.routines[2].folder = ''
    _seedStateForTests(S)
    const list = call('list_routines')
    expect(list.folders).toEqual(['ABF'])
    expect(list.routines[0].folder).toBe('ABF')
    if (S.routines[1]) expect(list.routines[1].folder).toBe('ABF')
    if (S.routines[2]) expect(list.routines[2].folder).toBeNull()
    expect(call('get_routine', { routine_id: S.routines[0].id }).folder).toBe('ABF')
  })
})

/* ---------- warm-ups in get_routine (#1631) ---------- */

describe('get_routine says a slot\'s warm-ups in the shape the routine tools take them (#1631)', () => {
  test('own, auto, the older count, and the setting', () => {
    const cfg = S.routines[0].ex[0]
    Object.assign(cfg, { mode: 'reps', sets: 3, reps: 5, weight: 100, warmup: 'own', warmupRows: [{ wb: true, r: 10 }, { wp: 50, r: 5 }, { wp: 75, r: 3 }] })
    delete cfg.pyramid
    const read = () => { _seedStateForTests(S); return call('get_routine', { routine_id: S.routines[0].id }).exercises[0].warmups }
    expect(read()).toEqual({ mode: 'own', sets: [{ bar: true, reps: 10 }, { percent: 50, reps: 5, about: 50 }, { percent: 75, reps: 3, about: 75 }], summary: 'Bar × 10 · 50% × 5 · 75% × 3' })
    // An assistance machine's weight is help: a warm-up has more of it, and no bar.
    const { id, weight } = cfg
    Object.assign(cfg, { id: '1431', weight: 28 })
    expect(read().sets).toEqual([{ percent: 50, reps: 5, about: 42 }, { percent: 75, reps: 3, about: 35 }])
    Object.assign(cfg, { id, weight })
    cfg.warmup = 'auto'
    expect(read()).toEqual({ mode: 'auto' })
    delete cfg.warmup; cfg.warmupRows = []; cfg.warmupSets = 2
    expect(read()).toEqual({ mode: 'count', count: 2 })
    delete cfg.warmupSets
    expect(read().mode).toBe('setting')
  })
})

describe('estimate_1rm: the profile\'s formula and the range (#823-#825)', () => {
  test('follows the formula picked in Settings unless the call names one', () => {
    S.oneRmFormula = 'brzycki'
    _seedStateForTests(S)
    const r = call('estimate_1rm', { exercise_id: LEG_PRESS_ID })
    expect(r.formula).toBe('brzycki')
    expect(r.best.est).toBeCloseTo(LEG_PRESS_BEST.brzycki, 1)
    expect(call('estimate_1rm', { exercise_id: LEG_PRESS_ID, formula: 'epley' }).formula).toBe('epley')
  })
  test('takes every formula the app has, weighted included', () => {
    const t = TOOLS.find(x => x.name === 'estimate_1rm')
    for (const f of ['epley', 'brzycki', 'lombardi', 'oconner', 'mayhew', 'wathan', 'lander', 'weighted']) {
      expect(z.object(t.schema).safeParse({ formula: f }).success).toBe(true)
    }
    expect(z.object(t.schema).safeParse({ formula: 'guess' }).success).toBe(false)
    expect(call('estimate_1rm', { exercise_id: LEG_PRESS_ID, formula: 'weighted' }).best.est).toBeGreaterThan(0)
  })
  test('every estimate carries low and high around it', () => {
    const one = call('estimate_1rm', { exercise_id: LEG_PRESS_ID })
    expect(one.best.low).toBeLessThan(one.best.est)
    expect(one.best.high).toBeGreaterThan(one.best.est)
    for (const p of call('estimate_1rm', {}).pr_table) {
      expect(p.low).toBeLessThanOrEqual(p.est)
      expect(p.high).toBeGreaterThanOrEqual(p.est)
      if (p.r === 1) expect([p.low, p.high]).toEqual([p.est, p.est])
    }
  })
})

/* ---------- blocks in get_routine and preview_session ---------- */

// The workout screen groups a routine into blocks: consecutive exercises sharing a superset id,
// done in rounds, under the name the group was given; a group with circuit settings runs in the
// circuit player. Without blocks a planned session read back as a flat list of exercises.
describe('get_routine and preview_session group a session into blocks', () => {
  const WD = new Date(FAKE_TODAY_ISO + 'T12:00:00').getDay()
  const seed = (ex, { prog = 'off', workouts } = {}) => {
    S.routines = [{ id: 'r-blocks', name: 'Blocks', emoji: 'barbell', prog, ex }]
    S.week = { [WD]: 'r-blocks' }
    S.dayPlan = {}
    S.exWeights = {}
    if (workouts) S.workouts = workouts
    _seedStateForTests(S)
  }
  const views = () => [call('get_routine', { routine_id: 'r-blocks' }), call('preview_session')]

  test('each block has the name it was given, its rounds and its exercises', () => {
    const circuit = { mode: 'circuit', rounds: 2, gap: 5 }
    seed([
      { id: '1368', sg: 'sg-w', mode: 'time', sets: 2, sec: 35, sgCircuit: circuit, sgName: 'Warm-up', sgRest: 15 },
      { id: '1460', sg: 'sg-w', mode: 'time', sets: 2, sec: 45, sgCircuit: circuit, sgName: 'Warm-up', sgRest: 15 },
      { id: '0042', mode: 'reps', sets: 3, reps: 6, weight: 60 },
      { id: '0289', sg: 'sg-m', mode: 'reps', sets: 3, reps: 10, weight: 25 },
      { id: '0652', sg: 'sg-m', mode: 'reps', sets: 3, reps: 8 },
      { id: '1512', sg: 'sg-c', mode: 'time', sets: 2, sec: 35, sgName: 'Cool-down' },
      { id: '1424', sg: 'sg-c', mode: 'time', sets: 1, sec: 35, sgName: 'Cool-down' },
    ])
    for (const view of views()) {
      expect(view.blocks).toEqual([
        { name: 'Warm-up', circuit: 'circuit', rounds: 2, exercise_positions: [1, 2] },
        { name: null, circuit: null, rounds: 3, exercise_positions: [3] },
        { name: null, circuit: null, rounds: 3, exercise_positions: [4, 5] },
        { name: 'Cool-down', circuit: null, rounds: 2, exercise_positions: [6, 7] },
      ])
    }
    // A rest day has no session: no blocks either.
    S.week = {}
    _seedStateForTests(S)
    expect(call('preview_session')).toMatchObject({ rest_day: true, blocks: [], exercises: [] })
  })

  test('a lone exercise is no group, so a name it still carries is no block name; a one-movement circuit is one', () => {
    seed([
      { id: '0042', sg: 'sg-gone', mode: 'reps', sets: 3, reps: 6, sgName: 'Left over' },
      { id: '0289', sg: 'sg-e', mode: 'reps', sets: 10, reps: 5, sgCircuit: { mode: 'emom', every: 60, count: 10 }, sgName: 'Finisher' },
    ])
    for (const view of views()) {
      expect(view.blocks.map(b => [b.name, b.circuit])).toEqual([[null, null], ['Finisher', 'emom']])
    }
  })

  test('a block on the clock says its mode, and the rounds the player runs', () => {
    // A run/walk level step rewrites only the circuit (level 2 is 7 rounds) and leaves each
    // member's sets at the 8 of level 1: the player runs 7. An AMRAP runs to its time cap, and an
    // EMOM of 10 intervals over two exercises is 5 rounds of each.
    seed([
      { id: '1368', sg: 'sg-a', mode: 'time', sets: 1, sec: 35, sgCircuit: { mode: 'amrap', cap: 600 } },
      { id: '1460', sg: 'sg-a', mode: 'time', sets: 1, sec: 45, sgCircuit: { mode: 'amrap', cap: 600 } },
      { id: '0042', sg: 'sg-b', mode: 'reps', sets: 8, reps: 6, sgCircuit: { mode: 'intervals', work: 20, rest: 10, rounds: 8 } },
      { id: '0652', sg: 'sg-b', mode: 'reps', sets: 8, reps: 6, sgCircuit: { mode: 'intervals', work: 20, rest: 10, rounds: 8 } },
      { id: '1512', sg: 'sg-r', mode: 'time', sets: 8, sec: 90, sgCircuit: { mode: 'intervals', program: 'runwalk', level: 2, n: 0 } },
      { id: '0025', sg: 'sg-e', mode: 'reps', sets: 10, reps: 5, sgCircuit: { mode: 'emom', every: 60, count: 10 } },
      { id: '0739', sg: 'sg-e', mode: 'reps', sets: 10, reps: 8, sgCircuit: { mode: 'emom', every: 60, count: 10 } },
      { id: '0289', mode: 'reps', sets: 3, reps: 10 },
    ])
    for (const view of views()) {
      expect(view.blocks.map(b => [b.circuit, b.rounds])).toEqual([['amrap', null], ['intervals', 8], ['intervals', 7], ['emom', 5], [null, 3]])
    }
  })

  test('preview_session counts the work sets the session opens with, not the routine\'s stored sets', () => {
    // Triple progression adds a set once every set reached the top of the range, up to setsMax:
    // the session opens with 4 sets while the routine still stores 3. Warm-up rows are no rounds.
    const cfg = { id: '0025', sets: 3, setsMax: 5, reps: 12, repsMin: 8, weight: 50, warmupSets: 2 }
    seed([cfg], {
      prog: 'triple',
      workouts: [{ id: 'w1', d: '2026-07-20', routineId: 'r-blocks', name: 'Blocks', entries: [{ id: '0025', target: { ...cfg }, sets: [12, 12, 12].map(r => ({ w: 50, r, done: true })) }] }],
    })
    const [routine, preview] = views()
    expect(preview.exercises[0].opening_sets.filter(s => s.phase === 'work')).toHaveLength(4)
    expect(preview.exercises[0].opening_sets.some(s => s.phase === 'warmup')).toBe(true)
    expect(preview.blocks[0].rounds).toBe(4)
    expect(routine.blocks[0].rounds).toBe(3)
  })

  test('a per-side timed hold is one round, though it opens as a left row and a right row', () => {
    seed([
      { id: '3544', sg: 'sg-c', mode: 'time', sets: 1, sec: 30, side: true, sgName: 'Cool-down' },
      { id: '1424', sg: 'sg-c', mode: 'time', sets: 1, sec: 35, sgName: 'Cool-down' },
    ])
    const preview = call('preview_session')
    expect(preview.exercises[0].opening_sets).toHaveLength(2)
    expect(preview.blocks).toEqual([{ name: 'Cool-down', circuit: null, rounds: 1, exercise_positions: [1, 2] }])
  })
})

/* ---------- the note on a slot of the routine, and the session note in list_workouts ---------- */

test('get_routine and preview_session give the note on each slot, only when it has one', () => {
  const [a, b] = S.routines[0].ex
  a.note = '  Set 1 left, set 2 right  '
  _seedStateForTests(S)
  const args = { routine_id: S.routines[0].id }
  for (const view of [call('get_routine', args), call('preview_session', args)]) {
    expect(view.exercises.find(x => x.id === a.id).note).toBe('Set 1 left, set 2 right')
    expect('note' in view.exercises.find(x => x.id === b.id)).toBe(false)
  }
})

test('list_workouts carries the session note and counts the exercises that have one', () => {
  const [a, b] = S.routines[0].ex
  const entry = (id, note) => ({ id, target: { mode: 'reps', sets: 1 }, note, sets: [{ w: 60, r: 5, done: true }] })
  S.workouts.push({ id: 'w-noted', d: '2026-07-26', routineId: S.routines[0].id, name: 'Noted', start: 1000, end: 1000 + 30 * 60000, prs: [], note: '  Gym was packed  ', entries: [entry(a.id, 'go a notch narrower'), entry(b.id, '  ')] })
  _seedStateForTests(S)
  const rows = call('list_workouts', {}).workouts
  expect(rows.find(w => w.id === 'w-noted')).toMatchObject({ note: 'Gym was packed', exercise_notes: 1 })
  const plain = rows.find(w => w.id !== 'w-noted')
  expect('note' in plain || 'exercise_notes' in plain).toBe(false)
})
