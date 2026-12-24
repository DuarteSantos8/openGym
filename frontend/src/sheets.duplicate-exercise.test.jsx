// @vitest-environment happy-dom
// Duplicate an exercise (reeverm, hatsflyingcel on Discord: the same exercise on different machines
// per gym). The detail sheet offers "Make a custom copy" on a catalogue exercise and "Duplicate" on
// one of your own; the copy opens in the edit form, starts with no history, and shows the
// original's picture by reference.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createRoot } from 'react-dom/client'
import { EXIDX, imgSrc, figureOf } from './lib/exercises.ts'
import { DEF, useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { exerciseDetailSheet } from './sheets.jsx'
import { Thumb } from './components/Media.jsx'

const BENCH = '0025'
const mounted = []
const S = () => useStore.getState().S

function render(el) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push(root)
  act(() => root.render(el))
  return host
}
const renderTop = () => {
  const sheet = useUI.getState().sheets.at(-1)
  return render(sheet.render(() => useUI.getState().closeSheet(sheet.id)))
}
const button = (host, text) => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === text)

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  useUI.setState({ sheets: [], toastMsg: '' })
  useStore.setState({
    S: { ...structuredClone(DEF), workouts: [{ id: 'w1', d: '2026-11-01', start: 1, end: 2, entries: [{ id: BENCH, sets: [{ w: 60, r: 5, done: true }] }], prs: [] }] },
    user: null,
  })
  document.body.innerHTML = ''
})
afterEach(() => { act(() => { mounted.splice(0).forEach(root => root.unmount()) }) })

describe('duplicate an exercise', () => {
  it('makes a custom copy of a catalogue exercise, opens it to rename, with no history', () => {
    exerciseDetailSheet(EXIDX[BENCH])
    const host = renderTop()
    act(() => host.querySelector('[data-optfold] button').click())
    expect(button(host, 'Duplicate')).toBeUndefined()
    act(() => button(host, 'Make a custom copy').click())
    const copy = S().customEx.at(-1)
    expect(copy).toMatchObject({ custom: true, bp: 'chest', eq: 'barbell', mediaFrom: BENCH })
    expect(copy.n).toMatch(/ 2$/)
    expect(useUI.getState().toastMsg).toBe(`“${copy.n}” created`)
    // the edit form of the copy, in place of the detail sheet
    expect(useUI.getState().sheets).toHaveLength(1)
    const form = renderTop()
    // titled as the new exercise it is to the person, not "Edit custom exercise" (QA 1.4.7)
    expect(form.querySelector('h3').textContent).toBe('New copy')
    expect(form.querySelector('input.input').value).toBe(copy.n)
    // its history starts empty: the logged sets stay with the original
    expect(S().workouts.flatMap(w => w.entries).map(e => e.id)).toEqual([BENCH])
  })

  it('shows the original animation still for the copy, by reference', () => {
    exerciseDetailSheet(EXIDX[BENCH])
    const h0 = renderTop()
    act(() => h0.querySelector('[data-optfold] button').click())
    expect(button(h0, 'Make a custom copy')).toBeTruthy()
    act(() => button(h0, 'Make a custom copy').click())
    const copy = EXIDX[S().customEx.at(-1).id]
    const img = render(<Thumb ex={copy} />).querySelector('img.thumb')
    expect(img.getAttribute('src')).toBe(imgSrc(EXIDX[BENCH], figureOf(S())))
  })

  it('duplicates one of your own, keeping its picture reference', () => {
    const ref = { kind: 'image', hash: 'a'.repeat(64), mime: 'image/webp', size: 10, width: 4, height: 3, at: 1 }
    useStore.getState().update(s => { s.customEx = [{ id: 'c1', n: 'Hack squat', custom: true, bp: 'upper legs', eq: 'machine', tg: 'quads', media: ref }] })
    exerciseDetailSheet(EXIDX.c1)
    const host = renderTop()
    act(() => host.querySelector('[data-optfold] button').click())
    expect(button(host, 'Make a custom copy')).toBeUndefined()
    act(() => button(host, 'Duplicate').click())
    expect(S().customEx).toHaveLength(2)
    expect(S().customEx[1]).toMatchObject({ n: 'Hack squat 2', bp: 'upper legs', eq: 'machine', media: ref })
    expect(S().customEx[0].n).toBe('Hack squat')
  })
})
