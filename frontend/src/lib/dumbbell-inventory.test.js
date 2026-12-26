// The dumbbells you own (issue #376): a per-unit list that progression, deloads, warm-ups, drops
// and the stepper of dumbbell lifts snap to. Without one, everything stays on the increment.
import { describe, expect, it } from 'vitest'
import {
  presetWeights, cleanWeights, dumbbellsOf, ownsDumbbells, withDumbbells, ownedWeightsFor,
  ownedUp, ownedDown, ownedFloor, stepOwned, ownedDeload, ownedAround, withDbLoad,
} from './dumbbells.ts'
import { nextPrescription, selectDeloadCandidate } from './progression.ts'
import { buildPlannedEntry } from './session-start.js'
import { dropGrid } from './plates.ts'
import { nextDropWeight } from './workout-model.ts'
import { mergeStates } from './sync-merge.ts'
import { EXIDX } from './exercises.ts'

const CURL = '0294'      // dumbbell biceps curl
const BENCH = '0289'     // dumbbell bench press
const ROW = '0292'       // dumbbell one arm bent-over row
const KB = '0517'        // kettlebell
const SQUAT = '0043'     // barbell
// The adjustable set from the issue: irregular steps no increment fits.
const RACK = [3, 6, 8, 9, 11, 13, 15, 17, 18, 19, 21, 24]

const state = (workouts = [], extra = {}) => ({ unit: 'kg', workouts, routines: [], exWeights: {}, dumbbells: { kg: { weights: RACK, _ts: 1 } }, ...extra })
const session = (d, id, w, reps, target = {}) => ({
  id: 'w' + d, d, start: new Date(d + 'T10:00:00').getTime(),
  entries: [{ id, target: { sets: 2, reps: 8, mode: 'reps', ...target }, sets: reps.map(r => ({ w, r, done: true })) }],
})
const cfg = (id, extra = {}) => ({ id, sets: 2, reps: 8, weight: 0, mode: 'reps', inc: 2, ...extra })

describe('the inventory', () => {
  it('the exercises used here are what the test assumes', () => {
    expect(EXIDX[CURL].eq).toBe('dumbbell')
    expect(EXIDX[BENCH].eq).toBe('dumbbell')
    expect(EXIDX[ROW].n).toMatch(/one arm/)
    expect(EXIDX[KB].eq).toBe('kettlebell')
    expect(EXIDX[SQUAT].eq).toBe('barbell')
  })

  it('offers the usual racks as quick fills', () => {
    const kg = presetWeights('kg')
    expect(kg[0]).toBe(2)
    expect(kg.at(-1)).toBe(50)
    expect(kg).toHaveLength(25)
    const lb = presetWeights('lb')
    expect([lb[0], lb[1], lb.at(-1)]).toEqual([5, 10, 100])
  })

  it('is kept per unit, sorted, without doubles or junk, and stamped', () => {
    expect(cleanWeights([9, '3', 9, -1, 0, 'x', 6.5])).toEqual([3, 6.5, 9])
    const S = { unit: 'kg', dumbbells: { lb: { weights: [5, 10], _ts: 1 } } }
    const next = withDumbbells(S, [21, 3, 9], 7)
    expect(next.kg).toEqual({ weights: [3, 9, 21], _ts: 7 })
    expect(next.lb).toEqual({ weights: [5, 10], _ts: 1 })
    expect(dumbbellsOf({ ...S, dumbbells: next })).toEqual([3, 9, 21])
    // An empty list is no inventory again, stamped so the clear wins a sync too.
    const cleared = withDumbbells({ ...S, dumbbells: next }, [], 8)
    expect(cleared.kg).toEqual({ weights: [], _ts: 8 })
    expect(ownsDumbbells({ unit: 'kg', dumbbells: cleared })).toBe(false)
    // A profile switched to lb sees its lb list, not a conversion of the kg one.
    expect(dumbbellsOf({ unit: 'lb', dumbbells: next })).toEqual([5, 10])
  })

  it('applies to loaded dumbbell lifts only', () => {
    const S = state()
    expect(ownedWeightsFor(S, { id: CURL })).toEqual(RACK)
    expect(ownedWeightsFor(state([], { dumbbells: {} }), { id: CURL })).toBe(null)
    expect(ownedWeightsFor(S, { id: SQUAT })).toBe(null)
    expect(ownedWeightsFor(S, { id: KB })).toBe(null)
    expect(ownedWeightsFor(S, { id: CURL, bodyweight: true })).toBe(null)
  })

  it('moves in pairs when two bells are logged together', () => {
    const S = state([], { dbLoad: withDbLoad({}, BENCH, 'total', 1) })
    expect(ownedWeightsFor(S, { id: BENCH })).toEqual(RACK.map(w => w * 2))
    expect(ownedWeightsFor(S, { id: BENCH, dbLoad: 'each' })).toEqual(RACK)
    // One arm holds one bell, whatever the meaning.
    expect(ownedWeightsFor(S, { id: ROW, dbLoad: 'total' })).toEqual(RACK)
  })

  it('shares plate stock between two bells without rejecting a one-bell lift', () => {
    const S = state([], {
      dumbbells: { kg: { weights: [7, 17], _ts: 1 } },
      plates: { kg: { 2.5: 4, 1.25: 2, _ts: 1 } },
      barWeights: { [BENCH]: 2, [ROW]: 2 },
      loadKind: { [BENCH]: { kind: 'pairs' }, [ROW]: { kind: 'pairs' } },
    })
    expect(ownedWeightsFor(S, { id: BENCH })).toEqual([7])
    expect(ownedWeightsFor(S, { id: ROW })).toEqual([7, 17])
  })

  it('returns no owned grid when plate loading makes every listed weight impossible', () => {
    const S = state([], {
      dumbbells: { kg: { weights: [17], _ts: 1 } },
      plates: { kg: { 2.5: 1, _ts: 1 } },
      barWeights: { [BENCH]: 0 },
      loadKind: { [BENCH]: { kind: 'pairs' } },
    })
    expect(ownedWeightsFor(S, { id: BENCH })).toBeUndefined()
  })

  it('allows different plate stacks to share the inventory exactly', () => {
    const S = state([], {
      dumbbells: { kg: { weights: [5], _ts: 1 } },
      plates: { kg: { 2.5: 1, 1.25: 2, _ts: 1 } },
      barWeights: { [BENCH]: 0 },
      loadKind: { [BENCH]: { kind: 'pairs' } },
    })
    expect(ownedWeightsFor(S, { id: BENCH })).toEqual([5])
  })

  it('finds different plate mixes across two stacks', () => {
    const S = state([], {
      dumbbells: { kg: { weights: [12], _ts: 1 } },
      plates: { kg: { 5: 1, 3: 1, 2: 2, _ts: 1 } },
      barWeights: { [ROW]: 0 },
      loadKind: { [ROW]: { kind: 'pairs' } },
    })
    // One stack takes both 3 kg plates; the other takes three 2 kg plates.
    expect(ownedWeightsFor(S, { id: ROW })).toEqual([12])
  })

  it('does not turn an empty feasible rack into an undefined undulating prescription', () => {
    const S = state([session('2026-11-20', CURL, 17, [8, 8])], {
      dumbbells: { kg: { weights: [17], _ts: 1 } },
      plates: { kg: { 2.5: 1, _ts: 1 } },
      barWeights: { [CURL]: 0 },
      loadKind: { [CURL]: { kind: 'pairs' } },
    })
    const result = nextPrescription(S, cfg(CURL, { prog: 'undulating', weight: 17, inc: 2.5 }))
    expect(Number.isFinite(result.weight)).toBe(true)
  })

  it('does not report the rack end when no listed weight is feasible', () => {
    const S = state([session('2026-11-20', CURL, 17, [8, 8])], {
      dumbbells: { kg: { weights: [17], _ts: 1 } },
      plates: { kg: { 2.5: 1, _ts: 1 } },
      barWeights: { [CURL]: 0 },
      loadKind: { [CURL]: { kind: 'pairs' } },
    })
    const result = nextPrescription(S, cfg(CURL, { prog: 'linear', weight: 17, inc: 2.5 }))
    expect(result.why?.join(' ')).not.toContain('outgrown the rack')
  })

  it('uses the same rounded target as the plate row', () => {
    const S = state([], {
      dumbbells: { kg: { weights: [7.001], _ts: 1 } },
      plates: { kg: { 2.5: 4, 1.25: 2, _ts: 1 } },
      barWeights: { [BENCH]: 2 },
      loadKind: { [BENCH]: { kind: 'pairs' } },
    })
    expect(ownedWeightsFor(S, { id: BENCH })).toEqual([7.001])
  })
})

describe('walking the list', () => {
  it('finds the neighbours, from on and off the list', () => {
    expect(ownedUp(RACK, 21)).toBe(24)
    expect(ownedUp(RACK, 10)).toBe(11)
    expect(ownedUp(RACK, 9, 2)).toBe(13)
    expect(ownedUp(RACK, 24)).toBe(null)
    expect(ownedDown(RACK, 9)).toBe(8)
    expect(ownedDown(RACK, 3)).toBe(null)
    expect(ownedFloor(RACK, 10.5)).toBe(9)
    expect(ownedFloor(RACK, 1)).toBe(3)
  })

  it('steps like a stepper and stops at either end', () => {
    expect(stepOwned(RACK, 6, 1)).toBe(8)
    expect(stepOwned(RACK, 6, -1)).toBe(3)
    expect(stepOwned(RACK, 24, 1)).toBe(24)
    expect(stepOwned(RACK, 3, -1)).toBe(3)
    expect(stepOwned(RACK, 10, 1)).toBe(11)
    expect(stepOwned(RACK, 10, -1)).toBe(9)
  })

  it('deloads to the owned bell nearest the target, below the current one', () => {
    expect(ownedDeload(RACK, 21, 0.9)).toBe(19)
    expect(ownedDeload(RACK, 3, 0.9)).toBe(3)
    expect(ownedAround(10, RACK, 21, true)).toEqual([9, 11])
    expect(ownedAround(22, RACK, 21, true)).toEqual([19])
  })
})

describe('progression over owned dumbbells', () => {
  it('raises to the next bell, not to the next step of the increment', () => {
    const S = state([session('2026-10-01', CURL, 21, [8, 8])])
    const p = nextPrescription(S, cfg(CURL), null)
    expect(p.kind).toBe('up')
    expect(p.weight).toBe(24)
    expect(p.why[1]).toBe(3)
  })

  it('without a list, the increment decides as before', () => {
    const S = state([session('2026-10-01', CURL, 21, [8, 8])], { dumbbells: {} })
    expect(nextPrescription(S, cfg(CURL), null).weight).toBe(23)
  })

  it('goes from an off-list weight to the nearest bell up', () => {
    const S = state([session('2026-10-01', CURL, 10, [8, 8])])
    expect(nextPrescription(S, cfg(CURL), null).weight).toBe(11)
  })

  it('holds at the heaviest bell and says so', () => {
    const S = state([session('2026-10-01', CURL, 24, [8, 8])])
    const p = nextPrescription(S, cfg(CURL), null)
    expect(p.kind).toBe('hold')
    expect(p.weight).toBe(24)
    expect(p.why[0]).toMatch(/heaviest dumbbell/)
  })

  it('double progression raises to the next bell at the top of the range, holds at the last', () => {
    const at = w => state([session('2026-10-01', CURL, w, [12, 12], { reps: 12, repsMin: 8 })])
    const up = nextPrescription(at(18), cfg(CURL, { prog: 'double', reps: 12, repsMin: 8 }), null)
    expect([up.kind, up.weight, up.reps]).toEqual(['up', 19, 8])
    const top = nextPrescription(at(24), cfg(CURL, { prog: 'double', reps: 12, repsMin: 8 }), null)
    expect([top.kind, top.weight]).toEqual(['hold', 24])
  })

  it('a deload lands on a bell you own', () => {
    // Greyskull deloads after one miss, by its factor, onto the list.
    const grey = state([session('2026-10-01', CURL, 21, [8, 5])])
    const g = nextPrescription(grey, cfg(CURL, { prog: 'greyskull' }), null)
    expect(g.kind).toBe('deload')
    expect(RACK).toContain(g.weight)
    expect(g.weight).toBe(19)
    // Linear's Epley deload after three stalls picks its candidates from the list too.
    const lin = state(['2026-10-01', '2026-10-03', '2026-10-05'].map(d => session(d, CURL, 21, [8, 5])))
    const l = nextPrescription(lin, cfg(CURL), null)
    expect(l.kind).toBe('deload')
    expect(RACK).toContain(l.weight)
    expect(l.weight).toBeLessThan(21)
  })

  it('the Epley selector keeps to the list when given one', () => {
    const c = selectDeloadCandidate({ currentWeight: 21, targetWeight: 21, targetReps: 8, step: 2, owned: RACK })
    expect(RACK).toContain(c.weight)
    const grid = selectDeloadCandidate({ currentWeight: 21, targetWeight: 21, targetReps: 8, step: 2 })
    expect(grid.weight % 2).toBe(0)
  })
})

describe('warm-ups and drops over owned dumbbells', () => {
  it('ramps the warm-up onto the heaviest bell under the rung', () => {
    const S = state([session('2026-10-01', CURL, 21, [8, 6])])
    const built = buildPlannedEntry(S, cfg(CURL, { warmupSets: 1 }), null)
    const warm = built.sets.find(s => s.phase === 'warmup')
    expect(built.sets.at(-1).w).toBe(21)
    expect(warm.w).toBe(9)
  })

  it('drops onto a bell you own', () => {
    const grid = dropGrid(state(), cfg(CURL))
    expect(nextDropWeight(21, 20, grid)).toBe(15)
    // A barbell keeps its own rule.
    expect(typeof dropGrid(state(), cfg(SQUAT))).not.toBe('function')
  })

  it('returns zero when no positive shared load is plate-feasible', () => {
    const S = state([], {
      dumbbells: { kg: { weights: [17], _ts: 1 } },
      plates: { kg: { 2.5: 1, _ts: 1 } },
      barWeights: { [BENCH]: 0 },
      loadKind: { [BENCH]: { kind: 'pairs' } },
    })
    const grid = dropGrid(S, { id: BENCH })
    expect(grid(13.6)).toBe(0)
    expect(nextDropWeight(17, 20, grid)).toBe(0)
  })

  it('keeps the handle as the minimum and returns zero when no drop is possible', () => {
    const S = state([], {
      dumbbells: {},
      plates: { kg: { 2.5: 1, _ts: 1 } },
      barWeights: { [BENCH]: 8 },
      loadKind: { [BENCH]: { kind: 'pairs' } },
      dbLoad: withDbLoad({}, BENCH, 'total', 1),
    })
    const grid = dropGrid(S, { id: BENCH })
    expect(grid(8)).toBe(16)
    expect(nextDropWeight(17, 20, grid)).toBe(16)
    expect(nextDropWeight(16, 50, grid)).toBe(0)
  })
})

describe('sync', () => {
  it('keeps the list of a unit last edited on either device, whole', () => {
    const a = { ...state(), _ts: 10, dumbbells: { kg: { weights: [3, 6], _ts: 10 } } }
    const b = { ...state(), _ts: 20, dumbbells: { kg: { weights: [9, 11], _ts: 5 }, lb: { weights: [10], _ts: 4 } } }
    const merged = mergeStates(a, b)
    expect(merged.dumbbells.kg).toEqual({ weights: [3, 6], _ts: 10 })
    expect(merged.dumbbells.lb).toEqual({ weights: [10], _ts: 4 })
  })
})
