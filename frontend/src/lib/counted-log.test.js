import { describe, it, expect } from 'vitest'
import { countedWorkouts, countedS, countedPrs } from './counted-log.js'
import { buildSessionEntries } from './session-start.js'
import { buildCompletedWorkout } from './finish-workout.ts'
import { editCompletedSession, saveWorkoutEdit } from './session-edit.js'
import { setEntryNoProg } from './session-noprog.js'
import { routineFromSession } from './session-routines.js'
import { cardioWeekTotals } from './cardio-goals.js'
import { workoutVolume } from './history.ts'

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

// A deload is training done, whatever happens to the routine or the settings afterwards (#2326).
describe('a deload, from Start to the statistics (#2326)', () => {
  const DAY = '2026-11-25'
  const routine = { id: 'r1', name: 'Push', ex: [{ id: '0025', sets: 3, reps: 8, weight: 60 }, { id: '0294', sets: 3, reps: 10, weight: 20 }] }
  const state = (extra = {}) => ({ unit: 'kg', weekStart: 1, workouts: [], routines: [routine], customEx: [], activities: [], bodyweight: [], ...extra })
  const start = (S, r = S.routines[0]) => {
    const st = { ...S, active: { d: DAY } }
    const entries = buildSessionEntries(st, r, { day: DAY }).map(e => ({ ...e, rid: r.id }))
    return { id: 'w1', d: DAY, start: 1, routineIds: [r.id], name: r.name, entries }
  }
  const finish = active => {
    for (const e of active.entries) e.sets = e.sets.map(s => ({ ...s, done: true }))
    const w = buildCompletedWorkout(active, { end: 3600001 })
    return { ...w, vol: workoutVolume(w) }
  }

  it('counts a deload week set in Settings', () => {
    const S = state({ deloadCycle: { every: 4, from: '2026-11-02' } })
    const w = finish(start(S))
    expect(w.excludeFromProgression).toBe(true)
    expect(w.entries.map(e => e.sets.length)).toEqual([2, 2])
    const log = { ...S, workouts: [w] }
    expect(countedS(log)).toBe(log)
    // the rhythm changed or was switched off since
    expect(countedWorkouts([w], [routine])).toEqual([w])
  })

  it('counts a programme’s deload week', () => {
    const programme = { id: 'P', name: 'P', days: { 3: ['r1'] }, weeks: [{}, {}, {}, { deload: true }] }
    const S = state({ programmes: { P: programme }, programme: { id: 'P', startedOn: '2026-11-02', cycle: 1, bump: 0 } })
    const w = finish(start(S))
    expect(w.entries.every(e => e.noProg)).toBe(true)
    expect(countedWorkouts([w], [routine])).toEqual([w])
  })

  it('keeps a deload routine’s workouts once its switch is off or the routine is gone, cardio included', () => {
    const deload = { ...routine, excludeFromProgression: true, ex: [...routine.ex, { id: '2138', mode: 'cardio', min: 45 }] }
    const w = finish(start(state({ routines: [deload] })))
    for (const routines of [[deload], [routine], []]) {
      const S = countedS(state({ routines, workouts: [w] }))
      expect(S.workouts).toEqual([w])
      expect(cardioWeekTotals(S, { today: DAY }).at(-1).by.any.min).toBe(45)
    }
  })

  it('still leaves out an exercise kept out by hand in that week', () => {
    const active = start(state({ deloadCycle: { every: 4, from: '2026-11-02' } }))
    setEntryNoProg(active, 1, false)
    expect(active.entries[1]).not.toHaveProperty('noProgBy')
    setEntryNoProg(active, 1, true)
    const w = finish(active)
    expect(countedWorkouts([w], [routine])[0].entries.map(e => e.id)).toEqual(['0025'])
  })

  it('survives an edit of the saved workout, and does not end up in a routine made from it', () => {
    const S = state({ deloadCycle: { every: 4, from: '2026-11-02' } })
    S.workouts = [finish(start(S))]
    editCompletedSession(S, 'w1')
    S.active.entries[0].sets[0].r = 9
    const w = saveWorkoutEdit(S)
    expect(w.entries[0].sets[0].r).toBe(9)
    expect(countedWorkouts([w], [routine])).toEqual([w])
    expect(routineFromSession(w).ex.some(e => 'noProgBy' in e)).toBe(false)
  })

  it('is no record: without the routines, a reader of records gets it left out', () => {
    const w = finish(start(state({ deloadCycle: { every: 4, from: '2026-11-02' } })))
    expect(countedWorkouts([w])).toEqual([])
  })
})
