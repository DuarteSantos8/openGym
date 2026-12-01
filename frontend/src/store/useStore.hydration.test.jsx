// @vitest-environment happy-dom
// Water logs follow the food diary through account transitions (hydration review, PR #178):
// a water-only guest is data, is asked about on sign-in, keeps what was logged while the
// question was open, and an offline delete or undo of a synced water row is a change owed.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, afterEach, expect, test, vi } from 'vitest'
vi.mock('../lib/api.js', () => ({ api: vi.fn(), setRemoteAuth: vi.fn() }))
import { api } from '../lib/api.js'
import { DEF, hasData, useStore } from './useStore.js'
import { useUI } from './useUI.js'
import { askAddDeviceData } from '../sheets.jsx'
import { localExtras, visibleOptionalEntries } from '../lib/sync-merge.js'
import { countChanges, syncFingerprint } from '../lib/sync-changes.js'
import { createEntry } from '../lib/nutrition/entry.js'
import { addEntry, deleteEntry } from '../lib/nutrition/diary.js'
import { createWater, addWater, deleteWater, undoWater } from '../lib/nutrition/hydration.js'
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const clone = structuredClone
const DAY = '2026-11-14'
const water = ml => createWater({ day: DAY, ml }, { now: new Date('2026-11-14T08:00:00Z'), timeZone: 'UTC' })
const visibleWater = S => visibleOptionalEntries(S, 'hydrationEntries')
const sip = water(250)
const base = () => ({ ...clone(DEF), hydrationEntries: [clone(sip)] })

beforeEach(() => { localStorage.clear(); api.mockReset(); useUI.setState({ sheets: [] }); useStore.setState({ S: clone(DEF), user: null, ready: true }) })
afterEach(() => { useStore.setState({ user: null, ready: false }); useUI.setState({ sheets: [] }); localStorage.clear() })

test('a water-only profile is data, and so is deletion-only water evidence', () => {
  expect(hasData(base())).toBe(true)
  expect(hasData({ ...clone(DEF), deleted: { hydrationEntries: { [sip.id]: 123 } } })).toBe(true)
  expect(hasData(clone(DEF))).toBe(false)
})

test('only visible guest-only water rows are adoption extras', () => {
  expect(localExtras(base(), {})).toMatchObject({ hydrationEntries: 1 })
  expect(localExtras(base(), base()).hydrationEntries || 0).toBe(0)
  expect(localExtras({ ...base(), deleted: { hydrationEntries: { [sip.id]: 10 } } }, {}).hydrationEntries || 0).toBe(0)
})

test('the adoption question names water as diary entries', async () => {
  const pending = askAddDeviceData({ workouts: 0, bodyweight: 0, customEx: 0, hydrationEntries: 2 })
  const element = useUI.getState().sheets.at(-1).render(() => {})
  expect(element.props.message).toMatch(/2 nutrition entries/)
  element.props.onCancel(); await pending
})

for (const choice of ['Add them', 'Keep profile as is']) test(`a water-only guest signing in is asked, and ${choice} is honoured`, async () => {
  const remote = { ...clone(DEF), restSec: 77, _ts: 5 }
  let stored = clone(remote)
  api.mockImplementation(async (path, opt) => {
    if (opt?.method === 'PUT') { stored = JSON.parse(opt.body).state; return { ok: true, rev: 2 } }
    return { state: clone(stored), rev: 1 }
  })
  useStore.setState({ S: base(), user: { id: 'synthetic' } })
  const pending = useStore.getState().adoptProfile(askAddDeviceData)
  await new Promise(r => setTimeout(r, 0))
  const sheet = useUI.getState().sheets.at(-1)
  expect(sheet, 'water must ask before adoption').toBeTruthy()
  const host = document.createElement('div'); document.body.append(host); const root = createRoot(host)
  try {
    await act(async () => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
    await act(async () => [...host.querySelectorAll('button')].find(b => b.textContent === choice).click())
    await pending
    expect(useStore.getState().S.restSec).toBe(77)
    if (choice === 'Add them') {
      expect(visibleWater(stored).map(e => e.id)).toEqual([sip.id])
      expect(visibleWater(useStore.getState().S)).toHaveLength(1)
    } else {
      expect(visibleWater(stored)).toEqual([])
      expect(await useStore.getState().keptChanges()).toHaveLength(1)
    }
  } finally { act(() => root.unmount()); host.remove() }
})

test('Keep profile as is keeps water and food logged for the account while adoption was pending, with both deletion maps', async () => {
  let stored = { ...clone(DEF), _ts: 5 }
  api.mockImplementation(async (path, opt) => {
    if (opt?.method === 'PUT') { stored = JSON.parse(opt.body).state; return { ok: true, rev: 2 } }
    return { state: clone(stored), rev: 1 }
  })
  useStore.setState({ S: base(), user: null })
  useStore.getState().setUser({ id: 'pending-account' }, { adopt: true })
  let answer
  const pending = useStore.getState().adoptProfile(() => new Promise(r => { answer = r }))
  await new Promise(r => setTimeout(r, 0))
  // Logged for the account while the question is open: a kept water row, a deleted one, a food
  // row and a deleted food row. Each collection's deletion evidence must survive the split.
  const kept = water(330), gone = water(500)
  const food = createEntry({ label: 'Account food', day: DAY, meal: 'snack' })
  const goneFood = createEntry({ label: 'Gone food', day: DAY, meal: 'snack' })
  useStore.getState().update(s => { addWater(s, kept); addWater(s, gone); addEntry(s, food); addEntry(s, goneFood) }, false)
  useStore.getState().update(s => { deleteWater(s, gone.id); deleteEntry(s, goneFood.id) }, false)
  answer(false); await pending
  const S = useStore.getState().S
  expect(visibleWater(stored).map(e => e.id)).toEqual([kept.id])
  expect(visibleWater(S).map(e => e.id)).toEqual([kept.id])
  expect(visibleOptionalEntries(S, 'nutritionEntries').map(e => e.id)).toEqual([food.id])
  expect(S.deleted?.hydrationEntries?.[gone.id]).toBeGreaterThan(0)
  expect(S.deleted?.nutritionEntries?.[goneFood.id]).toBeGreaterThan(0)
  expect(visibleWater(S).map(e => e.id)).not.toContain(sip.id)
})

test('an offline delete, and the undo of a synced delete, of a water row count as changes owed', () => {
  const synced = base()
  const fp = syncFingerprint(synced)
  const deleted = clone(synced); deleteWater(deleted, sip.id)
  expect(countChanges(deleted, fp)).toBe(1)
  const fpDeleted = syncFingerprint(deleted)
  const undone = clone(deleted); undoWater(undone, sip.id)
  expect(countChanges(undone, fpDeleted)).toBe(1)
  // A copy without any optional deletion keeps the fingerprint it had before this evidence counted.
  expect(countChanges(clone(synced), fp)).toBe(0)
})

test('signing out with only an offline water delete owed says a change is waiting', () => {
  // The device agreed with the server on `base()`, then deleted the water row offline: the push
  // failed and left the copy owed. The count is what sign-out shows, and it must not be zero.
  localStorage.setItem('gym_synced_fp', JSON.stringify(syncFingerprint(base())))
  localStorage.setItem('gym_dirty', '1')
  const after = base(); deleteWater(after, sip.id)
  useStore.setState({ S: after, user: { id: 'u1' } })
  const left = useStore.getState().unsyncedChanges()
  expect(left).toMatchObject({ owed: true, count: 1 })
})
