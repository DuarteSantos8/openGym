// @vitest-environment happy-dom
// Plan → a routine: each exercise's line read the weight the slot was created with (70 kg), while
// Start, which progresses from your history, loaded 80. The line now reads what Start opens at
// (lib/session-start.js planLineTarget).
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import RoutineEdit from './RoutineEdit.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { buildCombinedEntries } from '../lib/session-merge.js'
import { buildCompletedWorkout } from '../lib/finish-workout.js'
import { isWarmupRow } from '../lib/workout-model.js'

vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})) }))
vi.mock('../sheets.jsx', () => ({ glyphPicker: vi.fn(), exercisePicker: vi.fn(), exConfigSheet: vi.fn(), confirmSheet: vi.fn() }))
vi.mock('../components/Media.jsx', () => ({ Thumb: () => null }))
vi.mock('../components/BodyMap.jsx', () => ({ default: () => null }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const clone = value => JSON.parse(JSON.stringify(value))
const SQUAT = '0043'

let root
let container

// Start the routine the way the app does, tick every row at `w` and finish, `n` times.
function trained(S, n, w) {
  for (let i = 1; i <= n; i++) {
    const entries = buildCombinedEntries(S, ['r1']).entries.map(e => ({ ...e, sets: e.sets.map(s => (isWarmupRow(s) ? { ...s, done: true } : { ...s, ...(w != null ? { w } : {}), done: true })) }))
    const active = { id: 'w' + i, d: `2026-09-0${i}`, start: i * 1000, routineIds: ['r1'], name: 'Legs', entries }
    S.workouts.push(buildCompletedWorkout(active, { end: active.start + 1 }))
  }
  return S
}

function render(S) {
  useStore.setState({ S, user: null })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => root.render(
    <MemoryRouter initialEntries={['/routine/r1']}>
      <Routes><Route path="/routine/:id" element={<RoutineEdit />} /></Routes>
    </MemoryRouter>
  ))
}

const lineOf = () => container.querySelector('[data-routine-row] .ss').textContent

beforeEach(() => { localStorage.clear() })
afterEach(() => {
  if (root) act(() => root.unmount())
  if (container) container.remove()
  root = null
  container = null
})

describe('a routine\'s exercise line in Plan', () => {
  it('shows the weight the next session opens at, not the one the routine was created with', () => {
    const S = clone(DEF)
    S.routines = [{ id: 'r1', name: 'Legs', emoji: 'dumbbell', ex: [{ id: SQUAT, sets: 3, reps: 6, repsMin: 4, weight: 70, prog: 'off' }] }]
    S.startFrom = 'last'
    render(trained(S, 1, 80))
    expect(S.routines[0].ex[0].weight).toBe(70)
    expect(lineOf()).toMatch(/3 × 4–6 · 80 kg/)
  })

  it('follows the progression: the number on the line is the one Start loads', () => {
    const S = clone(DEF)
    S.routines = [{ id: 'r1', name: 'Legs', emoji: 'dumbbell', ex: [{ id: SQUAT, sets: 3, reps: 5, weight: 70 }] }]
    trained(S, 3, undefined)
    const opens = buildCombinedEntries(S, ['r1']).entries[0].sets.find(s => !isWarmupRow(s)).w
    expect(opens).toBeGreaterThan(70)
    render(S)
    expect(lineOf()).toMatch(new RegExp(`3 × 5 · ${String(opens).replace('.', '\\.')} kg`))
  })

  it('a new day reads that day\'s coach target, though the profile did not change', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date(2026, 11, 10, 23, 59))
      const S = clone(DEF)
      S.routines = [{ id: 'r1', name: 'Legs', emoji: 'dumbbell', ex: [{ id: SQUAT, sets: 2, reps: 5, weight: 70 }] }]
      S.sessionTargets = { t1: { rid: 'r1', d: '2026-12-11', unit: 'kg', ex: [{ id: SQUAT, rows: [{ w: 90, r: 5 }, { w: 90, r: 5 }] }], _ts: 1 } }
      render(S)
      expect(lineOf()).toMatch(/70 kg/)
      // past midnight: anything that draws the page again (here the router) reads today's target
      vi.setSystemTime(new Date(2026, 11, 11, 0, 1))
      act(() => root.render(
        <MemoryRouter initialEntries={['/routine/r1']}>
          <Routes><Route path="/routine/:id" element={<RoutineEdit />} /></Routes>
        </MemoryRouter>
      ))
      expect(lineOf()).toMatch(/90 kg/)
    } finally { vi.useRealTimers() }
  })

  it('reads the routine\'s own weight before anything is logged', () => {
    const S = clone(DEF)
    S.routines = [{ id: 'r1', name: 'Legs', emoji: 'dumbbell', ex: [{ id: SQUAT, sets: 3, reps: 6, repsMin: 4, weight: 70 }] }]
    render(S)
    expect(lineOf()).toMatch(/3 × 4–6 · 70 kg/)
  })
})
