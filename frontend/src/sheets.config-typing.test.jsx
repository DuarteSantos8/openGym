// @vitest-environment happy-dom
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { EXDB } from './lib/exercises.js'
import { useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { exConfigSheet } from './sheets.jsx'

// The exercise settings' number fields with a floor (a drop-set's drops and weight drop, a
// rest-pause's reps and rest) or a range (the Epley deload) were clamped on every keystroke, like
// the workout duration was: an emptied field snapped back to its minimum and the digits typed next
// landed after it, so a weight drop retyped as 20 read 520 and a deload typed as 80 read 95.
const ex = EXDB.find(e => e.id === '0009')   // a weighted machine exercise: Epley deload applies
const mounted = []

function renderConfig(cfg) {
  const onSave = vi.fn()
  exConfigSheet(ex, { sets: 3, reps: 10, weight: 40, mode: 'reps', ...cfg }, onSave)
  const sheet = useUI.getState().sheets.at(-1)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push(root)
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  return { host, onSave }
}
// The last field so labelled: "Rest (s)" is also the exercise's own rest, further up the sheet.
const field = (host, label) => [...host.querySelectorAll('.stp-w')].filter(w => w.querySelector('.stp-l')?.textContent === label).at(-1).querySelector('input.num')
function type(el, value) {
  Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}
const leave = el => el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
const save = host => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === 'Save').click()

describe('exercise settings: typing into a field with a minimum', () => {
  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    useUI.setState({ sheets: [] })
    useStore.setState(s => ({ S: { ...s.S, unit: 'kg' } }))
    document.body.innerHTML = ''
  })
  afterEach(() => { act(() => { mounted.splice(0).forEach(root => root.unmount()) }) })

  it('lets a drop-set field be emptied and retyped, and saves what was typed', () => {
    const { host, onSave } = renderConfig({ intensifier: { type: 'dropset', count: 2, pct: 10 } })
    const pct = field(host, 'Weight drop (%)')
    act(() => type(pct, ''))
    expect(pct.value).toBe('')
    act(() => type(pct, '20'))
    expect(pct.value).toBe('20')
    const drops = field(host, 'Drops')
    act(() => type(drops, ''))
    act(() => type(drops, '3'))
    expect(drops.value).toBe('3')
    act(() => save(host))
    expect(onSave.mock.calls[0][0].intensifier).toEqual({ type: 'dropset', count: 3, pct: 20 })
  })

  it('holds a field left below its minimum to it, on leaving it or on saving straight from it', () => {
    const { host, onSave } = renderConfig({ intensifier: { type: 'restpause', totalReps: 8, restSec: 15 } })
    const rest = field(host, 'Rest (s)')
    act(() => type(rest, '2'))
    expect(rest.value).toBe('2')
    act(() => leave(rest))
    expect(rest.value).toBe('5')
    act(() => type(field(host, 'Rest-pause reps'), ''))   // saved without leaving the field
    act(() => save(host))
    expect(onSave.mock.calls[0][0].intensifier).toEqual({ type: 'restpause', totalReps: 1, restSec: 5 })
  })

  it('lets the deload percentage be retyped, held to 50–95 on leaving the field', () => {
    const { host, onSave } = renderConfig({ prog: 'linear' })
    const deload = field(host, 'Deload 1RM (%)')
    expect(deload.value).toBe('90')
    act(() => type(deload, ''))
    expect(deload.value).toBe('')
    act(() => type(deload, '8'))
    expect(deload.value).toBe('8')
    act(() => type(deload, '80'))
    expect(deload.value).toBe('80')
    act(() => leave(deload))
    expect(deload.value).toBe('80')
    act(() => type(deload, '99'))
    act(() => leave(deload))
    expect(deload.value).toBe('95')
    act(() => type(deload, '85'))
    act(() => save(host))
    expect(onSave.mock.calls[0][0].deloadFactor).toBe(0.85)
  })

  // The layoff switch is offered where withLayoff acts: a loaded lift, not an assistance machine
  // like '0009' (review on #210), whose help a break would make smaller, not larger.
  const mountEx = (exercise, cfg) => {
    const onSave = vi.fn()
    exConfigSheet(exercise, { sets: 3, reps: 10, weight: 40, mode: 'reps', ...cfg }, onSave)
    const sheet = useUI.getState().sheets.at(-1)
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    mounted.push(root)
    act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
    return { host, onSave }
  }
  const PULLDOWN = EXDB.find(e => e.id === '0007')   // a loaded cable exercise

  it('offers no layoff switch on an assistance machine, and drops a stale one on save', () => {
    const { host, onSave } = renderConfig({ prog: 'linear', layoff: { gapDays: 14 } })
    expect(host.querySelector('[aria-label="Lighter after a break"]')).toBeNull()
    act(() => save(host))
    expect('layoff' in onSave.mock.calls[0][0]).toBe(false)
  })

  it('saves the layoff reduction only when switched on, with the gap typed', () => {
    const toggle = host => host.querySelector('[aria-label="Lighter after a break"]')
    const renderConfig = cfg => mountEx(PULLDOWN, cfg)
    const off = renderConfig({ prog: 'linear' })
    expect(toggle(off.host)).toBeTruthy()
    act(() => save(off.host))
    expect('layoff' in off.onSave.mock.calls[0][0]).toBe(false)

    const on = renderConfig({ prog: 'linear' })
    act(() => toggle(on.host).click())
    const gap = field(on.host, 'Days away before it starts lighter')
    expect(gap.value).toBe('10')
    act(() => type(gap, '14'))
    act(() => save(on.host))
    expect(on.onSave.mock.calls[0][0].layoff).toEqual({ gapDays: 14 })
  })

  it('saves the layoff reduction for a weighted bodyweight lift, where it is offered (review on #210)', () => {
    const dip = EXDB.find(e => e.eq === 'body weight' && e.bp !== 'cardio' && !/assist/i.test(e.n || e.name || ''))
    const onSave = vi.fn()
    exConfigSheet(dip, { sets: 3, reps: 8, weight: 10, mode: 'reps', prog: 'linear' }, onSave)
    const sheet = useUI.getState().sheets.at(-1)
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    mounted.push(root)
    act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
    const toggle = host.querySelector('[aria-label="Lighter after a break"]')
    expect(toggle).toBeTruthy()
    act(() => toggle.click())
    act(() => save(host))
    expect(onSave.mock.calls[0][0].layoff).toEqual({ gapDays: 10 })
  })

  it('saves the RPE ceiling only when switched on, as RPE in half steps', () => {
    const toggle = host => host.querySelector('[aria-label="Hold progress after a hard session"]')
    const off = renderConfig({ prog: 'linear' })
    act(() => save(off.host))
    expect('maxRpe' in off.onSave.mock.calls[0][0]).toBe(false)

    const on = renderConfig({ prog: 'linear' })
    act(() => toggle(on.host).click())
    const cap = field(on.host, 'Highest RPE')
    expect(cap.value).toBe('9')
    act(() => type(cap, '8.4'))
    act(() => save(on.host))
    expect(on.onSave.mock.calls[0][0].maxRpe).toBe(8.5)
  })

  it('shows and takes the RPE ceiling as RIR on a profile that logs RIR', () => {
    useStore.setState(s => ({ S: { ...s.S, effort: 'rir' } }))
    try {
      const { host, onSave } = renderConfig({ prog: 'double', reps: 12, repsMin: 8, maxRpe: 8 })
      const cap = field(host, 'Fewest reps in reserve')
      expect(cap.value).toBe('2')
      act(() => type(cap, '1'))
      act(() => save(host))
      expect(onSave.mock.calls[0][0].maxRpe).toBe(9)
    } finally {
      useStore.setState(s => ({ S: { ...s.S, effort: null } }))
    }
  })

  it('keeps a saved layoff gap, and drops it when switched off', () => {
    const { host, onSave } = mountEx(PULLDOWN, { prog: 'linear', layoff: { gapDays: 21 } })
    expect(field(host, 'Days away before it starts lighter').value).toBe('21')
    act(() => host.querySelector('[aria-label="Lighter after a break"]').click())
    act(() => save(host))
    expect('layoff' in onSave.mock.calls[0][0]).toBe(false)
  })
})

// QA 1.3.9: a timed bodyweight hold showed "Weight (kg)" and "Added (kg)", two fields bound to
// the same value, under a Bodyweight row that said to "just log the reps".
describe('exercise settings: a timed bodyweight hold', () => {
  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    useUI.setState({ sheets: [] })
    useStore.setState(s => ({ S: { ...s.S, unit: 'kg' } }))
    document.body.innerHTML = ''
  })
  afterEach(() => { act(() => { mounted.splice(0).forEach(root => root.unmount()) }) })
  const labels = host => [...host.querySelectorAll('.stp-l')].map(l => l.textContent)

  it('has one weight field, the added load, and talks about the hold', () => {
    const { host } = renderConfig({ mode: 'time', sec: 45, weight: 0, bodyweight: true })
    expect(labels(host)).not.toContain('Weight (kg)')
    expect(labels(host).filter(l => l === 'Added (kg)')).toHaveLength(1)
    expect(host.textContent).toContain('No weight to enter. Just time the hold.')
    expect(host.textContent).not.toContain('just log the reps')
  })

  it('keeps the one weight field on a loaded hold', () => {
    const { host } = renderConfig({ mode: 'time', sec: 45, weight: 10, bodyweight: false })
    expect(labels(host)).toContain('Weight (kg)')
    expect(labels(host)).not.toContain('Added (kg)')
  })
  // QA 1.4.5: 999 typed into Sets saved as 999 and the next workout drew 999 rows.
  it('holds Sets to 1..50 and Reps to 1000: on leaving the field, and on saving straight from it', () => {
    const { host, onSave } = renderConfig({})
    const sets = field(host, 'Sets')
    act(() => type(sets, '999'))
    expect(sets.value).toBe('999')
    act(() => leave(sets))
    expect(sets.value).toBe('50')
    act(() => type(sets, '0'))
    act(() => leave(sets))
    expect(sets.value).toBe('1')
    const reps = field(host, 'Reps')
    act(() => type(reps, '100000'))
    act(() => leave(reps))
    expect(reps.value).toBe('1000')
    act(() => type(sets, '777'))   // saved without leaving the field
    act(() => save(host))
    expect(onSave.mock.calls[0][0].sets).toBe(50)
  })
})
