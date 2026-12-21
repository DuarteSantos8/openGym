// @vitest-environment happy-dom
// The locker number on Home's check-in card (#1096): set it, read it back, clear it, and a number
// from an earlier day says which day. The rules themselves are lib/locker.test.js.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { useStore } from '../store/useStore.js'
import { todayISO } from '../lib/format.ts'
import Home from './Home.jsx'

const nav = vi.fn()
vi.mock('react-router-dom', () => ({ useNavigate: () => nav }))
vi.mock('../sheets.jsx', () => ({
  starterPlanSheet: vi.fn(), bwSheet: vi.fn(), goalSheet: vi.fn(), dayOverrideSheet: vi.fn(),
  calendarSheet: vi.fn(), startFlow: vi.fn(), bwDeltaColor: () => '', weighInsSheet: vi.fn(),
}))

let host, root
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  nav.mockClear()
})
afterEach(() => { act(() => root.unmount()); host.remove() })

const mountWith = (extra = {}) => {
  useStore.setState(s => {
    const S = { ...s.S, routines: [{ id: 'r1', name: 'Push', ex: [] }], workouts: [], bodyweight: [], dayPlan: {}, week: {}, active: null, modules: undefined, homeMuscleSets: false, checkIn: true, ...extra }
    if (!('locker' in extra)) delete S.locker
    return { S, user: null }
  })
  act(() => root.render(<Home />))
}
const line = () => host.querySelector('.checkin-card .locker-line')
const typeInto = (input, value) => {
  const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
  set.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

describe('Home: locker number on the check-in card', () => {
  it('empty: one button, and saving a number shows it big', () => {
    mountWith()
    const add = line().querySelector('.locker-add')
    expect(add.textContent).toBe('Locker number')
    act(() => add.click())
    const input = line().querySelector('input')
    act(() => typeInto(input, ' B12 '))
    act(() => line().dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
    expect(useStore.getState().S.locker).toEqual({ n: 'B12', d: todayISO() })
    expect(line().querySelector('.locker-n').textContent).toBe('B12')
    // set today: no date beside it
    expect(line().textContent).not.toMatch(/Since/)
    // typing never opened Check in
    expect(nav).not.toHaveBeenCalled()
  })

  it('a number from an earlier day says since when, and × clears it', () => {
    mountWith({ locker: { n: '214', d: '2020-01-05' } })
    expect(line().querySelector('.locker-n').textContent).toBe('214')
    expect(line().textContent).toMatch(/Since/)
    act(() => line().querySelector('.locker-clear').click())
    expect(useStore.getState().S.locker).toBeUndefined()
    expect(line().querySelector('.locker-add')).toBeTruthy()
  })

  it('tapping the number edits it, prefilled', () => {
    mountWith({ locker: { n: '7', d: todayISO() } })
    act(() => line().querySelector('.locker-num').click())
    expect(line().querySelector('input').value).toBe('7')
  })

  it('goes with the check-in module', () => {
    mountWith({ checkIn: false, locker: { n: '7', d: todayISO() } })
    expect(host.querySelector('.locker-line')).toBeNull()
  })
})
