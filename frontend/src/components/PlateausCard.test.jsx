// @vitest-environment happy-dom
// The plateau view on Stats (O13): every lift stuck for three sessions or more.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useUI } from '../store/useUI.js'

const { PlateausCard } = await import('./PlateausCard.jsx')

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const BENCH = '0025', PULLUP = '0652'
const session = (d, id, w) => ({ d, routineIds: ['r1'], entries: [{ id, target: { sets: 3, reps: 5, weight: w }, sets: [5, 5, 3].map(r => ({ w, r, done: true })) }] })
const stuck = (id, w) => [1, 4, 7].map(n => session(`2026-11-0${n}`, id, w))
const S = (workouts, ex = [{ id: BENCH, sets: 3, reps: 5, weight: 100, prog: 'linear' }]) => ({ unit: 'kg', routines: [{ id: 'r1', name: 'Push', ex }], workouts })

let root, container
function mount(state) {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => root.render(<MemoryRouter><PlateausCard S={state} /></MemoryRouter>))
}
beforeEach(() => { useUI.setState({ sheets: [] }) })
afterEach(() => { act(() => root.unmount()); container.remove() })

describe('PlateausCard', () => {
  it('is not shown without a plateau', () => {
    mount(S([session('2026-11-01', BENCH, 100)]))
    expect(container.querySelector('[data-plateaus]')).toBeNull()
  })

  it('lists the lift with its misses, weight and routine; a tap opens its history', () => {
    mount(S(stuck(BENCH, 100)))
    const rows = [...container.querySelectorAll('[data-plateau]')]
    expect(rows).toHaveLength(1)
    expect(rows[0].textContent).toContain('3 missed sessions · 100 kg · Push')
    act(() => rows[0].querySelector('button').click())
    expect(useUI.getState().sheets).toHaveLength(1)
  })

  it('leaves out the weight of a bodyweight lift', () => {
    mount(S(stuck(PULLUP, 0), [{ id: PULLUP, sets: 3, reps: 5, weight: 0, prog: 'linear' }]))
    expect(container.querySelector('[data-plateau]').textContent).toContain('3 missed sessions · Push')
  })

  it('has one way in per lift, its history, and no AI Coach button', () => {
    mount(S(stuck(BENCH, 100)))
    const row = container.querySelector('[data-plateau]')
    expect(row.querySelectorAll('button')).toHaveLength(1)
    expect(row.querySelector('[data-plateau-coach]')).toBeNull()
  })
})

describe('PlateausCard: rising effort at the same load (R1)', () => {
  // Every rep hit at 100 kg, rated harder each time: not stalled, but each session cost more.
  const rated = (d, effort, w = 100) => ({ d, routineIds: ['r1'], entries: [{ id: BENCH, target: { sets: 3, reps: 5, weight: w }, sets: [5, 5, 5].map(r => ({ w, r, done: true, ...effort })) }] })
  const creeping = [rated('2026-11-01', { rir: 3 }), rated('2026-11-04', { rir: 2 }), rated('2026-11-07', { rir: 0 })]

  it('shows the lift with its effort, weight, reps and routine, and says why when nothing has stalled', () => {
    mount(S(creeping))
    expect(container.querySelector('[data-plateaus]').textContent).toContain('The same weight and reps felt harder three sessions in a row.')
    const rows = [...container.querySelectorAll('[data-effort-creep]')]
    expect(rows).toHaveLength(1)
    expect(rows[0].textContent).toContain('Getting harder at the same weight: RIR 3 → 2 → 0 · 100 kg × 5 · Push')
    expect(container.querySelector('[data-plateau]')).toBeNull()
    act(() => rows[0].querySelector('button').click())
    expect(useUI.getState().sheets).toHaveLength(1)
  })

  it('speaks RPE to a profile that rates in RPE', () => {
    mount({ ...S([rated('2026-11-01', { rpe: 7 }), rated('2026-11-04', { rpe: 8 }), rated('2026-11-07', { rpe: 10 })]), effort: 'rpe' })
    expect(container.querySelector('[data-effort-creep]').textContent).toContain('RPE 7 → 8 → 10')
  })

  it('sits under a stalled lift, with the stalled heading kept', () => {
    const ex = [{ id: BENCH, sets: 3, reps: 5, weight: 100, prog: 'linear' }, { id: PULLUP, sets: 3, reps: 5, weight: 0, prog: 'linear' }]
    const workouts = creeping.map(w => ({ ...w, entries: [...w.entries, ...session(w.d, PULLUP, 0).entries] }))
    mount(S(workouts, ex))
    expect(container.querySelector('[data-plateaus]').textContent).toContain('Missed the target at the same weight for three sessions or more in a row.')
    expect(container.querySelectorAll('[data-plateau]')).toHaveLength(1)
    expect(container.querySelector('[data-effort-creep]').textContent).toContain('RIR 3 → 2 → 0 · 100 kg × 5')
  })

  it('stays hidden when the same sessions were never rated', () => {
    mount(S([rated('2026-11-01', {}), rated('2026-11-04', {}), rated('2026-11-07', {})]))
    expect(container.querySelector('[data-plateaus]')).toBeNull()
  })
})
