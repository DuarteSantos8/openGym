import { afterEach, describe, expect, it } from 'vitest'
import { filterHistoryRows, historyFilterOn, loggedExercises, matchLogged, namesAndNotes, type HistoryRow } from './history-filter.ts'
import { registerExerciseAliases } from './exercise-aliases.js'
import type { Workout } from '../types/model.ts'

const w = (id: string, d: string, ids: string[], extra: Record<string, unknown> = {}) => ({ id, d, entries: ids.map(x => ({ id: x, sets: [] })), ...extra }) as unknown as Workout
const row = (x: Workout): HistoryRow => ({ d: x.d, w: x })
const rows: HistoryRow[] = [
  row(w('a', '2026-12-09', ['0025'])), row(w('b', '2026-12-01', ['0043'])), row(w('c', '2026-12-01', ['0025', '0043'])),
  { d: '2026-12-01', rec: {} }, { d: '2026-11-30', note: 'x' }, row(w('e', '2026-11-29', ['0025'])),
]
const ids = (f: object) => filterHistoryRows(rows, f).map(r => r.w?.id || r.d)

describe('filterHistoryRows (#2024)', () => {
  it('nothing set is the list itself', () => {
    expect(historyFilterOn({})).toBe(false)
    expect(filterHistoryRows(rows, {})).toBe(rows)
  })
  it('dates include both ends and keep notes and recovery', () => {
    expect(ids({ from: '2026-11-30', to: '2026-12-01' })).toEqual(['b', 'c', '2026-12-01', '2026-11-30'])
    expect(ids({ from: '2026-12-02' })).toEqual(['a'])
    expect(ids({ to: '2026-11-29' })).toEqual(['e'])
    expect(ids({ from: '2026-12-01', to: '2026-11-30' })).toEqual(['b', 'c', '2026-12-01', '2026-11-30'])
  })
  it('an exercise keeps only the workouts with it, in their order, together with dates', () => {
    expect(ids({ exId: '0025' })).toEqual(['a', 'c', 'e'])
    expect(ids({ exId: '0025', from: '2026-12-01', to: '2026-12-01' })).toEqual(['c'])
    expect(ids({ exId: '25' })).toEqual([])
  })
  it('an old record without a day goes by its start, and one without entries is no error', () => {
    const old = [row(w('o', '', [], { start: new Date('2026-12-01T09:00:00').getTime(), entries: undefined }))]
    expect(filterHistoryRows(old, { from: '2026-12-01', to: '2026-12-01' })).toHaveLength(1)
    expect(filterHistoryRows(old, { exId: '0025' })).toHaveLength(0)
  })
})

describe('workout names and notes', () => {
  const list: HistoryRow[] = [
    row(w('p1', '2026-12-09', ['0025'], { name: 'Push Day' })), row(w('p2', '2026-12-05', [], { name: 'push day ' })),
    row(w('l', '2026-12-04', ['0043'], { name: 'Legs', note: 'Left KNEE sore' })),
    row({ ...w('e', '2026-12-03', [], { name: 'Push light' }), entries: [{ id: '0025', sets: [], note: 'élbow and knee fine' }] } as unknown as Workout),
    { d: '2026-12-02', note: { tag: 'rest', text: 'Knee again' } }, { d: '2026-12-01', rec: { note: 'sauna, knee' } }, { d: '2026-11-30', act: { note: 'run' } },
    row({ id: 'old', d: '2026-11-01' } as unknown as Workout),
  ]
  const ids = (f: object) => filterHistoryRows(list, f).map(r => r.w?.id || r.d)
  it('finds names once each, most used first, and counts the rows with a note', () => {
    expect(namesAndNotes(list, 'push')).toEqual({ names: [{ name: 'Push Day', count: 2 }, { name: 'Push light', count: 1 }], notes: 0 })
    expect(namesAndNotes(list, 'knee')).toEqual({ names: [], notes: 4 })
    expect(namesAndNotes(list, 'push', 1).names).toHaveLength(1)
    expect(namesAndNotes(list, '  ')).toEqual({ names: [], notes: 0 })
  })
  it('finds the note of a single set too', () => {
    const one = [row({ id: 's', d: '2026-12-05', entries: [{ id: '0025', sets: [null, { w: 60, r: 8, note: 'Grip slipped' }] }] } as unknown as Workout)]
    expect(namesAndNotes(one, 'grip').notes).toBe(1)
    expect(filterHistoryRows(one, { note: 'grip' })).toHaveLength(1)
    expect(filterHistoryRows(one, { note: 'knee' })).toHaveLength(0)
  })
  it('narrows to a name or to a note, together with dates', () => {
    expect(ids({ name: 'Push Day' })).toEqual(['p1', 'p2'])
    expect(ids({ note: 'knee' })).toEqual(['l', 'e', '2026-12-02', '2026-12-01'])
    expect(ids({ note: 'elbow KNEE' })).toEqual(['e'])
    expect(ids({ note: 'knee', from: '2026-12-03' })).toEqual(['l', 'e'])
    expect(historyFilterOn({ name: 'x' }) && historyFilterOn({ note: 'x' })).toBe(true)
  })
})

describe('loggedExercises', () => {
  afterEach(() => registerExerciseAliases({}))
  it('one row per exercise with its workouts counted once, and a deleted own exercise by its saved name', () => {
    const list = loggedExercises([
      w('1', '2026-12-01', ['0025', '0025']), w('2', '2026-12-02', ['0025']),
      { id: '3', d: '2026-12-03', entries: [{ id: 'gone', n: 'Élévation B', sets: [] }, null, {}] } as unknown as Workout,
    ])
    expect(list.map(e => [e.id, e.count]).sort()).toEqual([['0025', 2], ['gone', 1]])
    const gone = list.find(e => e.id === 'gone')!
    expect(gone.name).toBe('Élévation B')
    expect(matchLogged(gone, 'elevation')).toBe(true)
    expect(matchLogged(gone, 'bench')).toBe(false)
    expect(loggedExercises(null)).toEqual([])
  })
  it('is found by its catalogue name and by the other names you gave it', () => {
    registerExerciseAliases({ '0025': ['Viking'] }, { '0025': 'Viking' })
    const [e] = loggedExercises([w('1', '2026-12-01', ['0025'])])
    expect(e!.name).toBe('Viking')
    for (const q of ['viking', 'bench press', '']) expect(matchLogged(e!, q), q).toBe(true)
    expect(matchLogged(e!, 'squat')).toBe(false)
  })
})
