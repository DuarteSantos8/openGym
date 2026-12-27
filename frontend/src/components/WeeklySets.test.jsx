// @vitest-environment happy-dom
// Weekly sets per muscle against a target range: the Home line and the ranges sheet (the Stats
// bars are tested with the Muscles card, views/Stats.redesign.test.jsx).
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createRoot } from 'react-dom/client'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { todayISO } from '../lib/format.ts'
import { WeeklySetsHomeLine, muscleTargetsSheet } from './WeeklySets.jsx'

const BENCH = '0025'
const mounted = []
const render = el => {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push(root)
  act(() => root.render(el))
  return host
}
const bench = n => ({ id: 'w' + n, d: todayISO(), start: Date.now(), entries: [{ id: BENCH, sets: Array.from({ length: n }, () => ({ w: 60, r: 8, done: true })) }] })
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  useUI.setState({ sheets: [] })
  useStore.setState({ S: { ...structuredClone(DEF), workouts: [bench(12)] }, user: null })
})
afterEach(() => { act(() => { mounted.splice(0).forEach(r => r.unmount()) }) })

describe('weekly sets per muscle', () => {
  it('the Home line names the muscle with the most room, and says nothing before a set this week', () => {
    let host = render(<WeeklySetsHomeLine S={useStore.getState().S} onOpen={() => {}} />)
    expect(host.textContent).toMatch(/^Most room this week: .+, 0 of \d+–\d+ sets$/)
    host = render(<WeeklySetsHomeLine S={{ ...useStore.getState().S, workouts: [] }} onOpen={() => {}} />)
    expect(host.textContent).toBe('')
  })
  it('a range set in the sheet is the profile’s, and back to the defaults clears it', () => {
    muscleTargetsSheet()
    const sheet = useUI.getState().sheets.at(-1)
    const host = render(sheet.render(() => {}))
    act(() => host.querySelector('[aria-label="Increase Chest: low end"]').click())
    expect(useStore.getState().S.muscleTargets).toEqual({ chest: [11, 20] })
    act(() => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === 'Back to the defaults').click())
    expect(useStore.getState().S.muscleTargets).toBeUndefined()
  })

  it('the sheet keeps both steppers together', () => {
    muscleTargetsSheet()
    const sheet = render(useUI.getState().sheets.at(-1).render(() => {}))
    const edit = sheet.querySelector('.wsets-edit')
    expect(edit.querySelectorAll('.wsets-edit-r .stp')).toHaveLength(2)
  })
  // Typing "15" over the high end passes through 1 first; that used to drag the low end to 1.
  const type = (input, value) => act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  const field = (host, name) => host.querySelector(`input[aria-label="${name}"]`)
  it('typing the high end a digit at a time leaves the low end alone', () => {
    muscleTargetsSheet()
    const host = render(useUI.getState().sheets.at(-1).render(() => {}))
    const hi = field(host, 'Chest: high end')
    act(() => hi.focus())
    type(hi, '1')
    expect(field(host, 'Chest: low end').value).toBe('10')
    type(hi, '15')
    expect(useStore.getState().S.muscleTargets).toEqual({ chest: [10, 15] })
    act(() => hi.blur())
    expect(useStore.getState().S.muscleTargets).toEqual({ chest: [10, 15] })
    expect(field(host, 'Chest: low end').value).toBe('10')
  })
  it('a high end left below the low end takes the low end down with it once the field is left', () => {
    muscleTargetsSheet()
    const host = render(useUI.getState().sheets.at(-1).render(() => {}))
    const hi = field(host, 'Chest: high end')
    act(() => hi.focus())
    type(hi, '6')
    expect(useStore.getState().S.muscleTargets).toBeUndefined()
    act(() => hi.blur())
    expect(useStore.getState().S.muscleTargets).toEqual({ chest: [6, 6] })
  })
  it('a low end typed past the high end takes the high end up once the field is left', () => {
    muscleTargetsSheet()
    const host = render(useUI.getState().sheets.at(-1).render(() => {}))
    const lo = field(host, 'Chest: low end')
    act(() => lo.focus())
    type(lo, '2')
    type(lo, '25')
    act(() => lo.blur())
    expect(useStore.getState().S.muscleTargets).toEqual({ chest: [25, 25] })
  })
})
