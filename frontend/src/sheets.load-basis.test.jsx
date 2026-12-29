// @vitest-environment happy-dom
// The exercise sheet's percentage loads (lib/load-basis.ts, #2303): kg/lb or a share for the load it
// opens at, its target and its step, with the weight each comes to beside it.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { EXDB } from './lib/exercises.ts'
import { useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { exConfigSheet } from './sheets.jsx'
import { bindUI } from './components/ui.jsx'

const ex = id => EXDB.find(e => e.id === id)
const BENCH = ex('0025'), ASSISTED = ex('0017')
const mounted = []
function render(sheet) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push([root, host])
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  return host
}
const ROUTINE = { id: 'A', name: 'A', prog: 'linear', ex: [] }
const open = (cfg, exercise = BENCH, routine = ROUTINE) => {
  const onSave = vi.fn()
  exConfigSheet(exercise, cfg, onSave, null, routine)
  return { host: render(useUI.getState().sheets.at(-1)), onSave }
}
const rowNamed = (host, title) => [...host.querySelectorAll('.lrow')].find(r => r.querySelector('.lrow-t')?.textContent === title)
const options = (host, title) => {
  act(() => rowNamed(host, title).click())
  return [...render(useUI.getState().sheets.at(-1)).querySelectorAll('button.lrow')]
}
const pick = (host, title, label) => { const o = options(host, title).find(el => el.querySelector('.lrow-t')?.textContent === label); act(() => o.click()) }
const field = (host, label) => [...host.querySelectorAll('.stp-w')].filter(w => w.querySelector('.stp-l')?.textContent === label).at(-1)?.querySelector('input.num')
function type(el, value) {
  act(() => {
    Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const saved = ({ host, onSave }) => { act(() => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === 'Save').click()); return onSave.mock.calls[0][0] }
// The block the 1RM is worked out in, apart from the plan's own fields.
const repMax = host => [...host.querySelectorAll('.load-rm')].find(b => b.querySelector('h4').textContent === 'Your 1RM')
const base = { sets: 3, mode: 'reps', reps: 5, weight: 60 }
const logged = [{ id: 'w', d: '2026-08-01', entries: [{ id: '0025', target: { mode: 'reps' }, sets: [{ w: 100, r: 5, done: true }] }] }]

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  bindUI(useUI)
  useUI.setState({ sheets: [] })
  useStore.setState(s => ({ S: { ...s.S, unit: 'kg', exUnit: {}, workouts: logged } }))
  document.body.innerHTML = ''
})
afterEach(() => { act(() => { mounted.splice(0).forEach(([root, host]) => { root.unmount(); host.remove() }) }) })

describe('percentage loads in the exercise sheet', () => {
  it('saves a slot that uses none exactly as it was', () => {
    const s = open(base)
    expect(repMax(s.host)).toBeUndefined()
    expect(saved(s)).toEqual(base)
  })

  it('opens at a % of the 1RM, shows the weight, and saves it for older apps too', () => {
    const s = open(base)
    pick(s.host, 'Initial load', '% of 1RM')
    type(field(s.host, 'Initial load (%)'), '80')
    expect(s.host.textContent).toContain('= 92.5 kg')
    expect(s.host.textContent).toContain('100 kg × 5')
    expect(field(s.host, 'Weight (kg)')).toBeUndefined()
    expect(saved(s)).toEqual({ ...base, weight: 92.5, loadStart: { pct: 80, rm: 1 } })
  })

  it('leaves the saved weight alone when the % did not change', () => {
    const s = open({ ...base, weight: 85, loadStart: { pct: 80, rm: 1 } })
    type(field(s.host, 'Sets'), '4')
    expect(saved(s)).toMatchObject({ sets: 4, weight: 85, loadStart: { pct: 80, rm: 1 } })
  })

  it('saves the new weight for older apps when only the set behind the % changed', () => {
    useStore.setState(s => ({ S: { ...s.S, workouts: [] } }))
    const cfg = { ...base, weight: 85, loadStart: { pct: 80, rm: 1 }, loadRef: { w: 100, reps: 1, u: 'kg', d: '' } }
    expect(saved(open(cfg)).weight).toBe(85)
    const s = open(cfg)
    type(field(s.host, 'Best set: weight (kg)'), '120')
    expect(saved(s)).toMatchObject({ weight: 95, loadRef: { w: 120, reps: 1 } })
  })

  it('works the 1RM out from the log and asks for nothing', () => {
    const s = open(base)
    pick(s.host, 'Initial load', '% of 5RM')
    const block = repMax(s.host)
    expect(block.textContent).toContain('1RM 116.7 kg · 5RM 100 kg')
    expect(block.textContent).toContain('100 kg × 5')
    expect(block.querySelector('input')).toBeNull()
    expect(saved(s)).not.toHaveProperty('loadRef')
  })

  it('asks for a set only when the log has none to work it out from, says why, and can be left empty', () => {
    // 20 reps are past what any 1RM formula reads
    for (const workouts of [[], [{ id: 'w', d: '2026-08-01', entries: [{ id: '0025', target: { mode: 'reps' }, sets: [{ w: 40, r: 20, done: true }] }] }]]) {
      useStore.setState(s => ({ S: { ...s.S, workouts } }))
      const s = open(base)
      pick(s.host, 'Initial load', '% of 5RM')
      expect(field(s.host, 'Weight (kg)')).toBeTruthy()
      const block = repMax(s.host)
      expect(block.textContent).toContain('Only the percentages use it')
      expect([...block.querySelectorAll('.stp-l')].map(l => l.textContent)).toEqual(['Best set: weight (kg)', 'Best set: reps'])
      const out = saved(s)
      expect(out).toMatchObject({ weight: 60, loadStart: { rm: 5 } })
      expect(out).not.toHaveProperty('loadRef')
    }
  })

  it('takes a target in kg or as a share', () => {
    const kg = open(base)
    pick(kg.host, 'Target load', 'kg')
    type(field(kg.host, 'Target load (kg)'), '100')
    expect(saved(kg)).toEqual({ ...base, loadGoal: { w: 100, u: 'kg' } })
    const pct = open(base)
    pick(pct.host, 'Target load', '% of 5RM')
    type(field(pct.host, 'Target load (%)'), '95')
    expect(pct.host.textContent).toContain('= 95 kg')
    expect(saved(pct)).toEqual({ ...base, loadGoal: { pct: 95, rm: 5 } })
  })

  it('takes the step as a share, and the step in kg becomes the rounding', () => {
    const s = open(base)
    pick(s.host, 'Raise by', '% of the current load')
    type(field(s.host, 'Raise by (%)'), '5')
    expect(s.host.textContent).toContain('= 5 kg')
    expect(field(s.host, 'Round to (kg)')).toBeTruthy()
    expect(saved(s)).toEqual({ ...base, loadStep: { pct: 5, of: 'load' } })
  })

  it('takes the shares of the set entered, and leaves the plan’s own reps and sets alone', () => {
    useStore.setState(s => ({ S: { ...s.S, workouts: [] } }))
    const s = open(base)
    pick(s.host, 'Initial load', '% of 1RM')
    type(field(s.host, 'Initial load (%)'), '80')
    type(field(s.host, 'Best set: weight (kg)'), '120')
    type(field(s.host, 'Best set: reps'), '1')
    expect(s.host.textContent).toContain('= 95 kg')
    expect(saved(s)).toEqual({ ...base, weight: 95, loadStart: { pct: 80, rm: 1 }, loadRef: { w: 120, reps: 1, u: 'kg', d: '' } })
  })

  it('stops asking once the log can answer, and swaps an entered set for the log’s in one tap', () => {
    const s = open({ ...base, loadStart: { pct: 80, rm: 1 }, loadRef: { w: 140, reps: 1, u: 'kg', d: '' } })
    const block = repMax(s.host)
    expect(block.querySelector('input')).toBeNull()
    expect(block.textContent).toContain('140 kg × 1')
    act(() => [...block.querySelectorAll('button')].find(b => b.textContent === 'Use your log: 100 kg × 5').click())
    expect(repMax(s.host).textContent).toContain('1RM 116.7 kg')
    expect(repMax(s.host).querySelector('button')).toBeNull()
    expect(saved(s).loadRef).toEqual({ w: 100, reps: 5, u: 'kg', d: '2026-08-01' })
  })

  it('has the block once, beside the step when only the step is a share of a rep max', () => {
    const s = open(base)
    pick(s.host, 'Raise by', '% of 1RM')
    expect(s.host.querySelectorAll('.load-rm')).toHaveLength(1)
    pick(s.host, 'Target load', '% of 1RM')
    expect(s.host.querySelectorAll('.load-rm')).toHaveLength(1)
  })

  it('offers an assistance machine only what it can use', () => {
    const s = open(base, ASSISTED)
    expect(rowNamed(s.host, 'Initial load')).toBeUndefined()
    expect(options(s.host, 'Target load').map(o => o.querySelector('.lrow-t').textContent)).toEqual(['None', 'kg'])
    expect(options(s.host, 'Raise by').map(o => o.querySelector('.lrow-t').textContent)).toEqual(['kg', '% of the current load'])
  })

  it('offers no target or step with progression off, and nothing under 5/3/1 or for a pyramid', () => {
    const off = open({ ...base, prog: 'off' }).host
    expect([rowNamed(off, 'Initial load'), rowNamed(off, 'Target load'), rowNamed(off, 'Raise by')].map(Boolean)).toEqual([true, false, false])
    for (const more of [{ prog: 'wendler' }, { pyramid: [8, 6, 4] }]) expect(rowNamed(open({ ...base, ...more }).host, 'Initial load')).toBeUndefined()
  })

  it('shows and keeps lb for an exercise pinned to it', () => {
    useStore.setState(s => ({ S: { ...s.S, exUnit: { '0025': { unit: 'lb', _ts: 1 } } } }))
    const s = open({ ...base, loadGoal: { w: 45.3592, u: 'kg' } })
    expect(field(s.host, 'Target load (lb)').value).toBe('100')
    expect(saved(s).loadGoal).toEqual({ w: 45.3592, u: 'kg' })
  })
})
