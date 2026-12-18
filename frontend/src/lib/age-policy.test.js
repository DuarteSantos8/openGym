import { describe, it, expect } from 'vitest'
import {
  BANDS, ANSWERS, DEVICE_KEY, isBand, bandFor, canHaveAccount, canPay, isUnder18, effectiveBand,
  teenDefaults, applyTeenDefaults, limitsFor, STOP_KEY, readStop, writeStop,
} from './age-policy.js'
import { presetOf, isOn, MODULE_IDS } from './modules.js'
import { LIMITS } from './planner.js'

describe('age bands', () => {
  it('knows three bands, and four answers of which one is never stored', () => {
    expect(BANDS).toEqual(['young', 'teen', 'adult'])
    expect(ANSWERS).toEqual(['under13', 'young', 'teen', 'adult'])
    expect(DEVICE_KEY).toBe('gym_age_band')
    for (const b of BANDS) expect(isBand(b)).toBe(true)
    for (const v of ['under13', '', null, undefined, 15, 'Adult', {}]) expect(isBand(v)).toBe(false)
  })

  it('stores nothing for under 13, and the band itself for the rest', () => {
    expect(bandFor('under13')).toBe(null)
    expect(bandFor('young')).toBe('young')
    expect(bandFor('teen')).toBe('teen')
    expect(bandFor('adult')).toBe('adult')
    expect(bandFor('nonsense')).toBe(null)
  })
})

describe('what each band may do', () => {
  it('accounts from 16, and a profile with no band yet is not locked out', () => {
    expect(canHaveAccount('young')).toBe(false)
    expect(canHaveAccount('teen')).toBe(true)
    expect(canHaveAccount('adult')).toBe(true)
    expect(canHaveAccount(null)).toBe(true)
    expect(canHaveAccount(undefined)).toBe(true)
  })

  it('paid plans from 18, and no band yet still allows them (an existing customer)', () => {
    expect(canPay('young')).toBe(false)
    expect(canPay('teen')).toBe(false)
    expect(canPay('adult')).toBe(true)
    expect(canPay(null)).toBe(true)
  })

  it('under 18 is young and teen only', () => {
    expect(isUnder18('young')).toBe(true)
    expect(isUnder18('teen')).toBe(true)
    expect(isUnder18('adult')).toBe(false)
    expect(isUnder18(null)).toBe(false)
  })
})

describe('effectiveBand', () => {
  it('signed in, only the account’s band decides; a device answer never stands in for it', () => {
    expect(effectiveBand({ state: 'teen', device: 'adult', signedIn: true })).toBe('teen')
    expect(effectiveBand({ state: 'adult', device: 'teen', signedIn: true })).toBe('adult')
    // A legacy account with no band is asked, whatever this device answered.
    expect(effectiveBand({ state: null, device: 'adult', signedIn: true })).toBe(null)
    expect(effectiveBand({ state: 'bogus', device: 'teen', signedIn: true })).toBe(null)
  })

  it('a guest goes by the younger of the device’s and the profile’s band', () => {
    expect(effectiveBand({ state: 'adult', device: 'young' })).toBe('young')
    // A parent answering 18 or older on this device does not lift a 13 to 15 guest's limits.
    expect(effectiveBand({ state: 'young', device: 'adult' })).toBe('young')
    expect(effectiveBand({ state: 'teen', device: 'adult' })).toBe('teen')
    expect(effectiveBand({ state: 'teen', device: null })).toBe('teen')
    expect(effectiveBand({ state: null, device: 'adult' })).toBe('adult')
  })

  it('nothing known is null', () => {
    expect(effectiveBand({})).toBe(null)
    expect(effectiveBand()).toBe(null)
    expect(effectiveBand({ state: 'x', device: 'y', signedIn: true })).toBe(null)
  })
})

describe('teen defaults', () => {
  it('weigh-in off, Just training, Beginner', () => {
    const d = teenDefaults()
    expect(d.weighIn).toBe(false)
    expect(d.experience).toBe('beginner')
    expect(presetOf({ modules: d.modules })).toBe('training')
    for (const id of ['body', 'nutrition', 'community', 'motivation']) expect(d.modules[id]).toBe(false)
    // Every module is written, so a later default never decides for this profile.
    expect(Object.keys(d.modules).sort()).toEqual([...MODULE_IDS].sort())
  })

  it('on a fresh profile, the whole set, and the tour then shows Just training as chosen', () => {
    const s = { weighIn: true, modules: {} }
    const changed = applyTeenDefaults(s, { fresh: true })
    expect(changed.sort()).toEqual(['experience', 'modules', 'weighIn'])
    expect(s.weighIn).toBe(false)
    expect(s.experience).toBe('beginner')
    expect(presetOf(s)).toBe('training')
    for (const id of ['body', 'community', 'motivation', 'nutrition']) expect(isOn(s, id)).toBe(false)
  })

  it('never overwrites a module someone switched, a level someone picked, or a weigh-in turned on by hand', () => {
    const s = { weighIn: true, edited: { weighIn: 1 }, experience: 'advanced', modules: { body: true, community: true } }
    applyTeenDefaults(s, { fresh: true })
    expect(s.weighIn).toBe(true)
    expect(s.experience).toBe('advanced')
    expect(s.modules.body).toBe(true)
    expect(s.modules.community).toBe(true)
    expect(s.modules.motivation).toBe(false)
  })

  it('on a profile with history, only the weigh-in step and the Community', () => {
    const s = { weighIn: true, modules: { seasonal: false } }
    const changed = applyTeenDefaults(s, { fresh: false })
    expect(changed.sort()).toEqual(['modules', 'weighIn'])
    expect(s.weighIn).toBe(false)
    expect(s.modules).toEqual({ seasonal: false, community: false })
    expect(s.experience).toBeUndefined()
    expect(isOn(s, 'body')).toBe(true)
    expect(isOn(s, 'motivation')).toBe(true)
  })

  it('changes nothing twice, and nothing on a missing draft', () => {
    const s = {}
    applyTeenDefaults(s)
    const again = JSON.parse(JSON.stringify(s))
    expect(applyTeenDefaults(s)).toEqual([])
    expect(s).toEqual(again)
    expect(applyTeenDefaults(null)).toEqual([])
  })
})

describe('limitsFor', () => {
  it('hides the pregnancy limit for under 18 only', () => {
    expect(LIMITS).toContain('pregnancy')
    expect(limitsFor('young', LIMITS)).not.toContain('pregnancy')
    expect(limitsFor('teen', LIMITS)).not.toContain('pregnancy')
    expect(limitsFor('adult', LIMITS)).toEqual(LIMITS)
    expect(limitsFor(null, LIMITS)).toEqual(LIMITS)
  })
})

describe('the under-13 stop for this session', () => {
  const memory = () => { const m = new Map(); return { m, getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) } }

  it('is one session key holding only "1", and nothing at all once cleared', () => {
    const s = memory()
    expect(STOP_KEY).toBe('gym_age_stop')
    expect(readStop(s)).toBe(false)
    writeStop(s, true)
    expect([...s.m]).toEqual([['gym_age_stop', '1']])
    expect(readStop(s)).toBe(true)
    writeStop(s, false)
    expect(s.m.size).toBe(0)
    expect(readStop(s)).toBe(false)
  })

  it('never names an age or a band, and survives a storage that throws or is missing', () => {
    const s = memory()
    writeStop(s, true)
    expect([...s.m.values()].join()).not.toMatch(/under13|young|teen|adult|\d{2}/)
    const broken = { getItem: () => { throw new Error('denied') }, setItem: () => { throw new Error('full') }, removeItem: () => { throw new Error('denied') } }
    expect(readStop(broken)).toBe(false)
    expect(() => writeStop(broken, true)).not.toThrow()
    expect(readStop(null)).toBe(false)
    expect(() => writeStop(undefined, true)).not.toThrow()
  })
})
