// @vitest-environment happy-dom
// "Repeat today" in a saved workout's sheet (#58): a new freestyle session dated today, seeded
// from this workout; the record itself is left as it is.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createRoot } from 'react-dom/client'
import { useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { workoutDetailSheet } from './sheets.jsx'
import { setNav } from './lib/nav.js'
import { EXDB } from './lib/exercises.ts'
import { todayISO } from './lib/format.ts'

const mounted = []
const [A, B] = EXDB.filter(e => e.bp !== 'cardio').slice(0, 2).map(e => e.id)
const workout = () => ({
  id: 'w-old', d: '2026-09-10', start: 1, end: 2, name: 'Push', prs: [], routineIds: ['r1'],
  entries: [
    { id: A, rid: 'r1', target: { mode: 'reps', reps: 8, weight: 40 }, sets: [{ w: 45, r: 8, done: true }, { w: 45, r: 7, done: true }] },
    { id: 'deleted-custom', target: { mode: 'reps', reps: 8 }, sets: [{ w: 10, r: 8, done: true }] },
    { id: B, rid: 'r1', target: { mode: 'reps', reps: 10, weight: 30 }, sets: [{ w: 35, r: 10, done: true }] },
  ],
})

function renderTop() {
  const sheet = useUI.getState().sheets.at(-1)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push(root)
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  return host
}
const button = (host, label) => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === label)

describe('WorkoutDetail — repeat today', () => {
  let navigated

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    navigated = null
    setNav(to => { navigated = to })
    useUI.setState({ sheets: [], toastMsg: '' })
    useStore.setState(s => ({ S: { ...s.S, workouts: [], routines: [], active: null, weighIn: false } }))
    document.body.innerHTML = ''
  })
  afterEach(() => { act(() => { mounted.splice(0).forEach(root => root.unmount()) }) })

  it('asks which gym first when that is on, then starts there (#2014)', () => {
    const saved = workout()
    useStore.setState(s => ({ S: { ...s.S, workouts: [saved], askGym: true, activeEquipId: 'g1', invGym: 'g1', equipProfiles: [{ id: 'g1', name: 'Home', equipment: [] }, { id: 'g2', name: 'Big gym', equipment: [] }] } }))
    const host = (workoutDetailSheet(saved), renderTop())
    act(() => { button(host, 'Repeat today').click() })
    expect(useStore.getState().S.active).toBeNull()
    // In the sheet's place, not on top of it: two closing at once left a history entry behind.
    expect(useUI.getState().sheets).toHaveLength(1)
    const ask = renderTop()
    act(() => { button(ask, 'Big gym').click() })
    expect(useStore.getState().S.activeEquipId).toBe('g2')
    expect(useStore.getState().S.active.entries.map(e => e.id)).toEqual([A, B])
    expect(useUI.getState().sheets).toHaveLength(0)
    useStore.setState(s => ({ S: { ...s.S, askGym: undefined, equipProfiles: [], activeEquipId: null, invGym: undefined } }))
  })

  it('starts a freestyle session today from this workout and leaves the record alone', () => {
    const saved = workout()
    useStore.setState(s => ({ S: { ...s.S, workouts: [saved] } }))
    const host = (workoutDetailSheet(saved), renderTop())
    act(() => { button(host, 'Repeat today').click() })
    const active = useStore.getState().S.active
    expect(active).toMatchObject({ d: todayISO(), routineIds: [], name: 'Push', cur: 0, bw: null })
    expect(active.entries.map(e => e.id)).toEqual([A, B])
    expect(active.entries[0].sets.map(s => [s.w, s.r, s.done])).toEqual([[45, 8, false], [45, 7, false]])
    expect(active.entries.some(e => 'rid' in e)).toBe(false)
    expect(navigated).toBe('/workout')
    expect(useStore.getState().S.workouts[0]).toEqual(saved)
    expect(useUI.getState().toastMsg).toMatch(/1 exercise no longer exists/)
  })

  it('asks for the weigh-in first when that is on', () => {
    const saved = workout()
    useStore.setState(s => ({ S: { ...s.S, workouts: [saved], weighIn: true } }))
    const host = (workoutDetailSheet(saved), renderTop())
    act(() => { button(host, 'Repeat today').click() })
    expect(useStore.getState().S.active).toBeNull()
    expect(useUI.getState().sheets.length).toBe(1)
    expect(navigated).toBeNull()
  })

  it('skips the weigh-in when the Body module is off', () => {
    const saved = workout()
    useStore.setState(s => ({ S: { ...s.S, workouts: [saved], weighIn: true, modules: { body: false } } }))
    const host = (workoutDetailSheet(saved), renderTop())
    act(() => { button(host, 'Repeat today').click() })
    expect(useStore.getState().S.active).toMatchObject({ d: todayISO(), name: 'Push', bw: null })
    expect(useUI.getState().sheets.length).toBe(0)
    expect(navigated).toBe('/workout')
  })

  it('is disabled while a workout is running', () => {
    const saved = workout()
    useStore.setState(s => ({ S: { ...s.S, workouts: [saved], active: { id: 'x', d: todayISO(), start: 1, entries: [] } } }))
    const host = (workoutDetailSheet(saved), renderTop())
    expect(button(host, 'Repeat today').disabled).toBe(true)
  })
})

// Opened from Home's today row once today is done (Discord): a second session from the sheet.
describe('WorkoutDetail: Start another session', () => {
  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    useUI.setState({ sheets: [], toastMsg: '' })
    useStore.setState(s => ({ S: { ...s.S, workouts: [], routines: [], active: null, weighIn: false } }))
    document.body.innerHTML = ''
  })
  afterEach(() => { act(() => { mounted.splice(0).forEach(root => root.unmount()) }) })

  it('closes the sheet, then runs what Home handed it', () => {
    const saved = workout()
    const calls = []
    workoutDetailSheet(saved, { again: () => calls.push(useUI.getState().sheets.length) })
    const host = renderTop()
    act(() => { button(host, 'Start another session').click() })
    expect(calls).toEqual([0])
  })

  it('is not there when the sheet opens from History', () => {
    const host = (workoutDetailSheet(workout()), renderTop())
    expect(button(host, 'Start another session')).toBeUndefined()
  })
})
