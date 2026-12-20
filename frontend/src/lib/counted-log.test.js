import { describe, it, expect } from 'vitest'
import { countedWorkouts, countedS, trainingS } from './counted-log.js'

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
  it('works the volume out again when it was saved as text', () => {
    const ws = [{ d: '2026-10-01', entries: [bench, curl], vol: '700' }]
    const out = countedWorkouts(ws)
    expect(out[0].entries.map(e => e.id)).toEqual(['0025'])
    expect(out[0].vol).toBe(500)
  })
  it('leaves a volume it cannot read as a number alone', () => {
    for (const vol of ['1,500', '', null]) {
      const ws = [{ d: '2026-10-01', entries: [bench, curl], vol }]
      const out = countedWorkouts(ws)
      // The unreadable volume is left alone, and the exercise kept out is still left out: the
      // guard is about the volume alone, not a way to keep a counted entry.
      expect(out[0].vol).toBe(vol)
      expect(out[0].entries.map(e => e.id)).toEqual(['0025'])
    }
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

  it('leaves an exercise left out of statistics out too, and keeps its workout (R10)', () => {
    const S = { unit: 'kg', exStatsOff: { '0294': { off: true, _ts: 1 } }, routines: [],
      workouts: [
        { d: '2026-10-01', entries: [bench, { ...curl, noProg: false }], vol: 700 },
        { d: '2026-10-02', entries: [{ id: '0294', sets: [set(20, 10)] }], vol: 200 },
        { d: '2026-10-03', entries: [bench, curl] },
      ] }
    const out = countedS(S)
    expect(out.workouts.map(w => w.d)).toEqual(['2026-10-01', '2026-10-02', '2026-10-03'])
    expect(out.workouts.map(w => w.entries.map(e => e.id))).toEqual([['0025'], [], ['0025']])
    expect(out.workouts[0].vol).toBe(500)
    expect(countedS(S)).toBe(out)
  })
  it('a workout of an exercise left out and one kept out of progression still counts as a workout', () => {
    const S = { exStatsOff: { '0025': { off: true, _ts: 1 } }, routines: [], workouts: [{ d: '2026-10-01', entries: [bench, curl] }] }
    expect(countedS(S).workouts.map(w => w.entries.length)).toEqual([0])
  })
  it('trainingS keeps the exercises left out of statistics, for recovery and fatigue', () => {
    const S = { exStatsOff: { '0025': { off: true, _ts: 1 } }, routines: [], workouts: [{ d: '2026-10-01', entries: [bench, curl] }] }
    expect(trainingS(S).workouts[0].entries.map(e => e.id)).toEqual(['0025'])
    expect(trainingS(S)).toBe(trainingS(S))
  })
})
