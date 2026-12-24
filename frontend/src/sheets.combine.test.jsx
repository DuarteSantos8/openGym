// @vitest-environment happy-dom
import { act } from 'react'
import { beforeEach, describe, expect, it } from 'vitest'
import { beginWorkout, finishWorkout } from './sheets.jsx'
import { EXDB } from './lib/exercises.ts'
import { DEF, useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'

const clone = v => JSON.parse(JSON.stringify(v))
const ids = EXDB.filter(e => e.bp !== 'cardio').slice(0, 3).map(e => e.id)

function install(routines, week = {}) {
  const S = clone(DEF)
  S.routines = routines
  S.week = week
  S.active = null
  S.workouts = []
  useStore.setState({ S, user: null })
}

beforeEach(() => {
  localStorage.clear()
  useUI.setState({ sheets: [] })
  install([
    { id: 'strength', name: 'Strength', emoji: '🏋️', prog: 'off', ex: [{ id: ids[0], sets: 3, reps: 5, weight: 60 }] },
    { id: 'core', name: 'Core', emoji: '🧘', prog: 'off', ex: [{ id: ids[1], sets: 3, reps: 12, weight: 0 }, { id: ids[2], sets: 3, reps: 10, weight: 0 }] },
    { id: 'rehab', name: 'Rehab', emoji: '🩹', excludeFromProgression: true, ex: [{ id: ids[1], sets: 2, reps: 15, weight: 5 }] },
  ])
})

describe('beginWorkout with a first exercise (a scanned machine)', () => {
  it('a freestyle session opens on that exercise alone', () => {
    act(() => beginWorkout([], null, { first: ids[0] }))
    const a = useStore.getState().S.active
    expect(a.entries.map(e => e.id)).toEqual([ids[0]])
    expect(a.cur).toBe(0)
    expect(a.name).toBe('Freestyle')
  })
  it('a routine that already builds entries keeps them', () => {
    act(() => beginWorkout(['core'], null, { first: ids[0] }))
    expect(useStore.getState().S.active.entries.map(e => e.id)).toEqual([ids[1], ids[2]])
  })
})

describe('beginWorkout while one is already running', () => {
  it('keeps the running workout; only a start with its own id (the watch) replaces it', () => {
    act(() => beginWorkout(['strength'], null))
    const first = useStore.getState().S.active
    act(() => beginWorkout(['core'], null))
    expect(useStore.getState().S.active).toBe(first)
    act(() => beginWorkout(['core'], null, { id: 'watch-1' }))
    expect(useStore.getState().S.active.id).toBe('watch-1')
  })
})

describe('beginWorkout with a routine-id list', () => {
  it('concatenates the routines’ entries in order, stamps rid, derives the name', () => {
    act(() => beginWorkout(['strength', 'core'], null))
    const a = useStore.getState().S.active
    expect(a.routineIds).toEqual(['strength', 'core'])
    expect(a.name).toBe('Strength + Core')
    expect(a.entries.map(e => e.rid)).toEqual(['strength', 'core', 'core'])
    expect(a).not.toHaveProperty('routineId')
    expect(a).not.toHaveProperty('excludeFromProgression')
  })

  it('a single-element list is an ordinary single-routine session', () => {
    act(() => beginWorkout(['strength'], null))
    const a = useStore.getState().S.active
    expect(a.routineIds).toEqual(['strength'])
    expect(a.name).toBe('Strength')
    expect(a.entries.every(e => e.rid === 'strength')).toBe(true)
  })

  it('an empty list is a freestyle session — no entries, no rid', () => {
    act(() => beginWorkout([], null))
    const a = useStore.getState().S.active
    expect(a.routineIds).toEqual([])
    expect(a.name).toBe('Freestyle')
    expect(a.entries).toEqual([])
  })

  it('carries a merged excluded routine’s per-entry noProg', () => {
    act(() => beginWorkout(['strength', 'rehab'], null))
    const a = useStore.getState().S.active
    expect(a.entries.find(e => e.rid === 'rehab').noProg).toBe(true)
    expect(a.entries.find(e => e.rid === 'strength').noProg).toBeUndefined()
  })

  it('drops an unknown id and de-dupes a repeat (first wins)', () => {
    act(() => beginWorkout(['core', 'gone', 'core'], null))
    expect(useStore.getState().S.active.routineIds).toEqual(['core'])
  })
})

describe('beginWorkout with leftovers first (#985)', () => {
  it('puts the exercises the last session skipped first, with their own rid, and keeps today\'s routines', () => {
    const lead = { key: 'w1', d: '2026-11-05', routines: [{ id: 'core', name: 'Core' }], ex: [{ rid: 'core', id: ids[2] }] }
    act(() => beginWorkout(['strength'], null, { lead }))
    const a = useStore.getState().S.active
    expect(a.entries.map(e => [e.id, e.rid])).toEqual([[ids[2], 'core'], [ids[0], 'strength']])
    expect(a.routineIds).toEqual(['strength'])
    expect(a.name).toBe('Strength')
  })
  it('leftovers alone are named after their routine', () => {
    const lead = { key: 'w1', d: '2026-11-05', routines: [{ id: 'core', name: 'Core' }], ex: [{ rid: 'core', id: ids[1] }] }
    act(() => beginWorkout([], null, { lead }))
    const a = useStore.getState().S.active
    expect(a.name).toBe('Core')
    expect(a.routineIds).toEqual([])
    expect(a.entries.map(e => e.id)).toEqual([ids[1]])
  })
  it('finished with only the leftovers done, the workout is saved under their routine (#1648)', () => {
    const lead = { key: 'w1', d: '2026-11-05', routines: [{ id: 'core', name: 'Core' }], ex: [{ rid: 'core', id: ids[2] }] }
    act(() => beginWorkout(['strength'], null, { lead }))
    useStore.setState(st => {
      const S = clone(st.S)
      S.active.entries.forEach(e => { if (e.rid === 'core') e.sets.forEach(x => { x.done = true }) })
      return { S }
    })
    act(() => finishWorkout())
    // Today's routine is left unticked, so Finish asks first: "Finish early?"
    const confirm = useUI.getState().sheets.at(-1)
    act(() => confirm.render(confirm.close).props.onConfirm())
    const [w] = useStore.getState().S.workouts
    expect(w.routineIds).toEqual(['core'])
    expect(w.routineId).toBe('core')
    expect(w.name).toBe('Core')
    expect(w.entries.map(e => [e.id, e.rid])).toEqual([[ids[2], 'core']])
  })
})
