import assert from 'node:assert/strict'
import { test } from 'vitest'
import { assignWeekday, overrideDay, planView, upsertRoutine } from '../src/plan-tools.js'

function profile() {
  return { routines: [{ id: 'push', name: 'Push', ex: [] }], week: {}, dayPlan: {}, customEx: [] }
}

test('assign and clear a weekday', () => {
  const S = profile()
  const set = assignWeekday(S, 'monday', 'push')
  assert.equal(set.weekday, 1)
  assert.deepEqual(S.week[1], ['push'])
  assignWeekday(S, 1, 'rest')
  assert.equal(S.week[1], undefined)
})

test('override one date and clear it', () => {
  const S = profile()
  overrideDay(S, '2026-11-10', 'push')
  assert.equal(S.dayPlan['2026-11-10'], 'push')
  overrideDay(S, '2026-11-10', 'rest')
  assert.equal(S.dayPlan['2026-11-10'], 'rest')
  overrideDay(S, '2026-11-10', 'clear')
  assert.equal(S.dayPlan['2026-11-10'], undefined)
})

test('unknown routine is refused', () => {
  assert.throws(() => assignWeekday(profile(), 2, 'missing'), /no routine/)
})

test('save a routine from a library id', () => {
  const S = profile()
  const saved = upsertRoutine(S, {
    name: 'Lower',
    exercises: [{ exercise: '0032', sets: 3, reps: 5, weight: 100 }],
  })
  assert.equal(saved.saved, true)
  assert.equal(S.routines.at(-1).name, 'Lower')
  assert.equal(S.routines.at(-1).ex[0].reps, 5)
  assert.equal(S.routines.at(-1).ex[0].weight, 100)
  const again = upsertRoutine(S, {
    name: 'lower',
    exercises: [{ exercise: saved.exercises[0].id, sets: 4, reps: 3, weight: 110 }],
  })
  assert.equal(again.routine_id, saved.routine_id)
  assert.equal(S.routines.filter(r => r.name.toLowerCase() === 'lower').length, 1)
  assert.equal(S.routines.at(-1).ex[0].sets, 4)
})

test('an ambiguous exercise saves nothing', () => {
  const S = profile()
  const out = upsertRoutine(S, { name: 'X', exercises: [{ exercise: 'press' }] })
  assert.equal(out.saved, false)
  assert.ok(out.problems[0].candidates.length > 1)
  assert.equal(S.routines.length, 1)
})

test('cardio minutes and speed are stored, not the 20 min / speed 8 default', () => {
  const S = profile()
  const saved = upsertRoutine(S, {
    name: 'Run',
    exercises: [{ exercise: '2259', mode: 'cardio', sets: 1, duration: 45, speed: 10, incline: 2 }],
  })
  assert.equal(saved.saved, true)
  assert.equal(saved.exercises[0].mode, 'cardio')
  assert.equal(saved.exercises[0].minutes, 45)
  assert.equal(saved.exercises[0].speed, 10)
  assert.equal(saved.exercises[0].incline, 2)
  const slot = S.routines.at(-1).ex[0]
  assert.equal(slot.mode, 'cardio')
  assert.equal(slot.min, 45)
  assert.equal(slot.speed, 10)
  assert.equal(slot.reps, undefined)
})

test('plan view names the weekday', () => {
  const S = profile()
  assignWeekday(S, 'friday', 'push')
  const view = planView(S)
  assert.equal(view.week.friday[0].name, 'Push')
})
