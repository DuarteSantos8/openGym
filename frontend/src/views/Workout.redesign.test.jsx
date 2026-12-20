// @vitest-environment happy-dom
// Redesign step 3 (workout logging) on the one-exercise page: the How-to card, the Last column
// lined up with last time's work sets, the Note · Plates · Swap · More row under the sets, a
// wide Add set, and the Up next card. The list view keeps its rows as they were.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Workout from './Workout.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'

vi.mock('../lib/sound.js', () => ({ beep: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn(), restOver: vi.fn() }))
vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})) }))
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const clone = value => JSON.parse(JSON.stringify(value))
const BENCH = '0025', SQUAT = '0043'
let root, container
beforeEach(() => { useUI.setState({ sheets: [], toastMsg: '', toastAction: null, timer: null, work: null }) })
afterEach(() => {
  if (root) act(() => root.unmount())
  container?.remove()
  root = container = null
  useUI.getState().stopRest()
  useUI.getState().dismissToast()
})

function mount({ view = 'cards', history = true, patch = {}, entries } = {}) {
  const S = clone(DEF)
  Object.assign(S, { unit: 'kg', workoutView: view }, patch)
  if (history) S.workouts = [{ id: 'w1', d: '2026-10-01', name: 'Push', entries: [{ id: BENCH, sets: [{ w: 60, r: 8, done: true }, { w: 60, r: 7, done: true }] }] }]
  S.active = { id: 'a', d: '2026-10-09', start: Date.now(), routineId: null, name: 'Push', bw: null, cur: 0, workoutView: view, entries: [
    { id: BENCH, target: { mode: 'reps', sets: 3, reps: 8 }, sets: [{ w: 60, r: 8, done: false }, { w: 60, r: 8, done: false }, { w: 60, r: 8, done: false }] },
    { id: SQUAT, target: { mode: 'reps', sets: 2, reps: 5 }, sets: [{ w: 100, r: 5, done: false }, { w: 100, r: 5, done: false }] },
  ] }
  if (entries) S.active.entries = entries(S.active.entries)
  useStore.setState({ S, user: null })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => root.render(<MemoryRouter><Workout /></MemoryRouter>))
}
const sheetTitles = () => useUI.getState().sheets.map(s => s.title || '')

describe('workout logging (redesign step 3)', () => {
  it('promotes just the next open set and supports undo without leaving the list', () => {
    mount({ view: 'list', patch: { restSec: 90 } })
    const current = () => container.querySelector('.wl-unit.cur .iv-set-action')
    const first = current()
    expect(first?.textContent).toContain('Complete set')
    expect(first.getAttribute('aria-label')).toMatch(/^Set 1 done.*Complete set$/)
    expect(first.getAttribute('aria-checked')).toBe('false')
    act(() => first.click())
    expect(first.isConnected).toBe(true)
    expect(first.getAttribute('aria-checked')).toBe('true')
    expect(current().getAttribute('aria-label')).toMatch(/^Set 2 done/)
    expect(useUI.getState().timer?.forSet).toBe(0)
    expect(useUI.getState().toastAction?.label).toBe('Undo')
    act(() => useUI.getState().toastAction.run())
    expect(current()).toBe(first)
    expect(useUI.getState().timer).toBeNull()
    expect(useStore.getState().S.active.entries[0].sets[0]).toEqual({ w: 60, r: 8, done: false })
  })
  it('retires an earlier set’s undo when the completion dialog takes over', () => {
    mount({ view: 'list', entries: es => [{ ...es[0], sets: es[0].sets.slice(0, 2) }] })
    const complete = () => act(() => container.querySelector('.iv-set-action').click())
    complete()
    expect(useUI.getState().toastAction?.label).toBe('Undo')
    complete()
    expect(useUI.getState().sheets).toHaveLength(1)
    expect(useUI.getState().toastAction).toBeNull()
  })
  it('puts a pause control in the live header, and resumes the same session', () => {
    mount({ view: 'list' })
    act(() => container.querySelector('.whdr [aria-label="Pause workout"]').click())
    expect(useStore.getState().S.active.pausedAt).toBeGreaterThan(0)
    act(() => container.querySelector('.whdr [aria-label="Resume workout"]').click())
    expect(useStore.getState().S.active.pausedAt).toBeUndefined()
    expect(useStore.getState().S.active.id).toBe('a')
  })
  it('previews the next unfinished exercise in the list and opens its set controls', () => {
    mount({ view: 'list', entries: es => [es[0], { ...es[1], sets: es[1].sets.map(x => ({ ...x, done: true })) }, es[1]] })
    const up = container.querySelector('.wl-unit.cur .upnext')
    expect(up?.textContent).toMatch(/Up next.*Squat.*2 sets/)
    act(() => up.click())
    expect(useStore.getState().S.active.cur).toBe(2)
    expect(container.querySelector('.wl-unit.cur .upnext')?.textContent).toMatch(/3 sets/)
  })

  it('lines last time’s work sets up with today’s rows, and leaves a row with no match empty', () => {
    mount()
    expect(container.querySelector('.sethead .last-sp')?.textContent).toBe('Last')
    expect([...container.querySelectorAll('.setrow .last')].map(e => e.textContent)).toEqual(['60×8', '60×7', ''])
  })
  it('has no Last column without a last time', () => {
    mount({ history: false })
    expect(container.querySelector('.setrow .last')).toBeNull()
    expect(container.querySelector('.sethead .last-sp')).toBeNull()
  })
  it('puts How to do it, the action row and a wide Add set on the page', () => {
    mount()
    expect(container.querySelector('.howto')?.textContent).toContain('How to do it')
    const acts = [...container.querySelectorAll('.wk-acts button')]
    expect(acts.map(b => b.textContent || b.getAttribute('aria-label'))).toEqual(['Note', 'Plates', 'Swap', 'Exercise options'])
    expect(container.querySelector('.wk-add.wk-add-wide')).not.toBeNull()
  })
  it('the action row and How-to open their sheets', () => {
    mount()
    const before = useUI.getState().sheets.length
    act(() => container.querySelector('.howto').click())
    expect(useUI.getState().sheets.length).toBe(before + 1)
    act(() => useUI.getState().closeAll())
    act(() => [...container.querySelectorAll('.wk-acts button')][0].click())
    expect(useUI.getState().sheets.length).toBe(before + 1)
    act(() => useUI.getState().closeAll())
    act(() => [...container.querySelectorAll('.wk-acts button')].at(-1).click())
    expect(useUI.getState().sheets.length).toBe(before + 1)
    expect(sheetTitles().length).toBeGreaterThan(0)
  })
  it('Up next names the next exercise and its sets, and goes there', () => {
    mount()
    const up = container.querySelector('.upnext')
    expect(up.textContent).toContain('Up next')
    expect(up.textContent).toMatch(/2 sets/)
    act(() => up.click())
    expect(useStore.getState().S.active.cur).toBe(1)
    expect(container.querySelector('.upnext')).toBeNull()   // the last page has nothing up next
  })
  it('with Skip completed on, Up next names the exercise Next actually opens', () => {
    const DIPS = '0251'
    mount({ patch: { skipCompleted: true }, entries: es => [es[0], { ...es[1], sets: es[1].sets.map(x => ({ ...x, done: true })) },
      { id: DIPS, target: { mode: 'reps', sets: 1, reps: 10 }, sets: [{ w: 0, r: 10, done: false }] }] })
    const up = container.querySelector('.upnext')
    expect(up.textContent).toMatch(/1 set\b/)
    act(() => up.click())
    expect(useStore.getState().S.active.cur).toBe(2)
  })
  it('Up next counts a left/right set as two, as the workout does', () => {
    mount({ entries: es => [es[0], { ...es[1], sets: [{ w: 20, r: 20, done: false, sides: { L: { w: 20, r: 10, done: false }, R: { w: 20, r: 10, done: false } } }] }] })
    expect(container.querySelector('.upnext').textContent).toMatch(/2 sets/)
  })
  it('keeps last time’s numbers left to right inside the Last column', () => {
    mount()
    expect(container.querySelector('.setrow .last bdi')?.getAttribute('dir')).toBe('ltr')
  })
  it('the list view keeps its rows as they were', () => {
    mount({ view: 'list' })
    expect(container.querySelector('.howto')).toBeNull()
    expect(container.querySelector('.wk-acts')).toBeNull()
    expect(container.querySelector('.setrow .last')).toBeNull()
  })
})
