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

const setup = () => host.querySelector('[data-optfold] button')
const open = () => act(() => setup().click())
const line = () => host.querySelector('[data-routine-note-line]')
const box = () => host.querySelector('textarea[data-routine-note]')
const after = (a, b) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)

describe('RoutineEdit: the routine note (#1742)', () => {
  it('sits in Routine settings, named for a screen reader, and saves as you type', () => {
    mount()
    expect(line()).toBeNull()
    expect(box()).toBeNull()
    open()
    expect(box().getAttribute('aria-label')).toBe('Routine note')
    expect(box().maxLength).toBe(ROUTINE_NOTE_MAX)
    type(box(), 'Strict rests.\nDrop the last set if short.  ')
    expect(routine().note).toBe('Strict rests.\nDrop the last set if short.')
  })
  it('opens on the saved note, and emptying it removes the field', () => {
    mount({ note: 'Strict rests' })
    open()
    expect(box().value).toBe('Strict rests')
    type(box(), '   ')
    expect('note' in routine()).toBe(false)
  })
  it('shows a saved note as one line under the name, and a tap on it leads to the field', () => {
    mount({ note: 'Strict rests' })
    expect(line().textContent).toBe('Strict rests')
    expect(line().getAttribute('aria-label')).toBe('Routine note: Strict rests')
    expect(after(host.querySelector('[data-tour="routine-name"]'), line())).toBe(true)
    expect(after(line(), host.querySelector('.routine-ex-h'))).toBe(true)
    act(() => line().click())
    expect(setup().getAttribute('aria-expanded')).toBe('true')
    expect(document.activeElement).toBe(box())
  })
  it('the line does not come or go while the note is typed, only once the row is closed', () => {
    mount()
    open()
    act(() => box().focus())
    type(box(), 'Slow')
    expect(line()).toBeNull()
    open()   // the same tap closes it
    expect(line().textContent).toBe('Slow')
  })
  it('a note that came from another device while the row was closed is in the field when it opens again', () => {
    mount({ note: 'Old' })
    open()
    open()
    act(() => useStore.setState(s => ({ S: { ...s.S, routines: [{ ...s.S.routines[0], note: 'New, from the phone' }] } })))
    act(() => line().click())
    expect(box().value).toBe('New, from the phone')
  })
})

describe('RoutineEdit: content first', () => {
  it('goes name, exercises, one closed settings row that says what is set', () => {
    mount({ folder: 'Block 1', excludeFromProgression: true, prog: 'off' })
    expect(after(host.querySelector('[data-tour="routine-name"]'), host.querySelector('[data-tour="routine-add"]'))).toBe(true)
    expect(after(host.querySelector('[data-routine-row]'), setup())).toBe(true)
    expect(setup().getAttribute('aria-expanded')).toBe('false')
    expect(setup().querySelector('.lrow-t').textContent).toBe('Routine settings')
    expect(setup().querySelector('.lrow-s').textContent).toBe('No automatic progression · Block 1 · Regular · Deload routine')
  })
  it('the name is a line of its own: no line breaks, never empty', () => {
    mount()
    const name = host.querySelector('[data-tour="routine-name"]')
    expect(name.closest('.hdr')).toBeNull()
    // The box is around the text, not its padding: that is where a third line showed a slice.
    expect(name.closest('label.input')).toBeTruthy()
    expect(name.classList.contains('input')).toBe(false)
    type(name, 'Upper body\nand conditioning ')
    expect(name.value).toBe('Upper body and conditioning ')
    expect(name.parentElement.dataset.v).toBe('Upper body and conditioning ')
    expect(routine().name).toBe('Upper body and conditioning')
    type(name, '')
    expect(routine().name).toBe('Routine')
  })
})
