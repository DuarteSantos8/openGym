// @vitest-environment happy-dom
// A rep range under a rule that does not climb it (linear) is still the plan: the sheet saved
// without its lower bound, so the session's plan and the routine's stopped matching
// (planChanged) and the next session held the weight with "Plan changed".
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { EXDB } from './lib/exercises.ts'
import { useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { exConfigSheet } from './sheets.jsx'
import { bindUI } from './components/ui.jsx'
import { mergeSlotEdit } from './lib/slot-edit.ts'
import { planChanged } from './lib/progression.ts'

const ex = EXDB.find(e => e.id === '0009')
const mounted = []
function render(sheet) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push([root, host])
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  return host
}
const save = host => act(() => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === 'Save').click())

describe('exercise sheet keeps a rep range under linear progression', () => {
  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    bindUI(useUI)
    useUI.setState({ sheets: [] })
    useStore.setState(s => ({ S: { ...s.S, unit: 'kg' } }))
    document.body.innerHTML = ''
  })
  afterEach(() => { act(() => { mounted.splice(0).forEach(([root, host]) => { root.unmount(); host.remove() }) }) })

  it('saved unchanged, 3 x 6-8 stays 3 x 6-8', () => {
    const slot = { id: '0009', sets: 3, reps: 8, repsMin: 6, weight: 50, mode: 'reps', prog: 'linear' }
    const onSave = vi.fn()
    exConfigSheet(ex, slot, onSave)
    save(render(useUI.getState().sheets.at(-1)))
    const out = mergeSlotEdit(slot, onSave.mock.calls[0][0])
    expect(out.reps).toBe(8)
    expect(out.repsMin).toBe(6)
    expect(planChanged({ sets: 3, reps: 8, repsMin: 6 }, out, 'linear')).toBe(false)
  })

  it('a slot without a range gets none', () => {
    const slot = { id: '0009', sets: 3, reps: 8, weight: 50, mode: 'reps', prog: 'linear' }
    const onSave = vi.fn()
    exConfigSheet(ex, slot, onSave)
    save(render(useUI.getState().sheets.at(-1)))
    expect('repsMin' in onSave.mock.calls[0][0]).toBe(false)
  })

  it('per side, an odd lower bound is aligned to the pair stride', () => {
    const slot = { id: '0009', sets: 3, reps: 8, repsMin: 5, weight: 50, mode: 'reps', prog: 'linear', side: true }
    const onSave = vi.fn()
    exConfigSheet(ex, slot, onSave)
    save(render(useUI.getState().sheets.at(-1)))
    const saved = onSave.mock.calls[0][0]
    expect(saved.side).toBe(true)
    expect(saved.reps).toBe(8)
    expect(saved.repsMin).toBe(6)
    expect(saved.repsMin % 2).toBe(0)
  })
})
