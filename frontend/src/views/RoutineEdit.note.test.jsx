// @vitest-environment happy-dom
// #1742: a note for the whole routine, written under its name in the editor.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})) }))
vi.mock('../sheets.jsx', () => ({ exConfigSheet: vi.fn(), exercisePicker: vi.fn(), glyphPicker: vi.fn(), confirmSheet: vi.fn(), printPlanSheet: vi.fn() }))
vi.mock('../components/Media.jsx', () => ({ Thumb: () => null }))
vi.mock('../components/BodyMap.jsx', () => ({ default: () => null }))

import RoutineEdit from './RoutineEdit.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { ROUTINE_NOTE_MAX } from '../lib/routine-note.ts'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
let root, host
function mount(extra = {}) {
  const S = JSON.parse(JSON.stringify(DEF))
  S.routines = [{ id: 'r1', name: 'Push day', emoji: 'dumbbell', ex: [{ id: '0025', sets: 3, reps: 5 }], ...extra }]
  useStore.setState({ S, user: null })
  host = document.createElement('div'); document.body.appendChild(host)
  root = createRoot(host)
  act(() => root.render(<MemoryRouter initialEntries={['/plan/r/r1']}><Routes><Route path="/plan/r/:id" element={<RoutineEdit />} /></Routes></MemoryRouter>))
}
afterEach(() => { act(() => root.unmount()); host.remove() })
const type = (el, value) => act(() => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
})
const routine = () => useStore.getState().S.routines[0]

describe('RoutineEdit: the routine note (#1742)', () => {
  it('sits under the name, named for a screen reader, and saves as you type', () => {
    mount()
    const box = host.querySelector('textarea[data-routine-note]')
    expect(box.getAttribute('aria-label')).toBe('Routine note')
    expect(box.maxLength).toBe(ROUTINE_NOTE_MAX)
    expect(box.compareDocumentPosition(host.querySelector('[data-tour="routine-name"]')) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy()
    type(box, 'Strict rests.\nDrop the last set if short.  ')
    expect(routine().note).toBe('Strict rests.\nDrop the last set if short.')
  })
  it('opens on the saved note, and emptying it removes the field', () => {
    mount({ note: 'Strict rests' })
    const box = host.querySelector('textarea[data-routine-note]')
    expect(box.value).toBe('Strict rests')
    type(box, '   ')
    expect('note' in routine()).toBe(false)
  })
})
