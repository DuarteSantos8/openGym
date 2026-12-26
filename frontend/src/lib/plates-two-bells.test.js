// Loadable dumbbells share the plates you counted (#2304): a lift with two of them gets half of the
// plates for each, one with a single bell gets all of them. The reporter's own kit: 2 kg handles,
// four pairs of 2.5 and two pairs of 1.25, and 17 kg on the list.
import { describe, expect, test } from 'vitest'
import { EXDB, exerciseOf } from './exercises.ts'
import { bellsIn, ownedWeightsFor, pairsRunOut } from './dumbbells.ts'
import { dropGrid, loadingFor, plateTotal, rowLoad } from './plates.ts'
import { plateShare } from './plate-stock.ts'
import { nextPrescription } from './progression.ts'
import { weightLadder } from './live-adjust.js'
import { buildPlannedEntry } from './session-start.js'

const RDL = EXDB.find(e => e.n === 'dumbbell romanian deadlift').id
const ROW = EXDB.find(e => e.eq === 'dumbbell' && /\bone arm\b.*\brow\b|\brow\b.*\bone arm\b/.test(e.n)).id
const WEIGHTS = [7, 9.5, 12, 14.5, 17]
const kit = (more = {}) => ({
  unit: 'kg', workouts: [], routines: [], exWeights: {},
  plates: { kg: { 2.5: 4, 1.25: 2, _ts: 1 } }, dumbbells: { kg: { weights: WEIGHTS, _ts: 1 } },
  loadKind: { [RDL]: { kind: 'pairs', _ts: 1 }, [ROW]: { kind: 'pairs', _ts: 1 } }, barWeights: { [RDL]: 2, [ROW]: 2 }, ...more,
})
const cfg = (id, more = {}) => ({ id, mode: 'reps', sets: 3, reps: 8, weight: 14.5, prog: 'linear', ...more })
const load = (S, c, w) => { const { kind, base, inv, of } = loadingFor(S, c); return rowLoad(kind, w, base, inv, of) }
const did = (id, w, target = {}) => ({ id: 'w1', d: 1000, start: 1000, end: 2000, rid: 'r1', entries: [{ id, rid: 'r1', target: { ...cfg(id), weight: w, ...target }, sets: Array.from({ length: 3 }, () => ({ w, r: 8, done: true })) }] })

test('the exercises are what the test says they are', () => {
  expect(exerciseOf(RDL).eq).toBe('dumbbell')
  expect([bellsIn({ id: RDL }), bellsIn({ id: ROW })]).toEqual([2, 1])
})

describe('the plate line', () => {
  test('17 kg goes on one dumbbell, not on two', () => {
    expect(load(kit(), cfg(ROW), 17)).toMatchObject({ plates: [2.5, 2.5, 2.5], missing: 0 })
    expect(load(kit(), cfg(RDL), 17)).toMatchObject({ plates: [2.5, 2.5, 1.25], missing: 1.25 })
    expect(load(kit(), cfg(RDL), 14.5)).toMatchObject({ plates: [2.5, 2.5, 1.25], missing: 0 })
  })
  test('logged as both together, the line is one dumbbell’s', () => {
    const S = kit({ dbLoad: { [RDL]: { mode: 'total', _ts: 1 } } })
    expect(load(S, cfg(RDL), 29)).toMatchObject({ plates: [2.5, 2.5, 1.25], missing: 0 })
    expect(plateTotal('pairs', 2, [2.5, 2.5, 1.25], 2)).toBe(29)
    expect(dropGrid({ ...S, dumbbells: {} }, cfg(RDL))(34)).toBe(29)
  })
  test('a rack nobody counted, a bar and a belt keep every plate', () => {
    expect(loadingFor(kit({ plates: {} }), cfg(RDL)).inv.every(p => p.n === 6)).toBe(true)
    expect(loadingFor(kit(), { id: '0025' }).inv).toEqual([{ w: 2.5, n: 4 }, { w: 1.25, n: 2 }])
    expect(loadingFor(kit({ loadKind: {} }), cfg(RDL, { bodyweight: true })).inv).toEqual([{ w: 2.5, n: 4 }, { w: 1.25, n: 2 }])
  })
  test('an odd pair is a plate for each end of one, or one for each stack', () => {
    expect(plateShare('pairs', [{ w: 5, n: 3 }, { w: 2.5, n: 1 }])).toEqual([{ w: 5, n: 1 }])
    expect(plateShare('single', [{ w: 5, n: 3 }])).toEqual([{ w: 5, n: 1.5 }])   // three plates a bell
  })
})

describe('what is suggested and stepped to', () => {
  test('two dumbbells skip the weight there are plates for only once', () => {
    expect(ownedWeightsFor(kit(), cfg(RDL))).toEqual([7, 9.5, 12, 14.5])
    expect(ownedWeightsFor(kit(), cfg(ROW))).toEqual(WEIGHTS)
    expect([pairsRunOut(kit(), cfg(RDL)), pairsRunOut(kit(), cfg(ROW))]).toEqual([true, false])
    expect(ownedWeightsFor(kit({ dbLoad: { [RDL]: { mode: 'total', _ts: 1 } } }), cfg(RDL))).toEqual([14, 19, 24, 29])
  })
  test('a fixed dumbbell, no plate loading and no counted plates change nothing', () => {
    expect(ownedWeightsFor(kit({ dumbbells: { kg: { weights: [14.5, 17, 30], _ts: 1 } } }), cfg(RDL))).toEqual([14.5, 30])
    expect(ownedWeightsFor(kit({ loadKind: {} }), cfg(RDL))).toEqual(WEIGHTS)
    expect(ownedWeightsFor(kit({ plates: {} }), cfg(RDL))).toEqual(WEIGHTS)
  })
  test('plates for one dumbbell only leave the list as it is, not the plain increment', () => {
    const S = kit({ plates: { kg: { 5: 1, 2.5: 1, _ts: 1 } }, dumbbells: { kg: { weights: [7, 12, 17], _ts: 1 } }, workouts: [did(RDL, 12)] })
    expect(ownedWeightsFor(S, cfg(RDL))).toEqual([7, 12, 17])
    expect(nextPrescription(S, cfg(RDL), { id: 'r1', ex: [cfg(RDL)] })).toMatchObject({ kind: 'up', weight: 17 })
  })
  test('progression holds at the heaviest pair and still raises the one-arm row', () => {
    const r = id => ({ id: 'r1', ex: [cfg(id)] })
    const S = id => kit({ workouts: [did(id, 14.5)] })
    expect(nextPrescription(S(RDL), cfg(RDL), r(RDL))).toMatchObject({ kind: 'hold', weight: 14.5 })
    expect(nextPrescription(S(RDL), cfg(RDL), r(RDL)).why[0]).toContain('heaviest pair')
    expect(nextPrescription(S(ROW), cfg(ROW), r(ROW))).toMatchObject({ kind: 'up', weight: 17 })
  })
  test('plus stops there too, minus finds the way back from a typed 17', () => {
    expect(weightLadder(kit(), cfg(RDL), 14.5).v.at(-1)).toBe(14.5)
    expect(weightLadder(kit(), cfg(ROW), 14.5).v.at(-1)).toBe(17)
    const from17 = weightLadder(kit(), cfg(RDL), 17)
    expect([from17.v[from17.i], from17.v[from17.i - 1]]).toEqual([17, 14.5])
  })
  test('a weight typed into the routine opens as typed', () => {
    const c = cfg(RDL, { weight: 17, prog: 'off' })
    const e = buildPlannedEntry(kit({ progression: 'off' }), c, { id: 'r1', prog: 'off', ex: [c] })
    expect(e.sets.map(s => s.w)).toEqual([17, 17, 17])
  })
})
