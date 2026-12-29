// Percentage loads (#2303, frontend lib/load-basis.ts) as get_routine reads them: the shares, what
// they come to in the profile's unit, and the set they are taken of.
import { describe, test, expect, beforeEach } from 'vitest'
import { _seedStateForTests } from '../src/state.js'
import { TOOLS } from '../src/tools.js'

const BENCH = '0025'
const call = (name, params) => TOOLS.find(t => t.name === name).handler(params)
const slot = more => ({ id: BENCH, mode: 'reps', sets: 3, reps: 5, weight: 60, ...more })
const LOADS = { loadStart: { pct: 80, rm: 1 }, loadGoal: { pct: 95, rm: 5 }, loadStep: { pct: 5, of: 'goal' } }
let S
const read = (cfg, routine = {}) => { S.routines = [{ id: 'A', name: 'A', ex: [cfg], ...routine }]; _seedStateForTests(S); return call('get_routine', { routine_id: 'A' }).exercises[0] }

beforeEach(() => {
  S = { unit: 'kg', exWeights: {}, week: {}, customEx: [], workouts: [
    { id: 'w', d: '2026-08-01', entries: [{ id: BENCH, target: { mode: 'reps' }, sets: [{ w: 100, r: 5, done: true }] }] },
  ] }
})

describe('get_routine', () => {
  test('gives each percentage with the weight it comes to, and the set it is taken of', () => {
    const e = read(slot(LOADS))
    expect(e.initial_load).toEqual({ percent: 80, of_rm: 1, weight: 92.5 })
    expect(e.target_load).toEqual({ percent: 95, of_rm: 5, weight: 95 })
    expect(e.raise_by).toEqual({ percent: 5, of: 'target_load', weight: 5 })
    expect(e.load_reference).toEqual({ weight: 100, reps: 5, date: '2026-08-01', est_1rm: 116.7, source: 'log' })
    expect(e.summary).toContain('80% 1RM (92.5 kg)')
    expect(e.summary).toContain('Target 95% 5RM (95 kg)')
  })

  test('gives a target in kg as it is, and says when the reference was entered by hand', () => {
    S.workouts = []
    const e = read(slot({ loadGoal: { w: 100, u: 'kg' }, loadStep: { pct: 2, of: 'rm', rm: 1 }, loadRef: { w: 120, reps: 1, u: 'kg', d: '' } }))
    expect(e.target_load).toEqual({ weight: 100 })
    expect(e.raise_by).toMatchObject({ percent: 2, of: 'rep_max', of_rm: 1 })
    expect(e.load_reference).toEqual({ weight: 120, reps: 1, date: null, est_1rm: 120, source: 'entered' })
  })

  test('takes a step of the current load from the routine’s own last session', () => {
    S.workouts[0].routineId = 'A'
    S.workouts.push({ id: 'w2', d: '2026-08-02', routineId: 'B', entries: [{ id: BENCH, target: { mode: 'reps' }, sets: [{ w: 200, r: 5, done: true }] }] })
    expect(read(slot({ loadStep: { pct: 10, of: 'load' } })).raise_by).toEqual({ percent: 10, of: 'current_load', weight: 10 })
  })

  test('leaves out what the rule does not use, and everything on a slot without percentages', () => {
    const off = read(slot(LOADS), { prog: 'off' })
    expect(off.initial_load).toBeDefined()
    expect(off).toMatchObject({ target_load: undefined, raise_by: undefined })
    expect(off.summary).not.toContain('Target')
    const plain = read(slot())
    for (const k of ['initial_load', 'target_load', 'raise_by', 'load_reference']) expect(plain[k]).toBeUndefined()
  })

  test('answers in the profile’s unit for an exercise pinned to the other one', () => {
    S.exUnit = { [BENCH]: { unit: 'lb', _ts: 1 } }
    const e = read(slot({ loadGoal: { w: 100, u: 'kg' }, loadStart: { pct: 80, rm: 1 } }))
    expect(e.target_load.weight).toBeCloseTo(100, 1)
    expect(e.initial_load.weight).toBeGreaterThan(90)
    expect(e.initial_load.weight).toBeLessThan(95)
  })

  test('preview_session reads the plan the same way', () => {
    S.routines = [{ id: 'A', name: 'A', prog: 'off', ex: [slot(LOADS)] }]
    _seedStateForTests(S)
    const planned = call('preview_session', { routine_id: 'A' }).exercises[0].planned
    expect(planned.summary).toContain('80% 1RM (92.5 kg)')
    expect(planned.summary).not.toContain('Target')
  })
})
