// @vitest-environment happy-dom
// The exercise page (1.4.9): what it is opened for comes first, everything set once per exercise
// waits in one closed row, and nothing went missing on the way.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEF, useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { bindUI } from './components/ui.jsx'
import { exerciseDetailSheet } from './sheets.jsx'
import { EXIDX } from './lib/exercises.ts'
import { _setLangState, instrFor } from './lib/i18n-core.ts'

bindUI(useUI)
const BENCH = '0025'
let root, host
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  _setLangState('en', null, null, null)
  useStore.setState({ user: null, config: null, S: { ...structuredClone(DEF),
    workouts: [{ id: 'w1', d: '2026-11-05', start: 1, end: 2, prs: [], entries: [{ id: BENCH, target: { mode: 'reps' }, sets: [{ w: 60, r: 8, done: true }, { w: 62.5, r: 6, done: true }] }] }] } })
  useUI.setState({ sheets: [], toastMsg: '' })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove() })
// The steps arrive in their own chunk the first time a sheet asks.
const steps = () => host.querySelectorAll('.steps-list li').length
const show = async id => { exerciseDetailSheet(EXIDX[id]); act(() => root.render(useUI.getState().sheets.at(-1).render(() => {})))
  for (let n = 0; n < 200 && !steps(); n++) await act(() => new Promise(r => setTimeout(r, 25)))
}
const button = text => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === text)
const fold = () => host.querySelector('[data-optfold] button')
const headings = () => [...host.querySelectorAll('h4.sec')].map(h => h.textContent)

describe('the exercise page', () => {
  it('leads with last time, best and History, then how to, then the plan button, then the setup row', async () => {
    await show(BENCH)
    const last = host.querySelector('.ex-last')
    expect(last.textContent).toContain('Last time')
    expect(last.textContent).toContain('62.5')
    expect(last.textContent).toContain('Best:')
    expect(last.contains(button('History'))).toBe(true)
    const order = [last, host.querySelector('.steps-list'), button('Watch on YouTube'), button('Add to my plan'), fold()]
    for (const el of order) expect(el).toBeTruthy()
    for (let i = 1; i < order.length; i++) expect(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING, i).toBeTruthy()
    expect(headings()).not.toContain('Weight unit')
  })

  it('shows three steps, and all of them on a tap', async () => {
    await show(BENCH)
    const all = instrFor(EXIDX[BENCH]).length
    expect(all).toBeGreaterThan(3)
    expect(steps()).toBe(3)
    act(() => button('Show all').click())
    expect(steps()).toBe(all)
    act(() => button('Show less').click())
    expect(steps()).toBe(3)
  })

  it('the setup row names what it holds, and one tap brings all of it', async () => {
    await show(BENCH)
    expect(fold().getAttribute('aria-expanded')).toBe('false')
    expect(fold().textContent).toBe('Set up this exerciseWeight unit · Plate loading · Other names · Your photo or video')
    expect(fold().dataset.tour).toBe('ex-unit')
    act(() => fold().click())
    expect(headings()).toEqual(expect.arrayContaining(['Weight unit', 'Plate loading']))
    for (const b of ['Add another name', 'Make a custom copy', 'Merge into…']) expect(button(b), b).toBeTruthy()
    expect(host.textContent).toContain('Your photo or video')
  })

  it('names your photo only where the server takes one', async () => {
    useStore.setState({ user: { id: 'u' }, config: {} })
    await show(BENCH)
    expect(fold().textContent).toBe('Set up this exerciseWeight unit · Plate loading · Other names')
  })

  it('a half-typed name survives closing the row', async () => {
    await show(BENCH)
    act(() => fold().click())
    act(() => button('Add another name').click())
    const field = host.querySelector('input[aria-describedby]')
    act(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, 'Flat'); field.dispatchEvent(new Event('input', { bubbles: true })) })
    act(() => fold().click())
    expect(host.querySelector('.optfold-b').hidden).toBe(true)
    act(() => fold().click())
    expect(host.querySelector('input[aria-describedby]').value).toBe('Flat')
  })

  it('cardio has no weight unit to set up, so the tutorial does not point there', async () => {
    await show('0685')
    expect(fold().textContent).not.toContain('Weight unit')
    expect(fold().dataset.tour).toBeUndefined()
  })
})
