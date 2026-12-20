// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mergeStates } from '../lib/sync-merge.ts'
import { initialUnits } from '../lib/unit-setup.ts'
import { DEF, freshState, needsUnitSetup, unitSetupReading, unitSetupStep, useStore } from './useStore.js'

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v))
const local = { status: 'local', lastSynced: 0, held: false }
const choice = { unit: 'lb', measureUnit: 'cm', speedUnit: 'mph' }

beforeEach(() => {
  localStorage.clear()
  useStore.setState({ S: freshState(), user: null, ready: true, sync: local })
})
afterEach(() => {
  localStorage.clear()
  useStore.setState({ S: clone(DEF), user: null, ready: false, sync: local })
})

describe('first-run unit setup', () => {
  it('suggests regional defaults but does not infer from language alone', () => {
    expect(initialUnits('en-US')).toEqual({ unit: 'lb', measureUnit: 'in', speedUnit: 'mph' })
    expect(initialUnits('es-US')).toEqual(initialUnits('en-US'))
    expect(initialUnits('en-GB')).toEqual({ unit: 'kg', measureUnit: 'cm', speedUnit: 'mph' })
    for (const lang of ['en', 'en-CA', 'de-DE', 'invalid_locale']) {
      expect(initialUnits(lang)).toEqual({ unit: 'kg', measureUnit: 'cm', speedUnit: 'kmh' })
    }
  })

  it('saves all choices together and never repeats after completion', () => {
    expect(needsUnitSetup(useStore.getState())).toBe(true)
    useStore.getState().finishUnitSetup(choice)
    const S = useStore.getState().S
    expect(S).toMatchObject({ ...choice, unitsAsk: false, unitSet: { convert: true } })
    expect(JSON.parse(localStorage.getItem('gym_state_v1') ?? 'null')).toMatchObject({ ...choice, unitsAsk: false })
    expect(needsUnitSetup(useStore.getState())).toBe(false)
    useStore.getState().finishUnitSetup(initialUnits('de-DE'))
    expect(useStore.getState().S).toBe(S)
  })

  it('never prompts a fresh profile that has a logged activity', () => {
    const S = { ...freshState(), activities: { a1: { d: '2026-12-01', sport: 'run', min: 30 } } }
    expect(unitSetupStep({ S, user: null, ready: true, sync: local })).toBe('none')
  })

  it('never prompts old existing profiles or a fresh marker with data or settings', () => {
    for (const S of [clone(DEF), { ...freshState(), workouts: [{ id: 'w1' }] },
      { ...freshState(), active: { id: 'a1' } }, { ...freshState(), measureUnit: 'in' },
      { ...freshState(), unitSet: { at: 1 } }]) {
      useStore.setState({ S })
      expect(needsUnitSetup(useStore.getState())).toBe(false)
      useStore.getState().finishUnitSetup(choice)
      expect(useStore.getState().S).toBe(S)
    }
  })

  it('waits for account adoption and confirmation before allowing a choice', () => {
    useStore.setState({ user: { id: 'u1' }, sync: { ...local, status: 'ok' } })
    expect(needsUnitSetup(useStore.getState())).toBe(false)
    useStore.setState({ sync: { status: 'held', held: true, lastSynced: 1 } })
    expect(needsUnitSetup(useStore.getState())).toBe(false)
    useStore.setState({ sync: { status: 'ok', held: false, lastSynced: 1 } })
    expect(needsUnitSetup(useStore.getState())).toBe(true)
    useStore.setState({ S: { ...clone(DEF), unit: 'lb' } })
    expect(needsUnitSetup(useStore.getState())).toBe(false)
  })

  it('tells waiting for the server apart from done, and an unreachable server from both', () => {
    const step = (sync: typeof local) => { useStore.setState({ user: { id: 'u1' }, sync }); return unitSetupStep(useStore.getState()) }
    expect(step({ status: 'pending', held: false, lastSynced: 0 })).toBe('wait')
    expect(step({ status: 'held', held: true, lastSynced: 1 })).toBe('wait')
    expect(step({ status: 'ok', held: false, lastSynced: 1 })).toBe('ask')
    // Never read and out of reach: the app goes on without the question for now.
    for (const status of ['offline', 'error', 'auth']) expect(step({ status, held: false, lastSynced: 0 })).toBe('none')
    // Read before, out of reach now: still the account's own, so it is not called done.
    expect(step({ status: 'offline', held: false, lastSynced: 1 })).toBe('wait')
    useStore.setState({ S: clone(DEF) })
    expect(step({ status: 'pending', held: false, lastSynced: 0 })).toBe('none')
  })

  it('keeps all three stamped choices when a pre-setup device saves another setting later', () => {
    const before = useStore.getState().S
    useStore.getState().finishUnitSetup(choice)
    const chosen = useStore.getState().S
    const other = { ...before, _ts: chosen._ts + 1, restSec: 60 }
    expect(mergeStates(chosen, other)).toMatchObject({ ...choice, restSec: 60, unitsAsk: false })
  })

  it('blocks the first account read during boot and adoption, then lets offline users through', () => {
    const read = (status: string, ready: boolean) => unitSetupReading({
      S: freshState(), user: { id: 'u1' }, ready,
      sync: { status, held: true, lastSynced: 0 },
    })
    expect(read('ok', false)).toBe(true)
    expect(read('held', true)).toBe(true)
    expect(read('offline', true)).toBe(false)
    expect(read('error', true)).toBe(false)
    expect(unitSetupReading({ S: clone(DEF), user: { id: 'u1' }, ready: false, sync: local })).toBe(false)
  })

  it('blocks a new account\'s first pull too, whose status stays ok until it lands', () => {
    // Registering signs in without the adoption hold, so the read shows only as sync.reading.
    const read = (reading: boolean, status = 'ok') => unitSetupReading({
      S: freshState(), user: { id: 'u1' }, ready: true,
      sync: { status, held: false, lastSynced: 0, reading },
    })
    expect(read(true)).toBe(true)
    expect(read(false)).toBe(false)
    expect(read(false, 'offline')).toBe(false)
  })

  it('marks a pull as reading while it is out and clears it when it fails', async () => {
    const st = useStore.getState()
    let fail: (e: Error) => void = () => {}
    const realFetch = globalThis.fetch
    globalThis.fetch = (() => new Promise((_, rej) => { fail = rej })) as typeof fetch
    try {
      useStore.setState({ user: { id: 'u1' } as never })
      const p = st.pullState()
      expect(useStore.getState().sync.reading).toBe(true)
      fail(new TypeError('offline'))
      await p
      expect(useStore.getState().sync.reading).toBe(false)
    } finally { globalThis.fetch = realFetch }
  })

  it('still saves the choices when the sync drops while the screen is up, but not mid-adoption', () => {
    useStore.setState({ user: { id: 'u1' }, sync: { status: 'ok', held: false, lastSynced: 1 } })
    expect(needsUnitSetup(useStore.getState())).toBe(true)
    useStore.setState({ sync: { status: 'held', held: true, lastSynced: 1 } })
    const before = useStore.getState().S
    useStore.getState().finishUnitSetup(choice)
    expect(useStore.getState().S).toBe(before)
    useStore.setState({ sync: { status: 'offline', held: false, lastSynced: 1 } })
    useStore.getState().finishUnitSetup(choice)
    expect(useStore.getState().S).toMatchObject({ ...choice, unitsAsk: false })
  })
})
