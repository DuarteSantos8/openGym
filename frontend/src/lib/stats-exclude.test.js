// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest'
import { isStatsExcluded, statsExcludedIds, withStatsOff, statsWorkouts, statsS, statsPrs } from './stats-exclude.js'
import { lifetimeVolume } from './history.js'
import { mergeStates, stampChange, STAMPED_MAPS } from './sync-merge.js'
import { STAMPED_MAPS as API_STAMPED_MAPS } from '../../../api/sync-stamps.js'
import { mergeExercise, undoMerge } from './exercise-merge.js'
import { DEF } from '../store/useStore.js'

const set = (w, r) => ({ w, r, done: true })
const bench = { id: '0025', sets: [set(100, 5)] }
const test1rm = { id: '0032', sets: [set(140, 1)] }

describe('isStatsExcluded', () => {
  it('is off without the map, for an unknown exercise and for a cleared one', () => {
    expect(isStatsExcluded({}, '0032')).toBe(false)
    expect(isStatsExcluded(null, '0032')).toBe(false)
    expect(isStatsExcluded({ exStatsOff: { '0032': { off: true, _ts: 1 } } }, '0025')).toBe(false)
    expect(isStatsExcluded({ exStatsOff: { '0032': { off: false, _ts: 2 } } }, '0032')).toBe(false)
  })
  it('is on for an exercise switched off', () => {
    expect(isStatsExcluded({ exStatsOff: { '0032': { off: true, _ts: 1 } } }, '0032')).toBe(true)
  })
  it('reads nothing odd as on', () => {
    expect(isStatsExcluded({ exStatsOff: { '0032': true } }, '0032')).toBe(false)
    expect(isStatsExcluded({ exStatsOff: { '0032': { off: 'yes' } } }, '0032')).toBe(false)
    expect(isStatsExcluded({ exStatsOff: [] }, '0032')).toBe(false)
  })
})

describe('withStatsOff', () => {
  it('sets and clears with a stamp, never deleting the key, and leaves the map alone', () => {
    const a = withStatsOff(undefined, '0032', true, 10)
    expect(a).toEqual({ '0032': { off: true, _ts: 10 } })
    const b = withStatsOff(a, '0032', false, 20)
    expect(b).toEqual({ '0032': { off: false, _ts: 20 } })
    expect(a['0032'].off).toBe(true)
  })
})

describe('statsExcludedIds', () => {
  it('is null when nothing is left out', () => {
    expect(statsExcludedIds({})).toBe(null)
    expect(statsExcludedIds({ exStatsOff: { a: { off: false, _ts: 1 } } })).toBe(null)
  })
  it('lists the exercises left out', () => {
    expect([...statsExcludedIds({ exStatsOff: { a: { off: true, _ts: 1 }, b: { off: false, _ts: 1 } } })]).toEqual(['a'])
  })
})

describe('statsWorkouts', () => {
  it('leaves the log as it is when nothing is left out', () => {
    const ws = [{ d: '2026-10-01', entries: [bench], vol: 500 }]
    expect(statsWorkouts(ws, null)).toBe(ws)
    expect(statsWorkouts(ws, new Set(['9999']))).toBe(ws)
  })
  it('takes the exercise out, works the volume out again and drops it from the records', () => {
    const ws = [{ d: '2026-10-01', entries: [bench, test1rm], vol: 640, prs: ['0025', '0032'] }]
    const out = statsWorkouts(ws, new Set(['0032']))
    expect(out[0].entries.map(e => e.id)).toEqual(['0025'])
    expect(out[0].vol).toBe(500)
    expect(out[0].prs).toEqual(['0025'])
    expect(ws[0].entries).toHaveLength(2)
    expect(ws[0].prs).toEqual(['0025', '0032'])
  })
  it('keeps a workout of nothing but the exercise: the workout still counts', () => {
    const ws = [{ d: '2026-10-01', entries: [test1rm], vol: 140, prs: ['0032'] }]
    const out = statsWorkouts(ws, new Set(['0032']))
    expect(out).toHaveLength(1)
    expect(out[0].d).toBe('2026-10-01')
    expect(out[0].entries).toEqual([])
    expect(out[0].vol).toBe(0)
    expect(out[0].prs).toEqual([])
  })
  it('clears the volume of a workout left empty even when it was saved as text', () => {
    // An old backup can carry `vol` as a string (lib/backup-sane.js). Left as it is, the emptied
    // row reads as a volume summary (history.js volumeSummary) and the statistics would count
    // the very volume the exclusion took out.
    const ws = [{ d: '2026-10-01', entries: [test1rm], vol: '140', prs: ['0032'] }]
    const out = statsWorkouts(ws, new Set(['0032']))
    expect(out[0].entries).toEqual([])
    expect(out[0].vol).toBe(0)
    expect(lifetimeVolume({ unit: 'kg', workouts: out })).toBe(0)
  })
  it('decrements, never zeroes, a text volume when only part of the workout is left out', () => {
    const ws = [{ d: '2026-10-01', entries: [bench, test1rm], vol: '640', prs: ['0025', '0032'] }]
    const out = statsWorkouts(ws, new Set(['0032']))
    expect(out[0].vol).toBe(500)
    expect(lifetimeVolume({ unit: 'kg', workouts: out })).toBe(500)
  })
  it('strips an old record of the exercise from a workout that no longer holds it', () => {
    const ws = [{ d: '2026-10-01', entries: [bench], prs: ['0032'] }]
    expect(statsWorkouts(ws, new Set(['0032']))[0].prs).toEqual([])
  })
})

describe('statsS', () => {
  it('is S itself while nothing is left out, and passes no state through', () => {
    const S = { workouts: [{ d: '2026-10-01', entries: [bench] }] }
    expect(statsS(S)).toBe(S)
    expect(statsS(null)).toBe(null)
  })
  it('gives the statistics the log without the exercise and keeps the rest of S', () => {
    const S = { unit: 'kg', exStatsOff: { '0032': { off: true, _ts: 1 } }, workouts: [{ d: '2026-10-01', entries: [bench, test1rm] }] }
    const out = statsS(S)
    expect(out).not.toBe(S)
    expect(out.unit).toBe('kg')
    expect(out.exStatsOff).toBe(S.exStatsOff)
    expect(out.workouts[0].entries.map(e => e.id)).toEqual(['0025'])
    expect(statsS(S)).toBe(out)
    expect(statsS(out)).toBe(out)
  })
})

describe('statsPrs', () => {
  it('is the records a workout saved, without an exercise left out', () => {
    const S = { exStatsOff: { '0032': { off: true, _ts: 1 } } }
    expect(statsPrs(S, { prs: ['0025', '0032'] })).toEqual(['0025'])
    expect(statsPrs({}, { prs: ['0025'] })).toEqual(['0025'])
    expect(statsPrs(S, {})).toEqual([])
  })
})

describe('exStatsOff in sync and exercise merges', () => {
  const T = 1_800_000_000_000
  it('is a stamped map on both sides, with nothing left out by default', () => {
    expect(STAMPED_MAPS).toContain('exStatsOff')
    expect(API_STAMPED_MAPS).toEqual(STAMPED_MAPS)
    expect(DEF.exStatsOff).toEqual({})
  })
  it('set on one device and cleared on another: the newer choice wins, whichever copy merges first', () => {
    const base = { unit: 'kg', _ts: T, workouts: [] }
    const phone = { ...base, _ts: T + 10, exStatsOff: withStatsOff({}, '0032', true, T + 10) }
    const laptop = { ...base, _ts: T + 20, exStatsOff: withStatsOff(phone.exStatsOff, '0032', false, T + 20) }
    for (const m of [mergeStates(phone, laptop), mergeStates(laptop, phone)]) expect(isStatsExcluded(m, '0032')).toBe(false)
    const again = { ...base, _ts: T + 30, exStatsOff: withStatsOff(laptop.exStatsOff, '0032', true, T + 30) }
    for (const m of [mergeStates(laptop, again), mergeStates(again, laptop)]) expect(isStatsExcluded(m, '0032')).toBe(true)
  })
  it('keeps each exercise its own: two devices leaving out two exercises both stay', () => {
    const a = { unit: 'kg', _ts: T + 1, workouts: [], exStatsOff: withStatsOff({}, '0032', true, T + 1) }
    const b = { unit: 'kg', _ts: T + 2, workouts: [], exStatsOff: withStatsOff({}, '0025', true, T + 2) }
    const m = mergeStates(a, b)
    expect(isStatsExcluded(m, '0032')).toBe(true)
    expect(isStatsExcluded(m, '0025')).toBe(true)
  })
  it('a change is stamped after everything the copy has seen, so a clock behind still wins', () => {
    const prev = { _ts: T + 50, exStatsOff: withStatsOff({}, '0032', true, T + 50) }
    const next = { ...prev, exStatsOff: withStatsOff(prev.exStatsOff, '0032', false, T) }
    stampChange(prev, next, T)
    expect(next.exStatsOff['0032']._ts).toBeGreaterThan(T + 50)
    expect(isStatsExcluded(mergeStates(prev, next), '0032')).toBe(false)
  })
  it('moves with an exercise merged into one that has no choice of its own, and Undo puts it back', () => {
    const S = { unit: 'kg', workouts: [], routines: [], exStatsOff: withStatsOff({}, '0032', true, 1) }
    const { undo } = mergeExercise(S, '0032', '0043', { now: 50 })
    expect(isStatsExcluded(S, '0043')).toBe(true)
    expect(S.exStatsOff['0032']).toBeUndefined()
    undoMerge(S, undo, { now: 60 })
    expect(isStatsExcluded(S, '0032')).toBe(true)
    expect(isStatsExcluded(S, '0043')).toBe(false)
  })
  it('the target keeps its own choice in a merge', () => {
    const S = { unit: 'kg', workouts: [], routines: [], exStatsOff: { ...withStatsOff({}, '0032', true, 1), ...withStatsOff({}, '0043', false, 2) } }
    mergeExercise(S, '0032', '0043', { now: 50 })
    expect(isStatsExcluded(S, '0043')).toBe(false)
  })
})
