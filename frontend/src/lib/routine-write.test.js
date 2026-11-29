import { describe, test, expect } from 'vitest'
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
})

describe('warm-ups', () => {
  test('a list becomes the slot\'s own block, each load a percent of the work weight', () => {
    const S = base()
    const r = updateRoutine(S, 'r1', { exercises: [
      { exercise: '0025', warmups: [{ bar: true, reps: 10 }, { weight: 40, reps: 5 }, { percent: 75, reps: 3 }] },
      { exercise: '0025' },
    ] })
    expect(r.problems).toBeUndefined()
    expect(r.routine.ex[0]).toMatchObject({ warmup: 'own', warmupRows: [{ wb: true, r: 10 }, { wp: 50, r: 5 }, { wp: 75, r: 3 }] })
    expect(r.routine.ex[1].warmup).toBeUndefined()
  })
  test('a load is measured against the weight set in the same edit, in the unit given', () => {
    const S = base()
    const r = updateRoutine(S, 'r1', { unit: 'lb', exercises: [{ exercise: '0025', weight: 220, warmups: [{ weight: 135, reps: 5 }] }, { exercise: '0025' }] })
    expect(r.routine.ex[0].weight).toBe(99.8)
    expect(r.routine.ex[0].warmupRows).toEqual([{ wp: 61, r: 5 }])
  })
  test('own warm-ups replace the older ramp-set count; "auto", "none" and [] clear the rows', () => {
    const S = base()
    S.routines[0].ex[0] = { ...S.routines[0].ex[0], warmupSets: 2 }
    let r = updateRoutine(S, 'r1', { exercises: [{ exercise: '0025', warmups: [{ percent: 50, reps: 8 }] }, { exercise: '0025' }] })
    expect(r.routine.ex[0].warmupSets).toBeUndefined()
    r = updateRoutine(S, 'r1', { exercises: [{ exercise: '0025', warmups: 'auto' }, { exercise: '0025', warmups: [] }] })
    expect(r.routine.ex[0]).toMatchObject({ warmup: 'auto' })
    expect(r.routine.ex[0].warmupRows).toBeUndefined()
    expect(r.routine.ex[1]).toMatchObject({ warmup: 'none' })
    r = updateRoutine(S, 'r1', { exercises: [{ exercise: '0025' }, { exercise: '0025', warmups: 'none' }] })
    expect(r.routine.ex[0].warmup).toBe('auto', 'a slot named without warmups keeps them')
  })
  test('percent 0 or weight 0 is the body alone (a weighted bodyweight lift\'s first rung)', () => {
    const r = createRoutine(base(), { name: 'Legs', exercises: [{ exercise: 'squat', weight: 20, warmups: [{ percent: 0, reps: 5 }, { weight: 0, reps: 3 }] }] })
    expect(r.routine.ex[0].warmupRows).toEqual([{ wp: 0, r: 5 }, { wp: 0, r: 3 }])
  })
  test('every problem at once, and nothing changed', () => {
    const S = base()
    const before = JSON.stringify(S)
    const r = updateRoutine(S, 'r1', { exercises: [
      { exercise: '0025', warmups: [{ reps: 5 }, { percent: 2, reps: 5 }, { weight: 100, reps: 1 }, { bar: true, percent: 40, reps: 3 }, { percent: 50, reps: 0 }] },
      { exercise: '0025', weight: 0, warmups: [{ weight: 20, reps: 5 }] },
    ] })
    expect(r.problems.map(p => p.field)).toEqual([
      'exercises[0].warmups[0]', 'exercises[0].warmups[1]', 'exercises[0].warmups[2]', 'exercises[0].warmups[3]', 'exercises[0].warmups[4].reps',
      'exercises[1].warmups[0].weight',
    ])
    expect(r.problems[2].problem).toMatch(/125%/)
    expect(JSON.stringify(S)).toBe(before)
  })
  test('the range is checked before rounding: a load near zero is not the body alone', () => {
    const S = base()
    const r = updateRoutine(S, 'r1', { exercises: [{ exercise: '0025', weight: 100, warmups: [{ weight: 0.4, reps: 5 }, { weight: 95.4, reps: 1 }, { percent: 4.6, reps: 8 }] }, { exercise: '0025' }] })
    expect(r.problems.map(p => p.field)).toEqual(['exercises[0].warmups[0]', 'exercises[0].warmups[1]', 'exercises[0].warmups[2]'])
    expect(r.problems[0].problem).toMatch(/0\.4%/)
    const ok = updateRoutine(base(), 'r1', { exercises: [{ exercise: '0025', weight: 100, warmups: [{ weight: 52.6, reps: 5 }, { percent: 94.6, reps: 1 }] }, { exercise: '0025' }] })
    expect(ok.routine.ex[0].warmupRows).toEqual([{ wp: 53, r: 5 }, { wp: 95, r: 1 }])
  })
  test('a load is measured against the work weight as typed, not its converted and rounded copy', () => {
    const r = updateRoutine(base(), 'r1', { unit: 'lb', exercises: [{ exercise: '0025', weight: 100, warmups: [{ weight: 5, reps: 10 }] }, { exercise: '0025' }] })
    expect(r.problems).toBeUndefined()
    expect(r.routine.ex[0].weight).toBe(45.4)
    expect(r.routine.ex[0].warmupRows).toEqual([{ wp: 5, r: 10 }])
  })
  test('float error does not refuse an exact 5% or 95%', () => {
    const r = updateRoutine(base(), 'r1', { exercises: [{ exercise: '0025', weight: 20.1, warmups: [{ weight: 1.005, reps: 10 }, { weight: 19.095, reps: 1 }] }, { exercise: '0025' }] })
    expect(r.problems).toBeUndefined()
    expect(r.routine.ex[0].warmupRows).toEqual([{ wp: 5, r: 10 }, { wp: 95, r: 1 }])
  })
  test('holds, cardio and too many rows are refused', () => {
    const r = createRoutine(base(), { name: 'X', exercises: [
      { exercise: 'plank', seconds: 60, warmups: [{ percent: 50, reps: 5 }] },
      { exercise: 'squat', weight: 100, warmups: Array.from({ length: 6 }, (_, i) => ({ percent: 10 + i * 10, reps: 5 })) },
    ] })
    expect(r.problems.map(p => p.field)).toEqual(['exercises[0].warmups', 'exercises[1].warmups'])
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
