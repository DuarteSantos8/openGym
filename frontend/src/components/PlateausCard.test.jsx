// @vitest-environment happy-dom
// The plateau view on Stats (O13): every lift stuck for three sessions or more.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useUI } from '../store/useUI.js'

const gate = vi.hoisted(() => ({ ok: false }))
vi.mock('../lib/use-coach-gate.js', () => ({ useCoachGate: () => ({ known: true, ok: gate.ok }) }))
const { PlateausCard } = await import('./PlateausCard.jsx')

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const BENCH = '0025', PULLUP = '0652'
const session = (d, id, w) => ({ d, routineIds: ['r1'], entries: [{ id, target: { sets: 3, reps: 5, weight: w }, sets: [5, 5, 3].map(r => ({ w, r, done: true })) }] })
const stuck = (id, w) => [1, 4, 7].map(n => session(`2026-11-0${n}`, id, w))
const S = (workouts, ex = [{ id: BENCH, sets: 3, reps: 5, weight: 100, prog: 'linear' }]) => ({ unit: 'kg', routines: [{ id: 'r1', name: 'Push', ex }], workouts })

let root, container
function Coach() { return <div data-coach>{useLocation().state?.coachStarter}</div> }
function mount(state) {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => root.render(<MemoryRouter><Routes>
    <Route path="/" element={<PlateausCard S={state} />} />
    <Route path="/coach" element={<Coach />} />
  </Routes></MemoryRouter>))
}
beforeEach(() => { gate.ok = false; useUI.setState({ sheets: [] }) })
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

  it('offers the Coach only when it is available, with a question about that lift', () => {
    mount(S(stuck(BENCH, 100)))
    expect(container.querySelector('[data-plateau-coach]')).toBeNull()
    act(() => root.unmount()); container.remove()
    gate.ok = true
    mount(S(stuck(BENCH, 100)))
    act(() => container.querySelector('[data-plateau-coach]').click())
    expect(container.querySelector('[data-coach]').textContent).toMatch(/^My .+ has stalled\. What should I change\?$/)
  })
})
