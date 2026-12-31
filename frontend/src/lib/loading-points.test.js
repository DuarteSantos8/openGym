import { inEntryUnit, viewEntry } from './ex-unit.js'
import { describe, expect, it } from 'vitest'
import { buildSessionEntries, buildSessionEntry } from './session-start.js'
import { buildCompletedWorkout } from './finish-workout.ts'
import { exerciseHistory } from './exercise-history.js'
import { makeWarmupAt, makeWorkAt, rerampWarmups } from './history/warmups.ts'
import { setLabel, workoutVolume } from './history.ts'
import { changePoint, layoutOf, saveLayout, seedPoints, validLayout } from './loading-points.ts'
import { convertStateUnit } from './units.js'
import { withLoadKind } from './plates.ts'

const id = 'machine'
const layout = [{ id: 'a', label: 'Start' }, { id: 'b', label: 'End' }]
const cfg = { id, mode: 'reps', sets: 2, reps: 8, weight: 20, bodyweight: false }
const row = { w: 20, r: 8, done: false }
const weights = s => s.points.map(p => p.w)
function state() {
  const S = { unit: 'kg', workouts: [], active: { id: 'one', d: '2026-02-01', entries: [{ id, target: cfg, sets: [row, row] }] } }
  saveLayout(S, id, layout)
  const e = S.active.entries[0]
  e.sets = changePoint(e.sets, 0, 'b', 10)
  e.sets = changePoint(e.sets, 1, 'a', 25)
  return S
}

describe('machine loading points', () => {
  it('keeps individual splits through completion, persistence, planned and freestyle starts', () => {
    const S = state()
    S.active.entries[0].sets.forEach(s => { s.done = true })
    const w = buildCompletedWorkout(S.active)
    expect(workoutVolume(w)).toBe((30 + 35) * 8)
    expect(setLabel(id, w.entries[0].sets[0], cfg)).toContain('Start 20 · End 10')
    const next = JSON.parse(JSON.stringify({ ...S, workouts: [w], active: null }))
    const [planned] = buildSessionEntries(next, { id: 'r', ex: [cfg] })
    const free = buildSessionEntry(next, id, cfg)
    for (const e of [planned, free]) {
      expect(e.sets.map(weights)).toEqual([[20, 10], [25, 10]])
      expect(e.sets.map(s => s.w)).toEqual([30, 35])
      expect(e.sets.every(s => !s.done)).toBe(true)
    }
  })

  it('respects a lower prescription without silently adding plates on an increase', () => {
    const S = state()
    S.active.entries[0].sets.forEach(s => { s.done = true })
    S.workouts.push(buildCompletedWorkout(S.active))
    for (const weight of [17.5, 50]) {
      const [entry] = buildSessionEntries(S, { id: 'r', excludeFromProgression: true, ex: [{ ...cfg, weight }] })
      expect(entry.sets.map(weights)).toEqual(weight === 50 ? [[20, 10], [25, 10]] : [[7.5, 10], [7.5, 10]])
    }
  })

  it('keeps rest-pause points on planned and freestyle rows', () => {
    const S = state()
    const plan = { ...cfg, intensifier: { type: 'restpause', totalReps: 6 } }
    for (const e of [...buildSessionEntries(S, { id: 'r', ex: [plan] }), buildSessionEntry(S, id, plan)]) {
      expect(e.sets[0]).toMatchObject({ type: 'restpause', points: [{ w: 20 }, { w: 0 }] })
    }
  })

  it('rescales both the chart and next planned and freestyle splits when switching to each bell', () => {
    const bell = '0289'
    const plan = { ...cfg, id: bell, sets: 1, dbLoad: 'each' }
    const S = { unit: 'kg', workouts: [{ id: 'prior', d: '2026-02-01', entries: [{
      id: bell, target: { ...plan, dbLoad: 'total' }, sets: [{ ...row, w: 40, done: true, points: layout.map(p => ({ ...p, w: 20 })) }],
    }] }], dbLoad: { [bell]: { mode: 'each' } } }
    saveLayout(S, bell, layout)
    for (const e of [...buildSessionEntries(S, { id: 'r', ex: [plan] }), buildSessionEntry(S, bell, plan)]) {
      expect(e.sets[0]).toMatchObject({ w: 20, points: [{ w: 10 }, { w: 10 }] })
    }
    expect(exerciseHistory(S, bell).pointSeries.map(s => s.points[0].y)).toEqual([10, 10])
    expect(weights(S.workouts[0].entries[0].sets[0])).toEqual([20, 20])
  })

  it('seeds targeted rows at the requested totals and leaves warm-ups scalar', () => {
    const S = state()
    S.active.entries[0].sets.forEach(s => { s.done = true })
    S.workouts.push(buildCompletedWorkout(S.active))
    S.active = { d: '2026-02-02' }
    S.sessionTargets = { t: { rid: 'r', d: S.active.d, unit: 'kg', ex: [{ id, rows: [
      { w: 5, r: 4, warmup: true }, { w: 15, r: 5 }, { w: 40, r: 6, rest: 90 },
    ] }] } }
    const [e] = buildSessionEntries(S, { id: 'r', ex: [cfg] })
    expect(e.sets[0].points).toBeUndefined()
    expect(e.sets.slice(1).map(weights)).toEqual([[5, 10], [30, 10]])
    expect(e.sets[2]).toMatchObject({ w: 40, restSec: 90, points: [{ id: 'a' }, { id: 'b' }] })
  })

  it('shows a separate dated series per point even when the total stays the same', () => {
    const S = state()
    const e = S.active.entries[0]
    e.sets[0].done = true
    S.workouts.push(buildCompletedWorkout(S.active))
    e.sets = changePoint(e.sets, 0, 'a', 30)
    e.sets = changePoint(e.sets, 0, 'b', 0)
    S.workouts.push(buildCompletedWorkout({ ...S.active, id: 'two', d: '2026-02-02' }))
    const h = exerciseHistory(S, id, { limit: 1 })
    expect(h.pointSeries.map(p => p.points.map(x => x.y))).toEqual([[20, 30], [10, 0]])
    expect(h.best).toBe(30)
  })

  it('matches ids on rename, keeps completed rows intact, and disables without dropping the total', () => {
    const S = state()
    const e = S.active.entries[0]
    e.sets[0].done = true
    saveLayout(S, id, [{ id: 'b', label: 'Upper' }, { id: 'a', label: 'Lower' }, { id: 'c', label: 'Mid' }])
    expect(weights(e.sets[1])).toEqual([10, 25, 0])
    expect(e.sets[0].points[0].label).toBe('Start')
    S.loadKind = withLoadKind(S.loadKind, id, 'pairs')
    expect(layoutOf(S, id)).toHaveLength(3)
    saveLayout(S, id, [])
    expect(e.sets[1].points).toBeUndefined()
    expect(e.sets[1].w).toBe(35)
    expect(S.loadKind[id].kind).toBe('pairs')
  })

  it('leaves warm-ups alone, copies the last available split and protects manual changes', () => {
    const [first, second] = state().active.entries[0].sets
    const warm = { ...row, phase: 'warmup' }
    let rows = seedPoints([warm, row, row, row], layout, { sets: [first, second] })
    expect(rows[0]).toBe(warm)
    expect(weights(rows[3])).toEqual([25, 10])
    rows = changePoint(rows, 2, 'b', 12.5)
    rows = changePoint(rows, 1, 'b', 5)
    expect(rows.slice(1).map(weights)).toEqual([[20, 5], [25, 12.5], [25, 12.5]])
    expect(weights(first)).toEqual([20, 10])
  })

  it('keeps the starting total when all point ids were replaced', () => {
    const S = state()
    saveLayout(S, id, [{ id: 'x', label: 'New' }, { id: 'y', label: 'Other' }])
    expect(S.active.entries[0].sets.map(weights)).toEqual([[30, 0], [35, 0]])
  })

  it('does not carry a warm-up edit into a matching work set', () => {
    const sets = state().active.entries[0].sets
    const warm = makeWarmupAt(sets, 0)
    const edited = changePoint(warm, 0, 'b', 5)
    expect(edited.map(weights)).toEqual([[20, 5], [25, 10]])
    expect(rerampWarmups(edited)[0].w).toBe(25)
    expect(makeWorkAt(edited, 0).map(weights)).toEqual([[20, 5], [25, 10]])
  })

  it('keeps point charts when a later occurrence in the workout is timed', () => {
    const S = state()
    S.active.entries[0].sets[0].done = true
    S.active.entries.push({ id, target: { mode: 'time' }, sets: [{ sec: 60, done: true }] })
    S.workouts.push(buildCompletedWorkout(S.active))
    const h = exerciseHistory(S, id)
    expect(h.metric).toBe('sec')
    expect(h.pointSeries.map(p => p.points.map(x => x.y))).toEqual([[20], [10]])
  })

  it('converts each input and recomputes the total', () => {
    const s = convertStateUnit(state(), 'lb').active.entries[0].sets[0]
    expect(weights(s)).toEqual([44, 22])
    expect(s.w).toBe(66)
  })

  it('round-trips an exercise pinned to pounds on a kg profile without drifting on another edit', () => {
    const S = state()
    S.exUnit = { [id]: { unit: 'lb', _ts: 1 } }
    const change = (point, lb) => inEntryUnit(S, 0, e => {
      e.sets = changePoint(e.sets, 0, point, lb)
    })
    change('a', 45)
    change('b', 22.5)
    const saved = S.active.entries[0].sets[0].w
    expect(saved).toBeCloseTo(30.617, 2)
    for (let n = 0; n < 4; n++) inEntryUnit(S, 0, e => { e.sets[0].r++ })
    expect(S.active.entries[0].sets[0].w).toBe(saved)
    const shown = viewEntry(S, S.active.entries[0]).sets[0]
    expect(weights(shown)).toEqual([45, 22.5])
    expect(shown.w).toBe(67.5)
  })

  it('rejects empty and duplicate names', () => {
    expect(validLayout([{ label: ' ' }, { label: 'B' }])).toBe(false)
    expect(validLayout([{ label: 'Top' }, { label: ' top ' }])).toBe(false)
    expect(validLayout([{ label: 'Top' }])).toBe(false)
  })
})
