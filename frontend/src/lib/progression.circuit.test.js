import { describe, expect, it } from 'vitest'
import { nextPrescription, tripleSetsOf, plannedOf } from './progression.ts'

// In a circuit the clock has the rounds: progression never asks for a set the player cannot run.
const sgCircuit = { mode: 'circuit', rounds: 3, gap: 15 }
const state = (cfg, target, sets) => ({ unit: 'kg', workouts: [{ id: 'w', d: '2026-12-01', start: 1, routineId: 'r', entries: [{ id: cfg.id, target: { ...cfg, ...target }, planned: plannedOf(cfg), sets }] }] })
const done = (n, w, r) => Array.from({ length: n }, () => ({ w, r, done: true }))
const next = (cfg, target, sets) => nextPrescription(state(cfg, target, sets), cfg, { id: 'r' })

describe('triple progression in a circuit', () => {
  const cfg = { id: '0027', sets: 3, setsMax: 5, reps: 10, repsMin: 8, weight: 40, inc: 2.5, prog: 'triple', sgCircuit }
  it('raises the weight at the top of the range instead of adding a set', () => {
    expect(tripleSetsOf(cfg)).toEqual({ setsMin: 3, setsMax: 3 })
    expect(next(cfg, { rowReps: [10, 10, 10] }, done(3, 40, 10))).toMatchObject({ kind: 'up', weight: 42.5, sets: 3, rowReps: [8, 8, 8] })
  })
  it('drops a fourth set an earlier session was asked for', () => {
    expect(next(cfg, { sets: 4, rowReps: [10, 10, 10, 8] }, done(3, 40, 10)).rowReps).toEqual([10, 10, 10])
  })
  it('still adds a set in an AMRAP, which has no fixed rounds', () => {
    const amrap = { ...cfg, sgCircuit: { mode: 'amrap', cap: 600 } }
    expect(next(amrap, { rowReps: [10, 10, 10] }, done(3, 40, 10)).rowReps).toEqual([10, 10, 10, 8])
  })
  it('still adds a set outside a circuit', () => {
    const { sgCircuit: _c, ...plain } = cfg
    expect(next(plain, { rowReps: [10, 10, 10] }, done(3, 40, 10)).rowReps).toEqual([10, 10, 10, 8])
  })
})

describe('a bodyweight rep ceiling in a circuit', () => {
  const cfg = { id: '0662', sets: 3, reps: 8, repsMax: 10, weight: 0, sgCircuit }
  it('holds at the ceiling instead of adding a set', () => {
    const p = next(cfg, { reps: 10 }, done(3, 0, 10))
    expect(p).toMatchObject({ kind: 'hold', reps: 10 })
    expect(p.sets).toBeUndefined()
  })
  it('drops a fourth set an earlier session was asked for', () => {
    const p = next(cfg, { sets: 4 }, done(3, 0, 8))
    expect(p).toMatchObject({ kind: 'hold', reps: 8 })
    expect(p.sets).toBeUndefined()
  })
})
