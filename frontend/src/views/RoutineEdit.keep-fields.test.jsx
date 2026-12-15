// @vitest-environment happy-dom
// Editing an exercise in a routine kept only the fields the exercise sheet knows: anything a newer
// app version added to the slot was lost the first time this phone changed the reps. The slot now
// keeps what the sheet does not manage, and a field the sheet cleared is still removed.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import RoutineEdit from './RoutineEdit.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { exConfigSheet } from '../sheets.jsx'

vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})) }))
vi.mock('../sheets.jsx', () => ({ glyphPicker: vi.fn(), exercisePicker: vi.fn(), exConfigSheet: vi.fn(), confirmSheet: vi.fn() }))
vi.mock('../components/Media.jsx', () => ({ Thumb: () => null }))
vi.mock('../components/BodyMap.jsx', () => ({ default: () => null }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const clone = value => JSON.parse(JSON.stringify(value))
let root, container

function renderRoutine(ex) {
  const S = clone(DEF)
  S.routines = [{ id: 'r1', name: 'Push', emoji: 'dumbbell', ex }]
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
// Opens the first exercise's sheet and saves `cfg` from it, the way ExConfig hands its config back.
const editFirst = cfg => {
  act(() => container.querySelector('.item-open').click())
  const onSave = exConfigSheet.mock.calls.at(-1)[2]
  act(() => onSave(cfg))
  return useStore.getState().S.routines[0].ex[0]
}

beforeEach(() => { localStorage.clear(); exConfigSheet.mockClear() })
afterEach(() => {
  if (root) act(() => root.unmount())
  if (container) container.remove()
  root = container = null
})

describe('editing a routine exercise keeps the fields the sheet does not manage', () => {
  it('an unknown field survives open, edit and save', () => {
    renderRoutine([{ id: '0025', sets: 3, reps: 5, weight: 60, futureField: [1, 2], laterRule: { k: 'v' } }])
    const slot = editFirst({ sets: 4, mode: 'reps', reps: 5, weight: 60 })
    expect(slot).toEqual({ id: '0025', sets: 4, mode: 'reps', reps: 5, weight: 60, futureField: [1, 2], laterRule: { k: 'v' } })
  })

  it('a managed field the sheet cleared is removed', () => {
    renderRoutine([{ id: '0025', sets: 3, reps: 5, weight: 60, lastToFailure: true, deloadFactor: 0.8, restMin: 45, futureField: 1 }])
    const slot = editFirst({ sets: 3, mode: 'reps', reps: 5, weight: 60 })
    expect(slot).toEqual({ id: '0025', sets: 3, mode: 'reps', reps: 5, weight: 60, futureField: 1 })
  })

  it('keeps the superset the slot is in', () => {
    renderRoutine([{ id: '0025', sets: 3, reps: 5, sg: 'g1', sgName: 'A' }, { id: '0009', sets: 3, reps: 10, sg: 'g1' }])
    const slot = editFirst({ sets: 2, mode: 'reps', reps: 5, weight: 0 })
    expect(slot).toMatchObject({ id: '0025', sets: 2, sg: 'g1', sgName: 'A' })
  })
})
