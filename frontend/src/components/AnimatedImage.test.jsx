// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({
  S: { gifSize: 'full' },
}))
vi.mock('../store/useStore.js', () => {
  const snapshot = () => ({ S: mocks.S, update: mut => mut(mocks.S) })
  const useStore = selector => selector(snapshot())
  useStore.getState = snapshot
  return { useStore }
})

import AnimatedImage from './AnimatedImage.jsx'
import Media from './Media.jsx'

const WEBP_EX = { id: 'bench', n: 'bench press', gif: 'bench.webp', img: 'bench.webp' }

let host, root
let origImageDecoder, origFetch, origGetContext, origIO, origMatchMedia
let decoders, closedFrames, drawImageCalls, clearRectCalls, observers

function makeMockDecoderFactory({ frameCount = 4, durationUs = 100_000, supported = true } = {}) {
  class MockImageDecoder {
    static isTypeSupported = vi.fn(async () => supported)
    constructor({ data, type }) {
      this.data = data
      this.type = type
      this.closed = false
      this.decodedIndices = []
      this.tracks = {
        ready: Promise.resolve(),
        selectedTrack: { frameCount },
      }
      decoders.push(this)
    }
    decode = vi.fn(async ({ frameIndex }) => {
      this.decodedIndices.push(frameIndex)
      const frame = {
        displayWidth: 240,
        displayHeight: 240,
        codedWidth: 240,
        codedHeight: 240,
        duration: durationUs,
        frameIndex,
        close: vi.fn(() => { closedFrames.push(frame) }),
      }
      return { image: frame, complete: true }
    })
    close = vi.fn(() => { this.closed = true })
  }
  return MockImageDecoder
}

const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  mocks.S = { gifSize: 'full' }
  decoders = []
  closedFrames = []
  drawImageCalls = []
  clearRectCalls = []
  observers = []

  origImageDecoder = globalThis.ImageDecoder
  origFetch = globalThis.fetch
  origGetContext = HTMLCanvasElement.prototype.getContext
  origIO = globalThis.IntersectionObserver
  origMatchMedia = window.matchMedia

  globalThis.ImageDecoder = makeMockDecoderFactory()
  globalThis.fetch = vi.fn(async () => ({
    ok: true,
    status: 200,
    arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
  }))
  HTMLCanvasElement.prototype.getContext = vi.fn(function () {
    return {
      clearRect: (...a) => clearRectCalls.push(a),
      drawImage: (...a) => drawImageCalls.push(a),
    }
  })
  globalThis.IntersectionObserver = class {
    constructor(cb) { this.cb = cb; this.observed = []; observers.push(this) }
    observe(el) { this.observed.push(el) }
    unobserve() {}
    disconnect() { this.observed = [] }
  }

  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  globalThis.ImageDecoder = origImageDecoder
  globalThis.fetch = origFetch
  HTMLCanvasElement.prototype.getContext = origGetContext
  globalThis.IntersectionObserver = origIO
  window.matchMedia = origMatchMedia
  vi.useRealTimers()
})

describe('AnimatedImage & Media animated WebP pause-on-frame', () => {
  it('decodes frames by duration, paints to canvas, and closes every VideoFrame', async () => {
    act(() => {
      root.render(<AnimatedImage src="exercise-media/clip/bench.webp" stillSrc="exercise-media/still/bench.webp" playing alt="Bench Press" />)
    })
    await flush(0)

    const canvas = host.querySelector('canvas.catanim')
    expect(canvas).toBeTruthy()
    expect(canvas.style.display).toBe('')
    expect(canvas.dataset.frame).toBe('0')
    expect(clearRectCalls.length).toBe(1)
    expect(drawImageCalls.length).toBe(1)
    expect(closedFrames.length).toBe(1)

    await flush(100)
    expect(canvas.dataset.frame).toBe('1')
    expect(closedFrames.length).toBe(2)

    await flush(100)
    expect(canvas.dataset.frame).toBe('2')
    expect(closedFrames.length).toBe(3)
    expect(drawImageCalls.length).toBe(3)
  })

  it('pauses on the current non-zero frame on tap in Media and resumes from there on next tap', async () => {
    act(() => { root.render(<Media ex={WEBP_EX} />) })
    await flush(0)
    await flush(200) // frame 0 -> 1 -> 2

    const canvas = host.querySelector('.exmedia canvas.catanim')
    expect(canvas).toBeTruthy()
    expect(canvas.dataset.frame).toBe('2')
    expect(host.querySelector('.gifhint').textContent).toContain('tap to pause')

    act(() => { host.querySelector('.exmedia').click() })
    await flush(0)
    expect(canvas.dataset.paused).toBe('1')
    expect(host.querySelector('.gifhint').textContent).toContain('tap to play')

    await flush(500)
    expect(canvas.dataset.frame).toBe('2')

    act(() => { host.querySelector('.exmedia').click() })
    await flush(0)
    expect(canvas.dataset.paused).toBeUndefined()
    expect(host.querySelector('.gifhint').textContent).toContain('tap to pause')

    await flush(100)
    expect(canvas.dataset.frame).toBe('3')
  })

  it('pauses decoding when scrolled off screen and resumes on return only if not user-paused', async () => {
    const onPlayState = { playing: true }
    const renderView = () => act(() => {
      root.render(<AnimatedImage src="exercise-media/clip/bench.webp" stillSrc="exercise-media/still/bench.webp" playing={onPlayState.playing} alt="Bench" />)
    })
    renderView()
    await flush(0)
    await flush(100)

    const canvas = host.querySelector('canvas.catanim')
    expect(canvas.dataset.frame).toBe('1')
    const io = observers.at(-1)

    // Scroll off screen
    await act(async () => { io.cb([{ target: canvas, isIntersecting: false }]) })
    await flush(300)
    expect(canvas.dataset.frame).toBe('1')

    // Scroll back into view while playing -> resumes
    await act(async () => { io.cb([{ target: canvas, isIntersecting: true }]) })
    await flush(100)
    expect(canvas.dataset.frame).toBe('2')

    // User pauses, scrolls off screen, and scrolls back -> stays paused
    onPlayState.playing = false
    renderView()
    await flush(0)
    expect(canvas.dataset.paused).toBe('1')
    await act(async () => { io.cb([{ target: canvas, isIntersecting: false }]) })
    await act(async () => { io.cb([{ target: canvas, isIntersecting: true }]) })
    await flush(300)
    expect(canvas.dataset.frame).toBe('2')
  })

  it('falls back to <img> on non-OK fetch and only reports error to Media if that <img> also fails', async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: false, status: 403 }))
    const onError = vi.fn()

    act(() => {
      root.render(<AnimatedImage src="exercise-media/clip/bench.webp" stillSrc="exercise-media/still/bench.webp" playing alt="Bench" onError={onError} />)
    })
    await flush(0)
    expect(onError).not.toHaveBeenCalled()
    expect(host.querySelector('canvas.catanim')).toBeNull()
    const directFallback = host.querySelector('img')
    expect(directFallback.getAttribute('src')).toBe('exercise-media/clip/bench.webp')
    act(() => { directFallback.dispatchEvent(new Event('error')) })
    expect(onError).toHaveBeenCalledTimes(1)

    globalThis.fetch = vi.fn(async () => ({ ok: false, status: 404 }))
    act(() => { root.render(<Media ex={WEBP_EX} />) })
    await flush(0)
    const img = () => host.querySelector('.exmedia img')
    expect(host.querySelector('canvas.catanim')).toBeNull()
    expect(img().getAttribute('src')).toBe('exercise-media/clip/bench.webp')

    act(() => { img().dispatchEvent(new Event('error')) })
    expect(img().getAttribute('src')).toContain('exercise-media/still/bench.webp')
    expect(host.querySelector('canvas.catanim')).toBeNull()
  })

  it('falls back to <img> when ImageDecoder.isTypeSupported returns false, frameCount <= 1, or fetch rejects', async () => {
    globalThis.ImageDecoder = makeMockDecoderFactory({ supported: false })
    act(() => {
      root.render(<AnimatedImage src="exercise-media/clip/bench.webp" stillSrc="exercise-media/still/bench.webp" playing alt="Bench" />)
    })
    await flush(0)
    expect(host.querySelector('canvas.catanim')).toBeNull()
    expect(host.querySelector('img').getAttribute('src')).toBe('exercise-media/clip/bench.webp')

    globalThis.ImageDecoder = makeMockDecoderFactory({ frameCount: 1, supported: true })
    act(() => {
      root.render(<AnimatedImage src="exercise-media/clip/single.webp" stillSrc="exercise-media/still/single.webp" playing={false} alt="Single" />)
    })
    await flush(0)
    expect(decoders.at(-1).closed).toBe(true)
    expect(host.querySelector('canvas.catanim')).toBeNull()
    expect(host.querySelector('img').getAttribute('src')).toBe('exercise-media/still/single.webp')

    globalThis.ImageDecoder = makeMockDecoderFactory({ frameCount: 4, supported: true })
    globalThis.fetch = vi.fn(async () => { throw new Error('network down') })
    act(() => {
      root.render(<AnimatedImage src="exercise-media/clip/err.webp" stillSrc="exercise-media/still/err.webp" playing alt="Err" />)
    })
    await flush(0)
    expect(host.querySelector('canvas.catanim')).toBeNull()
    expect(host.querySelector('img').getAttribute('src')).toBe('exercise-media/clip/err.webp')
  })

  it('falls back to <img> if 2D context is null or mid-stream decode rejects', async () => {
    HTMLCanvasElement.prototype.getContext = vi.fn(() => null)
    act(() => {
      root.render(<AnimatedImage src="exercise-media/clip/noctx.webp" stillSrc="exercise-media/still/noctx.webp" playing alt="NoCtx" />)
    })
    await flush(0)
    expect(decoders.at(-1).closed).toBe(true)
    expect(host.querySelector('canvas.catanim')).toBeNull()
    expect(host.querySelector('img').getAttribute('src')).toBe('exercise-media/clip/noctx.webp')

    HTMLCanvasElement.prototype.getContext = vi.fn(() => ({
      clearRect: (...a) => clearRectCalls.push(a),
      drawImage: (...a) => drawImageCalls.push(a),
    }))
    act(() => {
      root.render(<AnimatedImage src="exercise-media/clip/miderr.webp" stillSrc="exercise-media/still/miderr.webp" playing alt="MidErr" />)
    })
    await flush(0)
    const dec = decoders.at(-1)
    expect(host.querySelector('canvas.catanim')).toBeTruthy()
    dec.decode = vi.fn(async () => { throw new Error('corrupt frame') })
    await flush(100)
    expect(dec.closed).toBe(true)
    expect(host.querySelector('canvas.catanim')).toBeNull()
    expect(host.querySelector('img').getAttribute('src')).toBe('exercise-media/clip/miderr.webp')
  })

  it('under Reduce Motion, opens on still <img> without fetching, starts canvas on first tap, and pauses on frame on second tap', async () => {
    window.matchMedia = q => ({ matches: q.includes('reduce'), addEventListener() {}, removeEventListener() {} })
    act(() => { root.render(<Media ex={WEBP_EX} />) })
    await flush(0)

    expect(globalThis.fetch).not.toHaveBeenCalled()
    expect(host.querySelector('.exmedia canvas.catanim')).toBeNull()
    expect(host.querySelector('.exmedia img').getAttribute('src')).toContain('exercise-media/still/bench.webp')
    expect(host.querySelector('.gifhint').textContent).toContain('tap to play')

    // First tap starts decoding and playing
    act(() => { host.querySelector('.exmedia').click() })
    await flush(0)
    expect(globalThis.fetch).toHaveBeenCalledTimes(1)
    const canvas = host.querySelector('.exmedia canvas.catanim')
    expect(canvas).toBeTruthy()
    expect(canvas.dataset.frame).toBe('0')

    await flush(100)
    expect(canvas.dataset.frame).toBe('1')

    // Second tap pauses on frame 1
    act(() => { host.querySelector('.exmedia').click() })
    await flush(0)
    expect(canvas.dataset.paused).toBe('1')
    await flush(300)
    expect(canvas.dataset.frame).toBe('1')
  })

  it('closes ImageDecoder when src changes and on unmount', async () => {
    act(() => {
      root.render(<AnimatedImage src="exercise-media/clip/a.webp" stillSrc="exercise-media/still/a.webp" playing alt="A" />)
    })
    await flush(0)
    const first = decoders[0]
    expect(first.closed).toBe(false)

    act(() => {
      root.render(<AnimatedImage src="exercise-media/clip/b.webp" stillSrc="exercise-media/still/b.webp" playing alt="B" />)
    })
    await flush(0)
    expect(first.closed).toBe(true)
    const second = decoders[1]
    expect(second.closed).toBe(false)

    act(() => root.unmount())
    expect(second.closed).toBe(true)
  })

  it('excludes earlier paused intervals from the remaining duration across repeated pause/resume cycles', async () => {
    act(() => { root.render(<Media ex={WEBP_EX} />) })
    await flush(0)

    const canvas = host.querySelector('.exmedia canvas.catanim')
    expect(canvas.dataset.frame).toBe('0')

    // Pause 40 ms into a 100 ms frame -> 60 ms remaining
    await flush(40)
    act(() => { host.querySelector('.exmedia').click() })
    await flush(0)
    expect(canvas.dataset.paused).toBe('1')

    await flush(1000)
    expect(canvas.dataset.frame).toBe('0')

    // Resume for 20 ms then pause again -> 40 ms remaining (must not clamp to 16 ms)
    act(() => { host.querySelector('.exmedia').click() })
    await flush(20)
    act(() => { host.querySelector('.exmedia').click() })
    await flush(0)
    expect(canvas.dataset.paused).toBe('1')

    await flush(500)
    expect(canvas.dataset.frame).toBe('0')

    // Resume and verify frame waits full remaining 40 ms before advancing to frame 1
    act(() => { host.querySelector('.exmedia').click() })
    await flush(30)
    expect(canvas.dataset.frame).toBe('0')

    await flush(10)
    expect(canvas.dataset.frame).toBe('1')
  })

  it('classifies a paused fallback still-image error as a still failure instead of an animation-source error', async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: false, status: 403 }))
    act(() => { root.render(<Media ex={WEBP_EX} />) })
    await flush(0)

    expect(host.querySelector('canvas.catanim')).toBeNull()
    act(() => { host.querySelector('.exmedia').click() })
    await flush(0)

    const img = host.querySelector('.exmedia img')
    expect(img.getAttribute('src')).toContain('exercise-media/still/bench.webp')
    act(() => { img.dispatchEvent(new Event('error')) })

    expect(host.querySelector('.exmedia.broken')).toBeTruthy()
    expect(host.querySelector('.exmedia-x')).toBeTruthy()
  })

  it('falls back to <img> without fetching for cross-origin URLs so img-src CSP stays authoritative', async () => {
    act(() => {
      root.render(<AnimatedImage src="https://cdn.example.com/clip/bench.webp" stillSrc="exercise-media/still/bench.webp" playing alt="Bench" />)
    })
    await flush(0)

    expect(globalThis.fetch).not.toHaveBeenCalled()
    expect(host.querySelector('canvas.catanim')).toBeNull()
    expect(host.querySelector('img').getAttribute('src')).toBe('https://cdn.example.com/clip/bench.webp')
  })
})
