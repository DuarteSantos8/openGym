// @vitest-environment happy-dom
// The routine's row shows the weight Start opens at (#1985). The sheet behind it holds the slot's
// own, so it says the other one too: a weight changed on its own does not move what comes next.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import RoutineEdit from './views/RoutineEdit.jsx'
import { DEF, useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'

vi.mock('./lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})), appBase: () => '/' }))
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const BENCH = '0025'
let mounted
const render = node => {
  const el = document.createElement('div')
  document.body.appendChild(el)
  const root = createRoot(el)
  act(() => root.render(node))
  mounted.push(() => { act(() => root.unmount()); el.remove() })
  return el
}
const slot = () => useStore.getState().S.routines[0].ex[0]
beforeEach(() => {
  mounted = []; localStorage.clear(); useUI.setState({ sheets: [] })
  const S = JSON.parse(JSON.stringify(DEF))
  S.routines = [{ id: 'r', name: 'R', ex: [{ id: BENCH, sets: 3, reps: 5, weight: 70, mode: 'reps', prog: 'linear' }] }]
  S.workouts = [{ id: 'w', d: '2026-12-01', start: Date.parse('2026-12-01'), end: Date.parse('2026-12-01') + 1, routineId: 'r', name: 'R', entries: [{ id: BENCH, rid: 'r',
    planned: { sets: 3, reps: 5, weight: 70 }, target: { id: BENCH, sets: 3, reps: 5, mode: 'reps', weight: 77.5 }, sets: [1, 2, 3].map(() => ({ w: 77.5, r: 5, done: true })) }] }]
  useStore.setState({ S, user: null })
})
afterEach(() => { mounted.reverse().forEach(f => f()) })

it('says what Start opens at where the slot holds another weight, also after an edit of the weight alone', () => {
  const page = render(<MemoryRouter initialEntries={['/plan/r/r']}><Routes><Route path="/plan/r/:id" element={<RoutineEdit />} /></Routes></MemoryRouter>)
  const line = () => page.querySelector('[data-row-open] .ss').textContent
  expect(line()).toContain('80 kg')
  act(() => page.querySelector('[data-row-open]').click())
  const s = useUI.getState().sheets.at(-1)
  const sheet = render(s.render(() => useUI.getState().closeSheet(s.id)))
  const next = () => sheet.querySelector('[data-next-weight]')?.textContent.replace(/[⁦-⁩]/g, '')
  expect(next()).toBe('Next time: 80 kg')
  const press = (name, dir) => act(() => sheet.querySelector(`button[aria-label="${name}: ${dir}"]`).click())
  press('Weight (kg)', 'Increase')
  expect(next()).toBe('Next time: 80 kg')
  // Sets changed with it: a new plan, and it opens at the weight typed here.
  press('Sets', 'Increase')
  expect(next()).toBeUndefined()
  press('Sets', 'Decrease')
  act(() => [...sheet.querySelectorAll('button')].find(b => b.textContent === 'Save').click())
  expect(slot().weight).toBe(72.5)
  expect(line()).toContain('80 kg')
})
