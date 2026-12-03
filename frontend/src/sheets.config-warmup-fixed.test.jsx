// @vitest-environment happy-dom
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { EXDB } from './lib/exercises.js'
import { useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { exConfigSheet } from './sheets.jsx'

// A block of your own in fixed weights: a leg extension whose stack has 80 and 87.5, where 73% of
// 117.5 lands on 85, a plate the machine does not have.
const ex = EXDB.find(e => e.id === '0585')
const mounted = []

function render(sheet) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push([root, host])
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  return host
}
const open = (rows, onSave = () => {}) => {
  useStore.setState(s => ({ S: { ...s.S, unit: 'kg' } }))
  exConfigSheet(ex, { id: ex.id, sets: 2, reps: 12, weight: 117.5, mode: 'reps', warmup: 'own', warmupRows: rows }, onSave)
  return render(useUI.getState().sheets.at(-1))
}
const unitButton = host => host.querySelector('.warmup-load .btn')
const load = host => host.querySelector('.warmup-load .num').value
const click = el => act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
const button = (host, text) => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === text)
const type = (input, value) => act(() => {
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
})

describe('exercise settings: a warm-up in fixed weights', () => {
  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    useUI.setState({ sheets: [] })
    document.body.innerHTML = ''
  })
  afterEach(() => { vi.useRealTimers(); act(() => { mounted.splice(0).forEach(([root, host]) => { root.unmount(); host.remove() }) }) })

  it('shows the row in kg and builds it at that weight', () => {
    const host = open([{ wf: 80, r: 12 }])
    expect(unitButton(host).textContent).toBe('kg')
    expect(load(host)).toBe('80')
    expect(host.textContent).toContain('With 117.5 kg today: 80 × 12')
  })

  it('the unit button turns the row into a share on the same weight today, and back', () => {
    const host = open([{ wf: 80, r: 12 }])
    expect(unitButton(host).getAttribute('aria-label')).toBe('kg: Switch to %')
    click(unitButton(host))
    expect(unitButton(host).textContent).toBe('%')
    expect(load(host)).toBe('69')
    expect(host.textContent).toContain('With 117.5 kg today: 80 × 12')
    click(unitButton(host))
    expect(unitButton(host).textContent).toBe('kg')
    expect(load(host)).toBe('80')
  })

  it('saves the fixed weight into the slot, with the share an older app reads', () => {
    let saved = null
    const host = open([{ wp: 50, r: 10 }, { wp: 69, r: 12 }], cfg => { saved = cfg })
    click(host.querySelectorAll('.warmup-load .btn')[1])
    click(button(host, 'Save'))
    expect(saved.warmup).toBe('own')
    expect(saved.warmupRows).toEqual([{ wp: 50, r: 10 }, { wf: 80, wp: 69, r: 12 }])
  })

  it('a fixed weight changed on the stepper keeps a share beside it', () => {
    let saved = null
    const host = open([{ wf: 80, r: 12 }], cfg => { saved = cfg })
    click(host.querySelectorAll('.warmup-load .stp button')[1])
    click(button(host, 'Save'))
    expect(saved.warmupRows[0]).toMatchObject({ wf: 82.5, r: 12 })
    expect(saved.warmupRows[0].wp).toBeGreaterThan(0)
  })

  it('a fixed weight over a lighter work weight is not cut by touching its field', () => {
    let saved = null
    useStore.setState(s => ({ S: { ...s.S, unit: 'kg' } }))
    exConfigSheet(ex, { id: ex.id, sets: 2, reps: 12, weight: 75, mode: 'reps', warmup: 'own', warmupRows: [{ wf: 80, r: 12 }] }, cfg => { saved = cfg })
    const host = render(useUI.getState().sheets.at(-1))
    const input = host.querySelector('.warmup-load .num')
    act(() => { input.dispatchEvent(new FocusEvent('focusin', { bubbles: true })); input.dispatchEvent(new FocusEvent('focusout', { bubbles: true })) })
    click(button(host, 'Save'))
    expect(saved.warmupRows[0]).toMatchObject({ wf: 80, r: 12 })
  })

  it('a fixed weight lighter than one step is not raised by touching its field', () => {
    let saved = null
    useStore.setState(s => ({ S: { ...s.S, unit: 'kg' } }))
    exConfigSheet(ex, { id: ex.id, sets: 2, reps: 12, weight: 20, mode: 'reps', warmup: 'own', warmupRows: [{ wf: 1.25, r: 12 }] }, cfg => { saved = cfg })
    const host = render(useUI.getState().sheets.at(-1))
    const input = host.querySelector('.warmup-load .num')
    act(() => { input.dispatchEvent(new FocusEvent('focusin', { bubbles: true })); input.dispatchEvent(new FocusEvent('focusout', { bubbles: true })) })
    click(button(host, 'Save'))
    expect(saved.warmupRows[0]).toMatchObject({ wf: 1.25, r: 12 })
  })

  it('switching to kg with no work weight yet keeps the share an older app reads', () => {
    let saved = null
    useStore.setState(s => ({ S: { ...s.S, unit: 'kg', exWeights: {} } }))
    exConfigSheet(ex, { id: ex.id, sets: 2, reps: 12, mode: 'reps', warmup: 'own', warmupRows: [{ wp: 50, r: 8 }] }, cfg => { saved = cfg })
    const host = render(useUI.getState().sheets.at(-1))
    click(unitButton(host))
    click(button(host, 'Save'))
    expect(saved.warmupRows).toEqual([{ wf: 2.5, wp: 50, r: 8 }])
  })

  it('a fixed weight stepped with no work weight yet keeps the share an older app reads', () => {
    let saved = null
    useStore.setState(s => ({ S: { ...s.S, unit: 'kg', exWeights: {} } }))
    exConfigSheet(ex, { id: ex.id, sets: 2, reps: 12, mode: 'reps', warmup: 'own', warmupRows: [{ wp: 50, r: 8 }] }, cfg => { saved = cfg })
    const host = render(useUI.getState().sheets.at(-1))
    click(unitButton(host))
    click(host.querySelectorAll('.warmup-load .stp button')[1])
    click(button(host, 'Save'))
    expect(saved.warmupRows).toEqual([{ wf: 5, wp: 50, r: 8 }])
  })

  it('a row added after a fixed one with no work weight yet carries a share too', () => {
    let saved = null
    useStore.setState(s => ({ S: { ...s.S, unit: 'kg', exWeights: {} } }))
    exConfigSheet(ex, { id: ex.id, sets: 2, reps: 12, mode: 'reps', warmup: 'own', warmupRows: [{ wf: 40, wp: 50, r: 10 }] }, cfg => { saved = cfg })
    const host = render(useUI.getState().sheets.at(-1))
    click(button(host, 'Add a warm-up'))
    click(button(host, 'Save'))
    expect(saved.warmupRows).toEqual([{ wf: 40, wp: 50, r: 10 }, { wf: 50, wp: 70, r: 8 }])
  })

  it('switching to kg with no work weight yet starts a step over the bar', () => {
    let saved = null
    const bench = EXDB.find(e => e.id === '0025')
    useStore.setState(s => ({ S: { ...s.S, unit: 'kg', exWeights: {} } }))
    exConfigSheet(bench, { id: bench.id, sets: 3, reps: 5, mode: 'reps', warmup: 'own', warmupRows: [{ wb: true, r: 10 }, { wp: 40, r: 5 }] }, cfg => { saved = cfg })
    const host = render(useUI.getState().sheets.at(-1))
    const row = () => host.querySelectorAll('.warmup-row')[1]
    click(row().querySelector('.warmup-load .btn'))
    expect(row().querySelector('.warmup-load .num').value).toBe('22.5')
    click(row().querySelectorAll('.warmup-load .stp button')[1])
    click(button(host, 'Save'))
    expect(saved.warmupRows).toEqual([{ wb: true, r: 10 }, { wf: 25, wp: 40, r: 5 }])
  })

  it('a row added after a fixed one under the bar starts a step over the bar', () => {
    let saved = null
    const bench = EXDB.find(e => e.id === '0025')
    useStore.setState(s => ({ S: { ...s.S, unit: 'kg', exWeights: {} } }))
    exConfigSheet(bench, { id: bench.id, sets: 3, reps: 5, mode: 'reps', warmup: 'own', warmupRows: [{ wf: 5, wp: 40, r: 5 }] }, cfg => { saved = cfg })
    const host = render(useUI.getState().sheets.at(-1))
    click(button(host, 'Add a warm-up'))
    click(button(host, 'Save'))
    expect(saved.warmupRows).toEqual([{ wf: 5, wp: 40, r: 5 }, { wf: 22.5, wp: 60, r: 3 }])
  })

  it('a weight typed over a fixed row on a barbell is not cut to the bar on the way', () => {
    let saved = null
    const bench = EXDB.find(e => e.id === '0025')
    useStore.setState(s => ({ S: { ...s.S, unit: 'kg' } }))
    exConfigSheet(bench, { id: bench.id, sets: 3, reps: 5, weight: 60, mode: 'reps', warmup: 'own', warmupRows: [{ wb: true, r: 10 }, { wf: 40, r: 5 }] }, cfg => { saved = cfg })
    const host = render(useUI.getState().sheets.at(-1))
    const field = () => host.querySelectorAll('.warmup-row')[1].querySelector('.warmup-load .num')
    type(field(), '4')
    expect(field()?.value).toBe('4')
    type(field(), '45')
    click(button(host, 'Save'))
    expect(saved.warmupRows[1]).toMatchObject({ wf: 45, r: 5 })
  })

  it('holding − down to the bar stops there, and a weight typed next is not taken for a step', () => {
    vi.useFakeTimers()
    let saved = null
    const bench = EXDB.find(e => e.id === '0025')
    useStore.setState(s => ({ S: { ...s.S, unit: 'kg' } }))
    exConfigSheet(bench, { id: bench.id, sets: 3, reps: 5, weight: 60, mode: 'reps', warmup: 'own', warmupRows: [{ wf: 25, r: 8 }, { wf: 50, r: 5 }] }, cfg => { saved = cfg })
    const host = render(useUI.getState().sheets.at(-1))
    const row = i => host.querySelectorAll('.warmup-row')[i]
    const minus = row(0).querySelectorAll('.warmup-load .stp button')[0]
    act(() => { minus.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })) })
    for (let k = 0; k < 10; k++) act(() => { vi.advanceTimersByTime(80) })
    act(() => { minus.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0 })) })
    expect(row(0).textContent).toContain('Bar')
    type(row(1).querySelector('.warmup-load .num'), '4')
    expect(row(1).querySelector('.warmup-load .num')?.value).toBe('4')
    type(row(1).querySelector('.warmup-load .num'), '45')
    click(button(host, 'Save'))
    expect(saved.warmupRows[1]).toMatchObject({ wf: 45, r: 5 })
  })

  it('stepping a fixed row down to the bar keeps the focus on its − button, as a share does', () => {
    const bench = EXDB.find(e => e.id === '0025')
    useStore.setState(s => ({ S: { ...s.S, unit: 'kg' } }))
    exConfigSheet(bench, { id: bench.id, sets: 3, reps: 5, weight: 60, mode: 'reps', warmup: 'own', warmupRows: [{ wf: 22.5, r: 8 }, { wp: 40, r: 5 }] }, () => {})
    const host = render(useUI.getState().sheets.at(-1))
    const minus = () => host.querySelectorAll('.warmup-row')[0].querySelectorAll('.warmup-load .stp button')[0]
    act(() => minus().focus())
    click(minus())
    expect(host.querySelectorAll('.warmup-row')[0].textContent).toContain('Bar')
    expect(document.activeElement).toBe(minus())
  })

  it('clearing a fixed row with no work weight yet and typing a weight keeps the share', () => {
    let saved = null
    useStore.setState(s => ({ S: { ...s.S, unit: 'kg', exWeights: {} } }))
    exConfigSheet(ex, { id: ex.id, sets: 2, reps: 12, mode: 'reps', warmup: 'own', warmupRows: [{ wf: 40, wp: 50, r: 10 }] }, cfg => { saved = cfg })
    const host = render(useUI.getState().sheets.at(-1))
    type(host.querySelector('.warmup-load .num'), '')
    type(host.querySelector('.warmup-load .num'), '35')
    click(button(host, 'Save'))
    expect(saved.warmupRows).toEqual([{ wf: 35, wp: 50, r: 10 }])
  })

  it('saving works a fixed row\'s share out against the weight saved with it', () => {
    let saved = null
    const host = open([{ wf: 80, wp: 50, r: 12 }], cfg => { saved = cfg })
    click(button(host, 'Save'))
    expect(saved.warmupRows).toEqual([{ wf: 80, wp: 69, r: 12 }])
  })

  it('a new row after a fixed one is fixed too, a step of 10 heavier but short of the work weight', () => {
    const host = open([{ wf: 80, r: 12 }])
    click(button(host, 'Add a warm-up'))
    let rows = [...host.querySelectorAll('.warmup-row')]
    expect(rows[1].querySelector('.warmup-load .btn').textContent).toBe('kg')
    expect(rows[1].querySelector('.warmup-load .num').value).toBe('90')
    const near = open([{ wf: 110, r: 5 }])
    click(button(near, 'Add a warm-up'))
    rows = [...near.querySelectorAll('.warmup-row')]
    expect(rows[1].querySelector('.warmup-load .num').value).toBe('115')
    expect(near.textContent).toContain('With 117.5 kg today: 110 × 5 · 115 × 3')
  })

  it('stepping a fixed row down to the bar makes it the bar', () => {
    const bench = EXDB.find(e => e.id === '0025')
    useStore.setState(s => ({ S: { ...s.S, unit: 'kg' } }))
    exConfigSheet(bench, { id: bench.id, sets: 3, reps: 5, weight: 60, mode: 'reps', warmup: 'own', warmupRows: [{ wf: 22.5, r: 10 }] }, () => {})
    const host = render(useUI.getState().sheets.at(-1))
    click(host.querySelector('.warmup-load .stp button'))
    const row = host.querySelector('.warmup-row')
    expect(row.textContent).toContain('Bar')
    expect(row.querySelector('.warmup-load .btn')).toBeNull()
  })

  it('the bare bar has no unit to switch', () => {
    const bench = EXDB.find(e => e.id === '0025')
    useStore.setState(s => ({ S: { ...s.S, unit: 'kg' } }))
    exConfigSheet(bench, { id: bench.id, sets: 3, reps: 5, weight: 60, mode: 'reps', warmup: 'own', warmupRows: [{ wb: true, r: 10 }, { wf: 40, r: 5 }] }, () => {})
    const host = render(useUI.getState().sheets.at(-1))
    const rows = [...host.querySelectorAll('.warmup-row')]
    expect(rows[0].querySelector('.warmup-load .btn')).toBeNull()
    expect(rows[1].querySelector('.warmup-load .btn').textContent).toBe('kg')
  })
})
