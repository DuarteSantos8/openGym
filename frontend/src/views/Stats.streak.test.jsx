// @vitest-environment happy-dom
// The Stats streak card counts attendance from the whole log, as the "How streaks work" calendar
// does: workouts kept out of progression still count as weeks trained.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { streakInfo } from '../lib/streak.js'
import Stats from './Stats.jsx'

const mocks = vi.hoisted(() => ({ S: null }))
vi.mock('../store/useStore.js', () => ({ useStore: selector => selector({ S: mocks.S }) }))
vi.mock('react-router-dom', () => ({ useNavigate: () => () => {} }))
vi.mock('../sheets.jsx', () => ({
  bwSheet: () => {}, goalSheet: () => {}, calendarSheet: () => {}, workoutDetailSheet: () => {}, exerciseHistorySheet: () => {},
  WorkoutRow: () => null, bwDeltaColor: () => 'inherit', weighInsSheet: () => {},
}))
vi.mock('../components/LineChart.jsx', () => ({ default: () => null }))
vi.mock('../components/Heatmap.jsx', () => ({ default: () => null }))
vi.mock('../components/BodyMap.jsx', () => ({ default: () => null, BodyMapLegend: () => null }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
// One workout a week for six weeks, ending today; the first four kept out of progression.
const workout = (weeksAgo, out) => {
  const t = Date.now() - weeksAgo * 7 * 86400000
  return { id: 'w' + weeksAgo, d: new Date(t).toISOString().slice(0, 10), start: t, end: t + 3600000, name: 'Push',
    ...(out ? { excludeFromProgression: true } : {}),
    entries: [{ id: '0025', target: { id: '0025', sets: 1, reps: 5 }, sets: [{ w: 0, r: 5, done: true }] }] }
}
let root, host
afterEach(() => { act(() => root.unmount()); host.remove() })

describe('Stats week streak', () => {
  it('counts workouts kept out of progression, the same as the calendar', () => {
    const S = { unit: 'kg', weekStart: 1, streakRule: { rule: 'generous', since: null, history: [] }, bodyweight: [], routines: [], exWeights: {},
      workouts: [5, 4, 3, 2, 1, 0].map(n => workout(n, n >= 2)) }
    mocks.S = S
    host = document.createElement('div'); document.body.appendChild(host)
    root = createRoot(host)
    act(() => root.render(<Stats />))
    const card = host.querySelector('[data-streak-card]')
    expect(card.querySelector('.streak-num > span:last-child').textContent).toBe('6')
    expect(card.textContent).toContain('Best: 6')
    expect(card.querySelectorAll('.streak-freezes .frz.on').length).toBe(1)
    const calendar = streakInfo(S)
    expect([calendar.current, calendar.best, calendar.freezes]).toEqual([6, 6, 1])
  })
})
