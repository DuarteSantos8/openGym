// @vitest-environment happy-dom
// "Edit for today" (1.4.8, lib/day-edit.ts): the routine editor at /plan/r/:id/day/:iso works on
// that date's copy. Replace, move, remove and Reset change S.dayEdits; the routine stays as saved.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const sheets = vi.hoisted(() => ({
  exConfigSheet: vi.fn(), exercisePicker: vi.fn(), glyphPicker: vi.fn(), confirmSheet: vi.fn(),
}))
vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})) }))
vi.mock('../sheets.jsx', () => sheets)
vi.mock('../components/Media.jsx', () => ({ Thumb: () => null }))
vi.mock('../components/BodyMap.jsx', () => ({ default: () => null }))

import RoutineEdit from './RoutineEdit.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { EXIDX } from '../lib/exercises.ts'
import { todayISO } from '../lib/format.ts'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const clone = value => JSON.parse(JSON.stringify(value))
const BENCH = '0025', DB_BENCH = '0289', ROW = '0027'
const bench = { id: BENCH, sets: 4, mode: 'reps', reps: 6, weight: 80 }
const row = { id: ROW, sets: 3, mode: 'reps', reps: 10, weight: 50 }
const DAY = todayISO()
let root, host, picker

function mount(path = `/plan/r/r1/day/${DAY}`) {
  const S = clone(DEF)
  S.routines = [{ id: 'r1', name: 'Push', emoji: 'dumbbell', note: 'slow eccentrics', ex: [clone(bench), clone(row)] }]
  useStore.setState({ S, user: null })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => root.render(<MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/plan/r/:id" element={<RoutineEdit />} />
    <Route path="/plan/r/:id/day/:iso" element={<RoutineEdit />} />
  </Routes></MemoryRouter>))
}
const st = () => useStore.getState().S
const dayEx = () => st().dayEdits?.[DAY]?.r1?.ex
const resetBtn = () => [...host.querySelectorAll('button')].find(b => b.textContent === 'Reset to routine')

beforeEach(() => {
  localStorage.clear()
  Object.values(sheets).forEach(mock => mock.mockReset())
  picker = { close: vi.fn() }
  sheets.exercisePicker.mockImplementation(() => picker)
  useUI.setState({ toastMsg: '', toastAction: null })
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

describe('RoutineEdit day mode', () => {
  it('shows the exercises and says it is for this date only, without the routine\'s own settings', () => {
    mount()
    expect(host.querySelectorAll('[data-routine-row]')).toHaveLength(2)
    expect(host.querySelector('[data-day-edit]').textContent).toContain('The routine stays as it is.')
    expect(host.querySelector('[data-routine-note]')).toBeNull()
    expect(host.textContent).not.toContain('Delete routine')
    expect(resetBtn()).toBeUndefined()
  })

  it('a replace lands in the day\'s copy; the routine keeps its exercises', () => {
    mount()
    act(() => host.querySelector('[data-routine-row] .item .tap-main').click())
    act(() => sheets.exConfigSheet.mock.calls[0][6]())
    act(() => sheets.exercisePicker.mock.calls[0][0](EXIDX[DB_BENCH], true))
    expect(dayEx()).toEqual([{ ...bench, id: DB_BENCH }, row])
    expect(st().routines[0].ex).toEqual([bench, row])
    expect(host.querySelector('[data-day-edit]').textContent).toContain('edited for today')
    expect(resetBtn()).toBeTruthy()
  })

  it('moving and removing are for the day too, and Undo puts the day back', () => {
    mount()
    act(() => host.querySelector('[data-routine-row] .re-down').click())
    expect(dayEx().map(e => e.id)).toEqual([ROW, BENCH])
    act(() => host.querySelector('[data-routine-row] .item .tap-main').click())
    act(() => sheets.exConfigSheet.mock.calls[0][3]())   // the sheet's Remove
    expect(dayEx().map(e => e.id)).toEqual([BENCH])
    expect(useUI.getState().toastMsg).toMatch(/^“.+” is out, just for this day\.$/)
    act(() => useUI.getState().toastAction.run())
    expect(dayEx().map(e => e.id)).toEqual([ROW, BENCH])
    expect(st().routines[0].ex).toEqual([bench, row])
  })

  it('Undo puts back only the removed exercise once something else changed (data-dayedit-undo-wipes-later-edits)', () => {
    mount()
    act(() => [...host.querySelectorAll('[data-routine-row] .item .tap-main')][1].click())
    act(() => sheets.exConfigSheet.mock.calls[0][3]())
    const undo = useUI.getState().toastAction.run
    act(() => host.querySelector('[data-routine-row] .item .tap-main').click())
    act(() => sheets.exConfigSheet.mock.calls[1][2]({ ...bench, reps: 5 }))
    act(() => undo())
    expect(dayEx().map(e => [e.id, e.reps])).toEqual([[BENCH, 5], [ROW, 10]])
  })

  it('Undo after Reset to routine does not put the exercise in twice', () => {
    mount()
    act(() => host.querySelector('[data-routine-row] .item .tap-main').click())
    act(() => sheets.exConfigSheet.mock.calls[0][3]())
    const undo = useUI.getState().toastAction.run
    act(() => resetBtn().click())
    act(() => undo())
    expect(dayEx()).toBeUndefined()
    expect(host.querySelectorAll('[data-routine-row]')).toHaveLength(2)
  })

  it('the sheets say what they do is for the day', () => {
    mount()
    act(() => host.querySelector('[data-routine-row] .item .tap-main').click())
    expect(sheets.exConfigSheet.mock.calls[0][8].removeLabel).toBe('Remove for this day')
    act(() => host.querySelector('.routine-ex-h button').click())
    act(() => sheets.exercisePicker.mock.calls[0][0](EXIDX[DB_BENCH], false))
    expect(sheets.exConfigSheet.mock.calls[1][7]).toBe('Add for this day')
  })

  it('an add says it is for the day, and Reset to routine goes back to the routine', () => {
    mount()
    act(() => host.querySelector('.routine-ex-h button').click())
    act(() => sheets.exercisePicker.mock.calls[0][0](EXIDX[DB_BENCH], true))
    expect(dayEx().map(e => e.id)).toEqual([BENCH, ROW, DB_BENCH])
    // no toast over the picker's list: its Done button counts, from the day's own copy
    expect(useUI.getState().toastMsg).toBe('')
    const opts = sheets.exercisePicker.mock.calls[0][1]
    expect(opts.title).toBe('Add for this day')
    expect(opts.into.ids(st())).toEqual([BENCH, ROW, DB_BENCH])
    act(() => resetBtn().click())
    expect(dayEx()).toBeUndefined()
    expect(resetBtn()).toBeUndefined()
    expect(host.querySelectorAll('[data-routine-row]')).toHaveLength(2)
    expect(useUI.getState().toastMsg).toBe('Back to the routine as saved.')
  })

  it('the plain editor still edits the routine', () => {
    mount('/plan/r/r1')
    act(() => host.querySelector('[data-routine-row] .re-down').click())
    expect(st().routines[0].ex.map(e => e.id)).toEqual([ROW, BENCH])
    expect(st().dayEdits).toBeUndefined()
  })
})
