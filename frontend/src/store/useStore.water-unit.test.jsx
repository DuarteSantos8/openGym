// @vitest-environment happy-dom
// The water display unit as a stored, synced setting (S.waterUnit, mL or US fl oz): its default, its
// stamp, the reload, the backup (JSON and ZIP), and the profiles and backups from before it existed.
// The entries and the goal stay whole mL through every one of these; only the label changes.
import { beforeEach, afterEach, expect, test, vi } from 'vitest'
vi.mock('../lib/api.js', () => ({ api: vi.fn(), setRemoteAuth: vi.fn() }))
import { DEF, useStore } from './useStore.js'
import { exportBackupZip, readBackupFile } from '../lib/backup-media.js'
import { createWater, addWater, waterUnitOf, dailyWater } from '../lib/nutrition/hydration.js'
const clone = structuredClone
const DAY = '2026-11-14'
const water = ml => createWater({ day: DAY, ml }, { now: new Date('2026-11-14T08:00:00Z'), timeZone: 'UTC' })
const S = () => useStore.getState().S
const set = fn => useStore.getState().update(fn)
const ids = list => (list || []).map(e => [e.id, e.ml])
const without = (obj, key) => { const o = clone(obj); delete o[key]; return o }
beforeEach(() => { localStorage.clear(); useStore.setState({ S: clone(DEF), user: null, ready: true }) })
afterEach(() => { useStore.setState({ user: null, ready: false }); localStorage.clear() })

test('a new profile shows mL, and the default is the setting itself rather than a fallback', () => {
  expect(DEF.waterUnit).toBe('ml')
  expect(S().waterUnit).toBe('ml')
  expect(waterUnitOf(S())).toBe('ml')
})

test('choosing a unit stamps that setting alone and leaves every entry and the goal as they were', () => {
  set(s => { addWater(s, water(250)); addWater(s, water(500)); s.waterGoalMl = 2000 })
  const before = clone(S())
  set(s => { s.waterUnit = 'floz' })
  expect(S().waterUnit).toBe('floz')
  expect(S().hydrationEntries).toEqual(before.hydrationEntries)
  expect(S().waterGoalMl).toBe(2000)
  expect(S().edited.waterUnit).toBeGreaterThan(0)
  expect(S().edited.waterGoalMl).toBe(before.edited.waterGoalMl)
  expect(Object.keys(S().edited).filter(k => !(k in before.edited))).toEqual(['waterUnit'])
  expect(dailyWater(S(), DAY).ml).toBe(750)
  set(s => { s.waterUnit = 'ml' })
  expect(S().hydrationEntries).toEqual(before.hydrationEntries)
  expect(S().waterGoalMl).toBe(2000)
})

test('the choice is in the saved profile and is still there after a reload', async () => {
  set(s => { addWater(s, water(250)); s.waterGoalMl = 2000; s.waterUnit = 'floz' })
  const saved = JSON.parse(localStorage.getItem('gym_state_v1'))
  expect(saved.waterUnit).toBe('floz')
  expect(saved.waterGoalMl).toBe(2000)
  vi.resetModules()
  const reloaded = await import('./useStore.js')
  const R = reloaded.useStore.getState().S
  expect(R.waterUnit).toBe('floz')
  expect(R.waterGoalMl).toBe(2000)
  expect(ids(R.hydrationEntries)).toEqual(ids(S().hydrationEntries))
  expect(R.edited.waterUnit).toBe(S().edited.waterUnit)
})

test('a profile saved before the setting existed opens in mL with its water and goal untouched', async () => {
  set(s => { addWater(s, water(330)); s.waterGoalMl = 1800 })
  const old = without(JSON.parse(localStorage.getItem('gym_state_v1')), 'waterUnit')
  expect('waterUnit' in old).toBe(false)
  localStorage.setItem('gym_state_v1', JSON.stringify(old))
  vi.resetModules()
  const reloaded = await import('./useStore.js')
  const R = reloaded.useStore.getState().S
  expect(R.waterUnit).toBe('ml')
  expect(R.waterGoalMl).toBe(1800)
  expect(ids(R.hydrationEntries)).toEqual(ids(old.hydrationEntries))
  // Reading it did not stamp a choice nobody made.
  expect(R.edited?.waterUnit).toBeUndefined()
})

test('a stored value this version cannot read is shown as mL and is kept as it is', async () => {
  set(s => { addWater(s, water(250)) })
  const odd = { ...JSON.parse(localStorage.getItem('gym_state_v1')), waterUnit: 'gallons' }
  localStorage.setItem('gym_state_v1', JSON.stringify(odd))
  vi.resetModules()
  const reloaded = await import('./useStore.js')
  const R = reloaded.useStore.getState().S
  expect(waterUnitOf(R)).toBe('ml')
  expect(R.waterUnit).toBe('gallons')
})

for (const zip of [false, true]) {
  const how = zip ? 'ZIP' : 'JSON'
  const through = async state => {
    const blob = zip ? (await exportBackupZip(state, { media: { get: async () => null } })).blob : new Blob([JSON.stringify(state)])
    return (await readBackupFile(new File([blob], zip ? 'backup.zip' : 'backup.json'))).state
  }
  test(`a ${how} backup keeps the unit, the whole-mL entries and the goal`, async () => {
    set(s => { addWater(s, water(250)); addWater(s, water(473)); s.waterGoalMl = 1893; s.waterUnit = 'floz' })
    const backup = await through(clone(S()))
    expect(backup.waterUnit).toBe('floz')
    set(s => { s.waterUnit = 'ml'; s.waterGoalMl = 1000; s.hydrationEntries = [] })
    useStore.getState().importBackup(backup)
    expect(S().waterUnit).toBe('floz')
    expect(S().waterGoalMl).toBe(1893)
    expect(ids(S().hydrationEntries).sort()).toEqual(ids(backup.hydrationEntries).sort())
    expect(S().hydrationEntries.map(e => e.ml).sort((a, b) => a - b)).toEqual([250, 473])
  })

  test(`a ${how} backup from before the setting existed imports as mL`, async () => {
    set(s => { addWater(s, water(250)); s.waterGoalMl = 2000 })
    const old = without(clone(S()), 'waterUnit')
    const backup = await through(old)
    expect('waterUnit' in backup).toBe(false)
    set(s => { s.waterUnit = 'floz' })
    useStore.getState().importBackup(backup)
    expect(S().waterUnit).toBe('ml')
    expect(S().waterGoalMl).toBe(2000)
    expect(S().hydrationEntries.map(e => e.ml)).toEqual([250])
  })
}
