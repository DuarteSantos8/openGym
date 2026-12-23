// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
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

// A clip plays while it is on screen, paused when it leaves, and never started while the page is
// scrolling: a long chip jump passes every card in a few frames, and a decoder for each one made
// the glide stutter.
describe('autoplayClip', () => {
  it('plays only while visible and still, pausing on scroll and resuming after it settles', () => {
    vi.useFakeTimers()
    const seen = new Set()
    let report = null
    vi.stubGlobal('IntersectionObserver', class {
      constructor(cb) { report = cb }
      observe(el) { seen.add(el) }
      unobserve(el) { seen.delete(el) }
    })
    let paused = true
    const el = {
      muted: false, dataset: {}, paused: true, attrs: {},
      setAttribute(k, v) { this.attrs[k] = v },
      play: vi.fn(function () { paused = false; el.paused = false; return Promise.resolve() }),
      pause: vi.fn(function () { paused = true; el.paused = true }),
    }
    const stop = autoplayClip(el)
    expect(el.play).not.toHaveBeenCalled()   // waits for the observer to say it is in view
    expect(seen.has(el)).toBe(true)
    report([{ target: el, isIntersecting: true }])
    expect(el.play).toHaveBeenCalledTimes(1)
    report([{ target: el, isIntersecting: false }])
    expect(el.pause).toHaveBeenCalledTimes(1)
    report([{ target: el, isIntersecting: true }])
    expect(el.play).toHaveBeenCalledTimes(2)
    // Scrolling pauses the clip and holds back plays for cards passing through the viewport.
    window.dispatchEvent(new Event('scroll'))
    expect(el.pause.mock.calls.length).toBeGreaterThanOrEqual(2)
    report([{ target: el, isIntersecting: false }])
    report([{ target: el, isIntersecting: true }])
    expect(el.play).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(120)
    expect(el.play).toHaveBeenCalledTimes(3)
    // A clip the person paused stays paused through scroll resumes.
    el.dataset.paused = '1'
    report([{ target: el, isIntersecting: false }])
    report([{ target: el, isIntersecting: true }])
    window.dispatchEvent(new Event('scroll'))
    vi.advanceTimersByTime(120)
    expect(el.play).toHaveBeenCalledTimes(3)
    stop()
    expect(seen.has(el)).toBe(false)
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })
})
