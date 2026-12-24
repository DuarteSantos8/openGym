import { describe, expect, it } from 'vitest'
import { freeSwapConfig } from './swap-plan.ts'
import { pickedExerciseConfig } from './history.ts'

const BENCH = '0025'     // barbell bench press
const PULLDOWN = '0150'  // lat pulldown
const HOLD = '10565'     // a timed hold
const HOLD2 = '6560'     // another timed hold
const ONE_ARM = '1952'   // a per-side lift
const BIKE = '2138'      // cardio
const S = { workouts: [], unit: 'kg' }

describe('a free swap keeps the slot\'s plan (Discord)', () => {
  it('reps to reps: the slot\'s sets, range and rest, the new exercise\'s own weight', () => {
    const slot = { id: BENCH, mode: 'reps', sets: 4, reps: 12, repsMin: 8, weight: 80, restSec: 150, prog: 'double' }
    const cfg = freeSwapConfig(slot, PULLDOWN, S)
    expect(cfg).toMatchObject({ mode: 'reps', sets: 4, reps: 12, repsMin: 8, restSec: 150 })
    // 80 kg on the bench says nothing about the pulldown.
    expect(cfg.weight).toBe(pickedExerciseConfig(PULLDOWN, undefined, S).weight)
    expect(cfg.prog).toBeUndefined()
  })
  it('a slot without a range drops one, and "No timer" travels as itself', () => {
    const cfg = freeSwapConfig({ id: BENCH, mode: 'reps', sets: 5, reps: 5, restOff: true }, PULLDOWN, S)
    expect(cfg).toMatchObject({ sets: 5, reps: 5, restOff: true })
    expect(cfg.repsMin).toBeUndefined()
    expect(cfg.restSec).toBeUndefined()
  })
  it('a hold to a hold keeps the seconds', () => {
    expect(freeSwapConfig({ id: HOLD, mode: 'time', sets: 2, sec: 60, restSec: 45 }, HOLD2, S)).toMatchObject({ mode: 'time', sets: 2, sec: 60, restSec: 45 })
  })
  it('a hold last logged a side at a time comes back per side (#2100)', () => {
    const sided = { workouts: [{ id: 'w1', d: '2026-01-01', entries: [{ id: HOLD2, sets: [{ sec: 25, side: 'L', done: true }, { sec: 30, side: 'R', done: true }] }] }], unit: 'kg' }
    expect(freeSwapConfig({ id: HOLD, mode: 'time', sets: 2, sec: 60 }, HOLD2, sided)).toMatchObject({ mode: 'time', side: true, sets: 2, sec: 60 })
  })
  it('counts per-side reps on both sides: 10 each way is 20, and back', () => {
    expect(freeSwapConfig({ id: BENCH, mode: 'reps', sets: 3, reps: 10, repsMin: 8 }, ONE_ARM, S)).toMatchObject({ side: true, reps: 20, repsMin: 16 })
    expect(freeSwapConfig({ id: ONE_ARM, mode: 'reps', side: true, sets: 3, reps: 24 }, PULLDOWN, S)).toMatchObject({ reps: 12 })
  })
  it('between different kinds of work it opens at the new exercise\'s own start, as before', () => {
    const slot = { id: BENCH, mode: 'reps', sets: 4, reps: 8, restSec: 150 }
    expect(freeSwapConfig(slot, HOLD, S)).toEqual(pickedExerciseConfig(HOLD, undefined, S))
    expect(freeSwapConfig(slot, BIKE, S)).toEqual(pickedExerciseConfig(BIKE, undefined, S))
    expect(freeSwapConfig({ id: HOLD, mode: 'time', sets: 2, sec: 60 }, PULLDOWN, S)).toEqual(pickedExerciseConfig(PULLDOWN, undefined, S))
    expect(freeSwapConfig(null, PULLDOWN, S)).toEqual(pickedExerciseConfig(PULLDOWN, undefined, S))
  })
})
