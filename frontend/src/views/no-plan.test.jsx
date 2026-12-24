// @vitest-environment happy-dom
// Without a routine there is no day to rest from: Home and Start say so and lead to the plans.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import Home from './Home.jsx'
import Workout from './Workout.jsx'
import { startPickerSheet } from '../components/StartSheets.jsx'

let host, root
const mount = View => act(() => root.render(<MemoryRouter><View /></MemoryRouter>))
const buttons = () => [...host.querySelectorAll('button')].map(b => b.textContent)
const press = label => act(() => { [...host.querySelectorAll('button')].find(b => b.textContent === label).click() })
const topIsChooser = () => {
  const sheet = useUI.getState().sheets.at(-1), el = document.createElement('div'), r = createRoot(el)
  act(() => r.render(sheet.render(() => {})))
  const ok = !!el.querySelector('[data-plan]')
  act(() => r.unmount())
  return ok
}
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  vi.stubGlobal('scrollTo', () => {})
  useUI.setState({ sheets: [], toastMsg: '' })
  useStore.setState({ S: { ...structuredClone(DEF), weighIn: false }, user: null })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals() })

describe('Home without a plan', () => {
  it('says "No plan yet", and the row opens the plans', () => {
    mount(Home)
    expect(host.querySelector('.today-row .ttl').textContent).toBe('No plan yet')
    act(() => { host.querySelector('.today-row').click() })
    expect(topIsChooser()).toBe(true)
  })
  it('a free day in a plan is still a rest day', () => {
    useStore.setState(s => ({ S: { ...s.S, routines: [{ id: 'r', name: 'A', emoji: 'star', ex: [] }] } }))
    mount(Home)
    expect(host.querySelector('.today-row .ttl').textContent).toBe('Rest day')
  })
})

describe('Start without a plan', () => {
  it('offers a starter plan first, then just starting, then building one', () => {
    mount(Workout)
    expect(host.querySelector('.hdr .sub').textContent).toContain('No plan yet')
    expect(buttons()).toEqual(['Pick a starter plan', 'Just start, pick as you go', 'Build my own plan'])
    press('Pick a starter plan')
    expect(topIsChooser()).toBe(true)
  })
  it('Just start starts an empty workout', () => {
    mount(Workout)
    press('Just start, pick as you go')
    expect(useStore.getState().S.active).toMatchObject({ routineIds: [], entries: [] })
  })
  it('with a routine it is the screen it was', () => {
    useStore.setState(s => ({ S: { ...s.S, routines: [{ id: 'r', name: 'A', emoji: 'star', ex: [] }] } }))
    mount(Workout)
    expect(buttons()).toContain('Freestyle workout (pick as you go)')
    expect(buttons()).not.toContain('Pick a starter plan')
    expect(host.querySelector('.hdr .sub').textContent).toContain('rest day')
  })
})

describe('the start picker without a plan', () => {
  it('says "No plan yet" and its first row opens the plans', () => {
    startPickerSheet({ gymAsked: true })
    const sheet = useUI.getState().sheets.at(-1)
    act(() => root.render(<MemoryRouter>{sheet.render(() => useUI.getState().closeSheet(sheet.id))}</MemoryRouter>))
    expect(host.textContent).toContain('No plan yet. Pick one, or just start.')
    const row = [...host.querySelectorAll('.lrow')].find(r => r.textContent === 'Pick a starter plan')
    act(() => { row.click() })
    expect(useUI.getState().sheets).toHaveLength(1)
    expect(topIsChooser()).toBe(true)
  })
})
