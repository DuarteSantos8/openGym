// How an exercise trains, said in words: its progression rule, step, rep range, back-off sets,
// pyramid and warm-ups (create_routine / update_routine). Each test names the failure it guards:
// a setting the app would not offer saved anyway, one silently dropped, or one an edit loses.
import { describe, test, expect } from 'vitest'
import { createRoutine, updateRoutine } from './routine-write.js'
import { buildSessionEntries } from './session-start.js'
import { isWarmupRow } from './workout-model.js'

const S0 = () => ({ unit: 'kg', exWeights: {}, routines: [], workouts: [], week: {} })
const one = (ex, S = S0()) => createRoutine(S, { name: 'R', exercises: [ex] }, { id: 'r' })
const fields = r => (r.problems || []).map(p => p.field)
const workWeights = entry => entry.sets.filter(s => !isWarmupRow(s)).map(s => s.w)

describe('back-off sets', () => {
  test('a routine made with back-off trains 26 -> 24 -> 22 the first time it is started', () => {
    const S = S0()
    const r = one({ exercise: 'bench press', sets: 3, reps: 6, weight: 26, step: 2, backoff: true }, S)
    expect(r.problems).toBeUndefined()
    expect(r.routine.ex[0]).toMatchObject({ backoff: true, inc: 2 })
    const entry = buildSessionEntries(S, r.routine)[0]
    expect(workWeights(entry)).toEqual([26, 24, 22])
  })
  test('refused where the app does not offer it, instead of saved and ignored', () => {
    expect(fields(one({ exercise: 'push up', backoff: true }))).toEqual(['exercises[0].backoff'])
    expect(fields(one({ exercise: 'assisted pull-up', backoff: true }))).toEqual(['exercises[0].backoff'])
    expect(fields(one({ exercise: 'plank', seconds: 30, backoff: true }))).toEqual(['exercises[0].backoff'])
    expect(fields(one({ exercise: 'bench press', pyramid: [12, 10, 8], backoff: true }))).toEqual(['exercises[0].backoff'])
  })
  test('backoff: false switches it off on an edit', () => {
    // Switched on as the app saves it, so this does not lean on create_routine setting it.
    const S = { ...S0(), routines: [{ id: 'r', name: 'R', ex: [{ id: '0025', sets: 3, reps: 6, weight: 26, mode: 'reps', backoff: true }] }] }
    const r = updateRoutine(S, 'r', { exercises: [{ exercise: '0025', backoff: false }] })
    expect(r.routine.ex[0].backoff).toBeUndefined()
  })
})

describe('progression rule and rep range', () => {
  test('double progression over 6-8 is saved the way the editor saves it', () => {
    const r = one({ exercise: 'bench press', progression: 'double', reps_min: 6, reps: 8 })
    expect(r.routine.ex[0]).toMatchObject({ prog: 'double', repsMin: 6, reps: 8 })
  })
  test('a rule the exercise cannot follow is a problem, not a silent fallback to linear', () => {
    expect(fields(one({ exercise: 'plank', seconds: 30, progression: 'double' }))).toEqual(['exercises[0].progression'])
    expect(fields(one({ exercise: 'bench press', progression: 'time' }))).toEqual(['exercises[0].progression'])
    // Triple, undulating and density move a load: bodyweight with nothing added has none.
    expect(fields(one({ exercise: 'push up', progression: 'undulating' }))).toEqual(['exercises[0].progression'])
  })
  test('an upside-down range is refused rather than quietly rewritten', () => {
    expect(fields(one({ exercise: 'bench press', progression: 'double', reps_min: 10, reps: 8 }))).toEqual(['exercises[0].reps_min'])
  })
  test('triple progression keeps a set ceiling above the starting sets', () => {
    expect(one({ exercise: 'bench press', sets: 3, progression: 'triple' }).routine.ex[0].setsMax).toBe(5)
    expect(fields(one({ exercise: 'bench press', sets: 4, progression: 'triple', sets_max: 3 }))).toEqual(['exercises[0].sets_max'])
  })
  test('greyskull takes the last set to failure, as picking it in the app does', () => {
    expect(one({ exercise: 'bench press', progression: 'greyskull' }).routine.ex[0].lastToFailure).toBe(true)
  })
  test('a step of 0 is refused where a rule or back-off needs one', () => {
    expect(fields(one({ exercise: 'bench press', step: 0, backoff: true }))).toEqual(['exercises[0].step'])
  })
})

describe('pyramid', () => {
  test('each set its own reps and weight, and the exercise is not progressed', () => {
    const S = S0()
    const r = one({ exercise: 'bench press', pyramid: [8, 6, 10], pyramid_weight: [30, 32.5, 25] }, S)
    expect(r.routine.ex[0]).toMatchObject({ pyramid: [8, 6, 10], pyramidWeight: [30, 32.5, 25], sets: 3 })
    const entry = buildSessionEntries(S, r.routine)[0]
    expect(workWeights(entry)).toEqual([30, 32.5, 25])
  })
  test('weights that do not match the sets, or a rule beside a pyramid, are refused', () => {
    expect(fields(one({ exercise: 'bench press', pyramid: [8, 6], pyramid_weight: [30] }))).toEqual(['exercises[0].pyramid_weight'])
    expect(fields(one({ exercise: 'bench press', pyramid: [8, 6], progression: 'linear' }))).toEqual(['exercises[0].progression'])
  })
  test('an empty pyramid on an edit goes back to plain sets x reps', () => {
    const S = S0()
    one({ exercise: 'bench press', pyramid: [12, 10, 8] }, S)
    const ex = updateRoutine(S, 'r', { exercises: [{ exercise: '0025', pyramid: [] }] }).routine.ex[0]
    expect(ex.pyramid).toBeUndefined()
    expect(ex).toMatchObject({ sets: 3, reps: 12 })
  })
})

describe('warm-ups', () => {
  test('own warm-up rows as shares of the work weight, the bar alone first', () => {
    const r = one({ exercise: 'squat', warmup: [{ bar: true, reps: 10 }, { percent: 50, reps: 5 }, { percent: 75, reps: 3 }] })
    expect(r.routine.ex[0]).toMatchObject({ warmup: 'own', warmupRows: [{ wb: true, r: 10 }, { wp: 50, r: 5 }, { wp: 75, r: 3 }] })
  })
  test('auto and none are the app\'s own choices; a row out of range is refused, not clamped', () => {
    expect(one({ exercise: 'squat', warmup: 'auto' }).routine.ex[0].warmup).toBe('auto')
    expect(one({ exercise: 'squat', warmup: 'none' }).routine.ex[0].warmup).toBe('none')
    expect(fields(one({ exercise: 'squat', warmup: [{ percent: 150, reps: 3 }] }))).toEqual(['exercises[0].warmup[0]'])
  })
})

describe('an edit', () => {
  test('changing only the rule keeps the back-off, warm-ups, rest and note the slot had', () => {
    const S = S0()
    one({ exercise: 'bench press', sets: 3, reps: 6, weight: 26, backoff: true, rest_sec: 150, note: 'RIR 1', warmup: 'auto' }, S)
    const ex = updateRoutine(S, 'r', { exercises: [{ exercise: '0025', progression: 'double', reps_min: 6, reps: 8 }] }).routine.ex[0]
    expect(ex).toMatchObject({ backoff: true, restSec: 150, note: 'RIR 1', warmup: 'auto', weight: 26, prog: 'double', repsMin: 6, reps: 8 })
  })
})
