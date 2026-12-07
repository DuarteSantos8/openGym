import { describe, it, expect } from 'vitest'
import { ANATOMY_MAX_PIXELS, anatomyRenderRatio, createFrameGate, createAnatomyTap } from './anatomy-runtime.js'

describe('anatomy render budget', () => {
  it.each([[320, 240, 3], [768, 420, 3], [1440, 520, 2], [2400, 1000, 3]])('bounds %i × %i at DPR %i', (w, h, dpr) => {
    const ratio = anatomyRenderRatio(w, h, dpr)
    expect(ratio).toBeLessThanOrEqual(2)
    expect(w * h * ratio ** 2).toBeLessThanOrEqual(ANATOMY_MAX_PIXELS + 0.01)
  })
  it('does not unnecessarily oversample a 1× display', () => {
    expect(anatomyRenderRatio(320, 240, 1)).toBe(1)
  })
})

describe('anatomy frame ownership', () => {
  it('coalesces invalidation, cancels when hidden, resumes once and disposes permanently', () => {
    let id = 0, draws = 0
    const pending = new Map()
    const gate = createFrameGate({
      requestFrame: fn => { pending.set(++id, fn); return id },
      cancelFrame: key => pending.delete(key),
      draw: () => { draws++; return false },
    })
    const tick = () => { const [key, fn] = pending.entries().next().value; pending.delete(key); fn() }
    gate.request()
    expect(pending.size).toBe(0)
    gate.setActive(true); gate.request(); gate.request()
    expect(pending.size).toBe(1)
    tick()
    expect(draws).toBe(1)
    expect(pending.size).toBe(0)
    gate.request(); gate.setActive(false)
    expect(pending.size).toBe(0)
    gate.request()
    expect(pending.size).toBe(0)
    gate.setActive(true)
    expect(pending.size).toBe(1)
    gate.dispose(); gate.setActive(true); gate.request()
    expect(pending.size).toBe(0)
  })
})

describe('anatomy tap ownership', () => {
  const p = (pointerId, clientX = 10, clientY = 10, button = 0) => ({ pointerId, clientX, clientY, button })
  it('selects a single tap exactly once', () => {
    const tap = createAnatomyTap()
    tap.down(p(1))
    expect(tap.up(p(1, 12))).toBe(true)
    expect(tap.up(p(1))).toBe(false)
  })
  it('does not select after a drag returns to its starting point', () => {
    const tap = createAnatomyTap()
    tap.down(p(1)); tap.move(p(1, 30)); tap.move(p(1))
    expect(tap.up(p(1))).toBe(false)
  })
  it('rejects pinch, cancellation, right-click and unmatched pointers', () => {
    const tap = createAnatomyTap()
    tap.down(p(1)); tap.down(p(2))
    expect(tap.up(p(2))).toBe(false)
    expect(tap.up(p(1))).toBe(false)
    tap.down(p(1)); tap.cancel(p(1))
    expect(tap.up(p(1))).toBe(false)
    tap.down(p(1, 10, 10, 2))
    expect(tap.up(p(1))).toBe(false)
    tap.down(p(1))
    expect(tap.up(p(2))).toBe(false)
    tap.reset()
    expect(tap.up(p(1))).toBe(false)
  })
})
