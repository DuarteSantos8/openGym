// @vitest-environment happy-dom
// Discord, "Tap to play doesn't work on iPhone": WebKit can refuse a muted clip's autoplay (Low
// Power Mode), and the tap only flipped state, so play() ran from an effect after the gesture was
// over and was refused again. Now a refused autoplay reads "tap to play", and the tap itself plays.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Media from './Media.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
vi.mock('../store/useStore.js', () => {
  const snap = () => ({ S: { gifSize: 'full' }, update: () => {} })
  const useStore = selector => selector(snap())
  useStore.getState = snap
  return { useStore }
})

const EX = { id: 'bench', n: 'bench press', gif: 'bench.mp4', img: 'bench.webp' }
let host, root, inTap, calls, refuse
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise(r => setTimeout(r, 0)) }) }
beforeEach(() => {
  // On screen from the start: happy-dom's own observer never reports, and a clip waits for that.
  vi.stubGlobal('IntersectionObserver', class {
    constructor(cb) { this.cb = cb }
    observe(el) { queueMicrotask(() => this.cb([{ target: el, isIntersecting: true }])) }
    unobserve() {}
  })
  inTap = false
  calls = []
  refuse = true
  // Like WebKit: a refused play() leaves the clip paused, one that went through is playing.
  HTMLMediaElement.prototype.play = vi.fn(function () {
    calls.push(inTap)
    if (refuse && !inTap) { const e = new Error('refused'); e.name = 'NotAllowedError'; return Promise.reject(e) }
    this._on = true
    return Promise.resolve()
  })
  HTMLMediaElement.prototype.pause = vi.fn(function () { this._on = false })
  Object.defineProperty(HTMLMediaElement.prototype, 'paused', { configurable: true, get() { return !this._on } })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals() })
const hint = () => host.querySelector('.gifhint').textContent
const tap = () => act(() => { inTap = true; host.querySelector('.exmedia').click(); inTap = false })

describe('a built-in clip', () => {
  it('shows its still until it has played once, and leaves the start to autoplayClip (#2258)', () => {
    act(() => root.render(<Media ex={EX} />))
    const video = host.querySelector('video')
    expect(video.style.backgroundImage).toContain('bench.webp')
    expect(video.hasAttribute('autoplay')).toBe(false)
  })

  it('reads "tap to play" when autoplay is refused, and the tap plays it inside the gesture', async () => {
    act(() => root.render(<Media ex={EX} />))
    await settle()
    expect(host.querySelector('video')).toBeTruthy()
    expect(calls[0]).toBe(false)
    expect(hint()).toContain('tap to play')
    tap()
    await settle()
    expect(calls).toContain(true)
    expect(hint()).toContain('tap to pause')
  })

  it('autoplay that works keeps "tap to pause", and a tap pauses without playing', async () => {
    refuse = false
    act(() => root.render(<Media ex={EX} />))
    await settle()
    expect(hint()).toContain('tap to pause')
    const before = calls.length
    tap()
    await settle()
    expect(calls.length).toBe(before)
    expect(HTMLMediaElement.prototype.pause).toHaveBeenCalled()
    expect(hint()).toContain('tap to play')
  })
})
