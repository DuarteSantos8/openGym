// @vitest-environment happy-dom
// Plan with Settings → Look & Home → Desktop layout (Beta) on, in a window from xl (1200px) wide:
// Schedule and Routines side by side, with no switch between them. Narrower, on a phone screen,
// with the setting off, or with no routines yet, it is the one column it always was.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Plan from './Plan.jsx'
import { applyLayout, _resetLayout, SPLIT_QUERY, WIDE_QUERY, LAYOUT_EVENT } from '../lib/desktop-layout.ts'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => {
  const state = { S: null, nav: null }
  state.snapshot = () => ({
    S: state.S,
    user: null,
    update: mut => { const next = structuredClone(state.S); mut(next); state.S = next },
  })
  return state
})
vi.mock('../store/useStore.js', () => {
  const useStore = selector => (selector ? selector(mocks.snapshot()) : mocks.snapshot())
  useStore.getState = mocks.snapshot
  return { useStore, DEF: { reminder: { time: '17:30' } }, hasData: () => false }
})
vi.mock('react-router-dom', () => ({ useNavigate: () => (...a) => mocks.nav(...a) }))
vi.mock('../lib/mobile.js', () => ({ MOBILE: false, isAndroid: () => Promise.resolve(false), shareExport: vi.fn(), syncReminder: vi.fn() }))
vi.mock('../sheets.jsx', () => ({
  starterPlanSheet: vi.fn(), dayAssignSheet: vi.fn(), menuSheet: vi.fn(), confirmSheet: vi.fn(),
  planHasRoutines: s => (s.routines || []).some(r => r.ex.length), exportPlanFile: vi.fn(), printWholePlan: vi.fn(), importPlanFile: vi.fn(),
}))

let host, root, width
const realMatchMedia = window.matchMedia
const screenSize = (w, h) => {
  Object.defineProperty(window.screen, 'width', { value: w, configurable: true })
  Object.defineProperty(window.screen, 'height', { value: h, configurable: true })
}
beforeEach(() => {
  localStorage.clear()
  _resetLayout()
  screenSize(1920, 1080)
  width = 1920
  window.matchMedia = q => ({
    matches: q === SPLIT_QUERY ? width >= 1200 : q === WIDE_QUERY ? width >= 768 : false,
    addEventListener() {}, removeEventListener() {},
  })
  mocks.nav = vi.fn()
  mocks.S = {
    unit: 'kg', workouts: [], exWeights: {}, week: { 1: ['r1'] }, dayPlan: {},
    routines: [{ id: 'r1', name: 'Push', emoji: null, ex: [] }, { id: 'r2', name: 'Pull', emoji: null, ex: [] }],
  }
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

const seg = () => host.querySelector('.plan-views')
const cols = () => host.querySelector('.plan-cols')
const routineNames = () => [...host.querySelectorAll('.plan-routine .tt')].map(e => e.textContent)

describe('Plan with the desktop layout on a wide screen', () => {
  it('shows Schedule and Routines side by side, with no switch between them', () => {
    applyLayout('desktop')
    act(() => root.render(<Plan />))
    expect(seg()).toBe(null)
    expect(host.querySelector('.plan').classList.contains('plan-split')).toBe(true)
    expect([...cols().querySelectorAll('.plan-col-h')].map(h => h.textContent)).toEqual(['Schedule', 'Routines'])
    // The week on the left, the routine list on the right.
    expect(host.querySelector('.plan-col-schedule').textContent).toContain('This week')
    expect(routineNames()).toEqual(['Push', 'Pull'])
    // The app tour still has its anchor.
    expect(cols().getAttribute('data-tour')).toBe('plan-views')
  })

  it('goes back to one column with the switch when the window gets narrower', () => {
    applyLayout('desktop')
    act(() => root.render(<Plan />))
    expect(cols()).not.toBe(null)
    width = 1100
    act(() => { window.dispatchEvent(new Event(LAYOUT_EVENT)) })
    expect(cols()).toBe(null)
    expect(seg()).not.toBe(null)
  })

  it('stays one column with the setting off, on a phone screen, or with no routines yet', () => {
    act(() => root.render(<Plan />))
    expect(cols()).toBe(null)
    expect(seg()).not.toBe(null)
    act(() => root.unmount())

    screenSize(393, 852)
    applyLayout('desktop')
    root = createRoot(host)
    act(() => root.render(<Plan />))
    expect(cols()).toBe(null)
    act(() => root.unmount())

    screenSize(1920, 1080)
    applyLayout('desktop')
    mocks.S.routines = []
    mocks.S.week = {}
    root = createRoot(host)
    act(() => root.render(<Plan />))
    expect(cols()).toBe(null)
    expect(seg()).not.toBe(null)
  })
})
