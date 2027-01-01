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
// Back-off sets are one of the shapes the sets can have, picked on a card.
const card = (host, shape) => host.querySelector(`.cfg-cards [data-shape="${shape}"]`)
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
    expect(card(host, 'flat').getAttribute('aria-pressed')).toBe('true')
    expect(card(host, 'backoff').getAttribute('aria-pressed')).toBe('false')
    act(() => save(host))
    expect('backoff' in onSave.mock.calls[0][0]).toBe(false)
  })

  it('picked, starts at a share of the top set and saves it', () => {
    const onSave = vi.fn()
    const host = open({}, onSave)
    act(() => card(host, 'backoff').click())
    expect(host.textContent).toContain('Only the top set decides when the weight goes up.')
    act(() => save(host))
    // The number of sets stays: one heavy, the others lighter.
    expect(onSave.mock.calls[0][0]).toMatchObject({ backoff: true, backoffPct: 90, sets: 3, reps: 6, weight: 26 })
  })

  it('a plan that steps down by the step keeps doing so', () => {
    const onSave = vi.fn()
    const host = open({ backoff: true }, onSave)
    expect(host.querySelector('.cfg-block[aria-label="Back-off sets"] small').textContent).toBe('24 → 22 kg')
    act(() => save(host))
    const saved = onSave.mock.calls[0][0]
    expect(saved.backoff).toBe(true)
    expect(saved.inc).toBe(2)
    expect(exLine({ id: ex.id, ...saved }, 'kg')).toBe('3 × 6 · 26 → 24 → 22 kg')
  })

  it('switched off again, drops the flag', () => {
    const onSave = vi.fn()
    const host = open({ backoff: true }, onSave)
    act(() => card(host, 'flat').click())
    act(() => save(host))
    expect('backoff' in onSave.mock.calls[0][0]).toBe(false)
  })

  it('is not offered on an assistance machine', () => {
    exConfigSheet(assisted, { sets: 3, reps: 6, weight: 30, mode: 'reps' }, vi.fn())
    expect(card(render(useUI.getState().sheets.at(-1)), 'backoff')).toBeNull()
  })

  it('takes the place of a pyramid, and of a rest-pause, which is one set', () => {
    const pyramid = vi.fn()
    let host = open({ pyramid: [12, 10, 8] }, pyramid)
    act(() => card(host, 'backoff').click())
    act(() => save(host))
    expect(pyramid.mock.calls[0][0]).toMatchObject({ backoff: true, sets: 3 })
    expect('pyramid' in pyramid.mock.calls[0][0]).toBe(false)
    const paused = vi.fn()
    host = open({ intensifier: { type: 'restpause', totalReps: 8, restSec: 15 } }, paused)
    act(() => card(host, 'backoff').click())
    expect(card(host, 'restpause')).toBeNull()
    act(() => save(host))
    expect(paused.mock.calls[0][0].backoff).toBe(true)
    expect('intensifier' in paused.mock.calls[0][0]).toBe(false)
  })

  it('keeps a drop set, which goes with it', () => {
    const onSave = vi.fn()
    const host = open({ intensifier: { type: 'dropset', count: 1, pct: 20 } }, onSave)
    act(() => card(host, 'backoff').click())
    act(() => save(host))
    expect(onSave.mock.calls[0][0]).toMatchObject({ backoff: true, intensifier: { type: 'dropset', count: 1, pct: 20 } })
  })
})
