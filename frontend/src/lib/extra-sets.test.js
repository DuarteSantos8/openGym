// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import {
  readExtraLog, extraLogsOf, extraLogsOn, extraLogsForExercise, extraLogName, extraLogSetLabels,
  withExtraLog, extraWorkout, extraWorkoutsOf, extraWorkoutsForWork, workState, extraDefaultSet, extraExerciseKind, extraLogMode,
  extraLogTimestamp, extraLogsForExercise as forEx, extraExercise,
} from './extra-sets.ts'
import { EXDB, EXIDX } from './exercises.ts'
import { fatigueOf } from './recovery.ts'
import { historyRows } from '../views/History.jsx'
import { doneUnits, lastEntryFor } from './history.ts'
import { streakInfo } from './streak.ts'
import { mergeStampedMap } from './sync-merge.ts'
import { exerciseMuscleSnapshot, musclesOf } from './muscles.ts'

const reps = EXDB.find(ex => ex.bp !== 'cardio' && !ex.hd)
const timed = EXDB.find(ex => ex.hd)
const side = EXDB.find(ex => ex.sd)
const at = (iso, h) => new Date(`${iso}T${String(h).padStart(2, '0')}:00:00`).getTime()
const log = (extra = {}) => ({
  d: '2026-11-02', exId: reps.id, sets: [{ w: 60, r: 8 }, { w: 60, r: 8 }],
  at: at('2026-11-02', 18), note: 'between meetings', ...extra,
})

describe('extra sets: the stored block', () => {
  it('reads a clean block, drops broken ones and keeps the optional time, name and note', () => {
    expect(readExtraLog(log())).toMatchObject({ d: '2026-11-02', exId: reps.id, sets: [{ w: 60, r: 8 }, { w: 60, r: 8 }], note: 'between meetings', at: at('2026-11-02', 18) })
    expect(readExtraLog({ ...log(), d: '2026-02-31' })).toBe(null)
    expect(readExtraLog({ ...log(), exId: '' })).toBe(null)
    expect(readExtraLog({ ...log(), sets: [] })).toBe(null)
    expect(readExtraLog({ ...log(), sets: [{ w: 60, r: 0 }] })).toBe(null)
    expect(readExtraLog({ ...log(), at: at('2026-11-03', 18) }).at).toBeUndefined()
    expect(readExtraLog({ d: '2026-11-02', exId: reps.id, sets: [{ w: 60, r: 8, note: '  pause  ' }] }).sets[0].note).toBe('pause')
    expect(readExtraLog({ _ts: 5 })).toBe(null)
  })
  it('stores a removal as a stamped empty entry, never a missing key', () => {
    let map = withExtraLog({}, 'x1', log(), 10)
    expect(Object.keys(map)).toEqual(['x1'])
    expect(extraLogsOf({ extraLogs: map })).toHaveLength(1)
    map = withExtraLog(map, 'x1', null, 20)
    expect(map.x1).toEqual({ _ts: 20 })
    expect(extraLogsOf({ extraLogs: map })).toEqual([])
  })
  it('validates timed and per-side rows with the workout shape and no done flag', () => {
    const t = readExtraLog({ d: '2026-11-02', exId: timed.id, sets: [{ sec: 45 }, { sec: 30 }] })
    expect(t.sets).toEqual([{ sec: 45 }, { sec: 30 }])
    const s = readExtraLog({ d: '2026-11-02', exId: side.id, sets: [{ sides: { L: { w: 10, r: 5 }, R: { w: 12, r: 6 } } }] })
    expect(s.sets[0]).toEqual({ w: 12, r: 11, sides: { L: { w: 10, r: 5 }, R: { w: 12, r: 6 } } })
    expect('done' in s.sets[0]).toBe(false)
  })
  it('limits a block to the profile limits', () => {
    const many = Array.from({ length: 60 }, () => ({ w: 10, r: 5 }))
    expect(readExtraLog(log({ sets: many })).sets).toHaveLength(50)
    expect(readExtraLog(log({ sets: [{ w: 10, r: 1001 }] }))).toBe(null)
    expect(readExtraLog(log({ sets: [{ w: -1, r: 5 }] }))).toBe(null)
  })
  it('sorts by day, then time, then save stamp, and keeps two blocks unmerged', () => {
    const S = { extraLogs: { b: { ...log({ at: at('2026-11-02', 12) }), _ts: 2 }, a: { ...log({ at: at('2026-11-02', 18) }), _ts: 1 }, c: { ...log({ d: '2026-11-01' }), _ts: 3 } } }
    expect(extraLogsOf(S).map(x => x.id)).toEqual(['a', 'b', 'c'])
    expect(extraLogsOn(S, '2026-11-02')).toHaveLength(2)
    expect(extraLogsForExercise(S, reps.id)).toHaveLength(3)
    expect(extraDefaultSet('reps', true)).toMatchObject({ r: 16, sides: { L: { r: 8 }, R: { r: 8 } } })
    expect(extraDefaultSet('time')).toEqual({ sec: 30 })
  })
})

describe('extra sets: names, exercise modes and the deleted exercise', () => {
  it('uses the current exercise name, then the saved fallback, and marks a missing one', () => {
    const S = { extraLogs: { x: { d: '2026-11-02', exId: 'missing-custom', n: 'Home bench', sets: [{ r: 5 }] } } }
    const x = extraLogsOf(S)[0]
    expect(extraLogName(S, x, s => s)).toBe('Home bench')
    expect(extraLogName({ customEx: [{ id: 'missing-custom', n: 'Current name' }] }, x, s => s)).toBe('Current Name')
    expect(extraLogName({}, { exId: 'gone' }, s => s)).toBe('Deleted exercise')
    expect(extraLogMode(S, x)).toBe('reps')
  })
  it('offers reps or seconds from the exercise, never cardio', () => {
    expect(extraExerciseKind({}, reps.id)).toMatchObject({ allowed: true, mode: 'reps' })
    expect(extraExerciseKind({}, timed.id)).toMatchObject({ allowed: true, mode: 'time' })
    const cardio = EXIDX['0001'] && EXDB.find(ex => ex.bp === 'cardio')
    if (cardio) expect(extraExerciseKind({}, cardio.id).allowed).toBe(false)
    expect(extraExerciseKind({}, 'missing')).toMatchObject({ allowed: false, mode: 'reps' })
  })
  it('formats a block with the existing set formatter and uses the optional time or local noon', () => {
    const S = { unit: 'kg', extraLogs: { x: log() } }
    const x = extraLogsOf(S)[0]
    expect(extraLogSetLabels(S, x)).toHaveLength(2)
    expect(extraLogTimestamp(x)).toBe(at('2026-11-02', 18))
    expect(extraLogTimestamp({ ...x, at: undefined })).toBe(new Date('2026-11-02T12:00:00').getTime())
  })
})

describe('extra sets: recovery and isolation', () => {
  it('feeds the recovery model without becoming a workout', () => {
    const now = at('2026-11-02', 21)
    const S = { extraLogs: { a: { ...log(), _ts: 1 } } }
    expect(S.workouts).toBeUndefined()
    expect(extraWorkoutsOf(S)).toHaveLength(1)
    expect(extraWorkoutsOf(S)[0].entries[0].sets.every(s => s.done === true)).toBe(true)
    expect(Object.values(fatigueOf([], now, { extraLogs: extraWorkoutsOf(S) })).some(v => v > 0)).toBe(true)
    expect(extraWorkoutsOf({ ...S, activityRecovery: false })).toEqual([])
    expect(Object.values(fatigueOf([], now)).every(v => v === 0)).toBe(true)
  })
  it('marks both limbs done in transient work while the stored row stays flag-free', () => {
    const S = { extraLogs: { a: { ...log({ sets: [{ sides: { L: { w: 10, r: 5 }, R: { w: 12, r: 6 } } }] }), _ts: 1 } } }
    const w = extraWorkoutsOf(S)[0]
    expect(w.entries[0].sets[0].sides).toEqual({ L: { w: 10, r: 5, done: true }, R: { w: 12, r: 6, done: true } })
    expect(doneUnits(w.entries[0].sets[0])).toBe(2)
    expect(readExtraLog(log({ sets: [{ sides: { L: { w: 10, r: 5 }, R: { w: 12, r: 6 } } }] })).sets[0].sides.L.done).toBeUndefined()
  })
  it('keeps a deleted custom exercise’s muscle snapshot after reading and as transient work', () => {
    const ex = { id: 'custom-1', n: 'Home press', bp: 'chest', muscleWeights: { chest: 1, triceps: 0.5 } }
    const snap = exerciseMuscleSnapshot(ex)
    const stored = readExtraLog({ d: '2026-11-02', exId: ex.id, n: ex.n, sets: [{ w: 20, r: 8 }], muscleSnapshot: snap })
    expect(stored.muscleSnapshot).toMatchObject(snap)
    const w = extraWorkout(stored, {})
    expect(w.entries[0].muscleSnapshot).toMatchObject(snap)
    expect(musclesOf(w.entries[0]).chest).toBeGreaterThan(0)
    // A live custom exercise still wins over an old snapshot.
    const live = { ...ex, bp: 'quadriceps', muscleWeights: { quadriceps: 1 } }
    const liveEntry = extraWorkout(stored, { customEx: [live] }).entries[0]
    expect(musclesOf(liveEntry).quadriceps).toBeGreaterThan(0)
    expect(musclesOf(liveEntry).chest || 0).toBe(0)
  })
  it('builds a work-only state that appends extra blocks without touching S.workouts', () => {
    const S = { workouts: [{ id: 'w1', entries: [] }], extraLogs: { a: { ...log(), _ts: 1 } } }
    const W = workState(S)
    expect(S.workouts).toHaveLength(1)
    expect(W.workouts).toHaveLength(2)
    expect(W.workouts[1]._extra).toBe(true)
    expect(extraWorkoutsForWork(S)).toHaveLength(1)
    expect(workState({ workouts: [], extraLogs: { a: { _ts: 1 } } }).workouts).toEqual([])
  })
  it('merges by the block stamp and a tombstone is never undone by an older copy', () => {
    const old = { x: { ...log({ sets: [{ w: 60, r: 8 }] }), _ts: 10 } }
    const edited = { x: { ...log({ sets: [{ w: 60, r: 12 }] }), _ts: 20 } }
    expect(mergeStampedMap(old, edited).x.sets).toEqual([{ w: 60, r: 12 }])
    const gone = { x: { _ts: 30 } }
    expect(mergeStampedMap(old, gone).x).toEqual({ _ts: 30 })
    expect(mergeStampedMap(gone, edited).x).toEqual({ _ts: 30 })
  })
  it('is a History row of its own and never a workout, a session record or a streak day', () => {
    const S = { workouts: [], extraLogs: { a: { ...log(), _ts: 1 } }, activityStreak: true }
    const rows = historyRows(S)
    expect(rows).toHaveLength(1)
    expect(rows[0].w).toBeUndefined()
    expect(rows[0].x.id).toBe('a')
    expect(lastEntryFor(S, reps.id)).toBeNull()
    expect(streakInfo(S, '2026-11-02').current).toBe(0)
    expect(extraLogsForExercise(S, reps.id)).toHaveLength(1)
  })
})
