// @vitest-environment happy-dom
// The Start screen's routine rows are real buttons: a keyboard and a screen reader can start one.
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
import { startFlow } from '../sheets.jsx'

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

describe('Workout: start chooser rows', () => {
  it('lists the other routines as buttons that start the routine', () => {
    const S = clone(DEF)
    S.active = null
    S.routines = [{ id: 'r1', name: 'Full Body A', ex: [] }, { id: 'r2', name: 'Full Body B', ex: [] }]
    mount(S)
    const rows = [...host.querySelectorAll('.list .item')]
    expect(rows.map(r => r.querySelector('.tt').textContent)).toEqual(['Full Body A', 'Full Body B'])
    for (const row of rows) {
      expect(row.tagName).toBe('BUTTON')
      expect(row.getAttribute('type')).toBe('button')
    }
    act(() => rows[1].click())
    expect(startFlow).toHaveBeenCalledWith(['r2'])
  })
})
