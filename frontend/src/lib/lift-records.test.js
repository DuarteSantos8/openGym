// @vitest-environment happy-dom
// Stats → Lifts → Records (lib/lift-records.ts) says what the exercise page and its history say.
import { afterEach, describe, expect, it } from 'vitest'
import { liftRecords } from './lift-records.ts'
import { exerciseHistory } from './exercise-history.js'
import { best1RM, estimate1RM } from './onerm.ts'
import { bestWeightFor } from './history.ts'
import { currentDbLoad } from './dumbbells.ts'
import { exView } from './ex-unit.js'
import { registerCustom } from './exercises.ts'
import { buildDemoState } from './demoSeed.js'
import { DEF } from '../store/useStore.js'

const BENCH = '0025', DB = '0294', PULLUP = '0652', PLANK = '0463', ASSIST = '0017'
const W = (d, ...entries) => ({ id: d, d, start: new Date(d + 'T18:00:00').getTime(), entries })
const E = (id, rows, target = {}) => ({ id, target: { id, ...target }, sets: rows.map(([w, r, more]) => ({ w, r, done: true, ...more })) })
const state = (workouts, more = {}) => ({ unit: 'kg', workouts, routines: [], bodyweight: [], customEx: [], exWeights: {}, ...more })
const by = (S, id) => liftRecords(S).find(r => r.id === id)
afterEach(() => registerCustom([]))

// The two places a tap leads to: the exercise page (Best, From your log) and the history sheet.
function samePage(S) {
  const rows = liftRecords(S)
  for (const r of rows) {
    const V = exView(S, r.id)
    expect(r.weight, r.id).toBe(bestWeightFor(V, r.id, currentDbLoad(V, r.id)))
    expect(r.e1rm, r.id).toEqual(best1RM(V, r.id))
    expect(r.unit, r.id).toBe(V.unit)
    const h = exerciseHistory(V, r.id)
    if (h.metric === 'weight') expect(r.weight, r.id).toBe(h.best)
    if (h.metric === 'reps') expect(r.reps, r.id).toBe(h.best)
    if (h.e1rmPoints.length) expect(r.e1rm.est, r.id).toBe(Math.max(...h.e1rmPoints.map(p => p.y)))
  }
  return rows
}

describe('liftRecords', () => {
  it('gives the heaviest set with the most reps, and the best estimate with its own date', () => {
    const S = state([W('2026-10-01', E(BENCH, [[100, 3], [80, 12]])), W('2026-10-08', E(BENCH, [[100, 5]])), W('2026-10-15', E(BENCH, [[95, 9]]))])
    expect(by(S, BENCH)).toMatchObject({ weight: 100, reps: 5, d: '2026-10-08', unit: 'kg', sessions: 3, e1rm: { est: estimate1RM(95, 9), d: '2026-10-15', w: 95, r: 9 } })
    samePage(S)
  })
  it('agrees with the page on a whole training log, in every formula and unit', () => {
    const demo = { ...structuredClone(DEF), ...buildDemoState() }
    expect(samePage(demo).length).toBeGreaterThan(5)
    samePage({ ...demo, oneRmFormula: 'brzycki' })
    samePage({ ...demo, exUnit: Object.fromEntries(liftRecords(demo).slice(0, 3).map(r => [r.id, { unit: 'lb', _ts: 1 }])) })
  })
  it('reads dumbbells as they are read now, sides one by one, and an assisted machine the other way', () => {
    const side = (w, r, done = true) => ({ w, r, done })
    const S = state([
      W('2026-10-01', E(DB, [[40, 8]], { dbLoad: 'total' }), E(ASSIST, [[30, 8], [20, 6]])),
      W('2026-10-08', E(DB, [[18, 10]], { dbLoad: 'each' }), { id: BENCH, target: { id: BENCH, side: true }, sets: [{ w: 50, r: 18, done: true, sides: { L: side(50, 8), R: side(50, 10) } }] }),
    ])
    expect(by(S, DB)).toMatchObject({ weight: 20, reps: 8, d: '2026-10-01' })
    expect(by(S, BENCH)).toMatchObject({ weight: 50, reps: 10 })
    expect(by(S, ASSIST)).toMatchObject({ weight: 20, reps: 6, e1rm: null })
    samePage(S)
  })
  it('picks the set by the reps it shows, not by every rep of a cluster set or of both sides', () => {
    const cluster = { w: 90, r: 9, done: true, type: 'restpause', cluster: true, clusters: [{ r: 3 }, { r: 3 }, { r: 3 }] }
    const sides = (l, r) => ({ w: 20, r: l + r, done: true, sides: { L: { w: 20, r: l, done: true }, R: { w: 20, r, done: true } } })
    const S = state([
      W('2026-10-01', E(BENCH, [[90, 8]]), { id: DB, target: { id: DB, side: true }, sets: [sides(12, 6)] }),
      W('2026-10-08', { id: BENCH, target: { id: BENCH }, sets: [cluster] }, { id: DB, target: { id: DB, side: true }, sets: [sides(9, 10)] }),
      W('2026-10-15', E(BENCH, [[90, 8]])),
    ])
    expect(by(S, BENCH)).toMatchObject({ weight: 90, reps: 8, d: '2026-10-01' })
    expect(by(S, DB)).toMatchObject({ weight: 20, reps: 12, d: '2026-10-01' })
  })
  it('counts the reps of a lift without a load, and leaves out holds and warm-ups', () => {
    const S = state([W('2026-10-01', E(PULLUP, [[0, 9], [0, 12]]), { id: PLANK, target: { id: PLANK, mode: 'time' }, sets: [{ sec: 90, w: 0, done: true }] }, E(BENCH, [[60, 5], [200, 1, { phase: 'warmup' }]]))])
    expect(by(S, PULLUP)).toMatchObject({ weight: 0, reps: 12, e1rm: null })
    expect(by(S, PLANK)).toBeUndefined()
    expect(by(S, BENCH).weight).toBe(60)
    samePage(S)
  })
  it('keeps an old record that has only its top weight', () => {
    const S = state([{ ...W('2020-01-01'), entries: [{ id: BENCH, target: { id: BENCH }, sets: [], topW: 90 }] }, W('2026-10-01', E(BENCH, [[70, 5]]))])
    expect(by(S, BENCH)).toMatchObject({ weight: 90, reps: null, d: '2020-01-01' })
    expect(bestWeightFor(S, BENCH, currentDbLoad(S, BENCH))).toBe(90) // the page's Best; its history lists sets only
  })
  it('puts the lifts done most first; an empty or broken log has none', () => {
    const S = state([W('2026-10-01', E(BENCH, [[60, 5]]), E(DB, [[20, 5]])), W('2026-10-02', E(DB, [[20, 5]]))])
    expect(liftRecords(S).map(r => r.id)).toEqual([DB, BENCH])
    expect(liftRecords(state([]))).toEqual([])
    expect(liftRecords(state([{ id: 'x', d: '2026-10-01', entries: [null, { id: BENCH }] }]))).toEqual([])
  })
})

it('the history sheet estimates with the formula of the profile, as the page does', () => {
  const S = state([W('2026-10-01', E(BENCH, [[100, 8]]))], { oneRmFormula: 'brzycki' })
  expect(exerciseHistory(S, BENCH).sessions[0].e1rm).toBe(estimate1RM(100, 8, 'brzycki'))
})
