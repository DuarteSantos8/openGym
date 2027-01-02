// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { planRows, techniqueOf } from './plan-rows.ts'
import { DEF } from '../store/useStore.js'
import { buildSessionEntry } from './session-start.js'
import { _setLangState } from './i18n-core.ts'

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
  it('a rest-pause on the last set only leaves the others straight, as the session builds them', () => {
    const cfg = { ...bench, intensifier: { type: 'restpause', totalReps: 8, restSec: 15, on: 'last' } }
    expect(brief(planRows(cfg, ctx()))).toEqual(['10@80', '10@80', '10+8@80'])
    expect(techniqueOf(cfg).last).toBe(true)
  })
  it('a hold that climbs a time range shows both ends', () => {
    const hold = { id: '0025', mode: 'time', sets: 3, sec: 40, secMin: 30, weight: 10, prog: 'timeDouble' }
    expect(planRows(hold, ctx({ mode: 'time', policy: 'timeDouble', ranged: true }))[0]).toMatchObject({ n: 30, to: 40, label: '30–40' })
    expect(planRows(hold, ctx({ mode: 'time' }))[0]).toMatchObject({ n: 40, label: '40' })
  })
  it('a rep range that is only what to aim for shows as one', () => {
    expect(planRows({ ...bench, repsMin: 8 }, ctx({ ranged: true }))[0]).toMatchObject({ n: 8, to: 10, label: '8–10' })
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
  it('rests between warm-ups as they do, and in full before the first work set', () => {
    const c = { ...bench, sets: 2, restSec: 300, warmupSets: 2 }
    const rests = x => planRows({ ...c, ...x }, ctx({ warmupRest: 45 })).map(r => r.rest)
    expect(rests({ warmupRestOff: true })).toEqual([0, 300, 300, 300])
    expect(rests({ warmupRestSec: 60 })).toEqual([60, 300, 300, 300])
    expect(rests({})).toEqual([45, 300, 300, 300])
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

// The picture may not promise what the workout does not open with: both are built here and compared.
describe('the chart and the session it stands for', () => {
  const work = structuredClone(DEF)
  const both = (cfg, x) => {
    const st = { ...work, unit: 'kg', restSec: 90 }
    const rows = buildSessionEntry(st, cfg.id, cfg, { id: 'r', ex: [cfg] }, cfg).sets
    return [planRows(cfg, ctx({ S: st, ...x })), rows]
  }
  const warm = rows => rows.filter(r => r.warm || r.warmup)
  it('counted warm-ups land on the step the session loads by', () => {
    const [chart, session] = both({ ...bench, weight: 90, inc: 10, warmupSets: 2 }, { step: 10, load: 10, floor: 20 })
    expect(warm(session)).toHaveLength(2)
    expect(warm(chart).map(r => r.w)).toEqual(warm(session).map(r => r.w))
  })
  it('counted warm-ups without a weight, on holds and on carries', () => {
    for (const [cfg, mode, n] of [
      [{ ...bench, weight: 0, warmupSets: 2 }, 'reps', r => r.r],
      [{ id: '0025', mode: 'time', sets: 2, sec: 40, weight: 20, warmupSets: 2 }, 'time', r => r.sec],
      [{ id: '0025', mode: 'distance', sets: 2, m: 30, weight: 40, warmupSets: 2 }, 'distance', r => r.m],
    ]) {
      const [chart, session] = both(cfg, { mode, load: 2.5, floor: 20 })
      expect(warm(session), mode).toHaveLength(2)
      expect(warm(chart).map(r => [r.w, r.n]), mode).toEqual(warm(session).map(r => [r.w, n(r)]))
    }
  })
  it('a rest-pause on the last set only has as many sets as the session, the bursts on the last', () => {
    const [chart, session] = both({ ...bench, intensifier: { type: 'restpause', totalReps: 8, restSec: 15, on: 'last' } })
    expect(chart).toHaveLength(session.length)
    expect(session.map(s => s.r)).toEqual([10, 10, 18])
    expect(chart.map(r => r.label)).toEqual(['10', '10', '10+8'])
  })
  it('a rest-pause per side splits its bursts too', () => {
    const cfg = { ...bench, reps: 20, side: true, intensifier: { type: 'restpause', totalReps: 8, restSec: 15 } }
    const [[row], [set]] = both(cfg)
    expect(row.label).toBe('2×10+4')
    expect(techniqueOf(cfg).total).toBe(4)
    expect(set.sides.L.r).toBe(14)
  })
  it('a count typed on the way to another draws no more sets than Save keeps', () => {
    expect(planRows({ ...bench, sets: 99999, warmupSets: 2 }, ctx()).filter(r => !r.warm)).toHaveLength(50)
  })
  it('says Max in the app’s language', () => {
    _setLangState('es', { Max: 'Máx' }, null, null)
    expect(planRows({ ...bench, pyramid: [8, 'max'] }, ctx())[1].label).toBe('Máx')
    _setLangState('en', null, null, null)
  })
})
