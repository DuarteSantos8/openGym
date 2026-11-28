// @vitest-environment happy-dom
// The routine note: one text box under the name, saved as you type, never stored empty.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import RoutineEdit from './RoutineEdit.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { POLICY_DESC } from '../lib/progression.js'

vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})) }))
vi.mock('../sheets.jsx', () => ({ glyphPicker: vi.fn(), exercisePicker: vi.fn(), exConfigSheet: vi.fn(), confirmSheet: vi.fn() }))
vi.mock('../components/Media.jsx', () => ({ Thumb: () => null }))
vi.mock('../components/BodyMap.jsx', () => ({ default: () => null }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const clone = value => JSON.parse(JSON.stringify(value))

let root
let container

function renderRoutine(routine) {
  const S = clone(DEF)
  S.routines = [{ id: 'r1', name: 'Push', emoji: 'dumbbell', ex: [], ...routine }]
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

const box = () => container.querySelector('textarea[aria-label="Routine note"]')
const type = value => {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
  act(() => { setter.call(box(), value); box().dispatchEvent(new Event('input', { bubbles: true })) })
}
const saved = () => useStore.getState().S.routines[0]

beforeEach(() => { localStorage.clear() })
afterEach(() => {
  if (root) act(() => root.unmount())
  if (container) container.remove()
  root = null
  container = null
})

describe('routine note box', () => {
  it('shows the saved note, above the progression row', () => {
    renderRoutine({ note: 'Max 75 min.' })
    expect(box().value).toBe('Max 75 min.')
    expect(box().maxLength).toBe(1000)
    expect(box().compareDocumentPosition(container.querySelector('.sect-b')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
  it('saves the cleaned text as you type and deletes the key when emptied', () => {
    renderRoutine({})
    type('  Drop the last set.\u0007\nIf late.  ')
    expect(saved().note).toBe('Drop the last set.\nIf late.')
    type('   ')
    expect('note' in saved()).toBe(false)
  })
})
