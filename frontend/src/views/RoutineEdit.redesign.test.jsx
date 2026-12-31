// @vitest-environment happy-dom
// The routine page: its size under the name, chips that tell the exercises apart, the sets each
// muscle gets, and the routine's own actions behind ⋯.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const sheets = vi.hoisted(() => ({ exConfigSheet: vi.fn(), exercisePicker: vi.fn(), glyphPicker: vi.fn(), confirmSheet: vi.fn(), menuSheet: vi.fn(), printPlanSheet: vi.fn() }))
vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})) }))
vi.mock('../sheets.jsx', () => sheets)
vi.mock('../components/Media.jsx', () => ({ Thumb: () => null }))
vi.mock('../components/BodyMap.jsx', () => ({ default: () => null }))

import RoutineEdit from './RoutineEdit.jsx'
import { DEF, useStore } from '../store/useStore.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
let root, host
function mount(ex) {
  const S = structuredClone(DEF)
  S.routines = [{ id: 'r1', name: 'Push', prog: 'linear', ex }]
  useStore.setState({ S, user: null })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
  act(() => root.render(<MemoryRouter initialEntries={['/plan/r/r1']}><Routes><Route path="/plan/r/:id" element={<RoutineEdit />} /><Route path="*" element={<i id="gone" />} /></Routes></MemoryRouter>))
}
beforeEach(() => { localStorage.clear(); Object.values(sheets).forEach(m => m.mockReset()) })
afterEach(() => { act(() => root.unmount()); host.remove() })
const BENCH = { id: '0025', sets: 4, mode: 'reps', reps: 6, weight: 80 }
const ROW = { id: '0027', sets: 3, mode: 'reps', reps: 10, weight: 50 }
const menu = () => { act(() => host.querySelector('button[aria-label=More]').click()); return sheets.menuSheet.mock.calls.at(-1)[0].sections.flatMap(s => s.items) }

describe('the routine page', () => {
  it('says how much is in it', () => {
    mount([BENCH, { ...ROW, pyramid: [12, 10, 8, 6] }])
    expect(host.querySelector('.re-info').textContent).toBe('2 exercises · 8 sets')
  })

  it('tells the exercises apart with chips: a rule of their own and what is switched on', () => {
    mount([{ ...BENCH, prog: 'double', side: true, intensifier: { type: 'dropset', count: 1, pct: 20 }, warmupSets: 2 }, ROW])
    const rows = [...host.querySelectorAll('[data-routine-row]')].map(r => [...r.querySelectorAll('.re-chip')].map(c => c.textContent))
    expect(rows).toEqual([['Double progression', 'Per side', 'Warm-ups'], []])
  })

  it('counts the sets of each muscle', () => {
    mount([BENCH])
    const first = host.querySelector('.re-muscle')
    expect(first.textContent).toMatch(/^Chest.*sets?$/)
    expect(first.querySelector('i').style.width).toBe('100%')
  })

  it('keeps copy, share, print and delete behind ⋯', () => {
    mount([BENCH])
    expect(menu().map(i => [i.label, !!i.disabled])).toEqual([['Copy routine', false], ['Share with a friend', false], ['Print / Save as PDF', false], ['Delete routine', false]])
    act(() => menu()[0].onClick())
    expect(useStore.getState().S.routines).toHaveLength(2)
  })

  it('asks before it deletes, and does not share or print an empty routine', () => {
    mount([])
    expect(menu().map(i => !!i.disabled)).toEqual([false, true, true, false])
    act(() => menu()[3].onClick())
    expect(useStore.getState().S.routines).toHaveLength(1)
    act(() => sheets.confirmSheet.mock.calls[0][0].onConfirm())
    expect(useStore.getState().S.routines).toHaveLength(0)
    expect(host.querySelector('#gone')).toBeTruthy()
  })
})
