// @vitest-environment happy-dom
// The kettlebell inventory sheet (Settings → Equipment → Kettlebells) writes how many of each size
// you own for the profile's unit, stamped, the way lib/kettlebells.ts reads it.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createRoot } from 'react-dom/client'
import { useStore, DEF } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { kettlebellInventorySheet } from './sheets.jsx'

const mounted = []
function mountTopSheet() {
  const sheet = useUI.getState().sheets.at(-1)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push(root)
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  return host
}
const S = () => useStore.getState().S
const button = (host, text) => [...host.querySelectorAll('button')].find(b => b.textContent.trim().startsWith(text))
const type = (el, value) => act(() => {
  const proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
})
const sizes = host => [...host.querySelectorAll('.stp-l')].map(el => el.textContent)
const bells = (...pairs) => pairs.map(([n, w]) => ({ w, n }))

describe('kettlebell inventory sheet', () => {
  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    useUI.setState({ sheets: [], toasts: [] })
    useStore.setState({ S: { ...JSON.parse(JSON.stringify(DEF)), unit: 'kg' }, user: null })
    document.body.innerHTML = ''
  })
  afterEach(() => { act(() => { mounted.splice(0).forEach(root => root.unmount()) }) })

  it('starts empty, fills a starter set, counts a size up and takes one off', () => {
    act(() => kettlebellInventorySheet())
    const host = mountTopSheet()
    expect(host.querySelector('h3').textContent).toBe('Kettlebells')
    expect(host.textContent).toContain('No list yet')
    act(() => button(host, 'Fill in 8 to 32 kg, every 4').click())
    expect(S().kettlebells.kg.bells).toEqual(bells([1, 8], [1, 12], [1, 16], [1, 20], [1, 24], [1, 28], [1, 32]))
    expect(S().kettlebells.kg._ts).toEqual(expect.any(Number))
    expect(sizes(host)).toEqual(['8 kg', '12 kg', '16 kg', '20 kg', '24 kg', '28 kg', '32 kg'])
    // The starter set is only offered to an empty list.
    expect(button(host, 'Fill in')).toBeUndefined()
    act(() => host.querySelector('[aria-label="16 kg: Increase"]').click())
    expect(S().kettlebells.kg.bells.find(b => b.w === 16)).toEqual({ w: 16, n: 2 })
    // One is the least a size on the list can be; the × takes it off.
    act(() => host.querySelector('[aria-label="8 kg: Decrease"]').click())
    expect(S().kettlebells.kg.bells[0]).toEqual({ w: 8, n: 1 })
    act(() => host.querySelector('[aria-label="Remove 8 kg"]').click())
    expect(S().kettlebells.kg.bells[0]).toEqual({ w: 12, n: 1 })
    act(() => button(host, 'Clear the list').click())
    expect(S().kettlebells.kg.bells).toEqual([])
  })

  it('keeps a size whose count is emptied to type a new one', () => {
    useStore.setState(s => ({ S: { ...s.S, kettlebells: { kg: { bells: bells([2, 16], [1, 24]), _ts: 1 } } } }))
    act(() => kettlebellInventorySheet())
    const host = mountTopSheet()
    const count = () => host.querySelector('input[aria-label="16 kg"]')
    type(count(), '')
    expect(sizes(host)).toEqual(['16 kg', '24 kg'])
    expect(S().kettlebells.kg.bells).toEqual(bells([2, 16], [1, 24]))
    type(count(), '3')
    expect(S().kettlebells.kg.bells).toEqual(bells([3, 16], [1, 24]))
    // Left empty (or on a 0), it goes back to the count it had.
    type(count(), '0')
    act(() => { count().dispatchEvent(new FocusEvent('focusout', { bubbles: true })) })
    expect(S().kettlebells.kg.bells).toEqual(bells([3, 16], [1, 24]))
    expect(count().value).toBe('3')
    // And the buttons step from that count again.
    act(() => host.querySelector('[aria-label="16 kg: Decrease"]').click())
    expect(S().kettlebells.kg.bells).toEqual(bells([2, 16], [1, 24]))
  })

  it('adds a typed size in order, once, and keeps the other unit alone', () => {
    useStore.setState(s => ({ S: { ...s.S, kettlebells: { kg: { bells: bells([2, 16], [1, 32]), _ts: 1 }, lb: { bells: bells([2, 35]), _ts: 1 } } } }))
    act(() => kettlebellInventorySheet())
    const host = mountTopSheet()
    const input = host.querySelector('input[aria-label="Another size (kg)"]')
    type(input, '24')
    act(() => button(host, 'Add').click())
    expect(S().kettlebells.kg.bells).toEqual(bells([2, 16], [1, 24], [1, 32]))
    type(host.querySelector('input[aria-label="Another size (kg)"]'), '16')
    act(() => button(host, 'Add').click())
    expect(S().kettlebells.kg.bells).toEqual(bells([2, 16], [1, 24], [1, 32]))
    expect(S().kettlebells.lb).toEqual({ bells: bells([2, 35]), _ts: 1 })
  })

  it('takes a pasted list: every number is one more bell, a size named twice is two', () => {
    useStore.setState(s => ({ S: { ...s.S, kettlebells: { kg: { bells: bells([1, 16], [1, 12]), _ts: 1 } } } }))
    act(() => kettlebellInventorySheet())
    const host = mountTopSheet()
    act(() => button(host, 'Add several at once').click())
    type(host.querySelector('textarea'), '16, 24, 24, 32 32\n40')
    act(() => button(host, 'Add all').click())
    expect(S().kettlebells.kg.bells).toEqual(bells([1, 12], [2, 16], [2, 24], [2, 32], [1, 40]))
  })

  it('says "I own no kettlebells" with a switch, stamped, and keeps the list for later', () => {
    useStore.setState(s => ({ S: { ...s.S, kettlebells: { kg: { bells: bells([2, 16], [2, 24]), _ts: 1 } } } }))
    act(() => kettlebellInventorySheet())
    const host = mountTopSheet()
    const sw = () => host.querySelector('[role="switch"], input[type="checkbox"]')
    expect(host.textContent).toContain('I own no kettlebells')
    expect(sizes(host)).toHaveLength(2)
    act(() => sw().click())
    expect(S().kettlebells.none).toEqual({ on: true, _ts: expect.any(Number) })
    expect(sizes(host)).toHaveLength(0)
    expect(S().kettlebells.kg.bells).toEqual(bells([2, 16], [2, 24]))
    act(() => sw().click())
    expect(S().kettlebells.none.on).toBe(false)
    expect(sizes(host)).toHaveLength(2)
  })

  it('offers the lb starter set to a lb profile', () => {
    useStore.setState(s => ({ S: { ...s.S, unit: 'lb' } }))
    act(() => kettlebellInventorySheet())
    const host = mountTopSheet()
    act(() => button(host, 'Fill in 10 to 50 lb, every 5').click())
    expect(S().kettlebells.lb.bells.slice(0, 3)).toEqual(bells([1, 10], [1, 15], [1, 20]))
    expect(S().kettlebells.kg).toBeUndefined()
  })
})
