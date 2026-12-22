// Integration tests for plan and record tools alongside the existing MCP tools.
import { test, expect } from 'vitest'
import { ALL_TOOLS, buildServer, toolAllowed } from '../src/server.js'
import { appendLoggedWorkout, buildLoggedWorkout } from '../../frontend/src/lib/log-workout.ts'
import { addWeighIn } from '../../frontend/src/lib/weigh-ins.js'
import { correctWorkout, deleteBodyweight, profileView } from '../src/record-tools.js'

const PLAN_AND_RECORD = [
  'read_plan', 'assign_weekday', 'override_day', 'save_routine',
  'read_profile', 'delete_bodyweight', 'correct_workout', 'delete_workout',
  'set_day_note', 'log_measurement', 'save_programme', 'control_programme', 'set_profile',
]

test('every tool name is served once', () => {
  const names = ALL_TOOLS.map(t => t.name)
  expect(new Set(names).size).toBe(names.length)
})

test('plan and record tools sit next to existing routine and workout tools', () => {
  const names = ALL_TOOLS.map(t => t.name)
  for (const n of [...PLAN_AND_RECORD, 'log_workout', 'create_routine', 'update_routine', 'delete_routine', 'log_bodyweight', 'search_exercises']) {
    expect(names).toContain(n)
  }
})

test('a paired session gets every tool; a scoped token gets none of the plan/record tools', () => {
  for (const n of PLAN_AND_RECORD) expect(toolAllowed(n, null)).toBe(true)
  const scopes = { workouts: 'apply', plans: 'apply', bodyweight: 'apply' }
  for (const n of PLAN_AND_RECORD) expect(toolAllowed(n, scopes)).toBe(false)
  expect(toolAllowed('log_bodyweight', scopes)).toBe(true)
  expect(toolAllowed('log_bodyweight', { workouts: 'apply' })).toBe(false)
  expect(ALL_TOOLS.filter(t => t.name === 'log_bodyweight')).toHaveLength(1)
  expect(() => buildServer()).not.toThrow()
})

const NOW = Date.parse('2026-11-15T12:00:00')
const fresh = () => ({ unit: 'kg', workouts: [], customEx: [], routines: [] })

test('correct_workout replaces a session with cardio in it', () => {
  const S = fresh()
  const built = buildLoggedWorkout(S, {
    date: '2026-11-12',
    start: '16:00',
    durationMin: 70,
    exercises: [{ exercise: '2258', sets: [{ minutes: 60, speed: 4.5 }] }],
  }, { now: NOW })
  expect(built.problems).toBeUndefined()
  appendLoggedWorkout(S, built, { now: NOW })
  const out = correctWorkout(S, {
    workout_id: built.workout.id,
    exercises: [
      { exercise: '2258', sets: [{ minutes: 61, speed: 4.57, incline: 10 }] },
      { exercise: '0032', sets: [{ reps: 5, weight: 100 }, { reps: 5, weight: 100 }, { reps: 5, weight: 100 }] },
    ],
  }, NOW)
  expect(out.saved).toBe(true)
  const w = S.workouts.find(x => x.id === out.workout_id)
  expect(w.d).toBe('2026-11-12')
  expect(w.entries[0].sets[0]).toMatchObject({ min: 61, incline: 10 })
  expect(w.entries[1].sets).toHaveLength(3)
})

test('read_profile exposes reading_id and delete_bodyweight removes the reading by that id', () => {
  const S = { unit: 'kg', bodyweight: [], workouts: [], routines: [] }
  addWeighIn(S, { d: '2026-12-12', at: '08:00', w: 77.9, t: NOW })
  const view = profileView(S, { from: '2026-12-12', to: '2026-12-12' })
  const rid = view.bodyweight[0].readings[0].reading_id
  expect(typeof rid).toBe('string')
  const gone = deleteBodyweight(S, { date: '2026-12-12', reading_id: rid }, NOW)
  expect(gone.deleted).toBe(true)
  expect(S.bodyweight).toHaveLength(0)
})
