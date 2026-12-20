// @vitest-environment happy-dom
// Stats.weight-window covers placement of these historical readings on Progress.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { useStore } from '../store/useStore.js'
import Home from './Home.jsx'

const mocks = vi.hoisted(() => ({ charts: [] }))
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }))
vi.mock('../sheets.jsx', () => ({
  starterPlanSheet: vi.fn(), bwSheet: vi.fn(), goalSheet: vi.fn(), dayOverrideSheet: vi.fn(),
  calendarSheet: vi.fn(), startFlow: vi.fn(), bwDeltaColor: () => '', weighInsSheet: vi.fn(),
}))
vi.mock('../components/LineChart.jsx', () => ({ default: props => { mocks.charts.push(props); return null } }))

let host, root
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove(); mocks.charts = [] })

const mountWith = bodyweight => {
  useStore.setState(s => ({
    S: { ...s.S, routines: [], workouts: [], bodyweight, dayPlan: {}, week: {}, active: null, showWeightCard: true },
    user: null,
  }))
  act(() => root.render(<Home />))
}

describe('Home body-weight card points', () => {
  it('leaves imported weight history off Home', () => {
    const stamp = Date.now()   // what the store's stampChange leaves on a fresh import
    const imported = [
      { d: '2021-01-05', w: 90, t: stamp },
      { d: '2021-06-05', w: 89, t: stamp },
      { d: '2022-12-01', w: 76.3, t: stamp },
    ]
    mountWith(imported)
    expect(mocks.charts.some(chart => chart.h === 130)).toBe(false)
    expect(host.textContent).not.toContain('All weigh-ins')
    expect(host.textContent).not.toContain('Body weight')
  })
})
