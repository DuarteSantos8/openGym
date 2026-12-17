import { describe, expect, it } from 'vitest'
import type { Entry, SetRow } from '../types/model.ts'
import { adaptiveRestSeconds, recordAdaptiveRound } from './adaptive-rest.ts'
import { copyRowAt } from './history/row-edit.ts'
import { buildCompletedWorkout } from './finish-workout.ts'

const logged = (r: number): SetRow => ({ r, done: true })
const entry = (...sets: SetRow[]): Entry => ({ id: '0025', target: { mode: 'reps', reps: 15, repsMin: 10 }, sets })
const open = (): SetRow => ({ r: 10, done: false })
const rest = (e: Entry, base = 60) => adaptiveRestSeconds(base, [e], [0], 0, 0)

describe('adaptive rest', () => {
  it('uses the rep floor, not the suggestion or upper limit', () => {
    expect(rest(entry(logged(9), open()))).toBe(90)
    expect(rest(entry(logged(10), open()))).toBe(60)
    expect(rest(entry(logged(12), open()), 120)).toBe(120)
    expect(rest({ ...entry(logged(9), open()), target: { reps: 8 }, planned: { reps: 15, repsMin: 10 } })).toBe(90)
    expect(rest({ ...entry(logged(9), open()), target: { rowReps: [8, 10], reps: 15 } })).toBe(60)
    expect(rest({ ...entry(logged(9), open()), target: { reps: 10 } })).toBe(90)
  })

  it('honors an exact session override without using editable reps as the goal', () => {
    const e = entry({ ...logged(6), adaptiveTargetReps: 6 }, open())
    e.sessionTarget = { id: 'today' }
    expect(rest(e)).toBe(60)
    e.sets[0]!.r = 5
    expect(rest(e)).toBe(90)
    delete e.sets[0]!.adaptiveTargetReps
    expect(rest(e)).toBe(60)
  })

  it('leaves warm-ups, timed sets, the last set, missing inputs and zero rest alone', () => {
    expect(rest(entry({ ...logged(9), phase: 'warmup' }, open()))).toBe(60)
    expect(rest({ ...entry(logged(9), open()), target: { mode: 'time', reps: 10 } })).toBe(60)
    expect(rest({ ...entry(logged(9), open()), target: {} })).toBe(60)
    expect(rest(entry(logged(9)))).toBe(60)
    expect(rest(entry(logged(9), open()), 0)).toBe(0)
    expect(rest(entry({ done: true }, open()))).toBe(60)
  })

  it('waits for both sides and detects a miss on either, not the sum', () => {
    const set = { done: true, sides: { L: logged(9), R: logged(11) } }
    const e = { ...entry(set, open()), target: { side: true, reps: 30, repsMin: 20 } }
    expect(rest(e)).toBe(90)
    set.sides.R.done = false
    expect(rest(e)).toBe(60)
  })

  it('extends a full uneven superset round once and does not carry a miss forward', () => {
    const entries = [entry(logged(9), open(), open()), entry(open(), open())]
    const unit = [0, 1]
    recordAdaptiveRound(entries, unit, 0, entries[0]!.sets[0]!)
    expect(adaptiveRestSeconds(60, entries, unit, 0, 0)).toBe(60)
    entries[1]!.sets[0] = logged(8)
    recordAdaptiveRound(entries, unit, 1, entries[1]!.sets[0]!)
    expect(adaptiveRestSeconds(60, entries, unit, 1, 0)).toBe(90)
    entries[0]!.sets[1] = logged(10)
    recordAdaptiveRound(entries, unit, 0, entries[0]!.sets[1]!)
    entries[1]!.sets[1] = logged(8)
    recordAdaptiveRound(entries, unit, 1, entries[1]!.sets[1]!)
    expect(adaptiveRestSeconds(60, entries, unit, 1, 1)).toBe(60)
  })

  it('does not extend a round logged last member first or carry its miss into the next round', () => {
    const entries = [entry(open(), open(), open()), entry(logged(8), open(), open())]
    const unit = [0, 1]
    recordAdaptiveRound(entries, unit, 1, entries[1]!.sets[0]!)
    expect(adaptiveRestSeconds(60, entries, unit, 1, 0)).toBe(60)
    for (const [j, i] of [[0, 0], [0, 1], [1, 1]] as const) {
      entries[j]!.sets[i] = logged(10)
      recordAdaptiveRound(entries, unit, j, entries[j]!.sets[i]!)
    }
    expect(adaptiveRestSeconds(60, entries, unit, 1, 1)).toBe(60)
  })

  it('does not reopen a past round when its closing set is removed', () => {
    const entries = [entry(logged(9), open(), open()), entry(open(), open(), open())]
    const unit = [0, 1]
    recordAdaptiveRound(entries, unit, 0, entries[0]!.sets[0]!)
    entries[1]!.sets[0] = logged(10)
    recordAdaptiveRound(entries, unit, 1, entries[1]!.sets[0]!)
    expect(adaptiveRestSeconds(60, entries, unit, 1, 0)).toBe(90)
    entries[1]!.sets.shift()
    entries[1]!.sets[0] = logged(10)
    recordAdaptiveRound(entries, unit, 1, entries[1]!.sets[0]!)
    expect(adaptiveRestSeconds(60, entries, unit, 1, 0)).toBe(60)
  })

  it('never copies live round marks into a new set or saved workout', () => {
    const row = { ...logged(9), adaptiveRound: 1, adaptiveRoundEnd: true, adaptiveTargetReps: 10 }
    expect(copyRowAt([row], 0)[1]).not.toHaveProperty('adaptiveRound')
    const saved = buildCompletedWorkout({ id: 'test', d: '2026-12-17', entries: [entry(row)] })
    expect(saved.entries[0]?.sets[0]).toEqual(logged(9))
  })
})
