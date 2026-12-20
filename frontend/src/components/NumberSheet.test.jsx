// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useUI } from '../store/useUI.js'
import { numberSheet } from './NumberSheet.jsx'
import { WHEEL_ITEM } from './DurationWheel.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let host, root
afterEach(() => {
  if (root) act(() => root.unmount())
  host?.remove()
  root = host = null
  useUI.getState().closeAll()
})

const by = step => (v, dir) => Math.max(0, Math.round((v + dir * step) * 100) / 100)

function open(opts) {
  const onChange = vi.fn()
  act(() => { numberSheet({ title: 'Weight (kg)', value: 50, next: by(2.5), onChange, ...opts }) })
  const sheet = useUI.getState().sheets.at(-1)
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  return onChange
}

describe('number sheet', () => {
  it('opens on the value, the wheel on it among the steps down to 0 and 30 up', () => {
    open()
    const wheel = host.querySelector('[role="spinbutton"]')
    expect(wheel.getAttribute('aria-valuetext')).toBe('50')
    expect(wheel.getAttribute('aria-valuenow')).toBe('20')
    expect(wheel.getAttribute('aria-valuemax')).toBe('50')
    expect(host.querySelector('.dw-it.on').textContent).toBe('50')
  })

  it('turns by the buttons’ step and hands each value on at once', () => {
    const onChange = open()
    const wheel = host.querySelector('[role="spinbutton"]')
    act(() => wheel.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true })))
    expect(onChange).toHaveBeenLastCalledWith(52.5)
    expect(wheel.getAttribute('aria-valuetext')).toBe('52.5')
  })

  it('still takes a number typed into the field under the wheel', () => {
    const onChange = open()
    const input = host.querySelector('input')
    act(() => {
      Object.getOwnPropertyDescriptor(input.constructor.prototype, 'value').set.call(input, '61')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(onChange).toHaveBeenLastCalledWith(61)
    expect(host.querySelector('[role="spinbutton"]').getAttribute('aria-valuetext')).toBe('61')
  })

  it('labels each step with every place it has', () => {
    open({ value: 50, next: by(1.25) })
    const steps = [...host.querySelectorAll('.dw-it')].map(n => n.textContent)
    expect(steps).toContain('51.25')
    act(() => host.querySelector('[role="spinbutton"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true })))
    expect(host.querySelector('[role="spinbutton"]').getAttribute('aria-valuetext')).toBe('51.25')
  })

  it('takes the step the wheel was let go on when Done comes before it settles', () => {
    const onChange = open()
    const scroller = host.querySelector('.dw-scroll')
    act(() => { scroller.scrollTop = 22 * WHEEL_ITEM; scroller.dispatchEvent(new Event('scroll')) })
    expect(onChange).not.toHaveBeenCalled()
    act(() => [...host.querySelectorAll('button')].find(b => b.textContent === 'Done').click())
    expect(onChange).toHaveBeenLastCalledWith(55)
    expect(useUI.getState().sheets).toHaveLength(0)
  })

  it('keeps a typed number on Done while the wheel still rolls to it', () => {
    const onChange = open()
    const input = host.querySelector('input')
    act(() => {
      Object.getOwnPropertyDescriptor(input.constructor.prototype, 'value').set.call(input, '100')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const scroller = host.querySelector('.dw-scroll')
    act(() => { scroller.scrollTop = 30 * WHEEL_ITEM; scroller.dispatchEvent(new Event('scroll')) })
    act(() => [...host.querySelectorAll('button')].find(b => b.textContent === 'Done').click())
    expect(onChange).toHaveBeenLastCalledWith(100)
  })

  it('keeps a typed number between two steps on Done', () => {
    const onChange = open()
    const input = host.querySelector('input')
    act(() => {
      Object.getOwnPropertyDescriptor(input.constructor.prototype, 'value').set.call(input, '51')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    act(() => [...host.querySelectorAll('button')].find(b => b.textContent === 'Done').click())
    expect(onChange).toHaveBeenLastCalledWith(51)
  })

  it('closes on Done, keeping what was set', () => {
    open()
    act(() => [...host.querySelectorAll('button')].find(b => b.textContent === 'Done').click())
    expect(useUI.getState().sheets).toHaveLength(0)
  })
})
