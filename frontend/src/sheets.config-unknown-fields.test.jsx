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
import { keepUntouched, mergeSlotEdit } from './lib/slot-edit.ts'
import { dayDiff } from './lib/day-entry.ts'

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

  // The Coach sets a rep ceiling on any lift, the sheet shows it only on plain bodyweight work (#2287).
  it.each([
    ['a loaded lift', { id: '0009', weight: 40 }],
    ['a barbell lift', { id: '0025', weight: 60 }],
    ['a bodyweight lift with weight added', { id: '0652', weight: 10, bodyweight: true }],
  ])('a rep ceiling it does not show stays, also with the reps changed: %s', (_, own) => {
    const slot = { sets: 3, reps: 5, repsMax: 8, mode: 'reps', ...own }
    const onSave = vi.fn()
    exConfigSheet(EXDB.find(e => e.id === own.id), slot, onSave)
    save(render(useUI.getState().sheets.at(-1)))
    expect(onSave.mock.calls[0][0].repsMax).toBe(8)
  })

  // "Edit for today": only the rest changed, so the day is no other plan and its session counts.
  it.each([
    ['a rep ceiling', { reps: 5, repsMax: 8 }, null],
    ['the routine’s range rule, no range of its own', { reps: 10 }, 'double'],
    ['a set ceiling from another rule', { reps: 8, setsMax: 5 }, null],
    ['a deload share under a rule that has none', { reps: 8, deloadFactor: 0.8 }, 'off'],
    ['a deload share that is the default', { reps: 8, deloadFactor: 0.9 }, null],
  ])('a rest-only edit keeps the plan: %s', (_, own, prog) => {
    const slot = { id: '0025', sets: 3, weight: 60, mode: 'reps', restSec: 90, ...own }
    const routine = { id: 'r1', ...(prog ? { prog } : {}), ex: [slot] }
    const onSave = vi.fn()
    exConfigSheet(EXDB.find(e => e.id === '0025'), slot, onSave, null, routine)
    const host = render(useUI.getState().sheets.at(-1))
    act(() => rowNamed(host, 'Rest for this exercise').click())
    const menu = render(useUI.getState().sheets.at(-1))
    act(() => [...menu.querySelectorAll('.menu-item')].find(b => b.textContent.includes('No timer')).click())
    save(host)
    const [cfg, opened] = onSave.mock.calls[0]
    const day = { ...mergeSlotEdit(slot, keepUntouched(slot, cfg, opened)), id: slot.id }
    const { restSec: _rest, ...plan } = slot
    expect(day).toEqual({ ...plan, restOff: true })
    expect(dayDiff(slot, day, routine).apart).toBe(false)
  })
})
