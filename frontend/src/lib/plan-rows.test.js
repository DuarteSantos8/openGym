// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { planRows, techniqueOf } from './plan-rows.ts'
import { DEF } from '../store/useStore.js'

const S = { ...structuredClone(DEF), unit: 'kg', restSec: 90 }
const ctx = x => ({ S, mode: 'reps', policy: 'linear', ranged: false, bodyweight: false, backoff: false, step: 2.5, unit: 'kg', rest: 90, ...x })
const bench = { id: '0025', mode: 'reps', sets: 3, reps: 10, weight: 80 }
const brief = rows => rows.map(r => (r.warm ? 'w ' : '') + r.label + '@' + r.w)

describe('planRows', () => {
  it('straight sets', () => {
    expect(brief(planRows(bench, ctx()))).toEqual(['10@80', '10@80', '10@80'])
  })
  it('a range: the bottom and the top', () => {
    const [a] = planRows({ ...bench, repsMin: 8 }, ctx({ policy: 'double', ranged: true }))
    expect(a).toMatchObject({ n: 8, to: 10, label: '8–10' })
  })
  it('back-off sets by the step and by percent, with reps of their own', () => {
    expect(brief(planRows({ ...bench, backoff: true }, ctx({ backoff: true })))).toEqual(['10@80', '10@77.5', '10@75'])
    expect(brief(planRows({ ...bench, reps: 5, weight: 100, backoff: true, backoffPct: 85, backoffReps: 8 }, ctx({ backoff: true })))).toEqual(['5@100', '8@85', '8@85'])
  })
  it('a pyramid, set by set, Max open-ended', () => {
    const rows = planRows({ ...bench, pyramid: [12, 8, 'max'], pyramidWeight: [60, 80, 85], pyramidRest: [60, 0, 0] }, ctx())
    expect(brief(rows)).toEqual(['12@60', '8@80', 'Max@85'])
    expect(rows.map(r => r.rest)).toEqual([60, 90, 90])
    expect(rows[2].open).toBe(true)
  })
  it('5/3/1 from the training max', () => {
    const rows = planRows({ ...bench, prog: 'wendler', tm: 100, tmU: 'kg' }, ctx({ policy: 'wendler' }))
    expect(brief(rows)).toEqual(['5@65', '5@75', '5+@85'])
    expect(rows[2]).toMatchObject({ open: true, fail: true })
  })
  it('per side: one side’s reps, twice', () => {
    expect(planRows({ ...bench, reps: 20, side: true }, ctx())[0]).toMatchObject({ n: 10, label: '2×10' })
  })
  it('a rest-pause is one set and says what follows', () => {
    expect(brief(planRows({ ...bench, intensifier: { type: 'restpause', totalReps: 8, restSec: 15 } }, ctx()))).toEqual(['10+8@80'])
  })
  it('sets to failure: the last, all, or the ones picked', () => {
    const f = x => planRows({ ...bench, ...x }, ctx()).map(r => !!r.fail)
    expect(f({ lastToFailure: true })).toEqual([false, false, true])
    expect(f({ failureSets: 'all' })).toEqual([true, true, true])
    expect(f({ failureSets: [1] })).toEqual([true, false, false])
  })
  it('warm-ups only when the slot has them, each with its own weight and reps', () => {
    expect(planRows(bench, ctx()).some(r => r.warm)).toBe(false)
    const own = planRows({ ...bench, warmup: 'own', warmupRows: [{ wb: true, r: 10 }, { wp: 50, r: 5 }] }, ctx({ floor: 20, grid: 2.5 })).filter(r => r.warm)
    expect(own.map(r => r.r ?? r.n)).toEqual([10, 5])
    expect(own[0].w).toBe(20)
    expect(planRows({ ...bench, warmupSets: 2 }, ctx({ floor: 20 })).filter(r => r.warm)).toHaveLength(2)
    // Nothing to ramp to without a weight.
    expect(planRows({ ...bench, weight: 0, warmup: 'auto' }, ctx()).some(r => r.warm)).toBe(false)
  })
  it('holds, carries and cardio', () => {
    expect(planRows({ id: 'x', sets: 2, sec: 45, side: true }, ctx({ mode: 'time' })).map(r => r.label)).toEqual(['2×45', '2×45'])
    expect(planRows({ id: 'x', sets: 2, m: 30, weight: 32 }, ctx({ mode: 'distance' }))[0]).toMatchObject({ n: 30, w: 32 })
    expect(planRows({ id: 'x', sets: 1, min: 20, speed: 9 }, ctx({ mode: 'cardio' }))[0]).toMatchObject({ n: 20, w: 0 })
  })
  it('survives a half-typed or broken slot', () => {
    for (const c of [{}, { sets: 0, reps: 0 }, { sets: '', reps: null, weight: -5 }, { pyramid: ['max'] }, { intensifier: {} }]) {
      const rows = planRows({ id: '0025', ...c }, ctx())
      expect(rows.length).toBeGreaterThan(0)
      for (const r of rows) { expect(r.n).toBeGreaterThan(0); expect(r.w).toBeGreaterThanOrEqual(0) }
    }
  })
})

describe('techniqueOf', () => {
  it('reads the intensifier, and none on a pyramid', () => {
    expect(techniqueOf({ ...bench, intensifier: { type: 'dropset', count: 2, pct: 25, on: 'last' } })).toEqual({ type: 'dropset', count: 2, pct: 25, last: true })
    expect(techniqueOf({ ...bench, pyramid: [10], intensifier: { type: 'dropset' } })).toBeNull()
    expect(techniqueOf(bench)).toBeNull()
  })
})
