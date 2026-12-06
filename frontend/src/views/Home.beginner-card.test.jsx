// @vitest-environment happy-dom
// FE-5: the compact beginner-path card. Once a routine exists the welcome card is gone, but
// "Find my plan" and "Learn the basics" stay reachable as a dismissible reminder. Dismissal is
// device-local (localStorage), never synced, and survives a remount.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { useStore } from '../store/useStore.js'
import Home from './Home.jsx'

const mocks = vi.hoisted(() => ({ nav: vi.fn() }))
vi.mock('react-router-dom', () => ({ useNavigate: () => mocks.nav }))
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
  mocks.nav.mockClear()
  localStorage.clear()
})
afterEach(() => { act(() => root.unmount()); host.remove() })

const mountWith = (extra = {}) => {
  useStore.setState(s => ({
    S: { ...s.S, routines: [{ id: 'r1', name: 'Push', ex: [] }], workouts: [], bodyweight: [], dayPlan: {}, week: {}, active: null, homeMuscleSets: false, ...extra },
    user: null,
  }))
  act(() => root.render(<Home />))
}
const card = () => host.querySelector('.beginner-card')
const buttonNamed = (scope, text) => [...scope.querySelectorAll('button')].find(b => b.textContent.includes(text))

describe('Home compact beginner-path card', () => {
  it('shows once a routine exists, with both doors reachable', () => {
    mountWith()
    expect(card()).toBeTruthy()
    expect(card().textContent).toContain('New to lifting')
    expect(buttonNamed(card(), 'Find my plan')).toBeTruthy()
    expect(buttonNamed(card(), 'Learn the basics')).toBeTruthy()
  })

  it('does not show with no routines — the welcome card owns that moment', () => {
    mountWith({ routines: [] })
    expect(card()).toBeNull()
    expect(host.querySelector('[data-start="quiz"]')).toBeTruthy()
  })

  it('hides while a session is running', () => {
    mountWith({ active: { id: 'a', name: 'Push', start: Date.now(), cur: 0, entries: [] } })
    expect(card()).toBeNull()
  })

  it('Find my plan and Learn the basics reach their screens', () => {
    mountWith()
    act(() => buttonNamed(card(), 'Find my plan').click())
    expect(mocks.nav).toHaveBeenCalledWith('/start')
    act(() => buttonNamed(card(), 'Learn the basics').click())
    expect(mocks.nav).toHaveBeenCalledWith('/learn')
  })

  it('the × dismisses it and remembers on this device, across a remount', () => {
    mountWith()
    const x = card().querySelector('button[aria-label="Dismiss"]')
    expect(x).toBeTruthy()
    act(() => x.click())
    expect(card()).toBeNull()
    expect(localStorage.getItem('gym_beginner_dismissed')).toBe('1')
    // A fresh mount reads the stored dismissal: still hidden, and nothing was written to S.
    act(() => root.unmount())
    root = createRoot(host)
    mountWith()
    expect(card()).toBeNull()
  })

  it('a stored dismissal keeps it hidden on a fresh visit', () => {
    localStorage.setItem('gym_beginner_dismissed', '1')
    mountWith()
    expect(card()).toBeNull()
  })

  it('dismissal never touches the synced state', () => {
    mountWith()
    const before = JSON.stringify(useStore.getState().S)
    act(() => card().querySelector('button[aria-label="Dismiss"]').click())
    expect(JSON.stringify(useStore.getState().S)).toBe(before)
  })
})