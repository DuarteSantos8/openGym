import { exerciseCopy } from './exercise-copy.ts'
import { routineFromSession } from './session-routines.js'
import { buildSessionEntries } from './session-start.js'
import { pickedExerciseConfig, workoutVolume } from './history.ts'
import { describe, expect, it } from 'vitest'
import { addStretches, stretchOptions, previousHold, sameDepth, depthText, saveStretch, stretchPlan, stretchBlock } from './stretch.ts'
import { buildCompletedWorkout } from './finish-workout.ts'
import { copyRowAt } from './history/row-edit.ts'
import { isWarmupRow } from './workout-model.ts'
import { restSecFor } from './supersetFlow.js'

const state = () => ({ workouts: [], active: { id: 'a', d: '2026-03-01', cur: 0, entries: [] } })
const pick = (s, key) => stretchOptions(s).find(x => x.plan.key === key)

describe('stretching templates', () => {
  it('appends a reusable splits block without changing the existing workout or its programme', () => {
    const s = state()
    const first = { id: 'press', sets: [{ w: 20, r: 5, done: true }] }
    s.active.entries.push(first)
    addStretches(s, stretchBlock(s))
    const [press, light, opening, split, middle, pancake, pike] = s.active.entries
    expect(press).toEqual(first)
    expect(split.noProg).toBeUndefined()
    expect(pickedExerciseConfig(split.id, undefined, s)).toMatchObject({ mode: 'time', side: true, sec: 30, sets: 2, stretch: { key: 'front' } })
    expect(s.active.cur).toBe(1)
    expect(light.sets.every(isWarmupRow)).toBe(true)
    expect(opening.sets[0]).toMatchObject({ sec: 20, done: false, warmup: true })
    expect(restSecFor(s.active.entries, [1], 90)).toBe(30)
    expect(split.sets.map(r => r.side)).toEqual(['L', 'R', 'L', 'R'])
    expect(split.target).toMatchObject({ bodyweight: true, mode: 'time', autoHold: false, restSec: 120 })
    expect(middle.sets.map(r => r.sec)).toEqual([30, 30])
    expect(stretchPlan(pancake).depth).toBe('milestone')
    expect(depthText(stretchPlan(pike), 2)).toBe('Toes')
    for (const e of s.active.entries.slice(1)) e.sets.forEach(row => { row.done = true })
    expect(workoutVolume(buildCompletedWorkout(s.active))).toBe(100)
  })
  it('keeps preferences, blank ratings and independent snapshots across sessions', () => {
    const s = state()
    const middle = pick(s, 'middle')
    middle.plan.labels[1] = 'Hands down'
    Object.assign(middle.plan, { sec: 25, restSec: 0, sets: 3 })
    saveStretch(s, middle, true)
    addStretches(s, [pick(s, 'middle')])
    const e = s.active.entries[0]
    expect(restSecFor([e], [0], 95)).toBe(0)
    expect(e.sets.map(r => r.sec)).toEqual([25, 25, 25])
    Object.assign(e.sets[0], { done: true, stretch: { depth: 6, entry: 3, hold: 5, intensity: 0 } })
    expect(copyRowAt(e.sets, 0)[1].stretch).toBeUndefined()
    const history = JSON.parse(JSON.stringify(buildCompletedWorkout(s.active)))
    expect(workoutVolume(history)).toBe(0)
    expect(history.prs).toEqual([])
    s.workouts.push(history)
    s.active = state().active
    s.active.id = 'b'
    addStretches(s, [pick(s, 'middle')])
    const next = s.active.entries[0]
    expect(next.id).toBe(e.id)
    expect(s.customEx).toHaveLength(1)
    expect(pick(s, 'middle').saved).toBe(true)
    expect(next.sets[0].stretch).toBeUndefined()
    expect(previousHold(s.workouts, next, 0).stretch).toEqual(e.sets[0].stretch)
    expect(previousHold(s.workouts, next, 1)).toBeUndefined()
    next.target.stretch.labels[1] = 'Elbows down'
    expect(previousHold(s.workouts, next, 0).stretch).toEqual({ entry: 3, hold: 5, intensity: 0 })
    expect(stretchPlan(history.entries[0]).labels[1]).toBe('Hands down')
    expect(pick(s, 'middle').plan.labels[1]).toBe('Hands down')
  })
  it('matches side and set even with skipped rows, warm-ups and backdated sessions', () => {
    const s = state()
    addStretches(s, [pick(s, 'front')])
    const e = s.active.entries[0]
    const rows = e.sets.map((row, i) => ({ ...row, stretch: { depth: i + 1 }, done: i !== 1 }))
    s.workouts.push({ d: '2026-01-03', entries: [{ ...e, sets: [{ warmup: true, done: true }, ...rows] }] },
      { d: '2026-01-02', entries: [{ ...e, sets: [{ ...rows[0], sec: 9 }] }] })
    expect(previousHold(s.workouts, e, 0).sec).toBe(30)
    expect(previousHold(s.workouts, e, 1)).toBeUndefined()
    expect(previousHold(s.workouts, e, 3).stretch.depth).toBe(4)
    expect(previousHold([], e, 0)).toBeUndefined()
  })
  it('does not borrow a skipped hold from a session older than Last time', () => {
    const s = state()
    addStretches(s, [pick(s, 'middle')])
    const e = s.active.entries[0]
    const first = { done: true, sec: 22 }
    const older = { d: '2026-01-02', entries: [{ ...e, sets: [first, first] }] }
    const latest = { d: '2026-01-03', entries: [{ ...e, sets: [first, { done: false }] }] }
    expect(previousHold([older, latest], e, 1)).toBeUndefined()
  })

  it('keeps a promoted hold as work when repeating a warm-up template', () => {
    const s = state()
    addStretches(s, [pick(s, 'bent')])
    s.active.entries[0].sets = [{ sec: 25, done: true }]
    const routine = routineFromSession(buildCompletedWorkout(s.active), 'Cooldown')
    const [copy] = buildSessionEntries(s, routine)
    expect(copy.sets).toHaveLength(1)
    expect(isWarmupRow(copy.sets[0])).toBe(false)
    expect(stretchPlan(copy).warmup).toBe(false)
  })

  it('keeps a copied warm-up routine free of phantom working sets', () => {
    const s = state()
    addStretches(s, stretchBlock(s))
    for (const e of s.active.entries) e.sets.forEach(row => { row.done = true })
    const routine = routineFromSession(buildCompletedWorkout(s.active), 'Cooldown')
    const [warm, , front] = buildSessionEntries(s, routine)
    expect(warm.sets).toHaveLength(1)
    expect(isWarmupRow(warm.sets[0])).toBe(true)
    expect(front.sets).toHaveLength(4)
    expect(stretchPlan(front).key).toBe('front')
  })
  it('keeps a duplicated stretch separate from the original template', () => {
    const s = state()
    saveStretch(s, pick(s, 'middle'), true)
    const copy = exerciseCopy(s, s.customEx[0], 'Middle split')
    s.customEx.push(copy)
    const duplicate = stretchOptions(s).find(x => x.id === copy.id)
    expect(duplicate.saved).toBe(false)
    addStretches(s, [duplicate])
    expect(s.active.entries[0].id).toBe(copy.id)
    expect(pick(s, 'middle').name).toBe('Middle split')
  })
  it('keeps different named custom stretches separate and compares only compatible depths', () => {
    const s = state()
    saveStretch(s, { ...pick(s, 'custom'), name: 'Frog' }, true)
    saveStretch(s, { ...pick(s, 'custom'), name: 'Wall split' }, true)
    const saved = stretchOptions(s).filter(x => x.saved)
    expect(saved.map(x => x.name)).toEqual(['Frog', 'Wall split'])
    expect(saved[0].plan.key).not.toBe(saved[1].plan.key)
    expect(sameDepth({ depth: 'cm' }, { depth: 'deg' })).toBe(false)
    expect(sameDepth({ depth: 'scale', labels: ['a'] }, { depth: 'scale', labels: ['b'] })).toBe(false)
    expect(depthText({ depth: 'cm' }, 0)).toBe('0 cm')
  })
})
