// @vitest-environment happy-dom
// "Edit for today" (1.4.8, lib/day-edit.ts): every planned start goes through beginWorkout, which
// builds the routine as edited for the day the session is on. Home, Plan, the widget, Siri, NFC
// and the preview all land here; a watch start carries its own start time and so its own day.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, describe, expect, it } from 'vitest'
import { DEF, useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { beginWorkout, dayOverrideSheet } from './sheets.jsx'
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

describe('the day sheet', () => {
  const render = () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    const sheet = useUI.getState().sheets.at(-1)
    const host = document.createElement('div')
    document.body.appendChild(host)
    act(() => createRoot(host).render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
    return host
  }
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
