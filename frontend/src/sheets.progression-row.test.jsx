// @vitest-environment happy-dom
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { EXDB } from './lib/exercises.ts'
import { useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { exConfigSheet } from './sheets.jsx'

// A weighted machine exercise: a rule's range and its step in the plan.
const ex = EXDB.find(e => e.id === '0009')
const mounted = []

function renderConfig(cfg) {
  exConfigSheet(ex, { sets: 3, reps: 10, weight: 40, mode: 'reps', ...cfg }, vi.fn())
  const sheet = useUI.getState().sheets.at(-1)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push(root)
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  return host
}

describe('exercise configuration progression row', () => {
  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    useUI.setState({ sheets: [] })
    useStore.setState(s => ({ S: { ...s.S, unit: 'kg' } }))
    document.body.innerHTML = ''
  })

  afterEach(() => {
    act(() => { mounted.splice(0).forEach(root => root.unmount()) })
  })

  const labels = el => [...el.querySelectorAll('.stp-l')].map(l => l.textContent)

  it('puts the range in one field of two ends, and the step on the line that names the rule', () => {
    const host = renderConfig({ prog: 'double', repsMin: 8 })
    expect(labels(host.querySelector('.cfg-range'))).toEqual(['At least', 'At most'])
    expect(labels(host.querySelector('.cfg-prog'))).toEqual(['Step (kg)'])
    expect(host.querySelector('.cfg-prog').textContent).toMatch(/From 10 reps: \d/)
  })

  it('says what a clean session comes to, and has no range where the rule has none', () => {
    const host = renderConfig({ prog: 'linear', inc: 2.5 })
    expect(host.querySelector('.cfg-range')).toBeNull()
    expect(host.querySelector('.cfg-prog').textContent).toContain('After success: 42.5')
  })

  it('has no step to set where there is no weight to add', () => {
    const host = renderConfig({ prog: 'double', weight: 0, bodyweight: true })
    expect(host.querySelector('.cfg-range')).not.toBeNull()
    expect(host.querySelector('.cfg-prog .stp')).toBeNull()
  })
})
