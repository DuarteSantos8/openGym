// @vitest-environment happy-dom
// A conditioning movement's total (#1855): the set menu marks a row as the session's reps for
// that movement, not one set. It reads as a total and stops offering the set-only actions.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Workout from './Workout.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'

vi.mock('../lib/sound.js', () => ({ prepareAudio: vi.fn(), beep: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn(), restOver: vi.fn(), queueTones: vi.fn(() => () => {}) }))
vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})) }))
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const clone = value => JSON.parse(JSON.stringify(value))
const BENCH = '0025'
const mounted = []
let root, container
beforeEach(() => { useUI.setState({ sheets: [], toastMsg: '', timer: null, work: null }) })
afterEach(() => {
  act(() => { mounted.splice(0).forEach(r => r.unmount()) })
  if (root) act(() => root.unmount()); container?.remove(); root = container = null
})
function mount(sets, target = { mode: 'reps', sets: 1, reps: 8 }) {
  const S = clone(DEF)
  Object.assign(S, { unit: 'kg', workoutView: 'list' })
  S.active = { id: 'a', d: '2026-10-09', start: Date.now(), routineId: null, name: 'Conditioning', bw: null, cur: 0, workoutView: 'list', entries: [{ id: BENCH, target, sets }] }
  useStore.setState({ S, user: null })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => root.render(<MemoryRouter><Workout /></MemoryRouter>))
}
const renderTop = () => {
  const sheet = useUI.getState().sheets.at(-1)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const r = createRoot(host)
  mounted.push(r)
  act(() => r.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  return host
}
const menuItem = (menu, label) => [...menu.querySelectorAll('.menu-item')].find(el => el.querySelector('.tt')?.textContent === label)

describe('a conditioning total in the set menu', () => {
  it('marks the row as a total, reads it as one, and unmarks it', () => {
    mount([{ w: 40, r: 125, done: true }])
    act(() => container.querySelector('.setrow .n').click())
    let menu = renderTop()
    act(() => menu.querySelector('.menu-more').click())
    act(() => menuItem(menu, 'Total, not a set').click())
    expect(useStore.getState().S.active.entries[0].sets[0].type).toBe('total')

    // Reopened, the set menu names the row by what it is: the session's total, split not recorded.
    act(() => container.querySelector('.setrow .n').click())
    menu = renderTop()
    expect(menu.textContent).toContain('40 · 125 reps total · split not recorded')
    act(() => menu.querySelector('.menu-more').click())
    act(() => menuItem(menu, 'Total, not a set').click())
    expect(useStore.getState().S.active.entries[0].sets[0]).not.toHaveProperty('type')

    act(() => container.querySelector('.setrow .n').click())
    menu = renderTop()
    expect(menu.textContent).toContain('40×125')
  })

  it('a total row does not offer the actions that only make sense on a set', () => {
    mount([{ w: 40, r: 125, done: true, type: 'total' }])
    act(() => container.querySelector('.setrow .n').click())
    const menu = renderTop()
    expect(menuItem(menu, 'Taken to failure')).toBeUndefined()
    expect(menuItem(menu, 'Drop set')).toBeUndefined()
    expect(menuItem(menu, 'Rest-pause burst')).toBeUndefined()
    // A copy would be a second total, so the row is not copied like a set.
    expect(menuItem(menu, 'Copy this set')).toBeUndefined()
  })

  // A logged total survives the exercise's mode changing to Time, and so does its unmark action.
  it('unmarks a total after the exercise switches to time', () => {
    mount([{ w: 40, r: 125, done: true, type: 'total' }], { mode: 'time', sets: 1, sec: 30 })
    act(() => container.querySelector('.setrow .n').click())
    const menu = renderTop()
    act(() => menu.querySelector('.menu-more').click())
    act(() => menuItem(menu, 'Total, not a set').click())
    expect(useStore.getState().S.active.entries[0].sets[0]).not.toHaveProperty('type')
  })

  it('takes no set number, so the sets after it keep their own', () => {
    mount([{ w: 40, r: 125, done: true, type: 'total' }, { w: 60, r: 8, done: false }])
    expect([...container.querySelectorAll('.setrow .n')].map(el => el.textContent)).toEqual(['Σ', '1'])
    act(() => container.querySelectorAll('.setrow .n')[0].click())
    const menu = renderTop()
    expect(menu.textContent).toContain('Total, not a set')
    expect(menu.textContent).toContain('40 · 125 reps total · split not recorded')
  })
})
