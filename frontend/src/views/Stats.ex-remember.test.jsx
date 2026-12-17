// The Exercise progress card keeps its exercise, chart and period while the app runs: leaving
// Stats (tab bar, or a page opened from it) and coming back mounts the screen again.
// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Stats from './Stats.jsx'
import { useStatsPick } from '../lib/stats-pick.ts'
import { pickFrom, pickerOptions } from './stats-pick.test-util.js'

const mocks = vi.hoisted(() => ({ charts: [], S: null }))
vi.mock('../store/useStore.js', () => ({ useStore: selector => selector({ S: mocks.S, isGuest: () => false }) }))
vi.mock('react-router-dom', () => ({ useNavigate: () => () => {} }))
vi.mock('../sheets.jsx', () => ({
  bwSheet: () => {}, goalSheet: () => {}, calendarSheet: () => {}, workoutDetailSheet: () => {}, exerciseHistorySheet: () => {},
  WorkoutRow: () => null, bwDeltaColor: () => 'inherit',
}))
vi.mock('../components/LineChart.jsx', () => ({ default: props => { mocks.charts.push(props); return null } }))
vi.mock('../components/Heatmap.jsx', () => ({ default: () => null }))
vi.mock('../components/BodyMap.jsx', () => ({ default: () => null, BodyMapLegend: () => null }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const BENCH = '0025'
const DAY = 86400000
const session = (id, ago, w, name) => {
  const start = Date.now() - ago * DAY
  return {
    id: name + ago, d: new Date(start).toISOString().slice(0, 10), start, end: start + 3600000, name,
    entries: [{ id, target: { id, sets: 2, reps: 5 }, sets: [{ w, r: 5, done: true }, { w, r: 4, done: true }] }],
  }
}
let root, host, other
const workouts = () => {
  const ws = [session(BENCH, 10, 80, 'A'), session(BENCH, 3, 85, 'A'), session(other, 12, 40, 'B'), session(other, 5, 45, 'B')]
  return ws
}

function mount(ws) {
  mocks.S = { body: 'male', effort: 'none', unit: 'kg', targetW: null, bodyweight: [], routines: [], exWeights: {}, workouts: ws }
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => root.render(<Stats />))
}
const unmount = () => { act(() => root.unmount()); host.remove() }
const exChart = () => mocks.charts.filter(c => c.h === 150).at(-1)
const exCard = () => [...host.querySelectorAll('.card')].find(c => c.querySelector('h2')?.textContent === 'Exercise progress')
const rowValue = (card, title) => [...card.querySelectorAll('button')].find(b => b.querySelector('.lrow-t')?.textContent === title)?.querySelector('.lrow-v')?.textContent
const on = card => [...card.querySelectorAll('.seg button.on')].map(b => b.textContent)

beforeEach(() => {
  useStatsPick.getState().reset()
  // The second exercise: any catalogue id other than bench that the picker lists once it has workouts.
  other = '0001'
})
afterEach(() => { unmount(); mocks.charts = []; useStatsPick.getState().reset() })

describe('Stats: exercise progress is remembered', () => {
  it('opens on the first exercise, Top set, All with nothing remembered', () => {
    mount(workouts())
    const card = exCard()
    expect(rowValue(card, 'Chart')).toBe('Top set')
    expect(on(card)).toEqual(['All'])
    expect(useStatsPick.getState().id).toBe(null)
  })

  it('shows the same exercise, chart and period after the screen is mounted again', () => {
    mount(workouts())
    let card = exCard()
    const first = rowValue(card, 'Exercise')
    // The picker's second entry: whatever the default is not.
    const options = pickerOptions(card, 'Exercise')
    expect(options.length).toBe(2)
    pickFrom(card, 'Exercise', options.find(o => !o.startsWith(first)))
    const picked = useStatsPick.getState().id
    expect(picked).not.toBe(null)
    expect(rowValue(card, 'Exercise')).not.toBe(first)
    pickFrom(card, 'Chart', 'Est. 1RM')
    act(() => [...card.querySelectorAll('.seg button')].find(b => b.textContent === '3M').click())
    const shown = rowValue(card, 'Exercise')
    unmount(); mocks.charts = []

    mount(workouts())
    card = exCard()
    expect(useStatsPick.getState().id).toBe(picked)
    expect(rowValue(card, 'Exercise')).toBe(shown)
    expect(rowValue(card, 'Chart')).toBe('Est. 1RM')
    expect(on(card)).toEqual(['3M'])
    expect(exChart()).toBeTruthy()
  })

  it('falls back to the first exercise when the remembered one has no workouts left', () => {
    useStatsPick.getState().pick({ id: 'gone-0000', metric: 'e1rm', range: 90 })
    mount(workouts())
    const card = exCard()
    expect(rowValue(card, 'Exercise')).toBeTruthy()
    expect(rowValue(card, 'Exercise')).not.toBe('gone-0000')
    expect(exChart()).toBeTruthy()
  })
})
