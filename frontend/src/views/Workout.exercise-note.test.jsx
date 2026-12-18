// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import Workout from './Workout.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { buildCompletedWorkout } from '../lib/finish-workout.ts'

vi.mock('../lib/sound.js', () => ({ prepareAudio: vi.fn(), beep: vi.fn(), chime: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn() }))
vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})), appBase: () => '/' }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
let root, host
afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  useUI.getState().stopRest()
})

it('shows the pinned exercise note for one workout without clearing the standing note (#2139)', () => {
  const session = (day, done, extra = {}) => ({
    id: day, d: day, start: Date.now() - 60_000, routineIds: [], name: 'Push', bw: null, cur: 0, workoutView: 'list',
    entries: [{ id: '0025', target: { sets: 1, reps: 5, weight: 60 }, sets: [{ w: 60, r: 5, done }], ...extra }],
  })
  const first = buildCompletedWorkout(session('2026-12-15', true, { note: 'try a narrower grip', notePin: true }))
  const S = { ...structuredClone(DEF), weighIn: false, exNotes: { '0025': 'seat at four' }, workouts: [first], active: session('2026-12-16', false) }
  useStore.setState({ S, user: null })
  useUI.setState({ sheets: [], toastMsg: '', timer: null, work: null })
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  act(() => root.render(<MemoryRouter><Workout /></MemoryRouter>))

  const notes = () => [...host.querySelectorAll('.exnote')].map(el => el.textContent).join('\n')
  expect(notes()).toContain('try a narrower grip')
  expect(notes()).toContain('seat at four')

  const second = buildCompletedWorkout(session('2026-12-16', true))
  act(() => useStore.setState({ S: { ...S, workouts: [first, second], active: session('2026-12-17', false) } }))
  expect(notes()).not.toContain('try a narrower grip')
  expect(notes()).toContain('seat at four')
  expect(useStore.getState().S.workouts[0].entries[0].note).toBe('try a narrower grip')
})
