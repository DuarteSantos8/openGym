// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { initialUnits } from '../lib/unit-setup.ts'
import { DEF, freshState, needsUnitSetup, useStore } from './useStore.js'

const clone = v => JSON.parse(JSON.stringify(v))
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
    expect(JSON.parse(localStorage.getItem('gym_state_v1'))).toMatchObject({ ...choice, unitsAsk: false })
    expect(needsUnitSetup(useStore.getState())).toBe(false)
    useStore.getState().finishUnitSetup(initialUnits('de-DE'))
    expect(useStore.getState().S).toBe(S)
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
})
