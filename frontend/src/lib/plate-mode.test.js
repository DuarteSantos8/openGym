import { describe, expect, it } from 'vitest'
import { plateModeOf, withPlateMode, plateCount, plateWeight, clampPlateKg, defaultPlateKg } from './plate-mode.js'

describe('plateModeOf', () => {
  it('reads a machine set to log by plate count', () => {
    expect(plateModeOf({ plateMode: { '0043': { on: true, kg: 5, _ts: 1 } } }, '0043')).toEqual({ kg: 5, unknown: false })
    // A hand-written entry without `on` still reads as on.
    expect(plateModeOf({ plateMode: { '0043': { kg: 2.5 } } }, '0043')).toEqual({ kg: 2.5, unknown: false })
    expect(plateModeOf({ plateMode: { '0043': { kg: 5 } } }, { id: '0043' })).toEqual({ kg: 5, unknown: false })
  })

  it('is off with no entry or an explicit off; unknown weight stays on (count-only)', () => {
    expect(plateModeOf({}, '0043')).toBe(null)
    expect(plateModeOf({ plateMode: { '0043': { on: false, kg: 5, _ts: 2 } } }, '0043')).toBe(null)
    expect(plateModeOf({ plateMode: { '0043': { on: true, kg: 0, _ts: 2 } } }, '0043')).toEqual({ kg: 0, unknown: true })
  })
})

describe('withPlateMode', () => {
  it('stamps the choice and keeps the plate weight when switched off', () => {
    const on = withPlateMode({}, '0043', true, 10, 123)
    expect(on['0043']).toEqual({ on: true, kg: 10, _ts: 123 })
    const off = withPlateMode(on, '0043', false, undefined, 456)
    expect(off['0043']).toEqual({ on: false, kg: 10, _ts: 456 })
    expect(Object.keys(off)).toEqual(['0043'])
  })

  it('replaces only its own exercise', () => {
    const map = { '0001': { on: true, kg: 2.5, _ts: 1 } }
    const next = withPlateMode(map, '0043', true, 5, 2)
    expect(next['0001']).toBe(map['0001'])
    expect(next['0043']).toEqual({ on: true, kg: 5, _ts: 2 })
  })
})

describe('count ↔ weight', () => {
  it('keeps three plates of five kilos as fifteen kilos and back', () => {
    expect(plateWeight(3, 5)).toBe(15)
    expect(plateCount(15, 5)).toBe(3)
    expect(plateCount(0, 5)).toBe(0)
    expect(plateWeight(0, 5)).toBe(0)
  })

  it('rounds to the hundredth so a lb plate does not leave float dust', () => {
    expect(plateWeight(3, 4.5359237)).toBe(13.62)
    expect(plateCount(13.62, 4.5359237)).toBe(3)
  })

  it('falls back to the number itself when the plate weight is missing', () => {
    expect(plateCount(42, 0)).toBe(42)
    expect(plateWeight(42, 0)).toBe(42)
  })

  it('clamps a user-typed plate weight and picks the unit default', () => {
    expect(clampPlateKg(-5)).toBe(0)
    expect(clampPlateKg(5.555)).toBe(5.56)
    expect(clampPlateKg(5000)).toBe(1000)
    expect(defaultPlateKg('kg')).toBe(5)
    expect(defaultPlateKg('lb')).toBe(10)
  })
})
