// @vitest-environment happy-dom
// Issue #511: the Exercise progress card gets the Body weight card's 1M / 3M / 1Y / All range.
// It cuts every chart mode to the range, starts on All, keeps "Best:" all-time, and says so when
// the range holds fewer than two workouts instead of drawing a lone dot.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import Stats from './Stats.jsx'
import { useStatsPick } from '../lib/stats-pick.ts'
import { pickFrom } from './stats-pick.test-util.js'

const mocks = vi.hoisted(() => ({ charts: [], S: null }))
vi.mock('../store/useStore.js', () => ({ useStore: selector => selector({ S: mocks.S }) }))
vi.mock('react-router-dom', () => ({ useNavigate: () => () => {} }))
vi.mock('../sheets.jsx', () => ({
  weighInsSheet: vi.fn(),
  bwSheet: () => {}, goalSheet: () => {}, calendarSheet: () => {}, workoutDetailSheet: () => {}, exerciseHistorySheet: () => {},
  WorkoutRow: () => null, bwDeltaColor: () => 'inherit',
}))
vi.mock('../components/LineChart.jsx', () => ({ default: props => { mocks.charts.push(props); return null } }))
vi.mock('../components/Heatmap.jsx', () => ({ default: () => null }))
vi.mock('../components/BodyMap.jsx', () => ({ default: () => null, BodyMapLegend: () => null }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const BENCH = '0025'
const DAY = 86400000
// A bench session `ago` days back, two working sets at weight w.
const session = (ago, w) => {
  const start = Date.now() - ago * DAY
  return {
    id: 'w' + ago, d: new Date(start).toISOString().slice(0, 10), start, end: start + 3600000, name: 'Push',
    entries: [{ id: BENCH, target: { id: BENCH, sets: 2, reps: 5 }, sets: [{ w, r: 5, done: true }, { w, r: 4, done: true }] }],
  }
}
let root, host
afterEach(() => { act(() => root.unmount()); host.remove(); mocks.charts = []; useStatsPick.getState().reset() })

function mount(workouts, bodyweight = []) {
  mocks.S = { body: 'male', effort: 'none', unit: 'kg', targetW: null, bodyweight, routines: [], exWeights: {}, workouts }
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => root.render(<Stats />))
}
// The exercise card's chart (150 tall) is the last one drawn; Body weight's is 160 and Effort's 140.
const exChart = () => mocks.charts.filter(c => c.h === 150).at(-1)
const exCard = () => [...host.querySelectorAll('.card')].find(c => c.querySelector('h2')?.textContent === 'Exercise progress')
const press = (scope, label) => act(() => [...scope.querySelectorAll('.seg button')].find(b => b.textContent === label).click())

describe('Stats: exercise progress date range', () => {
  it('starts on All and cuts the top-set line to the picked range, Best staying all-time', () => {
    mount([session(400, 100), session(200, 90), session(60, 70), session(10, 75), session(3, 80)])
    const card = exCard()
    expect([...card.querySelectorAll('.seg button.on')].map(b => b.textContent)).toEqual(['All'])
    expect([...card.querySelectorAll('.lrow-v')].map(v => v.textContent)).toContain('Top set')
    expect(exChart().points.map(p => p.y)).toEqual([100, 90, 70, 75, 80])

    press(card, '1M')
    expect(exChart().points.map(p => p.y)).toEqual([75, 80])
    press(card, '3M')
    expect(exChart().points.map(p => p.y)).toEqual([70, 75, 80])
    expect(card.textContent).toContain('Best: 100 kg')
  })

  const over = id => (ago, m, w) => ({ ...session(ago, 0), entries: [{ id, target: { id, mode: 'distance' }, sets: [{ m, w, done: true }] }] })
  const sprint = over('5216'), carry = over('2133')
  it('charts a sprint in metres', () => {
    mount([sprint(20, 40, 0), sprint(10, 60, 0), sprint(3, 50, 0)])
    expect(exChart().points.map(p => p.y)).toEqual([40, 60, 50])
    expect(exChart().unit).toBe('m')
    expect(exCard().textContent).toContain('Best: 60 m')
  })
  it('keeps charting the weight of a loaded carry', () => {
    mount([carry(20, 40, 20), carry(10, 40, 30), carry(3, 40, 40)])
    expect(exChart().points.map(p => p.y)).toEqual([20, 30, 40])
    expect(exCard().textContent).toContain('Best: 40 kg')
  })
  it('sees the load of a carry in a workout that also logged the exercise in reps', () => {
    const mixed = carry(20, 40, 30)
    mixed.entries.push({ id: '2133', target: { id: '2133', mode: 'reps' }, sets: [{ w: 0, r: 10, done: true }] })
    mount([mixed, carry(10, 40, 0), carry(3, 50, 0)])
    expect(exCard().textContent).not.toContain('Best: 50 m')
  })

  it('applies to the other chart modes too', () => {
    mount([session(400, 100), session(200, 90), session(60, 70), session(10, 75), session(3, 80)])
    const card = exCard()
    pickFrom(card, 'Chart', 'Est. 1RM')
    const all = exChart().points.length
    press(card, '1M')
    expect(all).toBe(5)
    expect(exChart().points).toHaveLength(2)
    pickFrom(card, 'Chart', 'Per set')
    const chart = exChart()
    expect(chart.points).toHaveLength(2)
    expect(chart.series.every(s => s.points.length === 2)).toBe(true)
  })

  it('shows a hint instead of the chart when the range holds fewer than two workouts', () => {
    mount([session(400, 100), session(200, 90), session(5, 80)])
    const card = exCard()
    press(card, '1M')
    expect(card.textContent).toContain('Fewer than two workouts in this period. Pick a longer one.')
    mocks.charts = []
    press(card, '1Y')
    expect(card.textContent).not.toContain('Fewer than two workouts')
    expect(exChart().points.map(p => p.y)).toEqual([90, 80])
  })

  it('leaves the body weight range alone', () => {
    mount([session(400, 100), session(200, 90), session(5, 80)], [{ d: new Date().toISOString().slice(0, 10), w: 80 }])
    const bwCard = [...host.querySelectorAll('.card')].find(c => c.querySelector('h2')?.textContent === 'Body weight')
    press(exCard(), '1M')
    expect([...bwCard.querySelectorAll('.seg button.on')].map(b => b.textContent)).toEqual(['3M'])
  })
})
