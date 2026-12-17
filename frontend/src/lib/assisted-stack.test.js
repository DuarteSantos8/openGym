import { describe, expect, it } from 'vitest'
import { rowsOnOwned, withStack } from './dumbbells.ts'
import { nextPrescription } from './progression.ts'
import { buildSessionEntries } from './session-start.js'

const id = '0017' // assisted pull-up
const stack = [5, 10, 15, 25, 35]
const cfg = { id, mode: 'reps', sets: 1, reps: 8, weight: 20, inc: 5 }
const base = { unit: 'kg', workouts: [], exWeights: {}, routines: [] }
const state = { ...base, stackWeights: withStack(base, id, stack, 1) }
const done = (day, w, r) => ({ d: `2026-11-${day}`, entries: [{ id, target: { ...cfg, weight: w }, sets: [{ w, r, done: true }] }] })
const start = (s, ex) => buildSessionEntries(s, { id: 'r', prog: 'off', ex: [ex] })[0]

describe('configured assistance pins', () => {
  it('goes harder by reducing help and reports the actual change', () => {
    const p = nextPrescription({ ...state, workouts: [done('01', 25, 8)] }, { ...cfg, prog: 'linear' })
    expect(p).toMatchObject({ kind: 'up', weight: 15, why: ['Every rep last time. {0} {1} less help.', 10, 'kg'] })
  })

  it('holds at the lowest pin, rather than prescribing unavailable zero', () => {
    const p = nextPrescription({ ...state, workouts: [done('01', 5, 8)] }, { ...cfg, weight: 5, prog: 'linear' })
    expect(p).toMatchObject({ kind: 'hold', weight: 5 })
  })

  it('moves to more help after the usual stall', () => {
    const workouts = ['01','02','03'].map(day => done(day, 15, 3))
    const p = nextPrescription({ ...state, workouts }, { ...cfg, weight: 15, prog: 'linear' })
    expect(p).toMatchObject({ kind: 'deload', weight: 25 })
  })

  it('keeps the normal fixed step without a configured stack', () => {
    const p = nextPrescription({ ...base, workouts: [done('01', 25, 8)] }, { ...cfg, prog: 'linear' })
    expect(p.weight).toBe(20)
  })

  it('starts on the non-harder pin without changing the routine', () => {
    const entry = start(state, cfg)
    expect(entry.sets[0].w).toBe(25)
    expect(entry.target.weight).toBe(25)
    expect(cfg.weight).toBe(20)
    expect(start(state, { ...cfg, weight: 40 }).sets[0].w).toBeNull()
    expect(start(state, { ...cfg, weight: 0 }).sets[0].w).toBeNull()
  })

  it('keeps the existing warm-up ramp on the physical pins after the opening rounds', () => {
    const entry = start(state, { ...cfg, warmupSets: 1 })
    expect(entry.sets.map(s => s.w)).toEqual([35, 25])
  })

  it('does not change completed history or a partly completed pair', () => {
    const actual = { w: 20, r: 8, done: true }
    const pair = { sides: { L: actual, R: { w: 20 } } }
    expect(rowsOnOwned([actual, pair], stack, true)).toEqual([actual, pair])
  })
})
