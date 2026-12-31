import { describe, it, expect } from 'vitest'
import { convertWeight, convertStateUnit } from './units.js'
import { viewTarget } from './ex-unit.js'
import { workoutVolume } from './history.ts'
import { inventoryFor, withPlatePairs } from './plates.ts'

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
  it('is a no-op for the unit already in use', () => {
    expect(convertStateUnit(S, 'kg')).toBe(S)
  })
  it('converts a pyramid’s weight per set, leaving a set at 0 at 0 (#445)', () => {
    const state = { ...S, routines: [{ id: 'r', ex: [{ id: '0025', sets: 3, reps: 12, weight: 0, pyramid: [12, 10, 8], pyramidWeight: [60, 0, 80] }] }] }
    expect(convertStateUnit(state, 'lb').routines[0].ex[0].pyramidWeight).toEqual([132.5, 0, 176.5])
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

// A training max (lib/training-max.ts) is a load like any other, and its step a step.
describe('convertStateUnit and a training max', () => {
  const S = (unit, slot, target) => ({
    unit, routines: [{ id: 'r', ex: [{ id: '0025', prog: 'wendler', ...slot }] }],
    workouts: [{ d: '2026-03-01', entries: [{ id: '0025', target: { id: '0025', prog: 'wendler', ...target }, planned: { sets: 3, tm: slot.tm, ...(slot.tmU ? { tmU: slot.tmU } : {}) }, sets: [{ w: 65, r: 5, done: true }] }] }],
  })
  it('converts the TM, its step and the row weights, and moves the TM’s unit along', () => {
    const out = convertStateUnit(S('kg', { tm: 100, tmU: 'kg', tmInc: 2.5 }, { tm: 102.5, tmU: 'kg', wk: 1, rowWeights: [70, 80, 90] }), 'lb')
    expect(out.routines[0].ex[0]).toMatchObject({ tm: 220.5, tmU: 'lb', tmInc: 5 })
    const e = out.workouts[0].entries[0]
    expect(e.target).toMatchObject({ tm: 226, tmU: 'lb', wk: 1, rowWeights: [154.5, 176.5, 198.5] })
    expect(e.planned).toMatchObject({ tm: 220.5, tmU: 'lb' })
  })
  it('a TM without a unit stays without one', () => {
    const out = convertStateUnit(S('kg', { tm: 100 }, { tm: 100, wk: 0 }), 'lb')
    expect(out.routines[0].ex[0].tm).toBe(220.5)
    expect(out.routines[0].ex[0].tmU).toBeUndefined()
  })
  it('puts right a TM an older app left in the old unit before converting it', () => {
    // An older app switched kg → lb and left tm: 100 and tmU: 'kg'. Switching back to kg finds it.
    const out = convertStateUnit(S('lb', { tm: 100, tmU: 'kg', tmInc: 2.5 }, { tm: 100, tmU: 'kg', wk: 0 }), 'kg')
    expect(out.routines[0].ex[0]).toMatchObject({ tm: 100, tmU: 'kg', tmInc: 2.5 })
    expect(out.workouts[0].entries[0].target).toMatchObject({ tm: 100, tmU: 'kg' })
  })
  it('leaves every config without a TM exactly as before', () => {
    const plain = { unit: 'kg', routines: [{ id: 'r', ex: [{ id: '0025', sets: 3, reps: 5, weight: 60 }] }], workouts: [] }
    expect(convertStateUnit(plain, 'lb').routines[0].ex[0]).toEqual({ id: '0025', sets: 3, reps: 5, weight: 132.5 })
  })
})

describe('the loads of a percentage plan (lib/load-basis.ts)', () => {
  const cfg = { id: '0025', sets: 3, reps: 5, weight: 60, loadGoal: { w: 100, u: 'kg' }, loadRef: { w: 100, reps: 5, u: 'kg', d: '2026-08-01' }, loadStart: { pct: 75, rm: 1 } }
  const switched = (ex, unit = 'kg') => convertStateUnit({ unit, routines: [{ id: 'A', ex: [ex] }], workouts: [] }, unit === 'kg' ? 'lb' : 'kg').routines[0].ex[0]

  it('switch with the profile, the shares as they are', () => {
    expect(switched(cfg)).toMatchObject({ loadGoal: { w: 220.5, u: 'lb' }, loadRef: { w: 220.5, reps: 5, u: 'lb', d: '2026-08-01' }, loadStart: { pct: 75, rm: 1 } })
    expect(switched({ ...cfg, loadGoal: { pct: 90, rm: 1 } }).loadGoal).toEqual({ pct: 90, rm: 1 })
  })

  it('come right when an older app switched the rest and left them behind', () => {
    // On lb now, the target still saying 100 kg; switched back to kg it is 100 kg again.
    expect(switched(cfg, 'lb').loadGoal).toEqual({ w: 100, u: 'kg' })
  })

  it('keep a weight left in the exercise’s own unit exactly, whatever the profile’s is', () => {
    const S = { unit: 'kg', exUnit: { '0025': { unit: 'lb', _ts: 1 } } }
    const seen = viewTarget(S, '0025', { ...cfg, loadGoal: { w: 45, u: 'lb' }, loadRef: { w: 45, reps: 5, u: 'lb', d: '' } })
    expect(seen.loadGoal).toEqual({ w: 45, u: 'lb' })
    expect(seen.loadRef.w).toBe(45)
  })

  it('leave a plan without them the shape it was', () => {
    expect(Object.keys(switched({ id: '0025', sets: 3, reps: 5, weight: 60 }))).toEqual(['id', 'sets', 'reps', 'weight'])
  })
})

describe('a training max kept in the unit its exercise is pinned to', () => {
  it('shows as it is, without a trip through the profile’s grid', () => {
    const S = { unit: 'kg', exUnit: { '0025': { unit: 'lb', _ts: 1 } } }
    expect(viewTarget(S, '0025', { tm: 225, tmU: 'lb' })).toMatchObject({ tm: 225, tmU: 'lb' })
  })
})
