// @vitest-environment happy-dom
// "Edit for today" (1.4.8, lib/day-edit.ts): every planned start goes through beginWorkout, which
// builds the routine as edited for the day the session is on. Home, Plan, the widget, Siri, NFC
// and the preview all land here; a watch start carries its own start time and so its own day.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, describe, expect, it } from 'vitest'
import { DEF, useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { addRoutineToSessionSheet, beginWorkout, dayOverrideSheet, deleteCustomEx } from './sheets.jsx'
import { editDay } from './components/DayEdit.jsx'
import { setNav } from './lib/nav.js'
import { isoOf, todayISO } from './lib/format.ts'

const BENCH = '0025', ROW = '0027'
const yesterday = () => { const d = new Date(todayISO() + 'T12:00:00'); d.setDate(d.getDate() - 1); return isoOf(d) }
let navs

beforeEach(() => {
  navs = []
  setNav(to => navs.push(to))
  const S = structuredClone(DEF)
  S.routines = [{ id: 'a', name: 'Push', ex: [{ id: BENCH, sets: 3, reps: 8, weight: 60 }] }]
  S.dayEdits = { [todayISO()]: { a: { ex: [{ id: ROW, sets: 4, reps: 6, weight: 50 }], at: 1 } } }
  S.weighIn = false
  useStore.setState({ S, user: null })
  useUI.setState({ sheets: [], toastMsg: '' })
})
const active = () => useStore.getState().S.active

describe('beginWorkout and the day edit', () => {
  it('a start today runs today\'s edited exercises under the routine', () => {
    beginWorkout(['a'], null)
    expect(active().entries.map(e => e.id)).toEqual([ROW])
    expect(active().routineIds).toEqual(['a'])
    expect(active().name).toBe('Push')
    expect(useStore.getState().S.routines[0].ex.map(e => e.id)).toEqual([BENCH])
  })
  it('a watch start dated another day builds that day\'s plan, here the plain routine', () => {
    const start = new Date(yesterday() + 'T18:00:00').getTime()
    beginWorkout(['a'], null, { id: 'watch-1', start })
    expect(active().d).toBe(yesterday())
    expect(active().entries.map(e => e.id)).toEqual([BENCH])
  })
  it('after Reset to routine the routine starts again', () => {
    useStore.setState(st => ({ S: { ...st.S, dayEdits: undefined } }))
    beginWorkout(['a'], null)
    expect(active().entries.map(e => e.id)).toEqual([BENCH])
  })
})

const render = () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const sheet = useUI.getState().sheets.at(-1)
  const host = document.createElement('div')
  document.body.appendChild(host)
  act(() => createRoot(host).render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  return host
}

describe('the day sheet', () => {
  it('offers Edit for today on a planned date, marked when edited, and opens the day editor', () => {
    useStore.setState(st => ({ S: { ...st.S, dayPlan: { [todayISO()]: 'a' } } }))
    dayOverrideSheet(todayISO())
    const host = render()
    const row = host.querySelector('.day-edit-row')
    expect(row.textContent).toContain('Edit for today')
    expect(row.textContent).toContain('edited for today')
    act(() => row.click())
    expect(navs.at(-1)).toBe(`/plan/r/a/day/${todayISO()}`)
  })
  it('no such row on a past date or a rest day', () => {
    useStore.setState(st => ({ S: { ...st.S, dayPlan: { [todayISO()]: 'rest', [yesterday()]: 'a' } } }))
    dayOverrideSheet(todayISO())
    expect(render().querySelector('.day-edit-row')).toBeNull()
    dayOverrideSheet(yesterday())
    expect(render().querySelector('.day-edit-row')).toBeNull()
  })
})

describe('everything else that starts or changes a routine', () => {
  const setS = over => useStore.setState(st => ({ S: { ...st.S, ...over } }))
  it('Add routine in a running workout builds it as edited for the day (numbers-7)', () => {
    setS({ routines: [...useStore.getState().S.routines, { id: 'b', name: 'Pull', ex: [{ id: ROW, sets: 3, reps: 10, weight: 40 }, { id: BENCH, sets: 3, reps: 8, weight: 60 }] }],
      dayEdits: { [todayISO()]: { b: { ex: [{ id: ROW, sets: 2, reps: 10, weight: 30 }], at: 1 } } } })
    beginWorkout(['a'], null)
    addRoutineToSessionSheet()
    const host = render()
    const row = [...host.querySelectorAll('.item')].find(x => x.textContent.includes('Pull'))
    expect(row.textContent).toContain('1 exercise')
    act(() => row.click())
    const added = active().entries.filter(e => e.rid === 'b')
    expect(added.map(e => [e.id, e.sets.length, e.sets[0].w])).toEqual([[ROW, 2, 30]])
  })
  it('deleting a custom exercise takes it out of the edited days (data-dayedit-dead-exercise)', () => {
    const mine = { id: 'c1', n: 'Mine', bp: 'chest', eq: 'barbell' }
    setS({ customEx: [mine], dayEdits: { [todayISO()]: { a: { ex: [{ id: 'c1', sets: 3, sg: 'x' }, { id: ROW, sets: 3, sg: 'x' }], at: 1 } } } })
    deleteCustomEx(mine)
    const host = render()
    act(() => [...host.querySelectorAll('button')].find(b => b.textContent === 'Delete').click())
    expect(useStore.getState().S.dayEdits[todayISO()].a).toEqual({ ex: [{ id: ROW, sets: 3 }], at: 1 })
  })
  it('the menu of a day with several routines hands its history entry to the editor (ui-3)', () => {
    const to = []
    setNav((path, opts) => to.push([path, opts]))
    setS({ routines: [...useStore.getState().S.routines, { id: 'b', name: 'Pull', ex: [] }] })
    history.replaceState({ openGymSheet: true }, '')
    try {
      editDay(todayISO(), ['a', 'b'])
      const host = render()
      act(() => [...host.querySelectorAll('.item')].find(x => x.textContent.includes('Pull')).click())
      expect(to).toEqual([[`/plan/r/b/day/${todayISO()}`, { replace: true }]])
      expect(useUI.getState().sheets.filter(x => !x.closing)).toHaveLength(0)
    } finally { history.replaceState(null, '') }
  })
})
