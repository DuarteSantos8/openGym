// @vitest-environment happy-dom
// #753: Home counts the week's plan down, "2 of 4 left this week", and cheers when it is done.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { useStore } from '../store/useStore.js'
import { todayISO, isoOf } from '../lib/format.ts'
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

const routines = [{ id: 'A', name: 'Push', ex: [] }, { id: 'B', name: 'Pull', ex: [] }]
const mountWith = patch => {
  useStore.setState(s => ({ S: { ...s.S, routines, workouts: [], bodyweight: [], dayPlan: {}, week: {}, active: null, queue: null, rotation: null, scheduleMode: null, weekStart: 1, ...patch }, user: null }))
  act(() => root.render(<Home />))
}
const line = () => host.querySelector('.wkleft')?.textContent

describe('workouts left this week on Home (#753)', () => {
  it('counts the planned days down', () => {
    mountWith({ week: { 1: ['A'], 2: ['B'], 4: ['A'], 6: ['B'] } })
    expect(line()).toBe('4 of 4 left this week')
  })
  it('says so when the week is done', () => {
    mountWith({ week: { 1: ['A'] }, workouts: [{ id: 'w', d: todayISO(), start: Date.now(), name: 'Push', routineIds: ['A'], entries: [] }] })
    expect(line()).toBe('All done this week. Nice.')
  })
  it('does not celebrate before upcoming planned days are done (#2205)', () => {
    vi.setSystemTime(new Date('2026-12-18T12:00:00'))
    try {
      const week = Object.fromEntries(Array.from({ length: 7 }, (_, i) => [i, ['A']]))
      const workouts = ['14', '15', '16', '17', '18', '14', '16'].map((d, i) => ({
        id: 'w' + i, d: '2026-12-' + d, start: new Date('2026-12-' + d + 'T10:00:00').getTime(),
        name: 'Push', routineIds: ['A'], entries: [],
      }))
      mountWith({ week, workouts })
      expect(host.querySelectorAll('.week .dot.plan')).toHaveLength(2)
      expect(line()).toBe('2 of 7 left this week')
    } finally { vi.useRealTimers() }
  })
  it('shows remaining fixed days while the next coach week is waiting', () => {
    vi.setSystemTime(new Date('2026-10-26T12:00:00'))
    try {
      const workouts = [0, 1, 2].map(i => ({
        id: 'w' + i, d: '2026-10-26', start: new Date('2026-10-26T10:00:00').getTime(),
        name: 'Push', routineIds: ['A'], entries: [],
      }))
      const queue = { ids: ['B'], since: new Date('2026-10-26T18:00:00').getTime(), startsOn: '2026-10-27', label: '' }
      mountWith({ week: { 1: ['A'], 3: ['B'], 5: ['A'] }, workouts, queue })
      expect(line()).toBe('2 of 3 left this week')
    } finally { vi.useRealTimers() }
  })
  it('does not reopen a completed week for an early-fulfilled future coach pin', () => {
    vi.setSystemTime(new Date('2026-10-28T12:00:00'))
    try {
      const workouts = [
        { id: 'w1', d: '2026-10-26', start: Date.parse('2026-10-26T10:00:00'), name: 'Push', routineIds: ['A'], entries: [] },
        { id: 'w2', d: '2026-10-27', start: Date.parse('2026-10-27T10:00:00'), name: 'Pull', routineIds: ['B'], entries: [] },
      ]
      const queue = { ids: ['B'], since: Date.parse('2026-10-27T09:00:00'), startsOn: '2026-10-29', label: '' }
      mountWith({ week: { 1: ['A'] }, workouts, queue, dayPlan: { '2026-10-30': 'B' } })
      expect(line()).toBe('All done this week. Nice.')
    } finally { vi.useRealTimers() }
  })
  it('says nothing without a plan', () => {
    mountWith({})
    expect(line()).toBeUndefined()
  })
})
void isoOf
