import { describe, it, expect } from 'vitest'
import { convertWeight, convertStateUnit } from './units.js'
import { bestWeightFor, sessionVolume, setsDone, workoutVolume } from './history.js'
import { sessionPrs } from './finish-workout.js'
import { inventoryFor, withPlatePairs } from './plates.js'

describe('convertWeight', () => {
  it('rounds lb to a half and kg to a quarter', () => {
    expect(convertWeight(60, 'kg', 'lb')).toBe(132.5)
    expect(convertWeight(135, 'lb', 'kg')).toBe(61.25)
    expect(convertWeight(2.5, 'kg', 'lb')).toBe(5.5)
  })
  it('leaves the value alone for the same unit, nothing, or garbage', () => {
    expect(convertWeight(60, 'kg', 'kg')).toBe(60)
    expect(convertWeight(null, 'kg', 'lb')).toBe(null)
    expect(convertWeight('', 'kg', 'lb')).toBe('')
    expect(convertWeight('abc', 'kg', 'lb')).toBe('abc')
  })
  it('round-trips plate-loadable numbers', () => {
    for (const kg of [20, 42.5, 60, 100, 142.5]) {
      expect(convertWeight(convertWeight(kg, 'kg', 'lb'), 'lb', 'kg')).toBe(kg)
    }
  })
})

describe('convertStateUnit', () => {
  const S = {
    unit: 'kg', targetW: 80, bodyweight: [{ d: '2026-01-01', w: 82.4, t: 1 }],
    exWeights: { '0025': { w: 80, d: '2026-01-01' }, legacy: 100 }, barWeights: { '0025': 15 },
    routines: [{ id: 'r', ex: [{ id: '0025', sets: 3, reps: 5, weight: 80, inc: 2.5, warmup: [{ weight: 40, reps: 8 }] }, { id: 'plank', mode: 'time', sec: 30, inc: 5 }] }],
    workouts: [{ id: 'w', entries: [{ id: '0025', topW: 80, target: { weight: 80 }, planned: { sets: 3, reps: 5, weight: 80 }, sets: [{ w: 80, r: 5, done: true, drops: [{ w: 60, r: 5 }] }] }] }],
    active: { id: 'a', entries: [{ id: '0025', sets: [{ w: 82.5, r: 5, done: false }] }] },
    workoutView: 'list',
  }
  it('converts every stored weight and keeps everything else', () => {
    const out = convertStateUnit(S, 'lb')
    expect(out.unit).toBe('lb')
    expect(out.targetW).toBe(176.4)                 // body weight keeps its 0.1, see below
    expect(out.bodyweight[0]).toEqual({ d: '2026-01-01', w: 181.7, t: 1 })
    expect(out.exWeights['0025'].w).toBe(176.5)
    expect(out.exWeights.legacy).toBe(220.5)
    expect(out.barWeights['0025']).toBe(33)     // a custom 15 kg bar is the 33 lb bar
    expect(out.routines[0].ex[0]).toMatchObject({ weight: 176.5, inc: 5, warmup: [{ weight: 88, reps: 8 }] })
    expect(out.routines[0].ex[1]).toEqual({ id: 'plank', mode: 'time', sec: 30, inc: 5 })   // seconds stay seconds
    expect(out.workouts[0].entries[0]).toMatchObject({ topW: 176.5, target: { weight: 176.5 }, planned: { sets: 3, reps: 5, weight: 176.5 } })
    expect(out.workouts[0].entries[0].sets[0]).toMatchObject({ w: 176.5, done: true, drops: [{ w: 132.5, r: 5 }] })
    expect(out.active.entries[0].sets[0].w).toBe(182)
    expect(out.workoutView).toBe('list')
    expect(S.unit).toBe('kg')                       // the input is not mutated
    expect(S.workouts[0].entries[0].sets[0].w).toBe(80)
  })
  it('converts the weight a programme RPE target suggests (N1) with the session', () => {
    const state = { ...S, active: { id: 'a', entries: [{ id: '0025', plan: { kind: 'programme', prog: { week: 1, weeks: 3, rpe: 8, rpeW: 95 } }, sets: [] }] } }
    expect(convertStateUnit(state, 'lb').active.entries[0].plan.prog).toEqual({ week: 1, weeks: 3, rpe: 8, rpeW: 209.5 })
  })
  it('is a no-op for the unit already in use', () => {
    expect(convertStateUnit(S, 'kg')).toBe(S)
  })
  // The versions of a session two devices logged differently are whole workouts, held whole in
  // the conflict records (lib/replacement-lineage.js). One of them goes back into the history
  // when the person chooses it, so a snapshot left in the old unit comes back as 100 lb for the
  // 100 kg it was.
  it('converts the versions a conflict record holds, so a restored snapshot is in the profile\'s unit', () => {
    const snapshot = { id: 'B', bw: 82.4, vol: 700, entries: [{ id: '0025', sets: [{ w: 80, r: 5, done: true }] }] }
    const state = { ...S, replaceConflicts: { A: { target: 'A', at: 1, winner: 'B', kept: null, resolvedAt: null,
      versions: [{ key: 'B', at: 1, workout: snapshot }] } } }
    const out = convertStateUnit(state, 'lb')
    const w = out.replaceConflicts.A.versions[0].workout
    expect(w.entries[0].sets[0].w).toBe(176.5)
    expect(w.bw).toBe(181.7)
    expect(w.vol).toBe(workoutVolume({ entries: w.entries }))
    expect(out.replaceConflicts.A.versions[0].key).toBe('B')
    expect(out.replaceConflicts.A.target).toBe('A')
    expect(snapshot.entries[0].sets[0].w).toBe(80)   // the input is not mutated
  })
  it('converts a pyramid’s weight per set, leaving a set at 0 at 0 (#445)', () => {
    const state = { ...S, routines: [{ id: 'r', ex: [{ id: '0025', sets: 3, reps: 12, weight: 0, pyramid: [12, 10, 8], pyramidWeight: [60, 0, 80] }] }] }
    expect(convertStateUnit(state, 'lb').routines[0].ex[0].pyramidWeight).toEqual([132.5, 0, 176.5])
  })
  it('preserves legacy volume separately from an explicitly empty workout on a unit switch', () => {
    // An empty entry list with a saved volume is a summary whose sets are gone (an older client's
    // unit switch, or a backup whose broken entries were dropped): its number is all there is.
    const original = { unit: 'kg', workouts: [{ vol: 1000 }, { vol: '1000', entries: null }, { vol: 0, entries: [] }, { vol: 1000, entries: [] }] }
    const lb = convertStateUnit(original, 'lb')
    expect(lb.workouts.map(w => sessionVolume(w, lb))).toEqual([2204.6226, 2204.6226, 0, 2204.6226])
    expect(convertStateUnit(lb, 'kg').workouts.map(w => w.vol)).toEqual([1000, 1000, 0, 1000])
    expect(original.workouts[0]).toEqual({ vol: 1000 })
  })
  it('keeps converted summaries readable by History and the next workout’s record check', () => {
    const lb = convertStateUnit({ unit: 'kg', workouts: [{ vol: 1000 }, { entries: null, vol: 500 }] }, 'lb')
    expect(lb.workouts.map(setsDone)).toEqual([0, 0])
    expect(bestWeightFor(lb, '0043')).toBe(0)
    expect(sessionPrs(lb, [{ id: '0043', sets: [{ w: 60, r: 5, done: true }] }]).prs).toEqual(['0043'])
  })
  // History rows, the detail header, the month calendar and the heatmap tooltips read the
  // cached `vol` and `bw` off the saved workout rather than summing sets, so a conversion that
  // skips them shows kg totals under an lb label (QA C11).
  it('converts each workout\'s cached volume and session body weight, and the active session\'s (QA C11)', () => {
    const drop = { id: '0025', sets: [{ w: 80, r: 5, done: true, type: 'dropset', drops: [{ w: 60, r: 5 }] }, { w: 40, r: 8, done: true, phase: 'warmup' }] }
    const state = { ...S,
      workouts: [{ id: 'w', vol: 700, bw: 82.4, entries: [drop] }, { id: 'x', entries: [] }],
      active: { ...S.active, bw: 82.4 } }
    const out = convertStateUnit(state, 'lb')
    // 176.5 × 5 plus the 132.5 × 5 drop, warm-up left out — what the converted set list adds up to.
    expect(out.workouts[0].vol).toBe(1545)
    expect(workoutVolume(out.workouts[0])).toBe(1545)
    expect(out.workouts[0].bw).toBe(181.7)
    expect(out.active.bw).toBe(181.7)
    // A workout that never had a cached volume does not grow one.
    expect(out.workouts[1]).not.toHaveProperty('vol')
    expect(state.workouts[0].vol).toBe(700)          // the input is not mutated
  })
  // Body weight is weighed in and edited at 0.1, not loaded on a bar: rounding it to plate steps
  // moved 22 of 24 weigh-ins on a kg → lb → kg round trip (QA C15). The goal weight is one too.
  it('keeps body weight at 0.1 resolution and brings a kg → lb → kg round trip home (QA C15)', () => {
    const state = { unit: 'kg', targetW: 77, bodyweight: [78.6, 82.1, 82.2, 81.8, 81.4].map((w, i) => ({ d: `2026-01-0${i + 1}`, w, t: i })),
      workouts: [{ id: 'w', bw: 78.6, entries: [] }], active: { id: 'a', bw: 78.6, entries: [] } }
    const lb = convertStateUnit(state, 'lb')
    expect(lb.bodyweight.map(b => b.w)).toEqual([173.3, 181, 181.2, 180.3, 179.5])
    expect(lb.targetW).toBe(169.8)
    const back = convertStateUnit(lb, 'kg')
    expect(back.bodyweight.map(b => b.w)).toEqual([78.6, 82.1, 82.2, 81.8, 81.4])
    expect(back.targetW).toBe(77)
    expect(back.workouts[0].bw).toBe(78.6)
    expect(back.active.bw).toBe(78.6)
  })
})

describe('convertStateUnit: bar weights', () => {
  // 0025 barbell bench press (barbell), 1344 an EZ-bar exercise, 1383 a sled (not a bar).
  const conv = (barWeights, from, to) => convertStateUnit({ unit: from, barWeights }, to).barWeights

  it('an override equal to the old default drops out, so the new default applies (45 lb IS the 20 kg bar)', () => {
    expect(conv({ '0025': 45 }, 'lb', 'kg')).toEqual({})
    expect(conv({ '0025': 20 }, 'kg', 'lb')).toEqual({})
    expect(conv({ 1344: 25 }, 'lb', 'kg')).toEqual({})        // EZ bar 25 lb ↔ 10 kg
    expect(conv({ 1344: 10 }, 'kg', 'lb')).toEqual({})
  })

  it('an explicit 0 ("no bar") stays 0', () => {
    expect(conv({ '0025': 0 }, 'lb', 'kg')).toEqual({ '0025': 0 })
    expect(conv({ '0025': 0 }, 'kg', 'lb')).toEqual({ '0025': 0 })
  })

  it('a custom bar converts like any weight, and drops out when it lands on the new default', () => {
    expect(conv({ '0025': 33 }, 'lb', 'kg')).toEqual({ '0025': 15 })      // women's bar
    expect(conv({ '0025': 15 }, 'kg', 'lb')).toEqual({ '0025': 33 })
    expect(conv({ '0025': 44 }, 'lb', 'kg')).toEqual({})                  // 44 lb → 20 kg = the kg default
    expect(conv({ 1383: 100 }, 'lb', 'kg')).toEqual({ 1383: 45.25 })      // a sled's own weight is not a bar
    expect(conv({ 'no-such-id': 45 }, 'lb', 'kg')).toEqual({ 'no-such-id': 20.5 })
  })

  it('junk in the map is dropped', () => {
    expect(conv({ '0025': '45', 1344: -1, 1383: null }, 'lb', 'kg')).toEqual({})
  })
})

describe('convertStateUnit: plate inventories', () => {
  // Plates are kept per unit (lib/plates.js): the switch hands the rows the new unit's list and
  // leaves the old one for the way back, rather than turning 45 lb plates into 20.5 kg ones.
  const home = { 45: 1, 35: 1, 25: 1, 10: 2, _ts: 50 }
  const S = { unit: 'lb', plates: { lb: home }, loadKind: { '0025': { kind: 'none', _ts: 40 } }, barWeights: { 1383: 100 } }

  it('each unit keeps its own list; the kg side starts from the standard kg set', () => {
    const kg = convertStateUnit(S, 'kg')
    expect(kg.plates).toEqual({ lb: home })
    expect(kg.loadKind).toEqual(S.loadKind)
    expect(inventoryFor(kg)).toEqual(inventoryFor({ unit: 'kg' }))
    expect(kg.barWeights).toEqual({ 1383: 45.25 })   // a sled's own weight is a weight and converts
    const back = convertStateUnit(kg, 'lb')
    expect(back.plates).toEqual({ lb: home })
    expect(inventoryFor(back)).toEqual([{ w: 45, n: 1 }, { w: 35, n: 1 }, { w: 25, n: 1 }, { w: 10, n: 2 }])
  })

  it('a kg list counted after the switch is the one the kg rows use, and the lb list survives it', () => {
    const kg = convertStateUnit(S, 'kg')
    kg.plates = withPlatePairs(kg, 20, 1, 60)
    expect(inventoryFor(kg).find(p => p.w === 20).n).toBe(1)
    const back = convertStateUnit(kg, 'lb')
    expect(back.plates.lb).toEqual(home)
    expect(back.plates.kg).toMatchObject({ 20: 1, _ts: 60 })
  })
})
