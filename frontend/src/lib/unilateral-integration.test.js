import { describe, it, expect } from 'vitest'
import { makeSideSet, nextSideSet, setSideField, toggleSide, addSideDrop, setSideDropAt, isSideSet } from './workout-model.ts'
import { applyPrescription } from './progression.ts'
import { applyBackoff } from './backoff.js'
import { dropGrid } from './plates.ts'
import { buildSessionEntries } from './session-start.js'
import { workoutVolume, applyIntensifierPlan, setLabel, setsDone } from './history.ts'
import { convertStateUnit } from './units.js'
import { buildCompletedWorkout } from './finish-workout.ts'
import { exerciseHistory } from './exercise-history.js'

const row = () => makeSideSet({ w: 20, r: 16 })
const done = s => toggleSide(toggleSide(s, 'L'), 'R')
const entry = s => ({ id: '0025', target: { mode: 'reps', side: true, bodyweight: false }, sets: [s] })

describe('unilateral sets across session boundaries', () => {
  it('applies weight and rep targets to the displayed sides and survives completion', () => {
    const source = row()
    const [next] = applyPrescription([source], { kind: 'up', weight: 22.5, reps: 20 })
    expect(next.sides.L).toMatchObject({ w: 22.5, r: 10, done: false })
    expect(next.sides.R).toMatchObject({ w: 22.5, r: 10, done: false })
    expect(done(next)).toMatchObject({ w: 22.5, r: 20, done: true })
    expect(source.sides.L.w).toBe(20)
  })

  it('preserves a logged side when applying a prescription mid-session', () => {
    const source = toggleSide(setSideField(row(), 'L', 'rir', 2), 'L')
    const [next] = applyPrescription([source], { kind: 'up', weight: 25, reps: 20 })
    expect(next.sides.L).toEqual(source.sides.L)
    expect(next.sides.R).toMatchObject({ w: 25, r: 10, done: false })
  })

  it('grows fresh independent side rows without copying completed work or drops', () => {
    const source = done(addSideDrop(row()))
    const next = applyPrescription([source], { kind: 'up', weight: 25, reps: 20, sets: 3 })
    expect(next).toHaveLength(3)
    expect(next[0]).toBe(source)
    for (const s of next.slice(1)) {
      expect(s.sides.L).toEqual({ w: 25, r: 10, done: false })
      expect(s.sides.R).toEqual({ w: 25, r: 10, done: false })
    }
    expect(next[1].sides.L).not.toBe(next[2].sides.L)
  })

  describe('two sides at different weights', () => {
    const uneven = (L, R, r = 24) => setSideField(setSideField(makeSideSet({ w: L, r }), 'L', 'w', L), 'R', 'w', R)
    const weights = rows => rows.map(s => [s.sides.L.w, s.sides.R.w])
    const apply = (s, p) => weights(applyPrescription([s], p, 5))

    it('opens the heavier side at the planned weight and keeps the gap, whichever side it is', () => {
      expect(apply(uneven(95, 75), { kind: 'hold', weight: 95 })).toEqual([[95, 75]])
      expect(apply(uneven(95, 75), { kind: 'up', weight: 100 })).toEqual([[100, 80]])
      expect(apply(uneven(75, 95), { kind: 'up', weight: 100 })).toEqual([[80, 100]])
      expect(apply(uneven(95, 75), { kind: 'deload', weight: 85 })).toEqual([[85, 65]])
    })

    it('never plans a side at nothing when the gap is wider than the new weight', () => {
      expect(apply(uneven(95, 20), { kind: 'deload', weight: 70 })).toEqual([[70, 20]])
      expect(apply(uneven(95, 20), { kind: 'deload', weight: 15 })).toEqual([[15, 15]])
    })

    it('leaves a logged side alone and moves only the open one', () => {
      expect(apply(toggleSide(uneven(95, 75), 'L'), { kind: 'up', weight: 100 })).toEqual([[95, 80]])
    })

    it('keeps the gap on sets the plan adds and on a weight of its own per row', () => {
      expect(weights(applyPrescription([done(uneven(95, 75))], { kind: 'up', weight: 100, sets: 2 }, 5))).toEqual([[95, 75], [100, 80]])
      const rows = applyPrescription([uneven(95, 75), uneven(95, 75)], { kind: 'up', rowWeights: [90, 100] }, 5)
      expect(weights(rows)).toEqual([[90, 70], [100, 80]])
    })

    it('copies each side from its own for a set added by hand, with nothing logged on it', () => {
      const prev = done(setSideField(setSideField(addSideDrop(uneven(95, 75)), 'R', 'r', 10), 'L', 'rir', 1))
      expect(nextSideSet(prev)).toEqual({
        w: 95, r: 22, done: false, sides: { L: { w: 95, r: 12, done: false }, R: { w: 75, r: 10, done: false } },
      })
    })

    it('leaves a rest-pause side’s bursts and their reps behind', () => {
      const s = makeSideSet({ w: 20, r: 28 })
      const burst = { type: 'restpause', act: true, clusters: [{ r: 4, restSec: 15 }] }
      const next = nextSideSet({ ...s, sides: { L: { ...s.sides.L, ...burst }, R: { ...s.sides.R, ...burst } } })
      expect(next).toEqual({ w: 20, r: 20, done: false, sides: { L: { w: 20, r: 10, done: false }, R: { w: 20, r: 10, done: false } } })
    })

    it('keeps the gap on back-off sets', () => {
      expect(weights(applyBackoff([uneven(95, 75), uneven(95, 75)], 5))).toEqual([[95, 75], [90, 70]])
    })

    it('moves a back-off set once, from the top set, however light its other side already is', () => {
      const rows = applyPrescription([uneven(95, 20), uneven(90, 10)], { kind: 'deload', weight: 70 }, 5)
      expect(weights(applyBackoff(rows, 5))).toEqual([[70, 20], [65, 15]])
    })

    it('lands the lighter side of a back-off set on a dumbbell you own', () => {
      expect(weights(applyBackoff([uneven(13, 9), uneven(13, 9)], 2, 80, [9, 11, 13]))).toEqual([[13, 9], [11, 9]])
      expect(weights(applyBackoff([uneven(13, 9), uneven(13, 9)], 2, 0, null, [9, 11, 13]))).toEqual([[13, 9], [11, 9]])
    })

    it('never opens the lighter side of a back-off set at zero when no plate is that light', () => {
      // No bar and one pair each of 10 and 15: the lightest load is 20, and 10 cannot be made.
      const S = { unit: 'kg', barWeights: { '0025': 0 }, plates: { kg: { 10: 1, 15: 1 } } }
      const grid = dropGrid(S, { id: '0025' })
      expect(grid(10)).toBe(0)
      expect(weights(applyBackoff([uneven(50, 30), uneven(50, 30)], 20, 0, null, grid))).toEqual([[50, 30], [30, 20]])
      // A heavier side between two loads (20.1): the 20 right under it still counts.
      const odd = applyBackoff([uneven(50, 30), uneven(50, 30), uneven(50, 30)], 14.95, 0, null, grid)
      expect(weights(odd)[2]).toEqual([20.1, 20])
    })

    it('a weight per row is measured from what was logged, never from the plan\'s first weight', () => {
      const p = { kind: 'hold', weight: 65, rowWeights: [65, 75, 85] }
      const each = [[65, 20], [75, 20], [85, 10]]
      expect(weights(applyPrescription([uneven(95, 20), uneven(95, 20), uneven(95, 20)], p, 5))).toEqual(each)
      expect(weights(applyPrescription([uneven(95, 20)], { ...p, sets: 3 }, 5))).toEqual(each)
    })

    it('moves the open side once when the other one is logged already', () => {
      expect(apply(toggleSide(uneven(95, 75), 'L'), { kind: 'up', weight: 100, rowWeights: [100] })).toEqual([[95, 80]])
    })

    it('starts the next session from each side, held or progressed', () => {
      const cfg = { id: '1571', mode: 'reps', side: true, sets: 2, repsMin: 24, reps: 30, prog: 'double', inc: 5 }
      const open = r => {
        const entries = [{ id: '1571', target: { ...cfg, weight: 95 }, sets: [done(uneven(95, 75, r)), done(uneven(95, 75, r))] }]
        const S = { unit: 'lb', exWeights: {}, workouts: [{ id: 'w', d: '2026-09-01', routineIds: ['r'], entries }] }
        return buildSessionEntries(S, { id: 'r', ex: [cfg] })[0]
      }
      const held = open(24), up = open(30)
      expect(held.plan.kind).toBe('hold')
      expect(weights(held.sets)).toEqual([[95, 75], [95, 75]])
      expect(up.plan).toMatchObject({ kind: 'up', weight: 100 })
      expect(weights(up.sets)).toEqual([[100, 80], [100, 80]])
    })
  })

  it('uses progressed side weights when building a routine session and its planned drops', () => {
    const cfg = { id: '0025', mode: 'reps', side: true, bodyweight: false, sets: 1, reps: 16, weight: 20, policy: 'linear', inc: 2.5, intensifier: { type: 'dropset', count: 1, pct: 20 } }
    const S = { unit: 'kg', exWeights: {}, workouts: [{ id: 'w', d: '2026-09-01', routineIds: ['r'], entries: [{ ...entry(done(row())), target: cfg }] }] }
    const [built] = buildSessionEntries(S, { id: 'r', policy: 'linear', ex: [cfg] })
    expect(built.plan.kind).toBe('up')
    expect(built.sets[0].sides.L.w).toBe(built.plan.weight)
    // 20% off 22.5 is 18, which a 2.5 kg step cannot load: the drop lands on 17.5.
    expect(built.sets[0].sides.L.drops[0].w).toBe(17.5)
  })

  it('converts both limbs and their drops in history and the active session', () => {
    const s = setSideDropAt(addSideDrop(setSideField(row(), 'R', 'w', 30)), 'R', 0, { w: 10 })
    const state = { unit: 'kg', active: { entries: [entry(s)] }, workouts: [{ entries: [entry(done(s))] }] }
    const result = convertStateUnit(state, 'lb')
    for (const e of [result.active.entries[0], result.workouts[0].entries[0]]) {
      expect(e.sets[0].sides.L.w).toBe(44)
      expect(e.sets[0].sides.R.w).toBe(66)
      expect(e.sets[0].sides.L.drops[0].w).toBe(35.5)
      expect(e.sets[0].sides.R.drops[0].w).toBe(22)
      expect(toggleSide(e.sets[0], 'L').w).toBe(66)
    }
    expect(state.active.entries[0].sets[0].sides.L.w).toBe(20)
    expect(convertStateUnit(result, 'kg').active.entries[0].sets[0].sides.R.w).toBe(30)
  })

  it('counts asymmetric loads correctly in workout and exercise-history volume', () => {
    const s = done(setSideField(row(), 'R', 'w', 30))
    const w = { id: 'w', d: '2026-09-01', entries: [entry(s)] }
    expect(workoutVolume(w)).toBe(400)
    expect(exerciseHistory({ workouts: [w] }, '0025').sessions[0].volume).toBe(400)
  })

  it('retains a single completed limb, counts only its volume and labels its partner as unlogged', () => {
    const s = toggleSide(addSideDrop(row()), 'L')
    const completed = buildCompletedWorkout({ id: 'a', entries: [entry(s), entry(row())] })
    expect(completed.entries).toHaveLength(1)
    expect(completed.entries[0].sets[0]).toEqual(s)
    expect(setsDone(completed)).toBe(1)
    expect(workoutVolume(completed)).toBe(20 * 8 + 16 * 8)
    // the drop the volume counts is on the label too (Discord: drop-sets missing from history)
    expect(setLabel('0025', s, entry(s).target)).toBe('L 20×8 ↘ 16×8 · R –')
    expect(workoutVolume({ entries: [entry({ ...s, phase: 'warmup' })] })).toBe(0)
  })

  it.each([12, 13])('preserves L/R rows and total reps for a planned rest-pause of %i', totalReps => {
    // one work row since #1252: each side's activation set (16 split over L and R) and its bursts
    const rows = applyIntensifierPlan([setSideField(row(), 'R', 'w', 30)], {
      side: true, reps: 16, intensifier: { type: 'restpause', totalReps, restSec: 15 },
    })
    expect(rows).toHaveLength(1)
    const [work] = rows
    expect(isSideSet(work)).toBe(true)
    expect(work.r).toBe(16 + totalReps)
    for (const side of [work.sides.L, work.sides.R]) {
      expect(side.r - side.clusters.reduce((n, c) => n + c.r, 0)).toBe(8)
      expect(side.clusters.every(c => c.restSec === 15)).toBe(true)
    }
    expect(work.sides.L.w).toBe(20)
    expect(work.sides.R.w).toBe(30)
    expect(workoutVolume({ entries: [entry(done(work))] })).toBe(20 * (8 + Math.ceil(totalReps / 2)) + 30 * (8 + Math.floor(totalReps / 2)))
  })
})
