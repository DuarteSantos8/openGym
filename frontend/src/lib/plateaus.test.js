import { describe, expect, it } from 'vitest'
import { plateausOf } from './plateaus.js'

const BENCH = '0025', SQUAT = '0043'
const cfg = (id, extra = {}) => ({ id, sets: 3, reps: 5, weight: 100, prog: 'linear', ...extra })
// One session of `id` at `w`, each set's reps as given (5 is a hit against 3 × 5).
const session = (d, id, w, reps, extra = {}) => ({
  d, routineIds: ['r1'], ...extra,
  entries: [{ id, target: { sets: 3, reps: 5, weight: w }, planned: { sets: 3, reps: 5, weight: w }, sets: reps.map(r => ({ w, r, done: true })) }]
})
const MISS = [5, 5, 3], HIT = [5, 5, 5]
const state = (workouts, routines = [{ id: 'r1', name: 'Push', ex: [cfg(BENCH)] }], extra = {}) => ({ unit: 'kg', routines, workouts, ...extra })

describe('plateausOf (O13)', () => {
  it('lists a lift that missed three sessions in a row at the same weight', () => {
    const S = state([session('2026-11-01', BENCH, 100, MISS), session('2026-11-04', BENCH, 100, MISS), session('2026-11-07', BENCH, 100, MISS)])
    expect(plateausOf(S)).toEqual([{ id: BENCH, rid: 'r1', routine: 'Push', weight: 100, stalls: 3, policy: 'linear', since: '2026-11-01', last: '2026-11-07' }])
  })

  it('two misses are under the threshold, which can be lowered', () => {
    const S = state([session('2026-11-01', BENCH, 100, MISS), session('2026-11-04', BENCH, 100, MISS)])
    expect(plateausOf(S)).toEqual([])
    expect(plateausOf(S, { minStalls: 2 })).toHaveLength(1)
  })

  it('a hit last time ends it, however many misses came before', () => {
    const S = state([1, 4, 7].map(n => session(`2026-11-0${n}`, BENCH, 100, MISS)).concat(session('2026-11-10', BENCH, 100, HIT)))
    expect(plateausOf(S)).toEqual([])
  })

  it('a change of weight starts the count again', () => {
    const S = state([session('2026-11-01', BENCH, 105, MISS), session('2026-11-04', BENCH, 105, MISS), session('2026-11-07', BENCH, 100, MISS)])
    expect(plateausOf(S)).toEqual([])
  })

  it('a plan edited since the last session clears it, as the next session restarts from the new target', () => {
    const misses = [1, 4, 7].map(n => session(`2026-11-0${n}`, BENCH, 100, MISS))
    const edited = [{ id: 'r1', name: 'Push', ex: [cfg(BENCH, { sets: 3, reps: 10, weight: 70 })] }]
    expect(plateausOf(state(misses, edited))).toEqual([])
    expect(plateausOf(state(misses, edited, { lastFrom: 'any' }))).toEqual([])
    // The same plan in another routine still reads the streak as its own.
    const two = [...edited, { id: 'r2', name: 'Upper', ex: [cfg(BENCH)] }]
    expect(plateausOf(state(misses, two, { lastFrom: 'any' })).map(p => [p.id, p.rid])).toEqual([[BENCH, null]])
  })

  it('excluded sessions do not count', () => {
    const S = state([session('2026-11-01', BENCH, 100, MISS), session('2026-11-04', BENCH, 100, MISS, { excludeFromProgression: true }), session('2026-11-07', BENCH, 100, MISS)])
    expect(plateausOf(S)).toEqual([])
  })

  it('skips a routine taken out of progression, as its next session builds with progression off', () => {
    const misses = [1, 4, 7].map(n => session(`2026-11-0${n}`, BENCH, 100, MISS))
    expect(plateausOf(state(misses, [{ id: 'r1', name: 'Push', excludeFromProgression: true, ex: [cfg(BENCH)] }]))).toEqual([])
    // An untrained routine sharing the lift does not bring the excluded routine's streak back.
    const withUpper = [{ id: 'r1', name: 'Push', excludeFromProgression: true, ex: [cfg(BENCH)] }, { id: 'r2', name: 'Upper', ex: [cfg(BENCH, { reps: 10, weight: 80 })] }]
    expect(plateausOf(state(misses, withUpper))).toEqual([])
  })

  it('skips lifts with progression off, and timed work', () => {
    const misses = [1, 4, 7].map(n => session(`2026-11-0${n}`, BENCH, 100, MISS))
    expect(plateausOf(state(misses, [{ id: 'r1', name: 'Push', ex: [cfg(BENCH, { prog: 'off' })] }]))).toEqual([])
    expect(plateausOf(state(misses, [{ id: 'r1', name: 'Push', prog: 'off', ex: [cfg(BENCH, { prog: undefined })] }]))).toEqual([])
    expect(plateausOf(state(misses, [{ id: 'r1', name: 'Push', ex: [cfg(BENCH, { mode: 'time', sec: 30 })] }]))).toEqual([])
  })

  it('lists the same lift once per routine with its own sessions, once when they share a history', () => {
    const own = rid => [1, 4, 7].map(n => session(`2026-11-0${n}`, BENCH, 100, MISS, { routineIds: [rid] }))
    const routines = [{ id: 'r1', name: 'Push', ex: [cfg(BENCH)] }, { id: 'r2', name: 'Upper', ex: [cfg(BENCH)] }]
    expect(plateausOf(state([...own('r1'), ...own('r2')], routines)).map(p => p.rid)).toEqual(['r1', 'r2'])
    // r2 has never been trained: it reads the whole history, which is r1's plateau, not a second one.
    expect(plateausOf(state(own('r1'), routines)).map(p => p.rid)).toEqual(['r1'])
    // "Last time means any workout": one line for the lift.
    expect(plateausOf(state([...own('r1'), ...own('r2')], routines, { lastFrom: 'any' })).map(p => [p.id, p.rid])).toEqual([[BENCH, null]])
  })

  it('most stalls first', () => {
    const routines = [{ id: 'r1', name: 'Legs', ex: [cfg(BENCH), cfg(SQUAT)] }]
    const workouts = [1, 3, 5, 7].map(n => ({ d: `2026-11-0${n}`, routineIds: ['r1'], entries: [
      ...(n > 1 ? session('', BENCH, 100, MISS).entries : []),
      ...session('', SQUAT, 140, MISS).entries,
    ] }))
    expect(plateausOf(state(workouts, routines)).map(p => [p.id, p.stalls])).toEqual([[SQUAT, 4], [BENCH, 3]])
  })

  it('skips an exercise that no longer exists, a routine never trained, and empty state', () => {
    expect(plateausOf(state([], [{ id: 'r1', name: 'Push', ex: [cfg('gone'), cfg(BENCH)] }]))).toEqual([])
    expect(plateausOf({})).toEqual([])
    expect(plateausOf(null)).toEqual([])
  })

  it('drops a streak when the routine plan changed since the last session', () => {
    const misses = [1, 4, 7].map(n => session(`2026-11-0${n}`, BENCH, 100, MISS))
    const edited = [{ id: 'r1', name: 'Push', ex: [cfg(BENCH, { reps: 10, weight: 70 })] }]
    expect(plateausOf(state(misses, edited))).toEqual([])
    expect(plateausOf(state(misses, edited, { lastFrom: 'any' }))).toEqual([])
  })

  it('is independent of routine order under Any workout history', () => {
    const misses = [1, 4, 7].map(n => session(`2026-11-0${n}`, BENCH, 100, MISS, { sets: 3, reps: 5 }))
    // Double progression breaks a streak when reps improve (2 -> 3 -> 4) below target 5,
    // while linear counts all three as misses.
    const workouts = [2, 3, 4].map((r, i) => ({
      d: `2026-11-0${i * 3 + 1}`,
      routineIds: ['r1'],
      entries: [{ id: BENCH, target: { sets: 3, reps: 5, weight: 100 }, sets: [r, r, r].map(x => ({ w: 100, r: x, done: true })) }],
    }))
    const dbl = { id: 'r1', name: 'Double', ex: [cfg(BENCH, { prog: 'double', repsMin: 5, reps: 8 })] }
    const lin = { id: 'r2', name: 'Linear', ex: [cfg(BENCH, { prog: 'linear' })] }
    expect(plateausOf(state(workouts, [dbl, lin], { lastFrom: 'any' })).map(p => [p.id, p.stalls, p.policy])).toEqual([[BENCH, 3, 'linear']])
    expect(plateausOf(state(workouts, [lin, dbl], { lastFrom: 'any' })).map(p => [p.id, p.stalls, p.policy])).toEqual([[BENCH, 3, 'linear']])
    void misses
  })

  it('normalizes dumbbell Both/Each weight meanings before counting stalls', () => {
    const DB = '0289' // dumbbell bench press
    const workouts = [
      { d: '2026-11-01', routineIds: ['r1'], entries: [{ id: DB, target: { sets: 3, reps: 5, weight: 40, dbLoad: 'total' }, sets: MISS.map(r => ({ w: 40, r, done: true })) }] },
      { d: '2026-11-04', routineIds: ['r1'], entries: [{ id: DB, target: { sets: 3, reps: 5, weight: 40, dbLoad: 'total' }, sets: MISS.map(r => ({ w: 40, r, done: true })) }] },
      { d: '2026-11-07', routineIds: ['r1'], entries: [{ id: DB, target: { sets: 3, reps: 5, weight: 20, dbLoad: 'each' }, sets: MISS.map(r => ({ w: 20, r, done: true })) }] },
    ]
    const S = state(workouts, [{ id: 'r1', name: 'Push', ex: [cfg(DB, { weight: 20 })] }], { dbLoad: { [DB]: { mode: 'each', _ts: 1 } } })
    expect(plateausOf(S).map(p => [p.id, p.stalls, p.weight])).toEqual([[DB, 3, 20]])
  })
})
