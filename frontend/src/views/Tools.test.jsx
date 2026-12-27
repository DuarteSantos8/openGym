// @vitest-environment happy-dom
// gm-tools (1.4.5): Stats → More → Tools, filled in from the log.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import Tools from './Tools.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { estimate1RM, estimate1RMRange } from '../lib/onerm.ts'
import { dots, percentTable } from '../lib/calculators.js'
import { withDbLoad } from '../lib/dumbbells.ts'
import { dropGrid } from '../lib/plates.ts'

vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})) }))
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const clone = value => JSON.parse(JSON.stringify(value))

let root, container
afterEach(() => { if (root) act(() => root.unmount()); container?.remove(); root = container = null })

function mount(patch = {}) {
  const S = clone(DEF)
  Object.assign(S, { unit: 'kg', sex: 'male' })
  const wo = (d, id, w, r) => ({ id: d + id, d, start: new Date(d + 'T17:00:00').getTime(), entries: [{ id, target: { mode: 'reps', sets: 1, reps: r }, sets: [{ w, r, done: true }] }] })
  S.workouts = [wo('2026-10-01', '0043', 140, 5), wo('2026-10-02', '0025', 100, 5), wo('2026-10-03', '0032', 180, 5), wo('2026-10-04', '0025', 100, 3)]
  S.bodyweight = [{ d: '2026-10-04', w: 90 }]
  Object.assign(S, patch)
  useStore.setState({ S, user: null })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => root.render(<MemoryRouter><Tools /></MemoryRouter>))
}

describe('Tools page', () => {
  it('fills the % table from the most logged lift and the scores from the big three', () => {
    mount()
    const pct = container.querySelector('[aria-labelledby="tools-pct"]')
    expect(pct.querySelector('.chip.on').textContent.toLowerCase()).toContain('bench')
    const first = pct.querySelector('tbody tr')
    // 100 × 5 Epley is 116.7, which a 2.5 kg grid loads as 115.
    expect(estimate1RM(100, 5)).toBe(116.7)
    expect(first.textContent).toContain('115')
    const total = Math.round((estimate1RM(140, 5) + estimate1RM(100, 5) + estimate1RM(180, 5)) * 2) / 2
    const tiles = [...container.querySelectorAll('[aria-labelledby="tools-scores"] .tile')]
    expect(tiles[0].textContent).toContain(String(Math.round(dots(total, 90) * 10) / 10))
  })
  it('asks for a height before the body numbers, and uses one when stored', () => {
    mount()
    expect(container.querySelector('[aria-labelledby="tools-body"]').textContent).toContain('Add your height once')
    act(() => root.unmount()); container.remove(); root = null
    mount({ heightCm: 180 })
    const body = container.querySelector('[aria-labelledby="tools-body"]')
    expect(body.querySelector('.tile').textContent).toContain('27.8')
  })
  it('shows the spread of the formulas beside the best estimate, the estimate itself unchanged', () => {
    mount()
    const pct = container.querySelector('[aria-labelledby="tools-pct"]')
    const range = estimate1RMRange(100, 5)
    expect(range.mid).toBe(116.7)
    expect(range.low).toBeLessThan(range.mid)
    expect(range.high).toBeGreaterThan(range.mid)
    expect(pct.textContent).toContain(`The formulas say ${range.low}–${range.high} kg.`)
  })
  it('uses the last entry weight meaning for the plate grid', () => {
    const entry = {
      id: 'last', d: '2026-10-05', start: Date.parse('2026-10-05T17:00:00'),
      entries: [{ id: '0289', target: { mode: 'reps', sets: 1, reps: 1, weight: 20, dbLoad: 'total' }, sets: [{ w: 20, r: 1, done: true }] }],
    }
    mount({
      workouts: [entry], dbLoad: {}, dumbbells: { kg: { weights: [] } },
      plates: { kg: { 5: 2, 2.5: 2 } }, barWeights: { '0289': 0 }, loadKind: { '0289': { kind: 'pairs' } },
    })
    const first = container.querySelector('[aria-labelledby="tools-pct"] tbody tr')
    expect(first.querySelector('td b').textContent).toBe('20 kg')
  })

  it('uses the per-side history configuration for the plate grid', () => {
    const entry = {
      id: 'last', d: '2026-10-05', start: Date.parse('2026-10-05T17:00:00'),
      entries: [{ id: '0289', target: { mode: 'reps', sets: 1, reps: 1, weight: 20, dbLoad: 'total', side: true }, sets: [{ w: 20, r: 1, done: true }] }],
    }
    mount({
      workouts: [entry], dbLoad: {}, dumbbells: { kg: { weights: [] } },
      plates: { kg: { 5: 1, 2.5: 1 } }, barWeights: { '0289': 0 }, loadKind: { '0289': { kind: 'pairs' } },
    })
    const cfg = { ...entry.entries[0].target, id: '0289', dbLoad: 'total' }
    const expected = percentTable(20, { grid: dropGrid(useStore.getState().S, cfg) })[0].w
    const first = container.querySelector('[aria-labelledby="tools-pct"] tbody tr')
    expect(first.querySelector('td b').textContent).toBe(`${expected} kg`)
  })

  it('shows no recommendation when the plate grid cannot make a load', () => {
    const entry = {
      id: 'last', d: '2026-10-05', start: Date.parse('2026-10-05T17:00:00'),
      entries: [{ id: '0289', target: { mode: 'reps', sets: 1, reps: 1, weight: 20, dbLoad: 'total' }, sets: [{ w: 20, r: 1, done: true }] }],
    }
    mount({
      workouts: [entry], dbLoad: {}, dumbbells: { kg: { weights: [] } },
      plates: { kg: { 5: 0 } }, barWeights: { '0289': 0 }, loadKind: { '0289': { kind: 'pairs' } },
    })
    const first = container.querySelector('[aria-labelledby="tools-pct"] tbody tr')
    expect(first.querySelector('td b').textContent).toBe('–')
    const rpe = container.querySelector('[aria-labelledby="tools-rpe"]')
    expect(rpe.querySelector('.small.dim').textContent).toBe('–')
  })

  it('keeps the off-chart recovery instruction for a null RPE result', () => {
    mount()
    const rpe = container.querySelector('[aria-labelledby="tools-rpe"]')
    const click = (label, count) => {
      for (let i = 0; i < count; i++) {
        const button = [...rpe.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === label)
        expect(button).toBeTruthy()
        act(() => button.click())
      }
    }
    click('Reps: Increase', 7)
    click('RPE: Decrease', 4)
    expect(rpe.querySelector('.small.dim').textContent).toBe('Off the chart. Try fewer reps or a higher RPE.')
  })

  it('does not let history override an explicit As entered default', () => {
    const entry = {
      id: 'last', d: '2026-10-05', start: Date.parse('2026-10-05T17:00:00'),
      entries: [{ id: '0289', target: { mode: 'reps', sets: 1, reps: 1, weight: 20, dbLoad: 'total' }, sets: [{ w: 20, r: 1, done: true }] }],
    }
    mount({
      workouts: [entry], dbLoad: withDbLoad({}, '0289', 'as', 1), dumbbells: { kg: { weights: [] } },
      plates: { kg: { 5: 2, 2.5: 2 } }, barWeights: { '0289': 0 }, loadKind: { '0289': { kind: 'pairs' } },
    })
    const first = container.querySelector('[aria-labelledby="tools-pct"] tbody tr')
    expect(first.querySelector('td b').textContent).toBe('15 kg')
  })

  it('works out a pace', () => {
    mount()
    expect(container.querySelector('[aria-labelledby="tools-pace"] .tools-big').textContent).toBe('5:00 /km')
  })
})
