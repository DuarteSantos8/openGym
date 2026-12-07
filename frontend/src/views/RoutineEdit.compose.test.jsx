// @vitest-environment happy-dom
// Compose for me (O14) in the routine editor: offered for an empty routine and one on the clock,
// not a regular one; an empty routine becomes intervals at once, a full one asks before its
// exercises are replaced and keeps its own circuit, name and rest.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})) }))
vi.mock('../sheets.jsx', () => ({ exConfigSheet: vi.fn(), exercisePicker: vi.fn(), glyphPicker: vi.fn(), confirmSheet: vi.fn(), printPlanSheet: vi.fn(), supersetSheet: vi.fn() }))
vi.mock('../components/Media.jsx', () => ({ Thumb: () => null }))
vi.mock('../components/BodyMap.jsx', () => ({ default: () => null }))
vi.mock('../components/IntervalComposer.jsx', () => ({ intervalComposerSheet: vi.fn() }))

import RoutineEdit from './RoutineEdit.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { confirmSheet } from '../sheets.jsx'
import { intervalComposerSheet } from '../components/IntervalComposer.jsx'
import { circuitOf, restoreRegular } from '../lib/circuit.js'
import { cleanupSg } from '../lib/history.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
let root, host
const IDS = ['3948', '0662', '0463', '1160']

function mount(ex) {
  const S = JSON.parse(JSON.stringify(DEF))
  S.routines = [{ id: 'r1', name: 'Quick one', emoji: 'dumbbell', ex }]
  useStore.setState({ S, user: null })
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
  act(() => root.render(<MemoryRouter initialEntries={['/plan/r/r1']}><Routes><Route path="/plan/r/:id" element={<RoutineEdit />} /></Routes></MemoryRouter>))
}
const composeRow = () => [...host.querySelectorAll('button, [role="button"], .lrow')].find(b => b.textContent.includes('Compose for me'))
const routine = () => useStore.getState().S.routines[0]
const compose = ids => { act(() => composeRow().click()); act(() => intervalComposerSheet.mock.calls.at(-1)[0](ids)) }

beforeEach(() => { vi.clearAllMocks() })
afterEach(() => { act(() => root.unmount()); host.remove() })

describe('RoutineEdit: Compose for me', () => {
  it('is not offered for a regular routine', () => {
    mount([{ id: '0025', sets: 3, mode: 'reps', reps: 5, weight: 80 }])
    expect(composeRow()).toBeUndefined()
  })

  it('fills an empty routine as one interval group, without asking', () => {
    mount([])
    compose(IDS)
    expect(confirmSheet).not.toHaveBeenCalled()
    const ex = routine().ex
    expect(ex.map(e => e.id)).toEqual(IDS)
    expect(new Set(ex.map(e => e.sg)).size).toBe(1)
    expect(circuitOf(ex, ex.map((_, i) => i)).mode).toBe('intervals')
  })

  it('asks before replacing, then keeps the circuit, its name and rest', () => {
    const cfg = { mode: 'circuit', rounds: 4, gap: 30 }
    mount([{ id: '0025', sets: 4, sg: 'sgA', sgName: 'Finisher', sgRest: 90, sgCircuit: cfg }, { id: '0043', sets: 4, sg: 'sgA', sgCircuit: cfg }])
    compose(IDS)
    expect(routine().ex.map(e => e.id)).toEqual(['0025', '0043'])
    expect(confirmSheet).toHaveBeenCalledOnce()
    act(() => confirmSheet.mock.calls[0][0].onConfirm())
    const ex = routine().ex
    expect(ex.map(e => e.id)).toEqual(IDS)
    expect(ex.every(e => e.sg === 'sgA')).toBe(true)
    expect(circuitOf(ex, ex.map((_, i) => i))).toMatchObject({ mode: 'circuit', rounds: 4, gap: 30 })
    expect(ex[0].sgName).toBe('Finisher')
    expect(ex.every(e => e.sets === 4)).toBe(true)
  })

  it('gives each exercise its own sets back when the routine goes Regular again', () => {
    mount([])
    compose(IDS)
    const own = routine().ex.map(e => e.preType?.sets)
    expect(own.every(n => n > 0 && n < 8)).toBe(true)
    expect(routine().ex.every(e => e.sets === 8)).toBe(true) // default intervals: 8 rounds
    // What Routine type → Regular does (pickRoutineType).
    act(() => useStore.getState().update(s => { const ex = s.routines[0].ex; restoreRegular(ex); cleanupSg(ex) }))
    const ex = routine().ex
    expect(ex.map(e => e.sets)).toEqual(own)
    expect(ex.every(e => !e.sg && !e.sgCircuit)).toBe(true)
  })

  it('asks the composer for no more exercises than an EMOM runs', () => {
    const cfg = { mode: 'emom', every: 60, count: 4 }
    mount([{ id: '0025', sets: 4, sg: 'sgA', sgCircuit: cfg }])
    act(() => composeRow().click())
    expect(intervalComposerSheet.mock.calls[0][1]).toEqual({ max: 4 })
    act(() => root.unmount()); host.remove()
    mount([])
    act(() => composeRow().click())
    expect(intervalComposerSheet.mock.calls[1][1]).toEqual({ max: undefined })
  })

  it('leaves the routine alone when the replace is cancelled', () => {
    const cfg = { mode: 'amrap' }
    mount([{ id: '0025', sets: 1, sg: 'sgA', sgCircuit: cfg }])
    compose(IDS)
    expect(routine().ex.map(e => e.id)).toEqual(['0025'])
  })
})
