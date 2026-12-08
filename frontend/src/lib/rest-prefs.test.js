import { describe, it, expect } from 'vitest'
import {
  REST_PRESETS, compoundRestOf, defaultRestFor, restWarnSecOf,
  restStepOf, restAutoHideOf, restTicksOn, restPresetOf, applyRestPreset,
} from './rest-prefs.js'

const SQUAT = '0043'
const BENCH = '0025'
const CURL = '0294'

describe('compoundRestOf & defaultRestFor', () => {
  it('returns null when absent and falls back to restSec for every lift', () => {
    const S = { restSec: 90 }
    expect(compoundRestOf(S)).toBeNull()
    expect(defaultRestFor(S, SQUAT)).toBe(90)
    expect(defaultRestFor(S, CURL)).toBe(90)
  })

  it('uses compoundRestSec for compound lifts only, including 0 (No timer)', () => {
    const S = { restSec: 90, compoundRestSec: 180 }
    expect(compoundRestOf(S)).toBe(180)
    expect(defaultRestFor(S, SQUAT)).toBe(180)
    expect(defaultRestFor(S, BENCH)).toBe(180)
    expect(defaultRestFor(S, CURL)).toBe(90)
    expect(defaultRestFor({ restSec: 90, compoundRestSec: 0 }, SQUAT)).toBe(0)
  })
})

describe('rest warning, step, auto-hide, and ticks defaults', () => {
  it('reads sensible defaults and only valid overrides', () => {
    expect(restWarnSecOf({})).toBe(10)
    expect(restWarnSecOf({ restWarnSec: 0 })).toBe(0)
    expect(restWarnSecOf({ restWarnSec: 30 })).toBe(30)
    expect(restWarnSecOf({ restWarnSec: 25 })).toBe(10)

    expect(restStepOf({})).toBe(15)
    expect(restStepOf({ restStepSec: 30 })).toBe(30)
    expect(restStepOf({ restStepSec: 20 })).toBe(15)

    expect(restAutoHideOf({})).toBe(false)
    expect(restAutoHideOf({ restAutoHide: true })).toBe(true)

    expect(restTicksOn({})).toBe(true)
    expect(restTicksOn({ restTicks: false })).toBe(false)
  })
})

describe('training intent presets', () => {
  it('detects matching presets and flips to custom on any tweak', () => {
    const S = {}
    applyRestPreset(S, 'strength')
    expect(S).toEqual(REST_PRESETS.strength)
    expect(restPresetOf(S)).toBe('strength')

    applyRestPreset(S, 'hypertrophy')
    expect(restPresetOf(S)).toBe('hypertrophy')

    applyRestPreset(S, 'conditioning')
    expect(restPresetOf(S)).toBe('conditioning')

    S.restSec = 105
    expect(restPresetOf(S)).toBe('custom')
  })

  it('ignores unknown preset ids cleanly', () => {
    const S = { restSec: 90 }
    applyRestPreset(S, 'unknown')
    expect(S).toEqual({ restSec: 90 })
  })
})
