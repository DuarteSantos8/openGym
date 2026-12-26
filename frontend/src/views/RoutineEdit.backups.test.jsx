// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const sheets = vi.hoisted(() => ({
  exConfigSheet: vi.fn(),
  exercisePicker: vi.fn(),
  glyphPicker: vi.fn(),
  confirmSheet: vi.fn(),
  supersetSheet: vi.fn(),
  printPlanSheet: vi.fn(),
  routineBackupsSheet: vi.fn(),
}))
vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})) }))
vi.mock('../sheets.jsx', () => sheets)
vi.mock('../components/Media.jsx', () => ({ Thumb: () => null }))
vi.mock('../components/BodyMap.jsx', () => ({ default: () => null }))

import RoutineEdit from './RoutineEdit.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { EXIDX } from '../lib/exercises.ts'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
let root, host

function mount() {
  const S = JSON.parse(JSON.stringify(DEF))
  S.routines = [{
    id: 'r1',
    name: 'Push',
    emoji: 'dumbbell',
    ex: [
      { id: '0025', sets: 3, mode: 'reps', reps: 8, weight: 60, subs: ['0047', '0289'] },
      { id: '0027', sets: 3, mode: 'reps', reps: 10, weight: 50 },
    ],
  }]
  useStore.setState({ S, user: null })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => root.render(<MemoryRouter initialEntries={['/plan/r/r1']}><Routes><Route path="/plan/r/:id" element={<RoutineEdit />} /></Routes></MemoryRouter>))
}

beforeEach(() => {
  localStorage.clear()
  Object.values(sheets).forEach(m => m.mockReset())
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

describe('RoutineEdit — backup indicator button', () => {
  it('shows a Backups button only on rows with backups and opens the backups sheet directly', () => {
    mount()
    const rows = [...host.querySelectorAll('[data-routine-row]')]
    const btn0 = rows[0].querySelector('.re-backup')
    const btn1 = rows[1].querySelector('.re-backup')
    expect(btn0).toBeTruthy()
    expect(btn0.querySelector('.swap-count').textContent).toBe('2')
    expect(btn1).toBeNull()

    act(() => btn0.click())
    expect(sheets.routineBackupsSheet).toHaveBeenCalledOnce()
    const [exArg, slotArg, routineArg, onChange] = sheets.routineBackupsSheet.mock.calls[0]
    expect(exArg.id).toBe('0025')
    expect(slotArg.subs).toEqual(['0047', '0289'])
    expect(routineArg.id).toBe('r1')

    act(() => onChange(['0047'], { '0047': { mode: 'reps', sets: 4, reps: 10, weight: 25 } }))
    const updated = useStore.getState().S.routines[0].ex[0]
    expect(updated.subs).toEqual(['0047'])
    expect(updated.subCfg['0047']).toMatchObject({ sets: 4, reps: 10, weight: 25 })
    expect(EXIDX['0047']).toBeTruthy()
  })

  it('leaves the row untouched and closes the sheet if another exercise moved into its slot', () => {
    const close = vi.fn()
    sheets.routineBackupsSheet.mockReturnValue({ close })
    mount()
    act(() => host.querySelector('[data-routine-row] .re-backup').click())
    const onChange = sheets.routineBackupsSheet.mock.calls[0][3]
    useStore.setState(s => ({
      S: {
        ...s.S,
        routines: s.S.routines.map(rt => ({ ...rt, ex: [rt.ex[1], rt.ex[0]] })),
      },
    }))
    act(() => onChange(['0047'], {}))
    expect(useStore.getState().S.routines[0].ex[0].id).toBe('0027')
    expect(useStore.getState().S.routines[0].ex[0].subs).toBeUndefined()
    expect(close).toHaveBeenCalledOnce()

    useStore.setState(s => ({
      S: { ...s.S, routines: s.S.routines.map(rt => ({ ...rt, ex: [] })) },
    }))
    act(() => onChange(['0047'], {}))
    expect(close).toHaveBeenCalledTimes(2)
  })
})
