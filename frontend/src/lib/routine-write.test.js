import { describe, test, expect, afterEach } from 'vitest'
import { registerCustom } from './exercises.js'
import { createRoutine, updateRoutine, removeRoutine, weekdaysOf, routineWeekdays } from './routine-write.js'

const base = () => ({
  unit: 'kg',
  routines: [{ id: 'r1', name: 'Push', emoji: 'figureStrength', ex: [
    { id: '0025', sets: 4, reps: 6, weight: 80, mode: 'reps', restSec: 180, prog: 'double', warmups: [{ pct: 50, r: 8 }] },
    { id: '0025', sets: 2, reps: 12, weight: 60, mode: 'reps', note: 'back-off' },
  ] }],
  week: { 1: 'r1', 4: ['r1', 'x2'] },
  dayPlan: { '2026-11-10': 'r1', '2026-11-11': 'x2' },
})

describe('createRoutine', () => {
  test('what the editor would build, plus what was said', () => {
    const S = base()
    const r = createRoutine(S, { name: 'Legs', exercises: [{ exercise: 'squat', sets: 5, reps: 5, weight: 100, rest_sec: 150 }, { exercise: 'plank', seconds: 60 }], weekdays: ['tuesday', 5] }, { id: 'n1' })
    expect(r.problems).toBeUndefined()
    expect(r.routine).toEqual({ id: 'n1', name: 'Legs', emoji: 'figureStrength', ex: [
      { id: '0043', sets: 5, reps: 5, weight: 100, mode: 'reps', restSec: 150 },
      { id: '0463', sets: 3, sec: 60, weight: 0, mode: 'time', bodyweight: true },
    ] })
    expect(S.routines).toHaveLength(2)
    expect(S.week).toEqual({ 1: 'r1', 2: ['n1'], 4: ['r1', 'x2'], 5: ['n1'] })
  })
  test('weights in the other unit are stored in the profile\'s', () => {
    const S = { ...base(), unit: 'kg' }
    const r = createRoutine(S, { name: 'X', unit: 'lb', exercises: [{ exercise: 'squat', weight: 225 }] })
    expect(r.routine.ex[0].weight).toBe(102.1)
  })
  test('every problem at once, and nothing changed', () => {
    const S = base()
    const before = JSON.stringify(S)
    const r = createRoutine(S, { name: 'Push', exercises: [{ exercise: 'lever chest press' }, { exercise: 'squat', reps: 5, seconds: 30 }, { exercise: 'squat', sets: 99 }], weekdays: ['someday'] })
    expect(r.routine).toBeUndefined()
    expect(r.problems.map(p => p.field)).toEqual(['name', 'exercises[0].exercise', 'exercises[1]', 'exercises[2].sets', 'weekdays'])
    expect(r.problems[1].candidates.length).toBeGreaterThan(1)
    expect(JSON.stringify(S)).toBe(before)
  })
  test('cardio takes no reps or seconds', () => {
    expect(createRoutine(base(), { name: 'C', exercises: [{ exercise: 'treadmill', reps: 10 }] }).problems[0].problem).toMatch(/minutes/)
    expect(createRoutine(base(), { name: 'C', exercises: [{ exercise: 'treadmill' }] }).routine.ex[0]).toMatchObject({ id: '3666', min: 20 })
  })
  test('create_custom makes the exercise once, as log_workout does, and plans it', () => {
    const S = base()
    const r = createRoutine(S, { name: 'Baseline', exercises: [
      { exercise: 'Tindeq 20 mm HC max (L)', create_custom: true, body_part: 'lower arms', sets: 3, seconds: 5 },
      { exercise: 'tindeq 20 mm hc max (l)', create_custom: true, sets: 1, seconds: 5 },
      { exercise: 'squat', create_custom: true },
    ] }, { id: 'n1' })
    expect(r.problems).toBeUndefined()
    expect(r.created).toHaveLength(1)
    const own = r.created[0]
    expect(own).toMatchObject({ n: 'Tindeq 20 mm HC max (L)', custom: true, eq: 'custom', bp: 'lower arms' })
    expect(own.id).toMatch(/^mc/)
    expect(S.customEx).toEqual([own])
    expect(r.routine.ex.map(e => e.id)).toEqual([own.id, own.id, '0043'])
    expect(r.routine.ex[0]).toMatchObject({ sets: 3, sec: 5, mode: 'time' })
  })
  test('create_custom needs a body part it can read or is told, never cardio, and changes nothing on a problem', () => {
    const S = base()
    const before = JSON.stringify(S)
    const vague = createRoutine(S, { name: 'X', exercises: [{ exercise: 'Frobnicator', create_custom: true }, { exercise: 'Frobnicator 2', create_custom: true, body_part: 'back' }] })
    expect(vague.problems.map(p => p.field)).toEqual(['exercises[0].body_part'])
    expect(createRoutine(S, { name: 'X', exercises: [{ exercise: 'Frobnicator', create_custom: true, body_part: 'cardio' }] }).problems[0].problem).toMatch(/cardio/)
    expect(createRoutine(S, { name: 'X', exercises: [{ exercise: 'Frobnicator' }] }).problems[0].field).toBe('exercises[0].exercise')
    expect(createRoutine(S, { name: 'X', exercises: [{ exercise: 'pull up', create_custom: true, body_part: 'back' }] }).problems[0].candidates.map(c => c.id)).toEqual(expect.arrayContaining(['0652', '0841']))
    expect(JSON.stringify(S)).toBe(before)
  })
})

describe('updateRoutine', () => {
  test('keeps what a slot had that the edit does not mention, slot by slot', () => {
    const S = base()
    const r = updateRoutine(S, 'r1', { exercises: [{ exercise: '0025', sets: 5 }, { exercise: 'bench press', reps: 15 }, { exercise: 'dumbbell curl' }] })
    expect(r.problems).toBeUndefined()
    expect(r.routine.ex[0]).toEqual({ id: '0025', sets: 5, reps: 6, weight: 80, mode: 'reps', restSec: 180, prog: 'double', warmups: [{ pct: 50, r: 8 }] })
    expect(r.routine.ex[1]).toEqual({ id: '0025', sets: 2, reps: 15, weight: 60, mode: 'reps', note: 'back-off' })
    expect(r.routine.ex[2]).toMatchObject({ id: '0294', sets: 3, reps: 10 })
    expect(r.routine.emoji).toBe('figureStrength')
    expect(S.week).toEqual(base().week, 'weekdays untouched without weekdays')
  })
  test('rename, append, and move to other weekdays', () => {
    const S = base()
    const r = updateRoutine(S, 'r1', { name: 'Push heavy', add_exercises: [{ exercise: 'plank' }], weekdays: ['wednesday'] })
    expect(r.routine.name).toBe('Push heavy')
    expect(r.routine.ex.map(e => e.id)).toEqual(['0025', '0025', '0463'])
    expect(S.week).toEqual({ 3: ['r1'], 4: ['x2'] })
    expect(routineWeekdays(S, 'r1')).toEqual(['wednesday'])
  })
  test('an unknown routine, a taken name', () => {
    expect(updateRoutine(base(), 'nope', { name: 'A' }).problems[0].field).toBe('routine_id')
    const S = base(); S.routines.push({ id: 'r2', name: 'Pull', ex: [] })
    expect(updateRoutine(S, 'r1', { name: 'pull' }).problems[0].problem).toMatch(/another routine/)
  })
  test('add_exercises can make an exercise of the user\'s own, and finds it the next time', () => {
    const S = base()
    const r = updateRoutine(S, 'r1', { add_exercises: [{ exercise: '10/3 hang test 20 mm', create_custom: true, body_part: 'lower arms', reps: 8 }] })
    expect(r.created).toHaveLength(1)
    expect(r.routine.ex.at(-1)).toMatchObject({ id: r.created[0].id, reps: 8 })
    const again = updateRoutine(S, 'r1', { add_exercises: [{ exercise: '10/3 hang test 20 mm', create_custom: true }] })
    expect(again.created).toEqual([])
    expect(S.customEx).toHaveLength(1)
  })
  test('a name longer than the 80 characters kept is still one exercise, in one call and the next', () => {
    const S = base()
    const long = 'Tindeq ' + 'x'.repeat(100)
    const r = updateRoutine(S, 'r1', { add_exercises: [{ exercise: long, create_custom: true, body_part: 'lower arms' }, { exercise: long, create_custom: true }] })
    expect(r.created).toHaveLength(1)
    expect(updateRoutine(S, 'r1', { add_exercises: [{ exercise: long, create_custom: true }] }).created).toEqual([])
    expect(S.customEx).toHaveLength(1)
    expect(S.routines[0].ex.slice(-3).map(e => e.id)).toEqual(Array(3).fill(S.customEx[0].id))
  })
})

describe('the user\'s own cardio exercise, indexed as the app and the MCP routine tools have it', () => {
  afterEach(() => registerCustom([]))
  test('planned in minutes; an old slot planned as reps stays editable as reps', () => {
    const bike = { id: 'cBike', n: 'Assault bike sprints', bp: 'cardio', eq: 'stationary bike', custom: true }
    const S = { ...base(), customEx: [bike] }
    registerCustom(S.customEx)
    const r = createRoutine(S, { name: 'Bike', exercises: [{ exercise: 'cBike' }] }, { id: 'n1' })
    expect(r.routine.ex[0]).toMatchObject({ id: 'cBike', min: expect.any(Number) })
    expect(createRoutine(S, { name: 'Bike 2', exercises: [{ exercise: 'cBike', reps: 12 }] }).problems[0].problem).toMatch(/minutes/)
    S.routines.push({ id: 'old', name: 'Old', ex: [{ id: 'cBike', sets: 3, reps: 10, weight: 0, mode: 'reps' }] })
    expect(updateRoutine(S, 'old', { exercises: [{ exercise: 'cBike', reps: 12 }] }).routine.ex[0]).toMatchObject({ reps: 12, mode: 'reps' })
  })
})

describe('removeRoutine', () => {
  test('off every weekday and date, the other routines stay', () => {
    const S = base()
    const r = removeRoutine(S, 'r1')
    expect(r.routine.name).toBe('Push')
    expect(S.routines).toEqual([])
    expect(S.week).toEqual({ 4: ['x2'] })
    expect(S.dayPlan).toEqual({ '2026-11-11': 'x2' })
    expect(removeRoutine(S, 'r1').problems).toBeTruthy()
  })
})

test('weekdaysOf', () => {
  expect(weekdaysOf(['Monday', 0, 'monday'])).toEqual({ days: [0, 1] })
  expect(weekdaysOf([7]).problem).toBeTruthy()
  expect(weekdaysOf('monday').problem).toBeTruthy()
})
