// @vitest-environment happy-dom
// Compose for me (O14): the sheet deals an interval session from the kinds switched on, shuffles
// to the next deal, and hands the ids it shows back to the routine.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IntervalComposer } from './IntervalComposer.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { INTERVAL_BUILTIN } from '../lib/interval-pool.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
let root, host
const btn = text => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === text)
const shown = () => [...host.querySelectorAll('[data-compose-list] li')].map(li => li.dataset.id)
const kindOf = id => Object.keys(INTERVAL_BUILTIN).find(k => INTERVAL_BUILTIN[k].includes(id))

function mount(props = {}) {
  useStore.setState({ S: JSON.parse(JSON.stringify(DEF)) })
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
  act(() => root.render(<IntervalComposer close={props.close || (() => {})} onUse={props.onUse || (() => {})} initialSeed={1} max={props.max} />))
}
beforeEach(() => {})
afterEach(() => { act(() => root.unmount()); host.remove() })

describe('the interval composer', () => {
  it('shows six moves from all four kinds, no kind twice in a row', () => {
    mount()
    const ids = shown()
    expect(ids).toHaveLength(6)
    const kinds = ids.map(kindOf)
    expect(new Set(kinds)).toEqual(new Set(['legs', 'upper', 'core', 'cardio']))
    for (let i = 1; i < kinds.length; i++) expect(kinds[i]).not.toBe(kinds[i - 1])
  })

  it('keeps to the kinds switched on', () => {
    mount()
    act(() => host.querySelector('[data-kind="cardio"]').click())
    act(() => host.querySelector('[data-kind="upper"]').click())
    expect(host.querySelector('[data-kind="cardio"]').getAttribute('aria-pressed')).toBe('false')
    expect(new Set(shown().map(kindOf))).toEqual(new Set(['legs', 'core']))
  })

  it('says so, and offers nothing to use, with every kind off', () => {
    mount()
    for (const k of ['legs', 'upper', 'core', 'cardio']) act(() => host.querySelector(`[data-kind="${k}"]`).click())
    expect(host.querySelector('[data-compose-empty]')).toBeTruthy()
    expect(btn('Use these').disabled).toBe(true)
    expect(btn('Shuffle').disabled).toBe(true)
  })

  it('deals again on Shuffle', () => {
    mount()
    const first = shown()
    const deals = []
    for (let i = 0; i < 4; i++) { act(() => btn('Shuffle').click()); deals.push(shown().join()) }
    expect(deals.some(d => d !== first.join())).toBe(true)
  })

  it('deals no more than an EMOM has intervals for', () => {
    mount({ max: 4 })
    expect(shown()).toHaveLength(4)
    act(() => root.unmount()); host.remove()
    mount({ max: 1 })
    expect(shown()).toHaveLength(1)
  })

  it('hands back exactly the moves it shows, and closes', () => {
    const onUse = vi.fn(), close = vi.fn()
    mount({ onUse, close })
    const ids = shown()
    act(() => btn('Use these').click())
    expect(close).toHaveBeenCalledOnce()
    expect(onUse).toHaveBeenCalledWith(ids)
  })
})
