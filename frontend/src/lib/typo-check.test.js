import { describe, expect, it } from 'vitest'
import { bestsFor, lastRowFor, oddValues, plannedLongReps } from './typo-check.js'
import { makeSideSet } from './workout-model.ts'
import { lastEntryFor } from './history.ts'

const W = (id, sets) => ({ entries: [{ id, sets }] })
// makeSideSet starts with neither side ticked; these are sets that were done.
const doneSides = set => ({ ...set, done: true, sides: { L: { ...set.sides.L, done: true }, R: { ...set.sides.R, done: true } } })

describe('typo check', () => {
  it('reads the best weight and reps over every set, both sides of a per-side set too', () => {
    const workouts = [
      W('a', [{ w: 30, r: 8, done: true }, { w: 25, r: 12, done: true }]),
      W('b', [{ w: 200, r: 50, done: true }]),
      W('a', [doneSides(makeSideSet({ w: 32, r: 20 }))]),
    ]
    expect(bestsFor(workouts, 'a')).toEqual({ w: 32, r: 12 })
    expect(bestsFor([], 'a')).toEqual({ w: 0, r: 0 })
  })

  // #2101: a number left in a set that was never ticked is not something you lifted.
  it('reads the best over completed sets and sides only', () => {
    const best = unchecked => bestsFor([W('a', [{ w: 40, r: 7, done: true }, { w: 40, r: unchecked, done: false }])], 'a')
    expect(best(12)).toEqual({ w: 40, r: 7 })
    expect(best(7)).toEqual({ w: 40, r: 7 })
    expect(oddValues({ w: 40, r: 19 }, best(12))).toEqual([{ f: 'r', typed: 19, ref: 7 }])
    const oneSide = { w: 50, r: 20, done: false, sides: { L: { w: 30, r: 8, done: true }, R: { w: 50, r: 12, done: false } } }
    expect(bestsFor([W('a', [oneSide])], 'a')).toEqual({ w: 30, r: 8 })
  })

  it('pairs a set with the same work set or warm-up last time', () => {
    const last = [{ w: 20, r: 10, warmup: true, phase: 'warmup', done: true }, { w: 60, r: 8, done: true }, { w: 60, r: 7, done: true }]
    const now = [{ w: 20, r: 10, warmup: true, phase: 'warmup' }, { w: 60, r: 8 }, { w: 6, r: 7 }, { w: 60, r: 6 }]
    expect(lastRowFor(last, now, 2, null)).toEqual({ w: 60, r: 7, done: true })
    expect(lastRowFor(last, now, 0, null)).toMatchObject({ w: 20 })
    expect(lastRowFor(last, now, 3, null)).toBeNull()
    expect(lastRowFor(last, now, 1, 'L')).toBeNull()
    const sides = [doneSides(makeSideSet({ w: 20, r: 20 }))]
    expect(lastRowFor(sides, sides, 0, 'R')).toMatchObject({ w: 20, r: 10 })
  })

  // #2102: an unticked set last time keeps its place, so set 2 is still held against set 2.
  it('keeps the set numbers of last time when an earlier set was not ticked', () => {
    const S = { workouts: [{ id: 'w1', d: '2026-12-01', entries: [{ id: 'a', sets: [{ w: 40, r: 8, done: false }, { w: 40, r: 12, done: true }] }] }] }
    const last = lastEntryFor(S, 'a')
    const now = [{ w: 40, r: 3 }, { w: 40, r: 3 }]
    expect(lastRowFor(last.workSets, now, 0, null)).toBeNull()
    expect(lastRowFor(last.workSets, now, 1, null)).toMatchObject({ w: 40, r: 12 })
    // the rows a session is seeded from stay the completed ones, as before
    expect(last.sets).toHaveLength(1)
    // one side ticked: only that side is a reference
    const oneSide = { w: 20, r: 20, done: false, sides: { L: { w: 20, r: 10, done: true }, R: { w: 20, r: 10, done: false } } }
    expect(lastRowFor([oneSide], [oneSide], 0, 'L')).toMatchObject({ r: 10 })
    expect(lastRowFor([oneSide], [oneSide], 0, 'R')).toBeNull()
  })

  it('flags a weight or rep count over twice the best', () => {
    const best = { w: 30, r: 12 }
    expect(oddValues({ w: 300, r: 8 }, best)).toEqual([{ f: 'w', typed: 300, ref: 30 }])
    expect(oddValues({ w: 30, r: 120 }, best)).toEqual([{ f: 'r', typed: 120, ref: 12 }])
    expect(oddValues({ w: 60, r: 24 }, best)).toEqual([])
    // Over twice but by less than the gap: a light lift growing, not a typo.
    expect(oddValues({ w: 10, r: 8 }, { w: 4, r: 8 })).toEqual([])
    expect(oddValues({ w: 30, r: 8 }, { w: 14, r: 8 }, { unit: 'lb' })).toEqual([])
    expect(oddValues({ w: 30, r: 8 }, { w: 14, r: 8 })).toHaveLength(1)
  })

  it('flags a weight or rep count under a third of last time’s same set', () => {
    const best = { w: 100, r: 10 }
    expect(oddValues({ w: 6, r: 8 }, best, { last: { w: 60, r: 8 } })).toEqual([{ f: 'w', typed: 6, ref: 60, low: true }])
    expect(oddValues({ w: 60, r: 1 }, best, { last: { w: 60, r: 10 } })).toEqual([{ f: 'r', typed: 1, ref: 10, low: true }])
    expect(oddValues({ w: 25, r: 4 }, best, { last: { w: 60, r: 8 } })).toEqual([])
    // A third of a small number is a small gap: 1 rep after 3 is a hard set, not a typo.
    expect(oddValues({ w: 60, r: 1 }, best, { last: { w: 60, r: 3 } })).toEqual([])
  })

  it('takes a rest-pause set at its planned total as typed on purpose, and still asks above it (QA 1.4.8)', () => {
    const target = { reps: 10, intensifier: { type: 'restpause', totalReps: 16, restSec: 15 } }
    const row = { w: 65, r: 26, type: 'restpause', clusters: [{ r: 8 }, { r: 4 }, { r: 2 }, { r: 2 }] }
    const best = { w: 65, r: 10 }
    const ask = r => oddValues({ ...row, r }, best, { planned: plannedLongReps(target, [row], 0) })
    expect(plannedLongReps(target, [row], 0)).toBe(26)
    expect(ask(26)).toEqual([])
    expect(ask(24)).toEqual([])
    expect(ask(126)).toEqual([{ f: 'r', typed: 126, ref: 10 }])
    // The weight of the same set is checked as ever.
    expect(oddValues({ ...row, w: 650 }, best, { planned: 26 })).toMatchObject([{ f: 'w', typed: 650 }])
    // A straight set of that exercise, a cluster set and an exercise without rest-pause plan none.
    expect(plannedLongReps(target, [{ w: 65, r: 26, type: 'straight' }], 0)).toBe(0)
    expect(plannedLongReps(target, [{ ...row, cluster: true }], 0)).toBe(0)
    expect(plannedLongReps({ reps: 10 }, [row], 0)).toBe(0)
    // One side's share, the odd rep on the left.
    const side = { sides: { L: row, R: row } }
    expect(plannedLongReps({ reps: 9, intensifier: { type: 'restpause', totalReps: 7 } }, [side], 0, 'L')).toBe(9)
    expect(plannedLongReps({ reps: 9, intensifier: { type: 'restpause', totalReps: 7 } }, [side], 0, 'R')).toBe(7)
  })

  it('holds a straight set against the first part of a rest-pause one last time', () => {
    const last = { w: 60, r: 26, type: 'restpause', clusters: [{ r: 8 }, { r: 8 }] }
    expect(oddValues({ w: 60, r: 8 }, { w: 60, r: 26 }, { last })).toEqual([])
    expect(oddValues({ w: 60, r: 1 }, { w: 60, r: 26 }, { last })).toMatchObject([{ f: 'r', ref: 10, low: true }])
  })

  it('leaves an assisted exercise’s weight and a first time alone', () => {
    expect(oddValues({ w: 90, r: 8 }, { w: 30, r: 8 }, { assisted: true })).toEqual([])
    expect(oddValues({ w: 1, r: 8 }, { w: 30, r: 8 }, { assisted: true, last: { w: 30, r: 8 } })).toEqual([])
    expect(oddValues({ w: 500, r: 500 }, { w: 0, r: 0 })).toEqual([])
  })
})
