// @vitest-environment happy-dom
// A new profile's Stats (lib/calm-home.ts calmStats): one card that says what comes and when, and each
// real card once it has something to show. Everyone else keeps the whole page.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { useStore, freshState } from '../store/useStore.js'
import { todayISO } from '../lib/format.ts'
import { starterPlanSheet, bwSheet } from '../sheets.jsx'
import Stats from './Stats.jsx'

const nav = vi.hoisted(() => vi.fn())
vi.mock('react-router-dom', () => ({ useNavigate: () => nav }))
vi.mock('../sheets.jsx', () => ({
  bwSheet: vi.fn(), goalSheet: vi.fn(), calendarSheet: vi.fn(), dayOverrideSheet: vi.fn(), workoutDetailSheet: vi.fn(),
  exerciseHistorySheet: vi.fn(), WorkoutRow: () => null, bwDeltaColor: () => '', weighInsSheet: vi.fn(), starterPlanSheet: vi.fn(),
}))

let host, root
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  vi.clearAllMocks()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove() })
const stats = over => { useStore.setState({ S: { ...freshState(), ...over }, user: null }); act(() => root.render(<Stats key={JSON.stringify(over || 0)} />)) }
const soon = () => host.querySelector('[data-stats-soon]')
const btn = name => [...host.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') || b.textContent).trim() === name)
const plan = { routines: [{ id: 'r1', name: 'Push', ex: [] }] }
const workouts = [{ id: 'w', d: todayISO(), start: Date.now() - 4e6, end: Date.now() - 3e6, entries: [] }]

describe('Stats of a new profile', () => {
  it('one card with one way to start, and the pages behind it', () => {
    stats()
    expect(soon()).toBeTruthy()
    expect(host.querySelectorAll('.card')).toHaveLength(1)
    expect(host.querySelectorAll('.btn.primary')).toHaveLength(1)
    expect(host.querySelector('.stats-index')).toBeNull()
    expect(host.querySelector('[data-stats-links]').textContent).toContain('Tools')
    act(() => btn('Pick a starter plan').click())
    expect(starterPlanSheet).toHaveBeenCalled()
    act(() => btn('Body weight: Log').click())
    expect(bwSheet).toHaveBeenCalled()
  })
  it('with a plan it starts the workout, with one running it resumes it', () => {
    stats(plan)
    act(() => btn('Start workout').click())
    expect(nav).toHaveBeenCalledWith('/workout')
    stats({ ...plan, active: { id: 'a', entries: [] } })
    expect(btn('Resume workout')).toBeTruthy()
  })
  it('a weigh-in or a run brings its own card and nothing else', () => {
    stats({ bodyweight: [{ d: todayISO(), w: 80 }] })
    expect(soon().textContent).not.toContain('scale')
    expect(host.querySelector('.bw-head')).toBeTruthy()
    expect(host.querySelector('.heatmap, .hm, [class*=hm-]')).toBeNull()
    stats({ activities: { a: { d: todayISO(), sport: 'run', min: 30, _ts: 1 } } })
    expect(host.querySelector('[class*=hm-]')).toBeTruthy()
    expect(host.querySelector('.bw-head')).toBeNull()
  })
  it('after a workout but before a weigh-in the body weight card is one line with its Log button, no empty chart', () => {
    const card = () => host.querySelector('.bw-head').closest('.card')
    stats({ workouts })
    expect(card().querySelector('.seg-range, .chart')).toBeNull()
    expect(card().textContent).toContain('No data yet')
    expect(card().textContent).toContain('Log')
    stats({ workouts, bodyweight: [{ d: todayISO(), w: 80 }] })
    expect(card().querySelectorAll('.seg-range, .chart')).toHaveLength(2)
  })
  it('without the Body module nothing about the scale', () => {
    stats({ modules: { body: false } })
    expect(btn('Body weight: Log')).toBeUndefined()
  })
  it('after the first workout, on an arranged page and on an older profile: the page as it was', () => {
    for (const over of [{ workouts }, { layout: { stats: { order: [], hidden: ['cardio'], folded: [] } } }, { calmHome: undefined }]) {
      stats(over)
      expect(soon()).toBeNull()
      expect(host.querySelector('.stats-index')).toBeTruthy()
      expect(host.querySelector('.kpis')).toBeTruthy()
      expect(btn('Customize')).toBeTruthy()
    }
  })
})
