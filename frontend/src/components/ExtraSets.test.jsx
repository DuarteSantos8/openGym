// @vitest-environment happy-dom
// The extra-set editor: choosing an exercise, saving without a workout, editing and deleting,
// and refusing to run beside an active session. The model itself is covered in lib/extra-sets.test.js.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { _setLangState } from '../lib/i18n-core.ts'
import { EXIDX } from '../lib/exercises.ts'
import { ExtraSetsSheet } from './ExtraSets.jsx'

const root = []
let cb = null
const picker = { close: vi.fn() }
const pickExercise = fn => { cb = fn; return picker }
const ex = EXIDX['0025']
const S = extraLogs => ({ ...structuredClone(DEF), workouts: [], extraLogs })
const render = el => {
  const host = document.createElement('div'); document.body.appendChild(host)
  const r = createRoot(host); root.push(r); act(() => r.render(el)); return host
}
const clickText = (host, text) => {
  const b = [...host.querySelectorAll('button')].find(x => (x.textContent || '').includes(text))
  if (!b) throw new Error('missing button ' + text)
  act(() => b.click())
}
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  useStore.setState({ S: S({}), config: null, user: null })
  useUI.setState({ sheets: [], toastMsg: '' })
  _setLangState('en', null, null, null)
  document.body.innerHTML = ''
  cb = null; picker.close.mockReset()
})
afterEach(() => { act(() => root.splice(0).forEach(r => r.unmount())) })

describe('logging extra sets', () => {
  it('saves a block without creating a workout, with a stable id', async () => {
    const close = vi.fn()
    const host = render(<ExtraSetsSheet day="2026-11-02" close={close} pickExercise={pickExercise} />)
    expect(host.textContent).toContain('A few sets outside a workout')
    clickText(host, 'Choose exercise')
    act(() => cb(ex))
    expect(host.textContent).toContain('Barbell Bench Press')
    const saveBefore = [...host.querySelectorAll('button')].find(b => (b.textContent || '').includes('Save'))
    expect(saveBefore.disabled).toBe(true)
    act(() => host.querySelector('[role="checkbox"]').click())
    clickText(host, 'Save')
    const logs = useStore.getState().S.extraLogs
    const ids = Object.keys(logs)
    expect(ids).toHaveLength(1)
    expect(logs[ids[0]]).toMatchObject({ d: '2026-11-02', exId: '0025', sets: [{ w: 0, r: 8 }] })
    expect(useStore.getState().S.workouts).toEqual([])
    expect(close).toHaveBeenCalled()
    expect(useUI.getState().toastMsg).toBe('Extra sets saved')
  })

  it('refuses the sheet while a workout is active', async () => {
    useStore.setState({ S: { ...S({}), active: { id: 'live', d: '2026-11-02', entries: [] } } })
    const host = render(<ExtraSetsSheet day="2026-11-02" close={vi.fn()} pickExercise={pickExercise} />)
    expect(host.textContent).toContain('Finish your current workout first')
    const save = [...host.querySelectorAll('button')].find(b => (b.textContent || '').includes('Save'))
    expect(save.disabled).toBe(true)
  })

  it('uses the workout stepper and check controls', async () => {
    const host = render(<ExtraSetsSheet day="2026-11-02" close={vi.fn()} pickExercise={pickExercise} />)
    clickText(host, 'Choose exercise')
    act(() => cb(ex))
    expect(host.textContent).toContain('Weight (kg)')
    expect(host.textContent).toContain('Reps')
    expect(host.querySelector('.extra-set-row .stp.w .num')).toBeTruthy()
    expect(host.querySelector('.extra-set-row .stp.r .num')).toBeTruthy()
    expect(host.querySelector('.extra-set-row [role="checkbox"]')).toBeTruthy()
    expect(host.textContent).not.toContain('Per side')
  })

  it('shows L/R rows and a check per side for a unilateral exercise, with no toggle', async () => {
    const host = render(<ExtraSetsSheet day="2026-11-02" close={vi.fn()} pickExercise={pickExercise} />)
    clickText(host, 'Choose exercise')
    act(() => cb(EXIDX['1048']))
    expect(host.textContent).not.toContain('Per side')
    expect(host.querySelectorAll('.extra-set-row .setrow.side')).toHaveLength(2)
    expect(host.querySelectorAll('.extra-set-row .stp.w .num')).toHaveLength(2)
    expect(host.querySelectorAll('.extra-set-row .stp.r .num')).toHaveLength(2)
    expect(host.querySelectorAll('.extra-set-row [role="checkbox"]')).toHaveLength(2)
  })

  it('removes a block with a stamped empty entry and leaves workouts alone', async () => {
    useStore.setState({ S: { ...S({ x: { d: '2026-11-02', exId: '0025', sets: [{ w: 60, r: 8 }], _ts: 1 } }), workouts: [] } })
    const host = render(<ExtraSetsSheet id="x" close={vi.fn()} />)
    clickText(host, 'Remove')
    expect(useStore.getState().S.extraLogs.x).toEqual({ _ts: expect.any(Number) })
    expect(useStore.getState().S.workouts).toEqual([])
  })

  it('shows the saved fallback for a deleted custom exercise', async () => {
    useStore.setState({ S: S({ x: { d: '2026-11-02', exId: 'gone', n: 'Pull-up bar at home', sets: [{ r: 8 }], _ts: 1 } }) })
    const host = render(<ExtraSetsSheet id="x" close={vi.fn()} />)
    expect(host.textContent).toContain('Pull-up bar at home')
  })
})
