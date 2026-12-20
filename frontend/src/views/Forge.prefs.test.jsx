// @vitest-environment happy-dom
// The Forge reads its preferences live, not once per mount: the browser can turn the data saver
// on while the page is open, and the motion switch lives in localStorage, which another tab can
// change. A video that must not play is taken out of the page, so it stops loading and seeking.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { DEF, useStore } from '../store/useStore.js'

vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }))
vi.mock('../components/StartSheets.jsx', () => ({ startPickerSheet: vi.fn() }))

import Forge from './Forge.jsx'

let host, root, listeners
beforeEach(() => {
  useStore.setState({ S: structuredClone(DEF), user: null, config: null })
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  localStorage.removeItem('iv_forge_static')
  listeners = {}
  const connection = {
    saveData: false,
    addEventListener: (type, fn) => { (listeners[type] = listeners[type] || []).push(fn) },
    removeEventListener: (type, fn) => { listeners[type] = (listeners[type] || []).filter(f => f !== fn) },
  }
  Object.defineProperty(globalThis.navigator, 'connection', { value: connection, configurable: true, writable: true })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove() })

const mount = () => act(() => root.render(<Forge />))
const change = () => act(() => { for (const fn of listeners.change || []) fn({ target: globalThis.navigator.connection }) })
const motionButton = () => [...host.querySelectorAll('button')].find(b => /Motion/.test(b.textContent))

describe('the Forge reads its preferences live', () => {
  it('the video is there while the data saver is off, and gone when the browser turns it on', () => {
    mount()
    expect(host.querySelector('video')).toBeTruthy()
    globalThis.navigator.connection.saveData = true
    change()
    expect(host.querySelector('video')).toBe(null)
    // The Motion switch goes with it: there is nothing left to choose.
    expect(motionButton()).toBeFalsy()
  })

  it('a connection change that leaves the data saver alone keeps the video', () => {
    mount()
    const video = host.querySelector('video')
    expect(video).toBeTruthy()
    // The connection event also fires when the network quality changes. The data saver is still
    // off, so the state does not change and the video stays the same element: the page does not
    // tear the video down and load it again.
    change()
    expect(globalThis.navigator.connection.saveData).toBe(false)
    expect(host.querySelector('video')).toBe(video)
  })

  it('another tab turning the motion off takes the video away here too', () => {
    mount()
    expect(host.querySelector('video')).toBeTruthy()
    localStorage.setItem('iv_forge_static', '1')
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key: 'iv_forge_static', newValue: '1' })) })
    expect(host.querySelector('video')).toBe(null)
    // The switch reads "Motion Off" now, and it is no longer pressed.
    expect(motionButton().textContent).toContain('Off')
    expect(motionButton().getAttribute('aria-pressed')).toBe('false')
  })

  it('the motion switch writes the preference and takes the video away at once', () => {
    mount()
    expect(host.querySelector('video')).toBeTruthy()
    act(() => motionButton().click())
    expect(host.querySelector('video')).toBe(null)
    expect(localStorage.getItem('iv_forge_static')).toBe('1')
  })
})
