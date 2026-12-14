// @vitest-environment happy-dom
// Hold each rep (rehab feedback, 1.4.7): the exercise sheet takes the seconds every rep is held,
// on a rep exercise with weight, bodyweight or bands, and saves it on the slot only when set.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { EXIDX } from './lib/exercises.ts'
import { DEF, useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { exConfigSheet } from './sheets.jsx'

const BENCH = '0025'
const PUSHUP = '0662'
const PLANK = '0463'
const LABEL = 'Hold each rep (s)'
const mounted = []
function open(ex, existing) {
  useStore.setState({ S: structuredClone(DEF), user: null })
  const onSave = vi.fn()
  exConfigSheet(ex, existing, onSave, null, null)
  const sheet = useUI.getState().sheets.at(-1)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push(root)
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  const field = label => [...host.querySelectorAll('.stp-w')].find(w => w.querySelector('.stp-l')?.textContent === label)?.querySelector('input.num')
  const type = (el, value) => act(() => {
    Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
  const save = () => act(() => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === 'Save').click())
  return { host, field, type, save, onSave }
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  useUI.setState({ sheets: [] })
  document.body.innerHTML = ''
})
afterEach(() => { act(() => { mounted.splice(0).forEach(root => root.unmount()) }) })

describe('Hold each rep in the exercise sheet', () => {
  it('saves the seconds on a weighted rep exercise', () => {
    const v = open(EXIDX[BENCH], { sets: 3, reps: 10, weight: 20, mode: 'reps' })
    expect(v.field(LABEL).value).toBe('0')
    expect(v.host.textContent).toContain('0 is off')
    v.type(v.field(LABEL), '5')
    expect(v.host.textContent).toContain('hold 5 s, back to rest')
    v.save()
    expect(v.onSave.mock.calls[0][0]).toMatchObject({ sets: 3, reps: 10, repHold: 5 })
  })

  it('is there for bodyweight work too, and reopens with the saved hold', () => {
    const v = open(EXIDX[PUSHUP], { sets: 3, reps: 10, mode: 'reps', bodyweight: true, repHold: 8 })
    expect(v.field(LABEL).value).toBe('8')
    v.save()
    expect(v.onSave.mock.calls[0][0]).toMatchObject({ repHold: 8 })
  })

  it('0 takes it off and leaves the key out', () => {
    const v = open(EXIDX[BENCH], { sets: 3, reps: 10, mode: 'reps', repHold: 5 })
    v.type(v.field(LABEL), '0')
    v.save()
    expect(v.onSave.mock.calls[0][0]).not.toHaveProperty('repHold')
  })

  it('a timed hold has no hold per rep', () => {
    const v = open(EXIDX[PLANK], { sets: 3, sec: 30, mode: 'time' })
    expect(v.field(LABEL)).toBeUndefined()
    v.save()
    expect(v.onSave.mock.calls[0][0]).not.toHaveProperty('repHold')
  })
})
