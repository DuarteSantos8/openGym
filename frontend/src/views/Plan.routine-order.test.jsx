// @vitest-environment happy-dom
// Issue #142: routines were stuck in the order they were created. `S.routines` is the single
// order every screen reads — Plan, the Start screen, the day-assignment sheets — so moving one
// here moves it everywhere. The order changes in the Routines view's Edit mode, like on an
// iPhone: a grip to drag (or to move with the arrow keys) and a check circle to select. Deleting is
// the bar's Delete (Plan.select.test.jsx). No ▲▼ on every row.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import Plan from './Plan.jsx'

const nav = vi.fn()
vi.mock('react-router-dom', () => ({ useNavigate: () => nav }))
vi.mock('../sheets.jsx', () => ({
  dayAssignSheet: vi.fn(), starterPlanSheet: vi.fn(), confirmSheet: vi.fn(), menuSheet: vi.fn(),
  planHasRoutines: () => true, exportPlanFile: vi.fn(), printWholePlan: vi.fn(), importPlanFile: vi.fn(),
}))

import { confirmSheet, menuSheet } from '../sheets.jsx'

const routine = (id, name) => ({ id, name, emoji: null, ex: [{ id: '0025' }] })
let host, root
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  localStorage.setItem('gym_plan_view', 'routines')
  confirmSheet.mockClear(); nav.mockClear()
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
  useStore.setState(s => ({ S: { ...s.S, routines: [routine('a', 'Push A'), routine('b', 'Pull A'), routine('c', 'Legs A')], week: { 1: ['b'] }, dayPlan: {} }, user: null }))
})
afterEach(() => { act(() => root.unmount()); host.remove(); localStorage.removeItem('gym_plan_view') })

const mount = () => act(() => root.render(<Plan />))
const rows = () => [...host.querySelectorAll('.plan-routines .plan-routine')]
const names = () => rows().map(e => e.querySelector('.tt').textContent)
const stored = () => useStore.getState().S.routines.map(r => r.name)
const button = text => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === text)
const click = el => act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
const handles = () => [...host.querySelectorAll('[data-reorder-handle]')]
const edit = () => click(button('Edit'))
// happy-dom lays nothing out: give the rows 60px each, 68px apart (an 8px gap).
const layOut = () => rows().forEach((row, i) => {
  row.getBoundingClientRect = () => ({ top: i * 68, bottom: i * 68 + 60, height: 60, left: 0, right: 300, width: 300 })
})
const pointer = (el, type, y) => act(() => { el.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, button: 0, clientY: y })) })

describe('routine order', () => {
  it('shows no move buttons outside Edit, and the days a routine is on', () => {
    mount()
    expect(names()).toEqual(['Push A', 'Pull A', 'Legs A'])
    expect(host.querySelector('button[aria-label="Move up"]')).toBe(null)
    expect(host.querySelector('button[aria-label="Move down"]')).toBe(null)
    expect(handles()).toEqual([])
    expect(rows()[1].querySelector('.ss').textContent).toBe('1 exercise · Mo')
  })

  it('Edit shows a grip and a check circle per row; tapping a row selects it and opens nothing', () => {
    mount()
    edit()
    expect(handles().length).toBe(3)
    // each named for its routine, so a screen reader can tell three of them apart
    expect([...host.querySelectorAll('[role="checkbox"]')].map(b => b.getAttribute('aria-label'))).toEqual(['Select Push A', 'Select Pull A', 'Select Legs A'])
    expect(handles().map(b => b.getAttribute('aria-label'))).toEqual(['Move Push A', 'Move Pull A', 'Move Legs A'])
    click(rows()[0].querySelector('[role="checkbox"]'))
    expect(nav).not.toHaveBeenCalled()
    expect(rows()[0].classList.contains('is-selected')).toBe(true)
    click(button('Done'))
    expect(handles()).toEqual([])
  })

  it('moves a routine with the arrow keys on its handle, and the stored order follows', () => {
    mount()
    edit()
    act(() => { handles()[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })) })
    expect(stored()).toEqual(['Pull A', 'Push A', 'Legs A'])
    expect(names()).toEqual(['Pull A', 'Push A', 'Legs A'])
    // the ends cannot go further
    act(() => { handles()[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true })) })
    act(() => { handles()[2].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })) })
    expect(stored()).toEqual(['Pull A', 'Push A', 'Legs A'])
  })

  it('drags a routine by its handle to a new place', () => {
    mount()
    edit()
    layOut()
    const h = handles()[0]
    pointer(h, 'pointerdown', 30)
    pointer(h, 'pointermove', 100)
    // while held, the row follows and the one it passed slides up into the gap
    expect(rows()[0].style.transform).toBe('translateY(70px)')
    expect(rows()[1].style.transform).toBe('translateY(-68px)')
    pointer(h, 'pointermove', 170)
    pointer(h, 'pointerup', 170)
    expect(stored()).toEqual(['Pull A', 'Legs A', 'Push A'])
    expect(rows()[0].style.transform).toBe('')
  })

  // The live workout's list (1.4.6) has rows of every height: a passed row makes room for the
  // held one, its height plus the gap, not for the first row's.
  it('a row the held one passes slides by the held row\'s height', () => {
    mount()
    edit()
    const tops = [0, 128, 196]
    rows().forEach((row, i) => {
      const h = i === 0 ? 120 : 60
      row.getBoundingClientRect = () => ({ top: tops[i], bottom: tops[i] + h, height: h, left: 0, right: 300, width: 300 })
    })
    const h = handles()[1]
    pointer(h, 'pointerdown', 150)
    pointer(h, 'pointermove', 40)
    expect(rows()[0].style.transform).toBe('translateY(68px)')
    pointer(h, 'pointerup', 40)
    expect(stored()).toEqual(['Pull A', 'Push A', 'Legs A'])
  })

  it('a drag that ends where it started changes nothing, and a cancelled one neither', () => {
    mount()
    edit()
    layOut()
    const h = handles()[1]
    pointer(h, 'pointerdown', 98)
    pointer(h, 'pointermove', 110)
    pointer(h, 'pointerup', 110)
    expect(stored()).toEqual(['Push A', 'Pull A', 'Legs A'])
    pointer(h, 'pointerdown', 98)
    pointer(h, 'pointermove', 200)
    pointer(h, 'pointercancel', 200)
    expect(stored()).toEqual(['Push A', 'Pull A', 'Legs A'])
  })

  it('the Delete bar removes the ticked routine, days and all, and Undo puts it all back', () => {
    mount()
    edit()
    const week = useStore.getState().S.week
    click(host.querySelector('button[aria-label="Select Pull A"]'))
    click(button('Delete'))
    act(() => confirmSheet.mock.lastCall[0].onConfirm())
    expect(stored()).toEqual(['Push A', 'Legs A'])
    expect(useStore.getState().S.week).toEqual({})
    act(() => useUI.getState().runToastAction())
    expect(stored()).toEqual(['Push A', 'Pull A', 'Legs A'])
    expect(useStore.getState().S.week).toEqual(week)
  })

  it('leaves the grip out when there is nothing to reorder', () => {
    useStore.setState(s => ({ S: { ...s.S, routines: [routine('a', 'Only one')] } }))
    mount()
    edit()
    expect(handles()).toEqual([])
    expect(host.querySelector('[role="checkbox"]')).toBeTruthy()
  })

  it('New, in the pill, offers New routine and opens the editor on the new routine', () => {
    mount()
    click(button('New'))
    menuSheet.mock.lastCall[0].items[0].onClick()
    const created = useStore.getState().S.routines.at(-1)
    expect(created.name).toBe('New routine')
    expect(nav).toHaveBeenCalledWith('/plan/r/' + created.id)
  })
})

// 1.4.6 (owner, 2026-11-23: "why not just hold to move? and keep the Edit button too"): outside
// Edit a hold on a routine moves it like every list in the app; a tap still opens it, and the
// release of a hold opens nothing.
// 1.4.6's hold-to-move on the old Plan list; #1219 replaces that list (Edit grips only) and #1231
// brings a long-press drag to the new one, with its own tests.
describe.skip('hold to move, outside Edit', () => {
  const wrappers = () => [...host.querySelectorAll('.plan-routines [data-reorder-row]')]
  const layOutRows = () => wrappers().forEach((row, i) => {
    row.getBoundingClientRect = () => ({ top: i * 68, bottom: i * 68 + 60, height: 60, left: 0, right: 300, width: 300 })
  })
  const at = (el, type, y) => act(() => { el.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 4, button: 0, clientX: 40, clientY: y })) })

  it('a hold lifts the routine, dragging it down two places moves it there, and the release is no tap', () => {
    vi.useFakeTimers()
    try {
      mount()
      layOutRows()
      const row = rows()[0]
      at(row, 'pointerdown', 30)
      act(() => vi.advanceTimersByTime(400))
      expect(wrappers()[0].hasAttribute('data-held')).toBe(true)
      at(row, 'pointermove', 30 + 150)
      at(row, 'pointerup', 30 + 150)
      click(row)
      expect(stored()).toEqual(['Pull A', 'Legs A', 'Push A'])
      expect(nav).not.toHaveBeenCalled()
      expect(host.querySelector('[data-held]')).toBe(null)
    } finally { vi.useRealTimers() }
  })

  it('a short tap still opens the routine, and a finger that moves first scrolls instead', () => {
    vi.useFakeTimers()
    try {
      mount()
      layOutRows()
      const row = rows()[1]
      at(row, 'pointerdown', 100)
      at(row, 'pointermove', 125)
      act(() => vi.advanceTimersByTime(400))
      expect(host.querySelector('[data-held]')).toBe(null)
      at(row, 'pointerup', 125)
      vi.advanceTimersByTime(500)
      click(row)
      expect(nav).toHaveBeenCalledWith('/plan/r/b')
      expect(stored()).toEqual(['Push A', 'Pull A', 'Legs A'])
    } finally { vi.useRealTimers() }
  })
})
