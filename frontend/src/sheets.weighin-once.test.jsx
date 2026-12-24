// @vitest-environment happy-dom
// The weigh-in before a workout is asked once a day (1.4.9, a first step for #1299), whichever way
// the workout starts: with a reading for today, Start goes straight on and uses it.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createRoot } from 'react-dom/client'
import { DEF, useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { repeatWorkout, startBuiltSession, startFlow } from './sheets.jsx'
import { setNav } from './lib/nav.js'
import { isoOf, todayISO } from './lib/format.ts'

const S = () => useStore.getState().S
const past = { id: 'w', d: '2026-09-10', start: 1, end: 2, name: 'Push', entries: [{ id: '0025', target: { mode: 'reps', reps: 8, weight: 40 }, sets: [{ w: 45, r: 8, done: true }] }] }
const ways = [
  ['a routine', () => startFlow(['r'])],
  ['a workout repeated today', close => repeatWorkout(past, close)],
  ['a built session', close => startBuiltSession([{ id: '0025', sets: 3, reps: 8, weight: 0 }], 'Built', close)],
]
const yesterday = () => { const d = new Date(); d.setDate(d.getDate() - 1); return isoOf(d) }
let root, host
const renderTop = () => {
  const sheet = useUI.getState().sheets.at(-1)
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  setNav(() => {})
  useUI.setState({ sheets: [], toastMsg: '' })
  useStore.setState({ S: { ...structuredClone(DEF), routines: [{ id: 'r', name: 'Push', emoji: 'star', ex: [{ id: '0025', sets: 3, reps: 8 }] }] } })
})
afterEach(() => { if (root) act(() => root.unmount()); root = null; document.body.innerHTML = '' })

describe.each(ways)('starting %s', (_n, start) => {
  it('with today’s weight on record starts at once, with that weight', () => {
    useStore.setState({ S: { ...S(), bodyweight: [{ d: yesterday(), w: 81 }, { d: todayISO(), w: 80.4 }] } })
    let closed = 0
    start(() => { closed++ })
    expect(useUI.getState().sheets).toHaveLength(0)
    expect(S().active.bw).toBe(80.4)
    expect(S().bodyweight).toHaveLength(2)
    expect(closed).toBeLessThanOrEqual(1)
  })

  it('with yesterday’s only, asks, and the answer starts it', () => {
    useStore.setState({ S: { ...S(), bodyweight: [{ d: yesterday(), w: 81 }] } })
    start()
    expect(S().active).toBeNull()
    renderTop()
    expect(host.textContent).toContain('Asked once a day')
    act(() => { [...host.querySelectorAll('button')].find(b => b.textContent === 'Save & start workout').click() })
    expect(S().active.bw).toBe(81)
    // The second workout of the day is not asked about again.
    useStore.setState({ S: { ...S(), active: null } })
    useUI.setState({ sheets: [] })
    start()
    expect(useUI.getState().sheets).toHaveLength(0)
    expect(S().active.bw).toBe(81)
  })

  it('switched off never asks and puts no weight on it', () => {
    useStore.setState({ S: { ...S(), weighIn: false, bodyweight: [{ d: todayISO(), w: 80 }] } })
    start()
    expect(useUI.getState().sheets).toHaveLength(0)
    expect(S().active.bw).toBeNull()
  })
})
