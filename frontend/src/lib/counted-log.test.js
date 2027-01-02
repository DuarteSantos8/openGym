import { buildSessionEntries } from './session-start.js'
import { buildCompletedWorkout } from './finish-workout.ts'
import { editCompletedSession, saveWorkoutEdit } from './session-edit.js'
import { setEntryNoProg } from './session-noprog.js'
import { describe, it, expect } from 'vitest'
import { countedWorkouts, countedS, countedPrs } from './counted-log.js'

const set = (w, r) => ({ w, r, done: true })
const bench = { id: '0025', sets: [set(100, 5)] }
const curl = { id: '0294', sets: [set(20, 10)], noProg: true }

describe('countedWorkouts', () => {
  it('leaves a log with nothing kept out as it is', () => {
    const ws = [{ d: '2026-10-01', entries: [bench], vol: 500 }]
    expect(countedWorkouts(ws)).toBe(ws)
  })
  it('drops an exercise kept out and works the volume out again', () => {
    const ws = [{ d: '2026-10-01', entries: [bench, curl], vol: 700 }]
    const out = countedWorkouts(ws)
    expect(out[0].entries.map(e => e.id)).toEqual(['0025'])
    expect(out[0].vol).toBe(500)
    expect(ws[0].entries).toHaveLength(2)
  })
  it('drops a workout kept out as a whole, or with every exercise kept out', () => {
    const ws = [
      { d: '2026-10-01', entries: [bench], excludeFromProgression: true },
      { d: '2026-10-02', entries: [curl] },
      { d: '2026-10-03', entries: [bench] },
    ]
    expect(countedWorkouts(ws).map(w => w.d)).toEqual(['2026-10-03'])
  })
  it('counts a deload routine’s workouts, kept out of progression by the routine', () => {
    const deload = { id: 'r1', excludeFromProgression: true }
    const ws = [
      { d: '2026-10-01', routineId: 'r1', entries: [{ ...bench, noProg: true }], excludeFromProgression: true },
      { d: '2026-10-02', entries: [{ ...bench, rid: 'r1', noProg: true }, { ...bench, rid: 'r2' }] },
    ]
    expect(countedWorkouts(ws, [deload, { id: 'r2' }])).toBe(ws)
    expect(countedWorkouts(ws, [{ id: 'r1' }]).map(w => w.entries.map(e => e.rid))).toEqual([['r2']])
  })
  it('gives the statistics the counted log and keeps the rest of S', () => {
    const S = { unit: 'kg', routines: [{ id: 'r1', excludeFromProgression: true }],
      workouts: [{ d: '2026-10-01', entries: [bench, curl, { ...curl, rid: 'r1' }] }] }
    const out = countedS(S)
    expect(out.unit).toBe('kg')
    expect(out.workouts[0].entries.map(e => e.id)).toEqual(['0025', '0294'])
    expect(S.workouts[0].entries).toHaveLength(3)
  })

  it('passes no state through as it is', () => {
    expect(countedS(null)).toBe(null)
    expect(countedS(undefined)).toBe(undefined)
  })
})

describe('countedPrs (#2138)', () => {
  it('drops a saved record of an exercise kept out of progression', () => {
    const w = { prs: ['a', 'b'], entries: [{ id: 'a', noProg: true, sets: [] }, { id: 'b', sets: [] }] }
    expect(countedPrs(w)).toEqual(['b'])
    expect(countedPrs({ ...w, excludeFromProgression: true })).toEqual([])
  })
  it('keeps it when the same exercise also counted in that workout, and the array when nothing changes', () => {
    const w = { prs: ['a'], entries: [{ id: 'a', noProg: true, sets: [] }, { id: 'a', sets: [] }] }
    expect(countedPrs(w)).toBe(w.prs)
    expect(countedPrs({})).toEqual([])
  })
})

describe('a deload keeps counting (#2326)', () => {
  const D = '2026-11-25'
  const plain = { id: 'r1', name: 'Push', ex: [{ id: '0025', sets: 3, reps: 8, weight: 60 }, { id: '0294', sets: 3, reps: 10, weight: 20 }] }
  const S0 = extra => ({ unit: 'kg', workouts: [], routines: [plain], week: {}, customEx: [], activities: [], bodyweight: [], ...extra })
  const logged = (S, change = () => {}) => {
    const active = { id: 'w1', d: D, start: 1, routineIds: ['r1'], entries: buildSessionEntries({ ...S, active: { d: D } }, S.routines[0], { day: D }).map(e => ({ ...e, rid: 'r1', sets: e.sets.map(x => ({ ...x, done: true })) })) }
    change(active)
    return buildCompletedWorkout(active, { end: 3600001 })
  }
  const week = S0({ deloadCycle: { every: 4, from: '2026-11-02' } })

  it('a deload week, also once the deload weeks are switched off', () => {
    const w = logged(week)
    expect(w.excludeFromProgression).toBe(true)
    expect(countedWorkouts([w], [plain])).toEqual([w])
    expect(countedWorkouts([w])).toEqual([])   // the MCP's records: none from a deload
  })
  it('a deload routine whose switch went off, or that is gone', () => {
    const w = logged(S0({ routines: [{ ...plain, excludeFromProgression: true }] }))
    expect(countedWorkouts([w], [plain])).toEqual([w])
    expect(countedWorkouts([w], [])).toEqual([w])
  })
  it('not the exercise you kept out by hand', () => {
    const w = logged(week, a => { setEntryNoProg(a, 1, false); setEntryNoProg(a, 1, true) })
    expect(countedWorkouts([w], [plain])[0].entries.map(e => e.id)).toEqual(['0025'])
  })
  it('also after the workout was edited', () => {
    const S = { ...week, workouts: [logged(week)] }
    editCompletedSession(S, 'w1')
    S.active.entries[0].sets[0].r = 9
    const w = saveWorkoutEdit(S)
    expect(countedWorkouts([w], [plain])).toEqual([w])
  })
})
