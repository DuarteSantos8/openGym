// @vitest-environment happy-dom
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { EXDB } from './lib/exercises.ts'
import { useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { exConfigSheet } from './sheets.jsx'
import { bindUI } from './components/ui.jsx'

// Triple progression (issue #179) on the exercise's settings: picked like any rule, with the set
// ceiling next to the rep range.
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
const open = (cfg, onSave = vi.fn()) => {
  exConfigSheet(ex, { sets: 3, reps: 12, weight: 40, mode: 'reps', ...cfg }, onSave)
  return render(useUI.getState().sheets.at(-1))
}
const rowNamed = (host, title) => [...host.querySelectorAll('.lrow')].find(r => r.querySelector('.lrow-t')?.textContent === title)
const labels = host => [...host.querySelectorAll('.stp-l')].map(l => l.textContent)
const stepperValue = (host, label) => [...host.querySelectorAll('.stp-w')].find(w => w.querySelector('.stp-l')?.textContent === label)?.querySelector('input')?.value
const save = host => act(() => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === 'Save').click())
const pickRule = (host, name) => {
  act(() => rowNamed(host, 'Rule').click())
  const picker = render(useUI.getState().sheets.at(-1))
  const options = [...picker.querySelectorAll('button.lrow')].map(el => el.querySelector('.lrow-t')?.textContent)
  const el = [...picker.querySelectorAll('button.lrow')].find(b => b.querySelector('.lrow-t')?.textContent === name)
  if (el) act(() => el.click())
  return options
}

describe('exercise settings: triple progression', () => {
  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    bindUI(useUI)
    useUI.setState({ sheets: [] })
    useStore.setState(s => ({ S: { ...s.S, unit: 'kg' } }))
    document.body.innerHTML = ''
  })
  afterEach(() => { act(() => { mounted.splice(0).forEach(([root, host]) => { root.unmount(); host.remove() }) }) })

  it('picked as the rule, it shows its explanation, the rep range and where the sets stop', () => {
    const onSave = vi.fn()
    const host = open({}, onSave)
    expect(pickRule(host, 'Triple progression')).toContain('Triple progression')
    expect(host.textContent).toContain('then a set is added')
    expect(labels(host)).toEqual(expect.arrayContaining(['Sets from', 'Reps from', 'Reps up to', 'Sets up to']))
    expect(labels(host)).not.toContain('Reps')
    // Room for two more sets to begin with, the usual 3 to 5.
    expect(stepperValue(host, 'Sets up to')).toBe('5')
    save(host)
    expect(onSave.mock.calls[0][0]).toMatchObject({ prog: 'triple', sets: 3, setsMax: 5, reps: 12, repsMin: 10 })
  })

  it('reopens a saved triple plan with its numbers, and a ceiling at the sets is not written', () => {
    const onSave = vi.fn()
    const host = open({ prog: 'triple', sets: 4, setsMax: 4, reps: 12, repsMin: 8 }, onSave)
    expect(stepperValue(host, 'Sets up to')).toBe('4')
    expect(stepperValue(host, 'Reps from')).toBe('8')
    save(host)
    expect(onSave.mock.calls[0][0]).toMatchObject({ prog: 'triple', sets: 4, repsMin: 8 })
    expect('setsMax' in onSave.mock.calls[0][0]).toBe(false)
  })

  it('in a circuit the rounds are the sets, so there is no ceiling to set', () => {
    const triple = { prog: 'triple', sets: 3, setsMax: 5, reps: 12, repsMin: 8, sg: 'g' }
    const circuit = open({ ...triple, sgCircuit: { mode: 'circuit', rounds: 3 } })
    expect(labels(circuit)).not.toContain('Sets up to')
    expect(circuit.textContent).not.toContain('a set is added')
    expect(labels(open({ ...triple, sgCircuit: { mode: 'amrap', cap: 600 } }))).toContain('Sets up to')
  })

  it('in a circuit bodyweight work is not promised an added set', () => {
    const bw = { bodyweight: true, weight: 0, repsMax: 12, sg: 'g' }
    const circuit = open({ ...bw, sgCircuit: { mode: 'circuit', rounds: 3 } }).textContent
    expect(circuit).not.toContain('a set is added')
    expect(circuit).not.toContain('then sets')
    expect(open({ ...bw, sgCircuit: { mode: 'amrap', cap: 600 } }).textContent).toContain('a set is added')
  })

  it('is not offered on bodyweight work with nothing added, which climbs reps and sets already', () => {
    const host = open({ bodyweight: true, weight: 0 })
    expect(pickRule(host, 'nothing')).not.toContain('Triple progression')
  })

  it('a plan with another rule saves no set ceiling', () => {
    const onSave = vi.fn()
    const host = open({ prog: 'double', repsMin: 8, setsMax: 5 }, onSave)
    expect(labels(host)).not.toContain('Sets up to')
    save(host)
    expect('setsMax' in onSave.mock.calls[0][0]).toBe(false)
  })
})
