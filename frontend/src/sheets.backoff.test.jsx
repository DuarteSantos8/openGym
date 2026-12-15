// @vitest-environment happy-dom
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { EXDB } from './lib/exercises.ts'
import { useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { exConfigSheet } from './sheets.jsx'
import { exLine } from './lib/history.ts'

// Back-off sets (lib/backoff.js): a switch under the progression Step, saved as `backoff: true`.
const ex = EXDB.find(e => e.id === '0025')          // barbell bench press
const assisted = EXDB.find(e => e.id === '0009')    // assisted chest dip: less load is harder
const mounted = []

function render(sheet) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push([root, host])
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  return host
}
const backoffRow = host => [...host.querySelectorAll('.lrow')].find(r => r.querySelector('.lrow-t')?.textContent === 'Back-off sets')
const toggle = host => backoffRow(host).querySelector('button, [role=switch], input[type=checkbox]').click()
const save = host => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === 'Save').click()
const open = (cfg, onSave) => {
  exConfigSheet(ex, { sets: 3, reps: 6, weight: 26, mode: 'reps', inc: 2, ...cfg }, onSave)
  return render(useUI.getState().sheets.at(-1))
}

describe('exercise settings: back-off sets', () => {
  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    useUI.setState({ sheets: [] })
    useStore.setState(s => ({ S: { ...s.S, unit: 'kg' } }))
    document.body.innerHTML = ''
  })
  afterEach(() => { act(() => { mounted.splice(0).forEach(([root, host]) => { root.unmount(); host.remove() }) }) })

  it('is off by default and saves no field, so the plan keeps its shape', () => {
    const onSave = vi.fn()
    const host = open({}, onSave)
    expect(backoffRow(host)).toBeTruthy()
    expect(host.textContent).toContain('All sets at the same weight.')
    act(() => save(host))
    expect('backoff' in onSave.mock.calls[0][0]).toBe(false)
  })

  it('switched on, previews the sets and saves the flag', () => {
    const onSave = vi.fn()
    const host = open({}, onSave)
    act(() => toggle(host))
    expect(host.textContent).toContain('Sets open at 26 → 24 → 22 kg.')
    act(() => save(host))
    const saved = onSave.mock.calls[0][0]
    expect(saved.backoff).toBe(true)
    expect(saved.inc).toBe(2)
    expect(exLine({ id: ex.id, ...saved }, 'kg')).toBe('3 × 6 · 26 → 24 → 22 kg')
  })

  it('switched off again, drops the flag', () => {
    const onSave = vi.fn()
    const host = open({ backoff: true }, onSave)
    act(() => toggle(host))
    act(() => save(host))
    expect('backoff' in onSave.mock.calls[0][0]).toBe(false)
  })

  it('is not offered on an assistance machine', () => {
    exConfigSheet(assisted, { sets: 3, reps: 6, weight: 30, mode: 'reps' }, vi.fn())
    expect(backoffRow(render(useUI.getState().sheets.at(-1)))).toBeUndefined()
  })

  it('is not offered for pyramid sets', () => {
    const host = open({ pyramid: [12, 10, 8] }, vi.fn())
    expect(backoffRow(host)).toBeUndefined()
  })
})

// The preview lands where the session will open the sets (session-start.js): the top set on a bell
// you own first, then each back-off row back on one, in the exercise's own unit.
describe('exercise settings: back-off preview over the kettlebells you own', () => {
  const swing = EXDB.find(e => e.id === '0549')     // kettlebell swing
  const bells = { kg: { bells: [{ w: 16, n: 1 }, { w: 24, n: 1 }, { w: 32, n: 1 }], _ts: 1 } }
  const lbBells = { lb: { bells: [{ w: 16, n: 1 }, { w: 24, n: 1 }, { w: 32, n: 1 }], _ts: 1 } }
  const openSwing = (weight) => {
    exConfigSheet(swing, { sets: 3, reps: 8, weight, mode: 'reps', inc: 4, backoff: true }, () => {})
    return render(useUI.getState().sheets.at(-1))
  }
  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    useUI.setState({ sheets: [] })
    document.body.innerHTML = ''
  })
  afterEach(() => {
    act(() => { mounted.splice(0).forEach(([root, host]) => { root.unmount(); host.remove() }) })
    useStore.setState(s => ({ S: { ...s.S, kettlebells: {}, exUnit: {} } }))
  })

  it('steps down onto bells you own', () => {
    useStore.setState(s => ({ S: { ...s.S, unit: 'kg', kettlebells: bells, exUnit: {} } }))
    expect(openSwing(24).textContent).toContain('Sets open at 24 → 16 → 16 kg.')
  })

  it('puts a top set between two bells on the lighter one first', () => {
    useStore.setState(s => ({ S: { ...s.S, unit: 'kg', kettlebells: bells, exUnit: {} } }))
    expect(openSwing(28).textContent).toContain('Sets open at 24 → 16 → 16 kg.')
  })

  it('reads the list of the unit an exercise is pinned to', () => {
    useStore.setState(s => ({ S: { ...s.S, unit: 'kg', kettlebells: lbBells, exUnit: { [swing.id]: { unit: 'lb', _ts: 1 } } } }))
    // A stored 24 kg is about 52.9 lb: the 32 lb bell, then down onto the 16 lb one.
    expect(openSwing(24).textContent).toContain('Sets open at 32 → 16 → 16 lb.')
  })
})
