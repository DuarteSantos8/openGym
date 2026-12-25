// @vitest-environment happy-dom
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { EXDB } from './lib/exercises.ts'
import { useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { exConfigSheet } from './sheets.jsx'

// A weighted machine exercise: double progression adds the two rep steppers and the
// Epley deload stepper, four in one row (QA C6).
const ex = EXDB.find(e => e.id === '0009')
const mounted = []

function renderConfig(cfg, of = ex) {
  exConfigSheet(of, { sets: 3, reps: 10, weight: 40, mode: 'reps', ...cfg }, vi.fn())
  const sheet = useUI.getState().sheets.at(-1)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push(root)
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  const row = [...host.querySelectorAll('.cfgrow')].find(r => r.querySelector('.stp-l')?.textContent.startsWith('Step'))
  return { host, row }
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

  // The stylesheet wraps a row by its number of children (cfgrow-narrow.test.js), so what matters
  // here is that every stepper is a direct child of the row, whatever the rule is called (#2247).
  it.each(['double', 'steady', 'triple'])('%s fills the row with four steppers or more, each a child of its own', prog => {
    const { row } = renderConfig({ prog })
    expect(row.children.length).toBeGreaterThanOrEqual(4)
    expect([...row.children].every(c => c.classList.contains('stp-w'))).toBe(true)
  })

  it('a target with a rep range has four in its row, a cross trainer five', () => {
    const target = host => [...host.querySelectorAll('.cfgrow')].find(r => /^(Sets|Intervals)$/.test(r.querySelector('.stp-l')?.textContent))
    expect(target(renderConfig({ prog: 'linear', reps: 12, repsMin: 8, weight: 102.5 }).host).children).toHaveLength(4)
    const cross = EXDB.find(e => e.id === '2658')
    expect(target(renderConfig({ sets: 1, min: 20, speed: 8, reps: undefined, mode: undefined }, cross).host).children).toHaveLength(5)
  })

  // The sheet is opened for the numbers: a small picture, a tap makes it big, no description.
  it('opens with a small picture that grows on a tap and goes back with Minimize', () => {
    const { host } = renderConfig({ prog: 'double' })
    const pic = () => host.querySelector('.exmedia')
    expect(pic().classList.contains('compact')).toBe(true)
    expect(host.querySelector('.exnote')).toBeNull()
    act(() => pic().click())
    expect(pic().classList.contains('compact')).toBe(false)
    act(() => host.querySelector('.giftoggle').click())
    expect(pic().classList.contains('compact')).toBe(true)
    act(() => host.querySelector('.giftoggle').click())
    expect(pic().classList.contains('compact')).toBe(false)
  })

  it('leaves the shorter rows alone', () => {
    // linear on a weighted exercise: Step + Deload, two steppers
    const linear = renderConfig({ prog: 'linear' })
    expect(linear.row.querySelectorAll('.stp-w')).toHaveLength(2)
    // double on a body-weight exercise with nothing added: no Epley deload, and no weight Step
    // either (#583), so just the rep range
    const bw = renderConfig({ prog: 'double', weight: 0, bodyweight: true })
    expect(bw.row).toBeUndefined()
    const range = [...bw.host.querySelectorAll('.cfgrow')].find(r => r.querySelector('.stp-l')?.textContent === 'Reps from')
    expect(range.querySelectorAll('.stp-w')).toHaveLength(2)
  })
})
