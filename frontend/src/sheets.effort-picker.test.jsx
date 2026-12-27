// @vitest-environment happy-dom
// The effort picker's "Exact" field used to write through on every change, and onPick concludes
// the set (issue #64): it ticks the set, beeps and starts the rest. So typing the `1` of `10`,
// or one tap of `+` (stepEffort returns the band minimum from null), logged a rating under the
// sheet you were still typing into — and on the last set of the last exercise, stacked the
// workout-complete dialog on top of it. Every earlier test mocked the sheet away and called
// onPick directly, so nothing rendered the real component. This does.
import React, { act } from 'react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { useUI } from './store/useUI.js'
import { effortPickerSheet } from './sheets.jsx'

const mounted = []

// Renders the real EffortPicker the way Modals does, and hands back the ways it can go away.
const openPicker = (kind, value, onPick) => {
  effortPickerSheet(kind, value, onPick)
  const sheet = useUI.getState().sheets.at(-1)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push(root)
  let closedByComponent = false
  act(() => root.render(sheet.render(() => { closedByComponent = true })))
  return {
    host,
    closed: () => closedByComponent,
    // Backdrop, swipe and Escape all end the same way: the sheet unmounts.
    dismiss: () => act(() => root.unmount()),
  }
}
const presetRows = host => [...host.querySelectorAll('.menu-item')].filter(r => !r.classList.contains('effpick-free'))
const buttonSaying = (host, text) => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === text)
const field = host => host.querySelector('input')
const tap = el => act(() => el.dispatchEvent(new MouseEvent('click', { bubbles: true })))
// React tracks the input's value through the prototype setter, so a bare el.value never reaches
// onChange. Same helper the weight-input and custom-target sheet tests use.
const type = (host, value) => act(() => {
  const el = field(host)
  Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
})

beforeEach(() => { globalThis.IS_REACT_ACT_ENVIRONMENT = true })

afterEach(() => {
  mounted.forEach(r => { try { act(() => r.unmount()) } catch { /* already unmounted */ } })
  mounted.length = 0
  document.body.innerHTML = ''
  useUI.setState({ sheets: [] })
})

describe('the effort picker commits once', () => {
  it('a preset row still logs on the tap, and closes', () => {
    const onPick = vi.fn()
    const p = openPicker('rir', null, onPick)
    const rows = presetRows(p.host)
    expect(rows.length).toBeGreaterThan(1)
    tap(rows[1])
    expect(onPick).toHaveBeenCalledTimes(1)
    expect(p.closed()).toBe(true)
    p.dismiss()
    expect(onPick).toHaveBeenCalledTimes(1)      // the unmount must not log a second time
  })

  it('typing an exact value logs nothing until the sheet goes away', () => {
    const onPick = vi.fn()
    const p = openPicker('rpe', null, onPick)
    type(p.host, '1')
    expect(onPick).not.toHaveBeenCalled()        // this is the bug: `1` used to be a rating
    type(p.host, '10')
    expect(onPick).not.toHaveBeenCalled()
    expect(p.closed()).toBe(false)
    p.dismiss()
    expect(onPick).toHaveBeenCalledTimes(1)
    expect(onPick).toHaveBeenCalledWith(10)
  })

  it('one tap of + logs nothing', () => {
    const onPick = vi.fn()
    const p = openPicker('rir', null, onPick)
    tap(p.host.querySelector('[aria-label="RIR: Increase"]'))
    expect(onPick).not.toHaveBeenCalled()
    expect(field(p.host).value).not.toBe('')     // the number moved on screen, though
  })

  // #1841: + tapped quickly grew the sheet by a Done button, which slid the stepper up and put
  // Done under the thumb. The buttons are there from the start and only switch on.
  it('keeps the sheet the same height while + is tapped: Done is there from the start, off', () => {
    const p = openPicker('rir', null, vi.fn())
    const count = () => p.host.querySelectorAll('button').length
    const before = count()
    expect(buttonSaying(p.host, 'Done').disabled).toBe(true)
    expect(buttonSaying(p.host, 'Clear rating').disabled).toBe(true)
    tap(p.host.querySelector('.effcell-stp button:last-child'))
    tap(p.host.querySelector('.effcell-stp button:last-child'))
    expect(count()).toBe(before)
    expect(buttonSaying(p.host, 'Done').disabled).toBe(false)
  })

  it('Done logs the typed value once, and the unmount after it does not repeat', () => {
    const onPick = vi.fn()
    const p = openPicker('rir', null, onPick)
    type(p.host, '3')
    tap(buttonSaying(p.host, 'Done'))
    expect(onPick).toHaveBeenCalledTimes(1)
    expect(onPick).toHaveBeenCalledWith(3)
    expect(p.closed()).toBe(true)
    p.dismiss()
    expect(onPick).toHaveBeenCalledTimes(1)
  })

  it('opening and dismissing without touching anything logs nothing', () => {
    const onPick = vi.fn()
    openPicker('rir', null, onPick).dismiss()
    expect(onPick).not.toHaveBeenCalled()
    // Same for a set that already carries a rating: reopening it must not re-log and re-tick.
    const again = vi.fn()
    openPicker('rir', 2, again).dismiss()
    expect(again).not.toHaveBeenCalled()
  })

  it('Clear rating logs null once', () => {
    const onPick = vi.fn()
    const p = openPicker('rir', 2, onPick)
    tap(buttonSaying(p.host, 'Clear rating'))
    expect(onPick).toHaveBeenCalledTimes(1)
    expect(onPick).toHaveBeenCalledWith(null)
    p.dismiss()
    expect(onPick).toHaveBeenCalledTimes(1)
  })

  it('typing a value then clearing it back to empty logs nothing', () => {
    const onPick = vi.fn()
    const p = openPicker('rir', null, onPick)
    type(p.host, '4')
    type(p.host, '')
    p.dismiss()
    expect(onPick).not.toHaveBeenCalled()
  })
})

// A screen reader hears what − and + change, on the scale the picker is in.
describe('the effort picker steppers', () => {
  it('name the scale they step', () => {
    const names = kind => [...openPicker(kind, null, vi.fn()).host.querySelectorAll('.effpick-free button')].map(b => b.getAttribute('aria-label'))
    expect(names('rir')).toEqual(['RIR: Decrease', 'RIR: Increase'])
    expect(names('rpe')).toEqual(['RPE: Decrease', 'RPE: Increase'])
  })
})

// Between − and + a bare "–" read as a third minus; the unset field says so in words.
describe('the effort picker exact field', () => {
  it('says Not set while empty', () => {
    const p = openPicker('rir', null, vi.fn())
    expect(field(p.host).placeholder).toBe('Not set')
  })
  // The words are longer than the old dash: the stepper grows for them and a long one (German
  // "Nicht angegeben") ends in an ellipsis on a narrow phone rather than being cut off.
  it('has room for the words', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf8')
    expect(css).toMatch(/\.effpick \.effpick-free \.stp\{flex:0 1 188px;min-width:148px\}/)
    expect(css).toMatch(/\.effpick \.effpick-free \.stp \.num\{[^}]*text-overflow:ellipsis/)
  })
})

// Cardio (Discord thehypetrainhobo): the same bands in RPE, worded for a run, not for reps left.
describe('the effort picker for cardio', () => {
  it('talks about how it felt and logs RPE', () => {
    const onPick = vi.fn()
    effortPickerSheet('rpe', null, onPick, { cardio: true })
    const sheet = useUI.getState().sheets.at(-1)
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    mounted.push(root)
    act(() => root.render(sheet.render(() => {})))
    expect(host.textContent).toContain('How hard did that feel?')
    expect(host.textContent).toContain('All out, nothing left')
    expect(host.textContent).toContain('Easy, you could chat the whole way')
    expect(host.textContent).not.toContain('reps')
    const rows = presetRows(host)
    expect(rows[0].textContent).toContain('10')
    tap(rows.at(-1))
    expect(onPick).toHaveBeenCalledWith(6)
  })

  it('a lift keeps its reps-left wording', () => {
    const p = openPicker('rir', null, vi.fn())
    expect(p.host.textContent).toContain('How hard was that set?')
    expect(p.host.textContent).toContain('Two more reps')
  })
})

// People met "RIR" for the first time right here, with the explanation three screens away.
describe('the (i) in the rating sheet', () => {
  it('opens the explanation over the picker and rates nothing', () => {
    const onPick = vi.fn()
    const p = openPicker('rir', null, onPick)
    const info = p.host.querySelector('.effpick-h .helpbtn')
    expect(info.getAttribute('aria-label')).toBe('What are RIR and RPE?')
    tap(info)
    expect(useUI.getState().sheets).toHaveLength(2)
    expect(p.closed()).toBe(false)
    expect(onPick).not.toHaveBeenCalled()
  })

  it('leaves it out for a run, which has no reps in reserve', () => {
    effortPickerSheet('rpe', null, vi.fn(), { cardio: true })
    const host = document.createElement('div'); document.body.appendChild(host)
    const root = createRoot(host); mounted.push(root)
    act(() => root.render(useUI.getState().sheets.at(-1).render(() => {})))
    expect(host.querySelector('.helpbtn')).toBe(null)
  })
})
