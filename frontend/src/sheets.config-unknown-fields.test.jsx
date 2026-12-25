// @vitest-environment happy-dom
// The exercise sheet saves only the fields it manages. Merged over the slot it opened on
// (lib/slot-edit.ts, as the routine editor does), a field it does not know survives the edit, and
// a field it cleared on purpose (the failure switch turned off) is gone.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { EXDB } from './lib/exercises.ts'
import { useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { exConfigSheet } from './sheets.jsx'
import { bindUI } from './components/ui.jsx'
import { mergeSlotEdit } from './lib/slot-edit.ts'

const ex = EXDB.find(e => e.id === '0009')
const mounted = []
function render(sheet) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push([root, host])
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  return host
}
const rowNamed = (host, title) => [...host.querySelectorAll('.lrow')].find(r => r.querySelector('.lrow-t')?.textContent === title)
const pickFailure = (host, label) => {
  act(() => rowNamed(host, 'Sets to failure').click())
  const picker = render(useUI.getState().sheets.at(-1))
  act(() => [...picker.querySelectorAll('button.lrow')].find(el => el.querySelector('.lrow-t')?.textContent === label).click())
}
const save = host => act(() => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === 'Save').click())

describe('exercise sheet and the fields it does not know', () => {
  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    bindUI(useUI)
    useUI.setState({ sheets: [] })
    useStore.setState(s => ({ S: { ...s.S, unit: 'kg' } }))
    document.body.innerHTML = ''
  })
  afterEach(() => { act(() => { mounted.splice(0).forEach(([root, host]) => { root.unmount(); host.remove() }) }) })

  it('an unknown key survives open, edit and save', () => {
    const slot = { id: '0009', sets: 3, reps: 5, weight: 40, mode: 'reps', laterField: { x: 1 } }
    const onSave = vi.fn()
    exConfigSheet(ex, slot, onSave)
    const host = render(useUI.getState().sheets.at(-1))
    pickFailure(host, 'Last set')
    save(host)
    const out = mergeSlotEdit(slot, onSave.mock.calls[0][0])
    expect(out.laterField).toEqual({ x: 1 })
    expect(out.lastToFailure).toBe(true)
  })

  // "Edit for today" compares the saved slot with the routine's (lib/day-entry.ts dayDiff): a ceiling
  // lost on the way read as another way of doing the exercise, and the session did not count.
  it.each([
    ['a loaded lift', { id: '0025', weight: 60 }],
    ['a band', { id: '1503', weight: 0, bodyweight: false }],
    ['a bodyweight lift with weight added', { id: '0652', weight: 10, bodyweight: true }],
  ])('a rep ceiling it does not show is kept: %s', (_, own) => {
    const slot = { sets: 3, reps: 5, repsMax: 8, mode: 'reps', ...own }
    const onSave = vi.fn()
    exConfigSheet(EXDB.find(e => e.id === own.id), slot, onSave)
    save(render(useUI.getState().sheets.at(-1)))
    expect(mergeSlotEdit(slot, onSave.mock.calls[0][0]).repsMax).toBe(8)
  })

  it('a managed key cleared in the sheet is removed', () => {
    const slot = { id: '0009', sets: 3, reps: 5, weight: 40, mode: 'reps', lastToFailure: true, laterField: 2 }
    const onSave = vi.fn()
    exConfigSheet(ex, slot, onSave)
    const host = render(useUI.getState().sheets.at(-1))
    pickFailure(host, 'No sets')
    save(host)
    const out = mergeSlotEdit(slot, onSave.mock.calls[0][0])
    expect('lastToFailure' in out).toBe(false)
    expect(out.laterField).toBe(2)
  })
})
