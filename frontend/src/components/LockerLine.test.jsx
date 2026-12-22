// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it } from 'vitest'
import LockerLine from './LockerLine.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
let host, root
beforeEach(() => { localStorage.clear(); host = document.createElement('div'); document.body.append(host); root = createRoot(host); act(() => root.render(<LockerLine />)) })
afterEach(() => { act(() => root.unmount()); host.remove() })

it('writes the locker number down, shows it and clears it (#1096)', () => {
  act(() => host.querySelector('.locker-line').click())
  const input = host.querySelector('input')
  expect(input.getAttribute('aria-label')).toBe('Locker number')
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '214')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  act(() => host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
  expect(host.querySelector('.locker-n').textContent).toBe('214')
  act(() => host.querySelector('.iconbtn').click())
  expect(host.querySelector('.locker-n')).toBeNull()
  expect(localStorage.getItem('og_locker')).toBeNull()
})
