// @vitest-environment happy-dom
// Home with Settings → Look & Home → Desktop layout (Beta) on, in a window from xl (1200px) wide:
// the same cards in the same order, flowing down two columns (desktop.css), today's card first.
// Narrower, on a phone screen or with the setting off, it is the one column it always was.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { useStore } from '../store/useStore.js'
import { applyLayout, _resetLayout, SPLIT_QUERY, WIDE_QUERY, LAYOUT_EVENT } from '../lib/desktop-layout.ts'
import Home from './Home.jsx'

vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }))
vi.mock('../sheets.jsx', () => ({
  starterPlanSheet: vi.fn(), bwSheet: vi.fn(), goalSheet: vi.fn(), dayOverrideSheet: vi.fn(),
  calendarSheet: vi.fn(), startFlow: vi.fn(), bwDeltaColor: () => '', weighInsSheet: vi.fn(),
}))

let host, root, width
const realMatchMedia = window.matchMedia
const screenSize = (w, h) => {
  Object.defineProperty(window.screen, 'width', { value: w, configurable: true })
  Object.defineProperty(window.screen, 'height', { value: h, configurable: true })
}
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  localStorage.clear()
  _resetLayout()
  screenSize(1920, 1080)
  width = 1920
  window.matchMedia = q => ({
    matches: q === SPLIT_QUERY ? width >= 1200 : q === WIDE_QUERY ? width >= 768 : false,
    addEventListener() {}, removeEventListener() {},
  })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  applyLayout('phone')
  window.matchMedia = realMatchMedia
  localStorage.clear()
})

const today = new Date().toISOString().slice(0, 10)
const mount = (extra = {}) => {
  useStore.setState(s => ({
    S: { ...s.S, routines: [{ id: 'r1', name: 'Push', ex: [] }], workouts: [], bodyweight: [{ d: today, w: 80, t: Date.now() }],
      dayPlan: {}, week: {}, active: null, modules: undefined, homeMuscleSets: false, ...extra },
    user: null,
  }))
  act(() => root.render(<Home />))
}
const heads = el => [...el.querySelectorAll('.card-head-title')].map(x => x.textContent)

describe('Home on a wide screen', () => {
  it('puts every card in the two columns, today first and Customize last', () => {
    applyLayout('desktop')
    mount()
    const cols = host.querySelector('.home-cols')
    expect(host.querySelector('.home').classList.contains('home-split')).toBe(true)
    expect(cols.querySelector('.card').querySelector('[data-tour="today"]')).toBeTruthy()
    expect(cols.querySelector('.week')).toBeTruthy()
    expect(heads(cols)).toContain('Body weight')
    expect(heads(cols)).toContain('Check in')
    expect(cols.lastElementChild.classList.contains('customize-link')).toBe(true)
    // the header stays above both columns
    expect(cols.contains(host.querySelector('.hdr'))).toBe(false)
  })

  it('keeps the welcome card in with the others when there is no plan yet', () => {
    applyLayout('desktop')
    mount({ routines: [] })
    expect(heads(host.querySelector('.home-cols'))).toContain('Welcome!')
  })

  it('is one column with the setting off, below 1200 and on a phone screen, with the same cards in the same order', () => {
    applyLayout('desktop')
    mount()
    const wide = heads(host)
    act(() => root.unmount())
    const again = setup => {
      setup()
      root = createRoot(host)
      mount()
      expect(host.querySelector('.home-cols')).toBe(null)
      expect(host.querySelector('.home').classList.contains('home-split')).toBe(false)
      expect(heads(host)).toEqual(wide)
      act(() => root.unmount())
    }
    again(() => applyLayout('phone'))
    again(() => { width = 1100; applyLayout('desktop') })
    again(() => { width = 1920; screenSize(393, 852); applyLayout('desktop') })
    root = createRoot(host)
  })

  it('goes back to one column when the window narrows', () => {
    applyLayout('desktop')
    mount()
    expect(host.querySelector('.home-cols')).toBeTruthy()
    width = 1100
    act(() => { window.dispatchEvent(new Event(LAYOUT_EVENT)) })
    expect(host.querySelector('.home-cols')).toBeNull()
  })
})
