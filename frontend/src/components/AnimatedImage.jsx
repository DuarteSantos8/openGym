import { useEffect, useRef, useState } from 'react'

export const animImageMime = src => (/\.webp(\?|$)/i.test(src || '') ? 'image/webp' : /\.gif(\?|$)/i.test(src || '') ? 'image/gif' : null)

const isSameOrigin = src => {
  if (typeof window === 'undefined') return false
  try {
    const u = new URL(src, window.location.href)
    return u.origin === window.location.origin || u.protocol === 'blob:' || u.protocol === 'data:'
  } catch { return false }
}

// shortcut: WebCodecs ImageDecoder only for same-origin/blob/data sources (cross-origin URLs and iOS WebKit <= 27.2 fall back to <img> so img-src CSP stays authoritative), upgrade if older iOS needs a JS/WASM WebP decoder
export const canDecodeAnimatedImage = src => typeof ImageDecoder === 'function' && Boolean(animImageMime(src)) && isSameOrigin(src)

// VideoFrame.duration is in microseconds; fall back to 100 ms when an animated frame omits it
// and clamp below ~60 fps so zero-delay frames do not spin a tight decode loop.
export const frameDurationMs = durationUs => (durationUs > 0 ? Math.max(16, Math.round(durationUs / 1000)) : 100)

function paintFrame(canvas, frame) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return false
  const w = frame.displayWidth || frame.codedWidth
  const h = frame.displayHeight || frame.codedHeight
  if (!(w > 0 && h > 0)) return false
  if (canvas.width !== w) canvas.width = w
  if (canvas.height !== h) canvas.height = h
  ctx.clearRect(0, 0, w, h)
  ctx.drawImage(frame, 0, 0)
  return true
}

/**
 * Decodes an animated WebP/GIF frame-by-frame via WebCodecs ImageDecoder onto a <canvas> so
 * tapping pauses on the exact frame shown and resumes from there. Falls back to a plain <img>
 * still/animated swap whenever ImageDecoder cannot handle the source or is unavailable.
 */
export default function AnimatedImage({ src, stillSrc, playing, alt, onError }) {
  const canvasRef = useRef(null)
  const playingRef = useRef(playing)
  const inViewRef = useRef(true)
  const decoderRef = useRef(null)
  const frameCountRef = useRef(0)
  const frameIndexRef = useRef(0)
  const timerRef = useRef(null)
  const decodingRef = useRef(false)
  const activeSinceRef = useRef(null)
  const remainingMsRef = useRef(100)
  const [mode, setMode] = useState('loading')

  useEffect(() => { playingRef.current = playing }, [playing])

  const clearTimer = () => {
    if (timerRef.current != null) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    if (activeSinceRef.current != null) {
      remainingMsRef.current = Math.max(16, remainingMsRef.current - (performance.now() - activeSinceRef.current))
      activeSinceRef.current = null
    }
  }

  const canStep = () =>
    Boolean(decoderRef.current) &&
    frameCountRef.current > 1 &&
    playingRef.current &&
    inViewRef.current &&
    !document.hidden

  const stepFrame = () => {
    const decoder = decoderRef.current
    const count = frameCountRef.current
    if (!decoder || count <= 1 || !playingRef.current || !inViewRef.current || document.hidden || decodingRef.current) return
    const nextIdx = (frameIndexRef.current + 1) % count
    decodingRef.current = true
    const decodeStart = performance.now()
    decoder.decode({ frameIndex: nextIdx }).then(result => {
      const frame = result?.image
      try {
        if (!frame) return
        // Read duration before closing the VideoFrame (closing detaches its metadata).
        const dur = frameDurationMs(frame.duration)
        if (decoderRef.current !== decoder || !playingRef.current || !inViewRef.current || document.hidden) return
        const canvas = canvasRef.current
        if (!canvas) return
        paintFrame(canvas, frame)
        frameIndexRef.current = nextIdx
        canvas.dataset.frame = String(nextIdx)
        const now = performance.now()
        remainingMsRef.current = Math.max(16, dur - (now - decodeStart))
      } finally {
        frame?.close?.()
        decodingRef.current = false
      }
      if (decoderRef.current === decoder && canStep()) scheduleNext()
    }, () => {
      decodingRef.current = false
      if (decoderRef.current === decoder) {
        clearTimer()
        decoderRef.current?.close?.()
        decoderRef.current = null
        setMode('fallback')
      }
    })
  }

  const scheduleNext = () => {
    if (!canStep() || decodingRef.current || timerRef.current != null) return
    activeSinceRef.current = performance.now()
    timerRef.current = setTimeout(() => {
      timerRef.current = null
      activeSinceRef.current = null
      remainingMsRef.current = 16
      stepFrame()
    }, Math.max(0, remainingMsRef.current))
  }

  useEffect(() => {
    clearTimer()
    activeSinceRef.current = null
    remainingMsRef.current = 100
    decodingRef.current = false
    frameIndexRef.current = 0
    frameCountRef.current = 0
    setMode('loading')
    const ac = new AbortController()
    let alive = true
    let localDecoder = null

    ;(async () => {
      const type = animImageMime(src)
      if (!type || typeof ImageDecoder !== 'function' || !isSameOrigin(src)) { setMode('fallback'); return }
      if (typeof ImageDecoder.isTypeSupported === 'function') {
        const supported = await ImageDecoder.isTypeSupported(type).catch(() => false)
        if (!alive) return
        if (!supported) { setMode('fallback'); return }
      }
      const res = await fetch(src, { signal: ac.signal })
      if (!alive) return
      if (!res.ok) { setMode('fallback'); return }
      const data = await res.arrayBuffer()
      if (!alive) return
      const decoder = new ImageDecoder({ data, type, preferAnimation: true })
      localDecoder = decoder
      await decoder.tracks.ready
      if (!alive) { decoder.close?.(); localDecoder = null; return }
      const count = decoder.tracks.selectedTrack?.frameCount || 0
      if (count <= 1) { decoder.close?.(); localDecoder = null; setMode('fallback'); return }

      const first = await decoder.decode({ frameIndex: 0 })
      const frame = first?.image
      let dur = 100
      let painted = false
      try {
        if (frame) {
          dur = frameDurationMs(frame.duration)
          if (alive && canvasRef.current) {
            painted = paintFrame(canvasRef.current, frame)
            if (painted) canvasRef.current.dataset.frame = '0'
          }
        }
      } finally {
        frame?.close?.()
      }
      if (!alive) { decoder.close?.(); localDecoder = null; return }
      if (!frame || !painted) { decoder.close?.(); localDecoder = null; setMode('fallback'); return }

      decoderRef.current = decoder
      localDecoder = null
      frameCountRef.current = count
      frameIndexRef.current = 0
      remainingMsRef.current = dur
      setMode('canvas')
      if (playingRef.current && inViewRef.current && !document.hidden) scheduleNext()
    })().catch(() => {
      localDecoder?.close?.()
      localDecoder = null
      if (alive && !ac.signal.aborted) setMode('fallback')
    })

    return () => {
      alive = false
      ac.abort()
      clearTimer()
      decodingRef.current = false
      decoderRef.current?.close?.()
      decoderRef.current = null
      localDecoder?.close?.()
      localDecoder = null
    }
  }, [src])

  useEffect(() => {
    playingRef.current = playing
    if (mode !== 'canvas') return
    const el = canvasRef.current
    if (!el) return
    if (playing) {
      delete el.dataset.paused
      scheduleNext()
    } else {
      el.dataset.paused = '1'
      clearTimer()
    }
  }, [playing, mode])

  useEffect(() => {
    if (mode !== 'canvas') return
    const el = canvasRef.current
    let io = null
    if (el && typeof IntersectionObserver === 'function') {
      io = new IntersectionObserver(entries => {
        const entry = entries[entries.length - 1]
        if (!entry) return
        if (entry.isIntersecting) {
          inViewRef.current = true
          if (playingRef.current) scheduleNext()
        } else {
          inViewRef.current = false
          clearTimer()
        }
      }, { rootMargin: '100px 0px' })
      io.observe(el)
    }
    const onVis = () => {
      if (document.hidden) clearTimer()
      else if (playingRef.current && inViewRef.current) scheduleNext()
    }
    document.addEventListener('visibilitychange', onVis)
    return () => {
      io?.disconnect?.()
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [mode])

  if (mode === 'fallback') {
    return <img decoding="async" draggable={false} src={playing ? src : stillSrc} alt={alt} onError={onError} />
  }

  return <>
    <canvas ref={canvasRef} className="catanim" role="img" aria-label={alt}
      style={mode === 'canvas' ? undefined : { display: 'none' }} />
    {mode === 'loading' && <img decoding="async" draggable={false} src={stillSrc} alt={alt} />}
  </>
}
