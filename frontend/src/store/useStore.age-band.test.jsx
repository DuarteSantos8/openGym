// @vitest-environment happy-dom
// The age band (lib/age-policy.js): kept on the device (gym_age_band) and in the profile
// (S.ageBand, stamped and synced like any setting). The teen defaults come once, the first time
// the profile gets an under-18 band, and touch only what is unchanged.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api.js', () => ({ api: vi.fn() }))
vi.mock('./useUI.js', () => ({ useUI: { getState: () => ({ toast: vi.fn() }) } }))

import { useStore, freshState, DEF } from './useStore.js'
import { DEVICE_KEY } from '../lib/age-policy.js'
import { presetOf, isOn } from '../lib/modules.js'

const clone = v => JSON.parse(JSON.stringify(v))
const S = () => useStore.getState().S

beforeEach(() => { localStorage.clear(); useStore.setState({ S: freshState(), user: null, ageDevice: null, ageCreate: null, ageCarry: null }) })
afterEach(() => { localStorage.clear(); useStore.setState({ S: clone(DEF), user: null, ready: false, ageDevice: null }) })

describe('setAgeBand', () => {
  it('keeps the band on the device and in the profile, stamped for sync', () => {
    useStore.getState().setAgeBand('adult')
    expect(localStorage.getItem(DEVICE_KEY)).toBe('adult')
    expect(useStore.getState().ageDevice).toBe('adult')
    expect(S().ageBand).toBe('adult')
    expect(S().edited?.ageBand).toBeGreaterThan(0)
  })

  it('ignores anything that is not a band: under 13 is never stored', () => {
    for (const v of ['under13', null, undefined, 'child', 12]) useStore.getState().setAgeBand(v)
    expect(localStorage.getItem(DEVICE_KEY)).toBeNull()
    expect(S().ageBand).toBeUndefined()
  })

  it('an adult answer changes nothing else', () => {
    const before = clone(S())
    useStore.getState().setAgeBand('adult')
    // The band itself, its stamp and the save time; nothing more.
    const { ageBand, edited, _ts, ...rest } = S()
    const { edited: e0, _ts: t0, ...was } = before
    expect(rest).toEqual(was)
  })

  it('16 or 17 on a fresh profile: weigh-in off, "Just training", beginner, no community', () => {
    useStore.getState().setAgeBand('teen')
    expect(S().ageBand).toBe('teen')
    expect(S().weighIn).toBe(false)
    expect(S().experience).toBe('beginner')
    expect(presetOf(S())).toBe('training')
    for (const id of ['body', 'nutrition', 'community', 'motivation']) expect(isOn(S(), id), id).toBe(false)
  })

  it.each(['teen', 'young'])('applies untouched teen defaults when an adult answer is corrected to %s', band => {
    useStore.getState().setAgeBand('adult')
    useStore.getState().update(s => { s.modules = { ...s.modules, body: true } })
    useStore.getState().setAgeBand(band)
    expect(S().experience).toBe('beginner')
    expect(S().weighIn).toBe(false)
    expect(isOn(S(), 'community')).toBe(false)
    expect(isOn(S(), 'body')).toBe(true)
  })

  it('the teen defaults come once: a later change of band, or a module turned back on, is left alone', () => {
    useStore.getState().setAgeBand('young')
    useStore.getState().update(s => { s.modules = { ...s.modules, body: true } })
    useStore.getState().setAgeBand('teen')
    expect(isOn(S(), 'body')).toBe(true)
    useStore.getState().setAgeBand('adult')
    expect(isOn(S(), 'body')).toBe(true)
    expect(S().ageBand).toBe('adult')
  })

  it('a profile with history keeps its setup: only the weigh-in prompt and the community go off', () => {
    useStore.setState({ S: { ...freshState(), weighIn: true, workouts: [{ d: '2026-12-01', ex: [] }], modules: { body: true } } })
    useStore.getState().setAgeBand('teen')
    expect(S().weighIn).toBe(false)
    expect(isOn(S(), 'body')).toBe(true)
    expect(S().experience).toBeUndefined()
  })
})

describe('who an answer is for', () => {
  it('the first screen writes this device only: a guest profile loaded here keeps its own band', () => {
    useStore.setState({ S: { ...freshState(), ageBand: 'young' } })
    useStore.getState().setAgeBand('adult', { profile: false })
    expect(useStore.getState().ageDevice).toBe('adult')
    expect(localStorage.getItem(DEVICE_KEY)).toBe('adult')
    expect(S().ageBand).toBe('young')
  })

  it('a signed-in account writes its profile only, never the device', () => {
    localStorage.setItem(DEVICE_KEY, 'teen')
    useStore.setState({ ageDevice: 'teen', user: { id: 'parent', name: 'P' } })
    useStore.getState().setAgeBand('adult', { device: false })
    expect(S().ageBand).toBe('adult')
    expect(useStore.getState().ageDevice).toBe('teen')
    expect(localStorage.getItem(DEVICE_KEY)).toBe('teen')
  })
})

describe('an account made on this device takes the age answered for it, and no other account does', () => {
  it('the answer for "Create new profile" goes into the account just made', () => {
    useStore.getState().setAgeCreate('teen')
    useStore.setState({ user: { id: 'new-1', name: 'N' } })
    useStore.getState().startAgeCarry('new-1')
    expect(useStore.getState().ageCarry).toEqual({ band: 'teen', uid: 'new-1' })
    expect(useStore.getState().ageCreate).toBe(null)
    useStore.getState().finishAgeCarry()
    expect(S().ageBand).toBe('teen')
    expect(S().weighIn).toBe(false)
    expect(useStore.getState().ageCarry).toBe(null)
  })

  it('signed in to another account by the time the copy arrives: nothing is written', () => {
    useStore.getState().setAgeCreate('teen')
    useStore.getState().startAgeCarry('new-1')
    useStore.setState({ user: { id: 'someone-else', name: 'X' } })
    useStore.getState().finishAgeCarry()
    expect(S().ageBand).toBeUndefined()
    expect(useStore.getState().ageCarry).toBe(null)
  })

  it('no answer for an account: a new account takes nothing, not even this device\'s band', () => {
    useStore.setState({ ageDevice: 'teen', user: { id: 'new-2', name: 'N' } })
    useStore.getState().startAgeCarry('new-2')
    useStore.getState().finishAgeCarry()
    expect(S().ageBand).toBeUndefined()
  })

  it('going on without an account drops an answer given for one', () => {
    useStore.getState().setAgeCreate('adult')
    useStore.getState().setGuest(true)
    expect(useStore.getState().ageCreate).toBe(null)
    localStorage.removeItem('gym_guest')
  })
})
