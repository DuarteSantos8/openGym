import { describe, expect, it } from 'vitest'
import { liftConfig, normalizedLift, springStep, transition } from './lift.js'

describe('First Rep transitions', () => {
  it('completes exactly once and ignores delayed pointer or animation events', () => {
    const events = ['GRIP', 'MOVE', 'COMPLETE', 'COMPLETE', 'CANCEL', 'REVEAL', 'REVEAL', 'READY', 'GRIP']
    let state = 'IDLE'
    expect(events.map(event => (state = transition(state, event)))).toEqual([
      'GRIPPED', 'LIFTING', 'COMPLETED', 'COMPLETED', 'COMPLETED',
      'AUTH_REVEAL', 'AUTH_REVEAL', 'AUTH_READY', 'AUTH_READY',
    ])
    expect(transition('IDLE', 'COMPLETE')).toBe('IDLE')
    expect(transition('GRIPPED', 'COMPLETE')).toBe('GRIPPED')
  })

  it.each(['GRIPPED', 'LIFTING'])('cancels from %s and can regrip before the weight settles', state => {
    expect(transition(state, 'CANCEL')).toBe('CANCELLED')
    expect(transition('CANCELLED', 'COMPLETE')).toBe('CANCELLED')
    expect(transition('CANCELLED', 'RESET')).toBe('RESETTING')
    expect(transition('RESETTING', 'REST')).toBe('IDLE')
    const regripped = transition('RESETTING', 'GRIP')
    expect(regripped).toBe('GRIPPED')
    expect(transition(regripped, 'REST')).toBe('GRIPPED')
  })

  it.each(['SKIP', 'REDUCED_MOTION'])('%s bypasses all visual phases immediately', event => {
    for (const state of ['IDLE', 'GRIPPED', 'LIFTING', 'CANCELLED', 'RESETTING', 'COMPLETED', 'AUTH_REVEAL', 'FALLBACK', 'AUTH_READY']) {
      expect(transition(state, event)).toBe('AUTH_READY')
    }
  })

  it('keeps authentication available on renderer failure', () => {
    expect(transition('IDLE', 'FAIL')).toBe('FALLBACK')
    expect(transition('LIFTING', 'FAIL')).toBe('FALLBACK')
    expect(transition('FALLBACK', 'GRIP')).toBe('FALLBACK')
    expect(transition('FALLBACK', 'READY')).toBe('AUTH_READY')
    expect(transition('AUTH_READY', 'FAIL')).toBe('AUTH_READY')
  })
})

describe('Lift controls', () => {
  it('resists fast movement without shifting the completion threshold', () => {
    const { threshold, distance } = liftConfig
    expect(normalizedLift(60, distance, 900)).toBeLessThan(normalizedLift(60, distance, 0))
    for (const velocity of [-5000, 0, 5000]) {
      expect(normalizedLift(distance * threshold - 1, distance, velocity)).toBeLessThan(threshold)
      expect(normalizedLift(distance * threshold, distance, velocity)).toBeGreaterThanOrEqual(threshold)
    }
  })

  it('clamps overshoot and ignores an unavailable drag range', () => {
    expect(normalizedLift(-10)).toBe(0)
    expect(normalizedLift(400)).toBe(1)
    expect(normalizedLift(40, 0)).toBe(0)
  })

  it('gives the same spring response at 30, 60 and 120 Hz', () => {
    const advance = hz => {
      let state = { x: 0, v: 0 }
      for (let i = 0; i < hz / 10; i++) state = springStep(state, 1, 1 / hz)
      return state
    }
    const slow = advance(30)
    expect(slow.x).toBeGreaterThan(0)
    expect(slow.x).toBeLessThan(1)
    for (const hz of [60, 120]) {
      expect(advance(hz).x).toBeCloseTo(slow.x, 10)
      expect(advance(hz).v).toBeCloseTo(slow.v, 10)
    }
  })

  it('settles back down without bouncing and stops at both travel limits', () => {
    let state = { x: 0.7, v: 0 }
    for (let i = 0; i < 60; i++) {
      const next = springStep(state, 0, 1 / 60)
      expect(next.x).toBeLessThanOrEqual(state.x)
      expect(next.x).toBeGreaterThanOrEqual(0)
      state = next
    }
    expect(state.x).toBeCloseTo(0, 6)
    expect(springStep({ x: 0.95, v: 30 }, 2, 0.016)).toEqual({ x: 1, v: 0 })
    expect(springStep({ x: 0.05, v: -30 }, -2, 0.016)).toEqual({ x: 0, v: 0 })
  })
})
