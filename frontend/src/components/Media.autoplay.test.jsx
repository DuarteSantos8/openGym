// @vitest-environment happy-dom
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { autoplayClip, autoplayMuted } from './Media.jsx'

// Android's WebView autoplays only a video that carries the muted *attribute*; React sets the
// property alone, and the catalogue loops sat on their first frame in the phone app.
describe('autoplayMuted', () => {
  it('sets the muted attribute and starts playback, swallowing a refusal', async () => {
    const el = { muted: false, defaultMuted: false, attrs: {}, setAttribute(k, v) { this.attrs[k] = v }, play: vi.fn(() => Promise.reject(new Error('NotAllowedError'))) }
    autoplayMuted(el)
    expect(el.muted).toBe(true)
    expect(el.defaultMuted).toBe(true)
    expect(el.attrs.muted).toBe('')
    expect(el.play).toHaveBeenCalled()
    await Promise.resolve()
  })
  it('ignores the unmount call', () => { expect(() => autoplayMuted(null)).not.toThrow() })
})

// A clip plays while it is on screen: one scrolled away is paused, and started again when it is
// back. While the page scrolls none is started: a chip tap in the List layout flies past every
// exercise in between and woke a decoder for each (#2258).
describe('autoplayClip', () => {
  let report
  const watched = new Set()
  const clip = () => ({
    paused: true, dataset: {}, setAttribute() {},
    play: vi.fn(function () { this.paused = false; return Promise.resolve() }),
    pause: vi.fn(function () { this.paused = true }),
  })
  const see = (el, isIntersecting) => report([{ target: el, isIntersecting }])
  const scroll = () => window.dispatchEvent(new Event('scroll'))
  beforeAll(() => {
    vi.stubGlobal('IntersectionObserver', class {
      constructor(cb) { report = cb }
      observe(el) { watched.add(el) }
      unobserve(el) { watched.delete(el) }
    })
  })
  afterAll(() => vi.unstubAllGlobals())
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => { vi.runAllTimers(); vi.useRealTimers() })

  it('starts a clip once it is in view, pauses it out of view, and stops watching it on unmount', () => {
    const el = clip()
    const stop = autoplayClip(el)
    expect(watched.has(el)).toBe(true)
    see(el, false)
    expect(el.play).not.toHaveBeenCalled()
    see(el, true)
    expect(el.play).toHaveBeenCalledTimes(1)
    see(el, false)
    expect(el.paused).toBe(true)
    see(el, true)
    expect(el.play).toHaveBeenCalledTimes(2)
    stop()
    expect(watched.has(el)).toBe(false)
  })

  it('starts only what is in view once the scroll rests, and leaves a playing clip alone', () => {
    const [here, passed, there] = [clip(), clip(), clip()]
    const stops = [here, passed, there].map(el => autoplayClip(el))
    see(here, true)
    scroll()
    expect(here.paused).toBe(false)
    see(passed, true)
    vi.advanceTimersByTime(80); scroll()
    see(passed, false); see(here, false); see(there, true)
    vi.advanceTimersByTime(80)
    expect(there.play).not.toHaveBeenCalled()
    vi.advanceTimersByTime(80)
    expect(there.paused).toBe(false)
    expect(passed.play).not.toHaveBeenCalled()
    expect(here.paused).toBe(true)
    stops.forEach(stop => stop())
  })

  it('a clip paused by hand stays paused after a scroll', () => {
    const el = clip()
    const stop = autoplayClip(el)
    el.dataset.paused = '1'
    see(el, true); scroll(); vi.runAllTimers()
    expect(el.play).not.toHaveBeenCalled()
    stop()
  })

  it('tells the caller when the browser refuses', async () => {
    const el = { ...clip(), play: () => Promise.reject(Object.assign(new Error('no'), { name: 'NotAllowedError' })) }
    const refused = vi.fn()
    const stop = autoplayClip(el, refused)
    see(el, true)
    await Promise.resolve(); await Promise.resolve()
    expect(refused).toHaveBeenCalled()
    stop()
  })
})
