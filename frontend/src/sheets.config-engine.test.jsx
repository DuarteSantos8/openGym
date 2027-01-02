// @vitest-environment happy-dom
// The engine port's exercise settings: 5/3/1 and accumulation / intensification with their
// training max, "Top set, then % lighter" under back-off sets, and a slot opened and saved
// unchanged writing exactly the config it had.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { EXDB } from './lib/exercises.ts'
import { useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { exConfigSheet } from './sheets.jsx'
import { bindUI } from './components/ui.jsx'

const bench = EXDB.find(e => e.id === '0025')   // barbell bench press
const mounted = []
function render(sheet) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push([root, host])
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  return host
}
const open = (cfg, onSave = vi.fn(), ex = bench) => {
  exConfigSheet(ex, cfg, onSave)
  return { host: render(useUI.getState().sheets.at(-1)), onSave }
}
const rowNamed = (host, title) => [...host.querySelectorAll('.lrow')].find(r => r.querySelector('.lrow-t')?.textContent === title)
const pick = (host, rowTitle, label) => {
  act(() => rowNamed(host, rowTitle).click())
  const picker = render(useUI.getState().sheets.at(-1))
  act(() => [...picker.querySelectorAll('button.lrow')].find(el => el.querySelector('.lrow-t')?.textContent === label).click())
}
const field = (host, label) => [...host.querySelectorAll('.stp-w')].filter(w => w.querySelector('.stp-l')?.textContent === label).at(-1)?.querySelector('input.num')
function type(el, value) {
  act(() => {
    Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const button = (host, label) => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === label)
const save = host => act(() => button(host, 'Save').click())
const saved = onSave => onSave.mock.calls[0][0]
const base = { sets: 3, mode: 'reps', reps: 5, weight: 60 }

describe('exercise settings: training-max rules', () => {
  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    bindUI(useUI)
    useUI.setState({ sheets: [] })
    useStore.setState(s => ({ S: { ...s.S, unit: 'kg', workouts: [] } }))
    document.body.innerHTML = ''
  })
  afterEach(() => { act(() => { mounted.splice(0).forEach(([root, host]) => { root.unmount(); host.remove() }) }) })

  it('picking 5/3/1 and a training max saves prog, tm and the unit it was typed in', () => {
    const { host, onSave } = open(base)
    pick(host, 'Rule', '5/3/1')
    type(field(host, 'Training max (kg)'), '100')
    save(host)
    expect(saved(onSave)).toMatchObject({ prog: 'wendler', tm: 100, tmU: 'kg' })
    expect('tmInc' in saved(onSave)).toBe(false)   // the default step is not written
  })

  it('an empty training max saves no tm, and says where it will start', () => {
    const { host, onSave } = open(base)
    pick(host, 'Rule', '5/3/1')
    expect(host.textContent).toContain('No e1RM yet, so the first session sets the baseline.')
    expect(host.textContent).toContain('Sets and reps come from the week of the cycle.')
    save(host)
    expect(saved(onSave).prog).toBe('wendler')
    expect('tm' in saved(onSave)).toBe(false)
    expect('tmU' in saved(onSave)).toBe(false)
  })

  it('with a logged set, an empty TM shows the one it starts from: 90 % of the best e1RM', () => {
    useStore.setState(s => ({ S: { ...s.S, workouts: [{ id: 'w1', date: '2026-12-01', entries: [{ id: '0025', target: { sets: 1, reps: 5 }, sets: [{ w: 100, r: 1, done: true }] }] }] } }))
    const { host } = open(base)
    pick(host, 'Rule', '5/3/1')
    expect(host.textContent).toMatch(/90% of your best e1RM: 90 kg/)
  })

  it('hides the Weight stepper once a training max decides every weight, and keeps the saved weight', () => {
    const { host, onSave } = open(base)
    expect(field(host, 'Weight (kg)')).toBeTruthy()
    pick(host, 'Rule', '5/3/1')
    // No TM and no e1RM yet: the first session is a baseline at the plan's weight.
    expect(field(host, 'Weight (kg)')).toBeTruthy()
    type(field(host, 'Training max (kg)'), '100')
    expect(field(host, 'Weight (kg)')).toBeUndefined()
    save(host)
    expect(saved(onSave).weight).toBe(60)
  })

  it('"Add each cycle" is written only when it differs from the step', () => {
    const { host, onSave } = open({ ...base, inc: 2.5 })
    pick(host, 'Rule', '5/3/1')
    type(field(host, 'Add each cycle (kg)'), '5')
    save(host)
    expect(saved(onSave).tmInc).toBe(5)
  })

  it('"Add each cycle" steps by the weight step, and the step says it is what weights round to (QA 1.4.7)', () => {
    const { host, onSave } = open({ ...base, inc: 2.5 })
    expect(field(host, 'Step (kg)')).toBeTruthy()
    pick(host, 'Rule', '5/3/1')
    expect(field(host, 'Step (kg)')).toBeUndefined()
    expect(field(host, 'Round to (kg)')).toBeTruthy()
    type(field(host, 'Add each cycle (kg)'), '5')
    const plus = [...field(host, 'Add each cycle (kg)').closest('.stp-w').querySelectorAll('button')].find(b => b.getAttribute('aria-label')?.includes('Increase'))
    act(() => plus.click())
    save(host)
    expect(saved(onSave).tmInc).toBe(7.5)
  })

  it('5/3/1 with a training max hides Sets and Reps, which the cycle decides (QA 1.4.7)', () => {
    const { host, onSave } = open(base)
    expect(field(host, 'Sets')).toBeTruthy()
    pick(host, 'Rule', '5/3/1')
    // No TM and no e1RM: the first session is a baseline at the plan's numbers, so they stay.
    expect(field(host, 'Sets')).toBeTruthy()
    expect(field(host, 'Reps')).toBeTruthy()
    type(field(host, 'Training max (kg)'), '100')
    expect(field(host, 'Sets')).toBeUndefined()
    expect(field(host, 'Reps')).toBeUndefined()
    expect(host.querySelector('[data-cycle-sets]')?.textContent).toBe('Sets and reps come from the week of the cycle.')
    expect(host.textContent.split('Sets and reps come from the week of the cycle.').length).toBe(2)   // said once
    save(host)
    expect(saved(onSave)).toMatchObject({ sets: 3, reps: 5, prog: 'wendler', tm: 100 })   // the plan's numbers are kept
  })

  it('accumulation keeps the Sets stepper: it climbs the plan\'s sets and range', () => {
    const { host } = open({ ...base, reps: 12, repsMin: 8, tm: 100 })
    pick(host, 'Rule', 'Accumulation / intensification')
    expect(field(host, 'Sets')).toBeTruthy()
    expect(host.querySelector('[data-cycle-sets]')).toBeNull()
  })

  it('accumulation keeps its range and writes the More numbers only when changed', () => {
    const { host, onSave } = open({ ...base, reps: 12, repsMin: 8 })
    pick(host, 'Rule', 'Accumulation / intensification')
    expect(field(host, 'At least')).toBeTruthy()
    expect(field(host, 'Heavy sets')).toBeUndefined()
    act(() => [...host.querySelectorAll('button')].filter(b => b.textContent.trim() === 'More options').forEach(b => b.click()))
    type(field(host, 'Heavy sets'), '5')
    save(host)
    expect(saved(onSave)).toMatchObject({ prog: 'accumulation', reps: 12, repsMin: 8, intSets: 5 })
    for (const key of ['accPct', 'intReps', 'intPct', 'intWins']) expect(key in saved(onSave)).toBe(false)
  })

  it('a training-max rule offers no back-off sets and no 1RM deload', () => {
    const { host } = open(base)
    pick(host, 'Rule', '5/3/1')
    expect(rowNamed(host, 'Back-off weight')).toBeUndefined()
    expect(field(host, 'Deload 1RM (%)')).toBeUndefined()
  })

  it('a top set picked under a training-max rule goes back to the routine’s rule, and can be undone', () => {
    const { host, onSave } = open({ ...base, prog: 'wendler', tm: 100, tmU: 'kg' })
    act(() => host.querySelector('[data-shape="backoff"]').click())
    expect(useUI.getState().toastAction.label).toBe('Undo')
    act(() => useUI.getState().runToastAction())
    save(host)
    expect(saved(onSave)).toMatchObject({ prog: 'wendler', tm: 100 })
    expect('backoff' in saved(onSave)).toBe(false)
  })

  it('is not offered on bodyweight work with nothing added', () => {
    const pullup = EXDB.find(e => e.eq === 'body weight' && !/assist/i.test(e.n))
    const { host } = open({ sets: 3, mode: 'reps', reps: 8, weight: 0 }, vi.fn(), pullup)
    act(() => rowNamed(host, 'Rule').click())
    const picker = render(useUI.getState().sheets.at(-1))
    const names = [...picker.querySelectorAll('button.lrow .lrow-t')].map(el => el.textContent)
    expect(names).not.toContain('5/3/1')
    expect(names).not.toContain('Accumulation / intensification')
  })
})

describe('exercise settings: top set, then % lighter', () => {
  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    bindUI(useUI)
    useUI.setState({ sheets: [] })
    useStore.setState(s => ({ S: { ...s.S, unit: 'kg', workouts: [] } }))
    document.body.innerHTML = ''
  })
  afterEach(() => { act(() => { mounted.splice(0).forEach(([root, host]) => { root.unmount(); host.remove() }) }) })

  it('saves the share and the back-off reps', () => {
    const { host, onSave } = open({ ...base, weight: 100, inc: 2.5, backoff: true })
    pick(host, 'Back-off weight', 'Top set, then % lighter')
    const lighter = host.querySelector('.cfg-block[aria-label="Back-off sets"]')
    expect(lighter.querySelector('small').textContent).toBe('90 kg')
    // Typed as how much lighter, kept as the share it always was.
    type(field(lighter, 'Lighter by (%)'), '20')
    type(field(lighter, 'Reps'), '8')
    expect(lighter.querySelector('small').textContent).toBe('80 kg')
    save(host)
    expect(saved(onSave)).toMatchObject({ backoff: true, backoffPct: 80, backoffReps: 8 })
  })

  it('the default 90 % is written (it is what picks the mode), the top set’s reps are not', () => {
    const { host, onSave } = open({ ...base, weight: 100, inc: 2.5, backoff: true })
    pick(host, 'Back-off weight', 'Top set, then % lighter')
    save(host)
    expect(saved(onSave).backoffPct).toBe(90)
    expect('backoffReps' in saved(onSave)).toBe(false)
  })

  it('back to one step lighter clears both', () => {
    const { host, onSave } = open({ ...base, weight: 100, backoff: true, backoffPct: 85, backoffReps: 8 })
    pick(host, 'Back-off weight', 'One step lighter each set')
    save(host)
    expect(saved(onSave).backoff).toBe(true)
    expect('backoffPct' in saved(onSave)).toBe(false)
    expect('backoffReps' in saved(onSave)).toBe(false)
  })

  it('back-off off drops the % too', () => {
    const { host, onSave } = open({ ...base, weight: 100, backoff: true, backoffPct: 85 })
    act(() => host.querySelector('[data-shape="flat"]').click())
    save(host)
    expect('backoff' in saved(onSave)).toBe(false)
    expect('backoffPct' in saved(onSave)).toBe(false)
  })
})

describe('exercise settings: an existing slot saved unchanged', () => {
  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    bindUI(useUI)
    useUI.setState({ sheets: [] })
    useStore.setState(s => ({ S: { ...s.S, unit: 'kg', workouts: [] } }))
    document.body.innerHTML = ''
  })
  afterEach(() => { act(() => { mounted.splice(0).forEach(([root, host]) => { root.unmount(); host.remove() }) }) })

  const cases = {
    'plain linear': { ...base, prog: 'linear', inc: 2.5 },
    'last set to failure': { ...base, lastToFailure: true },
    'picked failure sets': { ...base, failureSets: [1, 3] },
    'all sets to failure': { ...base, failureSets: 'all' },
    'back-off by the step': { ...base, inc: 2.5, backoff: true },
    'back-off by a share': { ...base, inc: 2.5, backoff: true, backoffPct: 85, backoffReps: 8 },
    'double progression': { sets: 3, mode: 'reps', reps: 12, weight: 40, prog: 'double', repsMin: 8, deloadFactor: 0.8 },
    '5/3/1 with a TM': { ...base, prog: 'wendler', tm: 100, tmU: 'kg', tmInc: 5 },
    'accumulation': { sets: 3, mode: 'reps', reps: 12, weight: 40, prog: 'accumulation', repsMin: 8, tm: 90, tmU: 'kg', accPct: 70, intWins: 3 },
  }
  for (const [name, cfg] of Object.entries(cases)) {
    it(name, () => {
      const { host, onSave } = open(cfg)
      save(host)
      expect(saved(onSave)).toEqual(cfg)
    })
  }
})
