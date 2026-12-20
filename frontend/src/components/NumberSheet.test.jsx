// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useUI } from '../store/useUI.js'
import { numberSheet } from './NumberSheet.jsx'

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

  it('closes on Done, keeping what was set', () => {
    open()
    act(() => [...host.querySelectorAll('button')].find(b => b.textContent === 'Done').click())
    expect(useUI.getState().sheets).toHaveLength(0)
  })
})
