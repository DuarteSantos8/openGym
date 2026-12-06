// @vitest-environment happy-dom
// FE-4: the freestyle workout's empty state carries the value sentence and the first step.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/sound.js', () => ({ beep: vi.fn(), chime: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn() }))
vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})), appBase: () => '/' }))
vi.mock('../sheets.jsx', () => ({
  startFlow: vi.fn(), exercisePicker: vi.fn(), exConfigSheet: vi.fn(), exerciseDetailSheet: vi.fn(),
  finishWorkout: vi.fn(), exitWorkoutEdit: vi.fn(), workoutCompleteSheet: vi.fn(), confirmSheet: vi.fn(),
  exerciseNoteSheet: vi.fn(), sessionNoteSheet: vi.fn(), renameWorkoutSheet: vi.fn(), swapActiveWorkoutExercise: vi.fn(),
  barWeightSheet: vi.fn(), menuSheet: vi.fn(), effortPickerSheet: vi.fn(), exerciseHistorySheet: vi.fn(),
  addRoutineToSessionSheet: vi.fn(), finishWorkoutSheet: vi.fn(), finishWorkoutNow: vi.fn(),
  swapActiveWorkoutToBackup: vi.fn(), setNoteSheet: vi.fn(),
}))

import Workout from './Workout.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { exercisePicker } from '../sheets.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const clone = value => JSON.parse(JSON.stringify(value))

let root, host

function mount(S) {
  useStore.setState({ S, user: null })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => root.render(<MemoryRouter><Workout /></MemoryRouter>))
}

beforeEach(() => { vi.clearAllMocks() })
afterEach(() => { act(() => root.unmount()); host.remove() })

describe('Workout — freestyle empty state', () => {
  it('says what freestyle is for and leads with Add exercise', () => {
    const S = clone(DEF)
    S.active = { id: 'fs', d: '2026-12-04', start: Date.now(), routineIds: null, routineId: null, name: null, bw: null, cur: 0, entries: [] }
    mount(S)
    const empty = host.querySelector('.empty-state')
    expect(empty).toBeTruthy()
    expect(empty.textContent).toContain('Freestyle workouts count like any other')
    const cta = [...empty.querySelectorAll('button')].find(b => b.textContent.trim() === 'Add exercise')
    expect(cta).toBeTruthy()
    act(() => cta.click())
    expect(exercisePicker).toHaveBeenCalled()
    // The end-of-workout row keeps its own Add exercise: the same first step, one tap away
    // wherever the screen ends up scrolled.
    expect([...host.querySelectorAll('button')].filter(b => b.textContent.trim() === 'Add exercise').length).toBe(2)
  })
})
