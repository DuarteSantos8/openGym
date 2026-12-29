import { describe, expect, it } from 'vitest'
import { betterRef, loadBasis, goalLoad, logRef, xrmOf } from './load-basis.ts'
import type { State } from '../types/model.ts'
import type { ExerciseCfg } from '../types/training.ts'

const BENCH = '0025'
const ASSISTED = '0017'
const day = (d: string, w: number, r: number, target: Record<string, unknown> = {}, id = BENCH) =>
  ({ id: 'w' + d, d, entries: [{ id, target: { mode: 'reps', ...target }, sets: [{ w, r, done: true }] }] })
const state = (workouts: unknown[] = [], more: object = {}) => ({ unit: 'kg', routines: [], workouts, ...more }) as unknown as State
const slot = (more: ExerciseCfg = {}): ExerciseCfg => ({ id: BENCH, sets: 3, reps: 5, ...more })
const typed = { w: 100, reps: 5, u: 'kg', d: '2026-08-01' }

describe('loadBasis', () => {
  it('reads a typed set as the 1RM it proves, and back as the same set', () => {
    const cfg = slot({ loadRef: typed })
    expect(loadBasis(state(), cfg)).toMatchObject({ from: 'typed', ref: typed })
    expect(xrmOf(state(), cfg, 1)).toBeCloseTo(116.667, 2)
    expect(xrmOf(state(), cfg, 5)).toBeCloseTo(100, 6)
  })

  it('follows the formula the profile picked', () => {
    expect(xrmOf(state([], { oneRmFormula: 'brzycki' }), slot({ loadRef: typed }), 1)).toBeCloseTo(112.5, 6)
    expect(xrmOf(state([], { oneRmFormula: 'weighted' }), slot({ loadRef: typed }), 5)).toBeCloseTo(100, 6)
  })

  it('takes the typed one, else the last session’s, else the best in the log', () => {
    const log = [day('2026-07-01', 100, 1), day('2026-07-08', 80, 5)]
    expect(loadBasis(state(log), slot())).toMatchObject({ from: 'best', oneRm: 100, ref: { w: 100, reps: 1, u: 'kg', d: '2026-07-01' } })
    const stamped = [...log, day('2026-07-15', 80, 5, { loadRef: { w: 90, reps: 1, u: 'kg', d: '2026-07-01' } }), day('2026-07-22', 80, 5)]
    expect(loadBasis(state(stamped), slot())).toMatchObject({ from: 'last', oneRm: 90 })
    expect(loadBasis(state(stamped), slot({ loadRef: typed }))).toMatchObject({ from: 'typed' })
  })

  it('leaves another routine’s own reference to that routine', () => {
    const own = { w: 105, reps: 5, u: 'kg', d: '2026-07-01' }
    const S = state([day('2026-07-01', 105, 5), day('2026-07-08', 80, 5, { loadRef: typed }), day('2026-07-15', 80, 5, { loadRef: own })])
    expect(loadBasis(S, slot())!.ref).toEqual(own)
    S.workouts[2]!.entries[0]!.planned = { loadRef: own }   // typed or taken by "Update to" in its routine
    expect(loadBasis(S, slot())!.ref).toEqual(typed)
  })

  it('has none without a log, for a broken reference, and on an assistance machine', () => {
    expect(loadBasis(state(), slot())).toBeNull()
    for (const bad of [{ w: 0, reps: 5 }, { w: 100, reps: 0 }, { w: 100, reps: 40 }, { w: 'x', reps: 5 }, null, 7]) {
      expect(loadBasis(state(), slot({ loadRef: bad }))).toBeNull()
    }
    expect(loadBasis(state([day('2026-07-01', 40, 5, {}, ASSISTED)]), slot({ id: ASSISTED, loadRef: typed }))).toBeNull()
  })

  it('reads a reference an older app left in the other unit', () => {
    expect(loadBasis(state([], { unit: 'lb' }), slot({ loadRef: { ...typed, reps: 1 } }))!.oneRm).toBe(220.5)
  })

  it('reads a stamped dumbbell reference in the meaning the slot uses', () => {
    const S = state([day('2026-07-01', 40, 5, { dbLoad: 'total', loadRef: { w: 50, reps: 1, u: 'kg', d: '2026-07-01' } }, '0289')])
    expect(loadBasis(S, slot({ id: '0289', dbLoad: 'each' }))!.oneRm).toBe(25)
  })

  it('takes the best of the log in the meaning the slot uses, not the profile’s', () => {
    const S = state([day('2026-07-01', 40, 1, { dbLoad: 'total' }, '0289')], { dbLoad: { '0289': 'total' } })
    const each = slot({ id: '0289', dbLoad: 'each', loadStart: { pct: 80, rm: 1 } })
    expect(loadBasis(S, each)!.oneRm).toBe(20)
    expect(logRef(S, each)!.w).toBe(20)
    expect(betterRef(S, { ...each, loadRef: { w: 30, reps: 1, u: 'kg', d: '' } })).toBeNull()
  })
})

describe('goalLoad', () => {
  it('lands on a typed weight exactly, in either unit', () => {
    expect(goalLoad(state(), slot({ loadGoal: { w: 101, u: 'kg' } }), 2.5, null)).toBe(101)
    expect(goalLoad(state([], { unit: 'lb' }), slot({ loadGoal: { w: 100, u: 'kg' } }), 5, null)).toBe(220.5)
  })

  it('puts a share of the 1RM or 5RM on what can be loaded', () => {
    expect(goalLoad(state(), slot({ loadRef: typed, loadGoal: { pct: 85, rm: 1 } }), 2.5, null)).toBe(100)
    expect(goalLoad(state(), slot({ loadRef: typed, loadGoal: { pct: 92, rm: 5 } }), 2.5, null)).toBe(92.5)
    expect(goalLoad(state(), slot({ loadRef: typed, loadGoal: { pct: 92, rm: 5 } }), 2.5, [80, 90, 96])).toBe(90)
  })

  it('never passes a typed weight on a rack that lacks it', () => {
    expect(goalLoad(state(), slot({ loadGoal: { w: 23, u: 'kg' } }), 2.5, [18, 22, 24])).toBe(22)
  })

  it('is none without a goal, a 1RM to take the share of, or a readable one', () => {
    expect(goalLoad(state(), slot(), 2.5, null)).toBeNull()
    expect(goalLoad(state(), slot({ loadGoal: { pct: 85, rm: 1 } }), 2.5, null)).toBeNull()
    expect(goalLoad(state(), slot({ loadGoal: null }), 2.5, null)).toBeNull()
    expect(goalLoad(state(), slot({ loadRef: typed, loadGoal: { pct: -5, rm: 1 } }), 2.5, null)).toBeNull()
  })
})
