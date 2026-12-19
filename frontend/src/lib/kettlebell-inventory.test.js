// The kettlebells you own, with a count per size (lib/kettlebells.ts), as the rest of the app reads
// them through lib/dumbbells.js ownedWeightsFor: the stepper, progression, warm-ups, drops, sync.
import { describe, expect, it } from 'vitest'
import { ownedWeightsFor, ownedKindFor, bellPairFor, bellPairForRow, stepOwned, withDbLoad, rowsOnOwned, entryAs } from './dumbbells.ts'
import { withKettlebells, withNoKettlebells, ownsNoKettlebells, pairTotals } from './kettlebells.ts'
import { nextPrescription, readSession } from './progression.ts'
import { buildPlannedEntry, buildSessionEntries } from './session-start.js'
import { dropGrid } from './plates.ts'
import { nextDropWeight, isWarmupRow } from './workout-model.ts'
import { backoffPctAt } from './backoff.js'
import { mergeStates, STAMPED_MAPS } from './sync-merge.ts'
import { STAMPED_MAPS as API_STAMPED_MAPS } from '../../../api/sync-stamps.js'
import { EXIDX } from './exercises.ts'

const PRESS = '0553'     // kettlebell two arm military press
const ONE = '0531'       // kettlebell extended range one arm press on floor
const SWING = '0549'     // kettlebell swing
const GOBLET = '0534'    // kettlebell goblet squat
const CURL = '0294'      // dumbbell biceps curl
const bells = (...pairs) => pairs.map(([n, w]) => ({ w, n }))
const THREE_PAIRS = bells([2, 16], [2, 20], [2, 24])
const HOME = bells([2, 16], [2, 24], [2, 32], [1, 40])

const state = (list = HOME, extra = {}) => ({ unit: 'kg', workouts: [], routines: [], exWeights: {}, kettlebells: { kg: { bells: list, _ts: 1 } }, ...extra })
const session = (d, id, w, reps, target = {}) => ({
  id: 'w' + d, d, start: new Date(d + 'T10:00:00').getTime(),
  entries: [{ id, target: { sets: 2, reps: 8, mode: 'reps', ...target }, sets: reps.map(r => ({ w, r, done: true })) }],
})
const cfg = (id, extra = {}) => ({ id, sets: 2, reps: 8, weight: 0, mode: 'reps', inc: 4, ...extra })

describe('what a kettlebell lift can be loaded at', () => {
  it('the exercises used here are what the test assumes', () => {
    expect(EXIDX[PRESS].eq).toBe('kettlebell')
    expect(EXIDX[PRESS].n).toMatch(/two arm/)
    expect(EXIDX[ONE].eq).toBe('kettlebell')
    expect(EXIDX[ONE].n).toMatch(/one arm/)
    expect(EXIDX[SWING].eq).toBe('kettlebell')
    expect(EXIDX[SWING].bp).toBe('upper legs')
    expect(EXIDX[GOBLET].eq).toBe('kettlebell')
    expect(EXIDX[GOBLET].n).toMatch(/goblet/)
    expect(EXIDX[CURL].eq).toBe('dumbbell')
  })

  it('one bell, as entered: every size you own', () => {
    expect(ownedWeightsFor(state(), { id: SWING })).toEqual([16, 24, 32, 40])
    expect(ownedKindFor(state(), { id: SWING })).toBe('kettlebells')
  })

  it('both bells together: the totals of matched pairs and of neighbouring sizes', () => {
    expect(ownedWeightsFor(state(THREE_PAIRS), { id: PRESS, dbLoad: 'total' })).toEqual([32, 36, 40, 44, 48])
    // The exercise's own default says so too, without the slot repeating it.
    const S = state(HOME, { dbLoad: withDbLoad({}, PRESS, 'total', 1) })
    expect(ownedWeightsFor(S, { id: PRESS })).toEqual([32, 40, 48, 56, 64, 72])
  })

  it('each bell of two: only the sizes you own two of', () => {
    expect(ownedWeightsFor(state(), { id: PRESS, dbLoad: 'each' })).toEqual([16, 24, 32])
  })

  it('one arm holds one bell, whatever the meaning', () => {
    expect(ownedWeightsFor(state(), { id: ONE, dbLoad: 'total' })).toEqual([16, 24, 32, 40])
    // An arm lift logged per side is one bell; so is a goblet lift, held in both hands.
    expect(ownedWeightsFor(state(), { id: PRESS, dbLoad: 'total', side: true })).toEqual([16, 24, 32, 40])
    expect(ownedWeightsFor(state(), { id: GOBLET, dbLoad: 'total' })).toEqual([16, 24, 32, 40])
    expect(bellPairFor(state(), { id: GOBLET, dbLoad: 'total' }, 32)).toBe(null)
  })

  it('a leg lift logged per side still has a bell in each hand (#1657)', () => {
    expect(ownedWeightsFor(state(), { id: SWING, dbLoad: 'total', side: true })).toEqual([32, 40, 48, 56, 64, 72])
  })

  it('keeps to its own list, unit and kind of lift', () => {
    // No kettlebell list: the increment decides, whatever the dumbbell rack holds.
    const rack = { unit: 'kg', dumbbells: { kg: { weights: [10, 12], _ts: 1 } } }
    expect(ownedWeightsFor(rack, { id: SWING })).toBe(null)
    expect(ownedKindFor(rack, { id: SWING })).toBe(null)
    // And a dumbbell lift never reads the kettlebells.
    expect(ownedWeightsFor(state(), { id: CURL })).toBe(null)
    // A profile in lb reads its lb list, not a conversion of the kg one.
    const lb = state(HOME, { unit: 'lb', kettlebells: { kg: { bells: HOME, _ts: 1 }, lb: { bells: bells([2, 35], [1, 53]), _ts: 1 } } })
    expect(ownedWeightsFor(lb, { id: SWING })).toEqual([35, 53])
    expect(ownedWeightsFor(lb, { id: PRESS, dbLoad: 'total' })).toEqual([70, 88])
    // Added weight on a bodyweight entry keeps its grid.
    expect(ownedWeightsFor(state(), { id: SWING, bodyweight: true })).toBe(null)
    // Both bells together asked of a single one: nothing to make, so the increment decides and a
    // planned 32 is not floored onto one bell's 16.
    expect(ownedWeightsFor(state(bells([1, 16])), { id: PRESS, dbLoad: 'total' })).toBe(null)
    expect(rowsOnOwned([{ w: 32, r: 8 }], ownedWeightsFor(state(bells([1, 16])), { id: PRESS, dbLoad: 'total' }))).toEqual([{ w: 32, r: 8 }])
    // "Each" with no two alike: the sizes themselves.
    expect(ownedWeightsFor(state(bells([1, 16], [1, 24])), { id: PRESS, dbLoad: 'each' })).toEqual([16, 24])
  })

  it('+ and − walk the totals', () => {
    const ws = ownedWeightsFor(state(THREE_PAIRS), { id: PRESS, dbLoad: 'total' })
    expect(stepOwned(ws, 32, 1)).toBe(36)
    expect(stepOwned(ws, 36, 1)).toBe(40)
    expect(stepOwned(ws, 48, 1)).toBe(48)
    expect(stepOwned(ws, 40, -1)).toBe(36)
    // From a total no pair makes, to the nearest one that way.
    expect(stepOwned(ws, 38, 1)).toBe(40)
  })

  it('names the pair behind a total, only where the weight is both bells together', () => {
    const S = state(THREE_PAIRS)
    expect(bellPairFor(S, { id: PRESS, dbLoad: 'total' }, 36)).toEqual([16, 20])
    expect(bellPairFor(S, { id: PRESS, dbLoad: 'total' }, 40)).toEqual([20, 20])
    expect(bellPairFor(S, { id: PRESS, dbLoad: 'total' }, 35)).toBe(null)
    expect(bellPairFor(S, { id: PRESS, dbLoad: 'total' }, 0)).toBe(null)
    expect(bellPairFor(S, { id: PRESS }, 40)).toBe(null)
    expect(bellPairFor(S, { id: PRESS, dbLoad: 'each' }, 20)).toBe(null)
    expect(bellPairFor(S, { id: ONE, dbLoad: 'total' }, 40)).toBe(null)
    expect(bellPairFor({ unit: 'kg' }, { id: PRESS, dbLoad: 'total' }, 40)).toBe(null)
    expect(bellPairFor(S, { id: CURL, dbLoad: 'total' }, 40)).toBe(null)
  })

  it('names no pair for a per-side row whose sides differ', () => {
    // A swing logged per side, both bells together: 32 on the left, 40 on the right. The row's
    // weight is the heavier side, so "2 × 20" would be wrong for the left.
    const S = state(THREE_PAIRS)
    const c = { id: SWING, side: true, dbLoad: 'total' }
    const row = (L, R) => ({ w: Math.max(L, R), sides: { L: { w: L }, R: { w: R } } })
    expect(bellPairForRow(S, c, row(32, 40))).toBe(null)
    expect(bellPairForRow(S, c, row(40, 40))).toEqual([20, 20])
    expect(bellPairForRow(S, c, { w: 36 })).toEqual([16, 20])
    expect(bellPairForRow(S, c, null)).toBe(null)
  })
})

describe('progression over owned kettlebells', () => {
  it('raises a single bell to the next size, not by the increment', () => {
    const S = state(HOME, { workouts: [session('2026-10-01', SWING, 16, [8, 8])] })
    const p = nextPrescription(S, cfg(SWING), null)
    expect([p.kind, p.weight]).toEqual(['up', 24])
  })

  it('raises a double lift to the next total a pair makes', () => {
    const S = state(THREE_PAIRS, { workouts: [session('2026-10-01', PRESS, 32, [8, 8], { dbLoad: 'total' })] })
    const p = nextPrescription(S, cfg(PRESS, { dbLoad: 'total' }), null)
    expect([p.kind, p.weight]).toEqual(['up', 36])
  })

  it('holds at the heaviest pair and says so', () => {
    const S = state(THREE_PAIRS, { workouts: [session('2026-10-01', PRESS, 48, [8, 8], { dbLoad: 'total' })] })
    const p = nextPrescription(S, cfg(PRESS, { dbLoad: 'total' }), null)
    expect([p.kind, p.weight]).toEqual(['hold', 48])
    expect(p.why[0]).toMatch(/outgrown your kettlebells/)
  })

  it('without a list, the increment decides as before', () => {
    const S = state([], { workouts: [session('2026-10-01', SWING, 16, [8, 8])] })
    expect(nextPrescription(S, cfg(SWING), null).weight).toBe(20)
  })

  it('a triple-progression deload lands on a bell you own', () => {
    // 16, 24 and 32 with a 4 kg step: stuck at 32, Epley asks for about 28.8, and the bell under
    // that is the 24. The step's grid alone would say 28, a weight no bell here has.
    const triple = { id: SWING, sets: 3, setsMax: 5, reps: 12, repsMin: 8, weight: 32, inc: 4, mode: 'reps', prog: 'triple' }
    const routine = { id: 'r', name: 'A', ex: [triple] }
    let S = state(bells([1, 16], [1, 24], [1, 32]), { routines: [routine] })
    for (let day = 1; day <= 3; day++) {
      const [e] = buildSessionEntries(S, routine)
      let k = -1
      const sets = e.sets.map(row => {
        if (isWarmupRow(row)) return { ...row, done: true }
        k++
        return { ...row, r: k === 2 ? row.r - 4 : row.r, done: true }
      })
      expect(sets.filter(row => !isWarmupRow(row)).every(row => row.w === 32)).toBe(true)
      S = { ...S, workouts: [...S.workouts, { d: '2026-10-0' + day, routineId: 'r', entries: [{ ...e, rid: 'r', sets }] }] }
    }
    const p = nextPrescription(S, triple, routine)
    expect([p.kind, p.weight]).toEqual(['deload', 24])
    expect(p.why.slice(1, 3)).toEqual([3, 24])
  })
})

describe('warm-ups and drops over owned kettlebells', () => {
  it('opens a double lift on a total, with a warm-up a pair makes', () => {
    const S = state(THREE_PAIRS, { workouts: [session('2026-10-01', PRESS, 48, [8, 6], { dbLoad: 'total' })] })
    const built = buildPlannedEntry(S, cfg(PRESS, { dbLoad: 'total', warmupSets: 1 }), null)
    const warm = built.sets.find(s => s.phase === 'warmup')
    expect(built.sets.at(-1).w).toBe(48)
    expect(pairTotals(THREE_PAIRS)).toContain(warm.w)
    expect(warm.w).toBeLessThan(48)
  })

  it('drops onto a load the bells make', () => {
    const grid = dropGrid(state(), cfg(SWING))
    expect(typeof grid).toBe('function')
    expect(nextDropWeight(32, 20, grid)).toBe(24)
  })

  it('puts a % back-off set on a load the bells make', () => {
    // Bells of 16, 24, 32 and 40: 80% of 40 is the 32; 75% (30) is nearer the 32 than the 24;
    // 65% (26) is nearer the 24. Never a weight between two bells.
    const grid = dropGrid(state(), cfg(SWING))
    expect(backoffPctAt(40, 80, 4, grid)).toBe(32)
    expect(backoffPctAt(40, 75, 4, grid)).toBe(32)
    expect(backoffPctAt(40, 65, 4, grid)).toBe(24)
  })

  it('keeps a % back-off on a bell lighter than one step', () => {
    // Bells of 2 and 6 on a 4 kg step: 65 % of 6 (3.9) is nearer the 2; never a 4 you do not own.
    expect(backoffPctAt(6, 65, 4, [2, 6])).toBe(2)
    // Without a list the step is still the floor.
    expect(backoffPctAt(6, 65, 4)).toBe(4)
  })

  it('opens fixed-step back-off sets on bells you own', () => {
    // One each of 16, 24 and 32, a 4 kg step: 24 → 20 → 16 would ask for a 20.
    const S = state(bells([1, 16], [1, 24], [1, 32]))
    const built = buildPlannedEntry(S, cfg(SWING, { sets: 3, weight: 24, backoff: true }), null)
    const work = built.sets.filter(s => !isWarmupRow(s)).map(s => s.w)
    expect(work).toEqual([24, 16, 16])
    // Without a list, the step decides as before.
    const plain = buildPlannedEntry(state([]), cfg(SWING, { sets: 3, weight: 24, backoff: true }), null)
    expect(plain.sets.filter(s => !isWarmupRow(s)).map(s => s.w)).toEqual([24, 20, 16])
  })

  it('reads those back-off sets as done when taken at the loads they opened at', () => {
    const S = state(bells([1, 16], [1, 24], [1, 32]))
    const built = buildPlannedEntry(S, cfg(SWING, { sets: 3, reps: 8, weight: 24, backoff: true }), null)
    expect(built.target.rowWeights).toEqual([24, 16, 16])
    const logged = (ws) => ({ ...built, sets: ws.map(w => ({ w, r: 8, done: true })) })
    expect(readSession(logged([24, 16, 16])).reps).toEqual([8, 8, 8])
    // Lighter than the load a set opened at is still not the set done.
    expect(readSession(logged([24, 16, 8])).reps).toEqual([8, 8, 0])
    // A top set changed on the day reads against the plain step-down, as before.
    expect(readSession(logged([32, 16, 16])).reps).toEqual([8, 0, 0])
    // Without a list, and weighed as entered, nothing is stamped and the step-down decides.
    const plain = buildPlannedEntry(state([]), cfg(SWING, { sets: 3, reps: 8, weight: 24, backoff: true }), null)
    expect(plain.target.rowWeights).toBeUndefined()
    expect(readSession({ ...plain, sets: [24, 16, 16].map(w => ({ w, r: 8, done: true })) }).reps).toEqual([8, 0, 8])
  })

  it('reads those back-off sets as done after the weight meaning changes', () => {
    // Pairs of 16, 32 and 40, both bells together, a 4 kg step: 64 → 48 → 48 (no 60 or 56).
    const S = state(bells([2, 16], [2, 32], [2, 40]))
    const built = buildPlannedEntry(S, cfg(PRESS, { sets: 3, reps: 8, weight: 64, backoff: true, dbLoad: 'total' }), null)
    expect(built.target.rowWeights).toEqual([64, 48, 48])
    const logged = { ...built, sets: [64, 48, 48].map(w => ({ w, r: 8, done: true })) }
    // Read as each bell: rows, stamps and step all halve together.
    const each = entryAs(logged, 'each')
    expect(each.sets.map(s => s.w)).toEqual([32, 24, 24])
    expect(each.target.rowWeights).toEqual([32, 24, 24])
    expect(each.target.backoffStep).toBe(2)
    expect(readSession(each).reps).toEqual([8, 8, 8])
    // The same meaning is the entry itself.
    expect(entryAs(logged, 'total')).toBe(logged)
  })

  it('reads a back-off session from a top set off the step the same after the meaning changes', () => {
    // No list, a 1.25 kg step, a top set of 11.1: 11.1 → 9.9 → 8.6 → 7.4. Halved, 5.55 sits within
    // 0.1 of the 0.625 grid, so a step-down recomputed there would ask for 5, 4.4 and 3.8.
    const built = buildPlannedEntry(state([]), cfg(PRESS, { sets: 4, reps: 8, weight: 11.1, inc: 1.25, backoff: true, dbLoad: 'total' }), null)
    const rows = built.sets.filter(s => !isWarmupRow(s)).map(s => s.w)
    expect(rows).toEqual([11.1, 9.9, 8.6, 7.4])
    const logged = { ...built, sets: rows.map(w => ({ w, r: 8, done: true })) }
    expect(readSession(logged).reps).toEqual([8, 8, 8, 8])
    const each = entryAs(logged, 'each')
    expect(each.sets.map(s => s.w)).toEqual([5.55, 4.95, 4.3, 3.7])
    expect(readSession(each).reps).toEqual([8, 8, 8, 8])
  })
})

describe('sync', () => {
  it('both sides merge the map the same way', () => {
    expect(STAMPED_MAPS).toContain('kettlebells')
    expect(API_STAMPED_MAPS).toContain('kettlebells')
  })

  it('keeps the list of a unit last edited on either device, whole, and the last flip of the switch', () => {
    const a = { ...state(), _ts: 10, kettlebells: { kg: { bells: bells([2, 16]), _ts: 10 }, none: { on: true, _ts: 3 } } }
    const b = { ...state(), _ts: 20, kettlebells: { kg: { bells: bells([1, 24]), _ts: 5 }, lb: { bells: bells([2, 35]), _ts: 4 }, none: { on: false, _ts: 8 } } }
    const merged = mergeStates(a, b)
    expect(merged.kettlebells.kg).toEqual({ bells: bells([2, 16]), _ts: 10 })
    expect(merged.kettlebells.lb).toEqual({ bells: bells([2, 35]), _ts: 4 })
    expect(ownsNoKettlebells(merged)).toBe(false)
  })

  it('the setters keep the other keys of the map', () => {
    const S = state()
    const withNone = { ...S, kettlebells: withNoKettlebells(S, true, 5) }
    expect(withNone.kettlebells.kg.bells).toEqual(HOME)
    expect(withKettlebells(withNone, [], 6).none).toEqual({ on: true, _ts: 5 })
  })
})
