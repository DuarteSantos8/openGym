// @vitest-environment happy-dom
// A day with nothing planned and a match logged is not a rest day (#1942): Home's Today row names
// the activity, done. A planned routine still wins: it is what is left to do.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { useStore } from '../store/useStore.js'
import { todayISO } from '../lib/format.ts'
import Home from './Home.jsx'

vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }))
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
})
afterEach(() => { act(() => root.unmount()); host.remove() })

const football = () => ({ f: { d: todayISO(), sport: 'football', min: 90, src: 'manual', _ts: 1 } })
const mountWith = extra => {
  useStore.setState(s => ({
    S: { ...s.S, routines: [{ id: 'r1', name: 'Push', ex: [] }], workouts: [], bodyweight: [], dayPlan: {}, week: {}, active: null, queue: null, scheduleMode: undefined, activities: {}, ...extra },
    user: null,
  }))
  act(() => root.render(<Home />))
}
const todayTitle = () => host.querySelector('[data-tour="today"] .ttl').textContent

describe('Home: today’s activity', () => {
  it('nothing planned and nothing logged: a rest day', () => {
    mountWith({})
    expect(todayTitle()).toBe('Rest day')
  })
  it('nothing planned, a match logged: the match, done', () => {
    mountWith({ activities: football() })
    expect(todayTitle()).toBe('Football · 90 min (done)')
  })
  it('a distance in the profile’s unit: miles on an lb profile', () => {
    mountWith({ unit: 'lb', activities: { r: { d: todayISO(), sport: 'run', min: 40, km: 8.05, src: 'manual', _ts: 1 } } })
    expect(todayTitle()).toBe('Run · 40 min · 5 mi (done)')
  })
  it('a routine planned today is still what the row offers', () => {
    const wd = String(new Date().getDay())
    mountWith({ activities: football(), week: { [wd]: ['r1'] } })
    expect(todayTitle()).toBe('Push')
  })
})
