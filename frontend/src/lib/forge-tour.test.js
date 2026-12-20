// @vitest-environment happy-dom
// frontend/public/forge/tour.js against a stand-in page. The public tour page reads its
// preferences live: the motion switch lives in localStorage, which another tab can change, and
// the browser can turn the data saver on while the page is open. A video that must not play is
// taken out of the page, so it stops loading and seeking.
import { beforeAll, describe, expect, it } from 'vitest'

let connection, listeners

beforeAll(async () => {
  // The connection stand-in has to be in place before the script loads: the script subscribes to
  // it as it loads, and a subscription made afterwards would never fire.
  listeners = {}
  connection = {
    saveData: false,
    effectiveType: '4g',
    addEventListener: (type, fn) => { (listeners[type] = listeners[type] || []).push(fn) },
    removeEventListener: (type, fn) => { listeners[type] = (listeners[type] || []).filter(f => f !== fn) },
  }
  Object.defineProperty(globalThis.navigator, 'connection', { value: connection, configurable: true, writable: true })
  // The script registers its listeners as it loads, so it is loaded once, here.
  await import('../../public/forge/tour.js')
})

// A connection event, the way the browser sends one: the connection changes first, then the
// event goes out.
const connectionChange = patch => {
  Object.assign(connection, patch)
  for (const fn of listeners.change || []) fn({ target: connection })
}

describe('the public tour page reads its preferences live', () => {
  it('plays the video while the motion is on', () => {
    expect(document.querySelector('video')).toBeTruthy()
  })

  it('another tab turning the motion off removes the video', () => {
    localStorage.setItem('iv_forge_static', '1')
    window.dispatchEvent(new StorageEvent('storage', { key: 'iv_forge_static', newValue: '1' }))
    expect(document.querySelector('video')).toBeNull()
  })

  it('the motion coming back puts the video in the page again', () => {
    localStorage.removeItem('iv_forge_static')
    window.dispatchEvent(new StorageEvent('storage', { key: 'iv_forge_static', newValue: null }))
    expect(document.querySelector('video')).toBeTruthy()
  })
})

describe('the public tour page watches the data saver, and not the connection', () => {
  it('a network-quality change leaves the video alone', () => {
    const video = document.querySelector('video')
    expect(video).toBeTruthy()
    // The data saver is still off; only the quality of the connection changed.
    connectionChange({ effectiveType: '3g' })
    expect(connection.saveData).toBe(false)
    // The same element: the video was not taken out of the page and put back.
    expect(document.querySelector('video')).toBe(video)
  })

  it('the data saver turning on takes the video out of the page', () => {
    connectionChange({ saveData: true })
    expect(document.querySelector('video')).toBeNull()
  })

  it('the data saver turning off puts the video back', () => {
    connectionChange({ saveData: false })
    expect(document.querySelector('video')).toBeTruthy()
  })
})
