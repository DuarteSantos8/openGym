// @vitest-environment happy-dom
// Settings → Look & Home → Desktop layout (Beta): off as it ships, marked Beta, and its line says
// whether it is in use on this screen. Switching it on puts the class desktop.css waits for on
// <html>, on this device only.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DesktopLayoutRow } from './DisplayRows.jsx'
import { applyLayout, _resetLayout, LAYOUT_EVENT } from '../lib/desktop-layout.ts'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let host, root
const screenSize = (w, h) => {
  Object.defineProperty(window.screen, 'width', { value: w, configurable: true })
  Object.defineProperty(window.screen, 'height', { value: h, configurable: true })
}
beforeEach(() => {
  localStorage.clear()
  _resetLayout()
  screenSize(1920, 1080)
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  applyLayout('phone', { save: true })
  localStorage.clear()
})

const html = () => document.documentElement.classList.contains('desktop-layout')
const sub = () => host.querySelector('.lrow-s').textContent
const sw = () => host.querySelector('[role="switch"]')

describe('Desktop layout row', () => {
  it('is off as it ships, with a Beta mark and what it is for', () => {
    act(() => root.render(<DesktopLayoutRow />))
    expect(host.querySelector('.lrow-t').textContent).toBe('Desktop layout')
    expect(host.querySelector('.beta-tag').textContent).toBe('Beta')
    expect(sw().getAttribute('aria-checked')).toBe('false')
    expect(sw().getAttribute('aria-label')).toBe('Desktop layout')
    expect(sub()).toMatch(/^Sidebar and side-by-side pages on wide screens/)
    expect(html()).toBe(false)
  })

  it('switched on, it is in use on a computer screen and kept on this device', () => {
    act(() => root.render(<DesktopLayoutRow />))
    act(() => sw().click())
    expect(sw().getAttribute('aria-checked')).toBe('true')
    expect(html()).toBe(true)
    expect(JSON.parse(localStorage.getItem('gym_layout'))).toBe('desktop')
    expect(sub()).toBe(window.matchMedia('(min-width: 768px) and (min-height: 540px)').matches
      ? 'In use on this screen.' : 'Not in use here: this window is too narrow.')
    act(() => sw().click())
    expect(html()).toBe(false)
    expect(JSON.parse(localStorage.getItem('gym_layout'))).toBe('phone')
  })

  it('on a phone screen the switch can be on, but nothing changes, and the row says so', () => {
    screenSize(393, 852)
    act(() => root.render(<DesktopLayoutRow />))
    act(() => sw().click())
    expect(sw().getAttribute('aria-checked')).toBe('true')
    expect(html()).toBe(false)
    expect(sub()).toBe('Not in use on a phone screen. A folding phone switches when you open it.')
  })

  it('stays on when this device will not save the choice', () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('QuotaExceededError') })
    try {
      act(() => root.render(<DesktopLayoutRow />))
      act(() => sw().click())
      act(() => { window.dispatchEvent(new Event(LAYOUT_EVENT)) })
      expect(sw().getAttribute('aria-checked')).toBe('true')
      expect(html()).toBe(true)
    } finally { spy.mockRestore() }
  })

  it('follows a change made elsewhere in the app', () => {
    act(() => root.render(<DesktopLayoutRow />))
    act(() => { applyLayout('desktop'); window.dispatchEvent(new Event(LAYOUT_EVENT)) })
    expect(sw().getAttribute('aria-checked')).toBe('true')
  })
})
