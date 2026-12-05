// @vitest-environment happy-dom
// FE-4: the routine editor's empty state names the value and keeps the first step on it.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})) }))
vi.mock('../sheets.jsx', () => ({ exConfigSheet: vi.fn(), exercisePicker: vi.fn(), glyphPicker: vi.fn(), confirmSheet: vi.fn() }))
vi.mock('../components/Media.jsx', () => ({ Thumb: () => null }))
vi.mock('../components/BodyMap.jsx', () => ({ default: () => null }))

import RoutineEdit from './RoutineEdit.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { exercisePicker } from '../sheets.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let root, host

function mount(ex) {
  const S = JSON.parse(JSON.stringify(DEF))
  S.routines = [{ id: 'r1', name: 'Push day', emoji: 'dumbbell', ex }]
  useStore.setState({ S, user: null })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => root.render(<MemoryRouter initialEntries={['/plan/r/r1']}><Routes><Route path="/plan/r/:id" element={<RoutineEdit />} /></Routes></MemoryRouter>))
}

beforeEach(() => { vi.clearAllMocks() })
afterEach(() => { act(() => root.unmount()); host.remove() })

describe('RoutineEdit — empty state', () => {
  it('teaches what a routine is and offers the first exercise on the spot', () => {
    mount([])
    const empty = host.querySelector('.empty-state')
    expect(empty).toBeTruthy()
    expect(empty.textContent).toContain('No exercises yet.')
    expect(empty.textContent).toContain('A routine is your repeatable session')
    const cta = [...empty.querySelectorAll('button')].find(b => b.textContent.trim() === 'Add exercise')
    expect(cta).toBeTruthy()
    act(() => cta.click())
    expect(exercisePicker).toHaveBeenCalled()
    // The list heading keeps its own Add exercise above the empty list: the same first step,
    // whether the eye lands on the heading or on the message.
    expect([...host.querySelectorAll('button')].filter(b => b.textContent.trim() === 'Add exercise').length).toBe(2)
  })
})
