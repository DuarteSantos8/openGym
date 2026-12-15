// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, afterEach, expect, test, vi } from 'vitest'
vi.mock('../lib/api.js', () => ({ api: vi.fn(async () => { throw new Error('offline') }) }))
import Nutrition from './Nutrition.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { localDay, createEntry } from '../lib/nutrition/entry.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
let host, root, canonical, old
beforeEach(() => {
  localStorage.clear(); useUI.setState({ sheets: [] })
  canonical = createEntry({ label: 'QA oats', day: localDay(), meal: 'breakfast', energyKcal: 380.125, proteinG: 13.024 })
  old = { d: localDay(), meal: 'lunch', name: 'QA lentils', amount: 100, basis: 'g',
    per100: { kcal: 120.125, proteinG: 9.024, carbohydrateG: null, fatG: 1 }, _ts: 1 }
  useStore.setState({ S: { ...structuredClone(DEF), modules: { nutrition: true }, nutritionEntries: [canonical], foodLog: { [canonical.id]: old } }, user: null, ready: true })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove(); useStore.setState({ ready: false }); useUI.setState({ sheets: [] }); vi.restoreAllMocks() })
const render = () => act(async () => root.render(<MemoryRouter><Nutrition /></MemoryRouter>))
const click = el => act(async () => el.click())
const named = text => [...host.querySelectorAll('button')].find(b => b.textContent === text)
const totals = () => [...host.querySelectorAll('.nutrition-summary .metric-v')].map(el => el.textContent)

test('the diary includes the original legacy row and counts it in the day, meal and week without migrating it', async () => {
  const before = structuredClone(useStore.getState().S)
  await render()
  expect(totals().slice(0, 2)).toEqual(['500.25', '22.048'])
  expect(host.querySelector('[data-entry-kind="legacy"]').textContent).toContain('QA lentils')
  expect(host.querySelector('[data-entry-kind="legacy"]').textContent).toContain('100 g')
  expect(host.querySelector('[data-entry-kind="legacy"]').textContent).not.toContain('Edit')
  const lunch = [...host.querySelectorAll('section.card')].find(el => el.querySelector('h2')?.textContent === 'Lunch')
  expect(lunch.querySelector('.nutrition-meal-totals').textContent).toContain('Energy (kcal) 120.125')
  expect(host.querySelector('.nutrition-week-totals').textContent).toContain('Energy (kcal) 500.25')
  expect(useStore.getState().S).toEqual(before)
})

test('Delete and Undo address the correct collection even when legacy and canonical IDs coincide', async () => {
  await render()
  await click(host.querySelector('[data-entry-kind="legacy"] button'))
  expect(host.querySelector('[data-entry-kind="legacy"]')).toBeNull()
  expect(host.querySelector('[data-entry-kind="canonical"]').textContent).toContain('QA oats')
  expect(totals()[0]).toBe('380.125')
  expect(useStore.getState().S.nutritionEntries).toMatchObject([canonical])
  expect(useStore.getState().S.deleted?.nutritionEntries?.[canonical.id]).toBeUndefined()
  expect(useStore.getState().S.foodLog[canonical.id]).toEqual({ _ts: expect.any(Number) })
  await click(named('Undo'))
  expect(host.querySelector('[data-entry-kind="legacy"]').textContent).toContain('QA lentils')
  expect(totals()[0]).toBe('500.25')
  expect(useStore.getState().S.foodLog[canonical.id]).toMatchObject({ ...old, _ts: expect.any(Number) })
})

test('an Undo from the previous account cannot restore its legacy food into another account', async () => {
  useStore.setState({ user: { id: 'original-account' } })
  await render()
  await click(host.querySelector('[data-entry-kind="legacy"] button'))
  const other = { ...structuredClone(DEF), modules: { nutrition: true }, foodLog: { [canonical.id]: { _ts: 50 } } }
  await act(async () => useStore.setState({ S: other, user: { id: 'other-account' } }))
  expect(named('Undo')).toBeUndefined()
  expect(useStore.getState().S).toBe(other)
})

test('a later legacy edit wins over an old Undo action', async () => {
  await render()
  await click(host.querySelector('[data-entry-kind="legacy"] button'))
  await act(async () => useStore.getState().update(s => { s.foodLog[canonical.id] = { ...old, name: 'Corrected lentils', _ts: Date.now() + 100 } }))
  await click(named('Undo'))
  expect(useStore.getState().S.foodLog[canonical.id].name).toBe('Corrected lentils')
})

test('a newer removal merged while deleting cannot become this action\'s Undo', async () => {
  await render()
  const competingStamp = Date.now() + 60_000
  const other = { ...structuredClone(useStore.getState().S), _ts: competingStamp,
    foodLog: { [canonical.id]: { _ts: competingStamp } } }
  // Another tab saves before its storage event reaches this one. The real store joins that
  // copy during update(), after assigning this action's own deletion stamp.
  localStorage.setItem('gym_state_v1', JSON.stringify(other))
  localStorage.setItem('gym_state_owner', '')
  localStorage.setItem('gym_state_wid', 'other-tab-removal')
  await click(host.querySelector('[data-entry-kind="legacy"] button'))
  expect(useStore.getState().S.foodLog[canonical.id]).toEqual({ _ts: competingStamp })
  expect(named('Undo')).toBeUndefined()
  expect(JSON.parse(localStorage.getItem('gym_state_v1')).foodLog[canonical.id]).toEqual({ _ts: competingStamp })
})

test('an unrelated saved-tab change preserves Undo for the deletion that survives the merge', async () => {
  await render()
  const otherStamp = Date.now() + 60_000
  const other = { ...structuredClone(useStore.getState().S), _ts: otherStamp,
    restSec: 135, edited: { restSec: otherStamp } }
  localStorage.setItem('gym_state_v1', JSON.stringify(other))
  localStorage.setItem('gym_state_owner', '')
  localStorage.setItem('gym_state_wid', 'other-tab-setting')
  await click(host.querySelector('[data-entry-kind="legacy"] button'))
  expect(useStore.getState().S.restSec).toBe(135)
  expect(useStore.getState().S.foodLog[canonical.id]).toEqual({ _ts: expect.any(Number) })
  await click(named('Undo'))
  expect(useStore.getState().S.foodLog[canonical.id]).toMatchObject({ ...old, _ts: expect.any(Number) })
  expect(useStore.getState().S.restSec).toBe(135)
})

test('Undo follows this deletion\'s causal stamp when the saved state is ahead of the clock', async () => {
  const ahead = Date.now() + 60_000
  useStore.setState({ S: { ...useStore.getState().S, _ts: ahead } })
  await render()
  await click(host.querySelector('[data-entry-kind="legacy"] button'))
  expect(useStore.getState().S.foodLog[canonical.id]._ts).toBe(ahead + 1)
  await click(named('Undo'))
  expect(useStore.getState().S.foodLog[canonical.id]).toMatchObject({ ...old, _ts: expect.any(Number) })
})

test.each(['edit', 'removal'])('Undo preserves another tab\'s pending %s even when the Undo clock is later', async kind => {
  await render()
  await click(host.querySelector('[data-entry-kind="legacy"] button'))
  const competingStamp = useStore.getState().S.foodLog[canonical.id]._ts + 10
  const newer = kind === 'edit' ? { ...old, name: 'Changed in another tab', _ts: competingStamp } : { _ts: competingStamp }
  const other = { ...structuredClone(useStore.getState().S), _ts: competingStamp, foodLog: { [canonical.id]: newer } }
  localStorage.setItem('gym_state_v1', JSON.stringify(other))
  localStorage.setItem('gym_state_owner', '')
  localStorage.setItem('gym_state_wid', 'other-tab-before-undo')
  vi.spyOn(Date, 'now').mockReturnValue(competingStamp + 10)
  await click(named('Undo'))
  expect(useStore.getState().S.foodLog[canonical.id]).toEqual(newer)
  expect(JSON.parse(localStorage.getItem('gym_state_v1')).foodLog[canonical.id]).toEqual(newer)
  expect(named('Undo')).toBeUndefined()
})

test('Undo still works after joining an unrelated setting saved just before the click', async () => {
  await render()
  await click(host.querySelector('[data-entry-kind="legacy"] button'))
  const otherStamp = useStore.getState().S.foodLog[canonical.id]._ts + 10
  const other = { ...structuredClone(useStore.getState().S), _ts: otherStamp,
    restSec: 135, edited: { ...useStore.getState().S.edited, restSec: otherStamp } }
  localStorage.setItem('gym_state_v1', JSON.stringify(other))
  localStorage.setItem('gym_state_owner', '')
  localStorage.setItem('gym_state_wid', 'other-tab-setting-before-undo')
  vi.spyOn(Date, 'now').mockReturnValue(otherStamp + 10)
  await click(named('Undo'))
  expect(useStore.getState().S.foodLog[canonical.id]).toMatchObject({ ...old, _ts: expect.any(Number) })
  expect(useStore.getState().S.restSec).toBe(135)
  expect(JSON.parse(localStorage.getItem('gym_state_v1')).restSec).toBe(135)
})

test('Undo rechecks a nutrition module switch saved before its storage event arrives', async () => {
  await render()
  await click(host.querySelector('[data-entry-kind="legacy"] button'))
  const tombstone = { ...useStore.getState().S.foodLog[canonical.id] }, otherStamp = tombstone._ts + 10
  const other = { ...structuredClone(useStore.getState().S), _ts: otherStamp,
    modules: { nutrition: false }, edited: { ...useStore.getState().S.edited, 'modules.nutrition': otherStamp } }
  localStorage.setItem('gym_state_v1', JSON.stringify(other))
  localStorage.setItem('gym_state_owner', '')
  localStorage.setItem('gym_state_wid', 'other-tab-module-before-undo')
  vi.spyOn(Date, 'now').mockReturnValue(otherStamp + 10)
  await click(named('Undo'))
  expect(useStore.getState().S.modules.nutrition).toBe(false)
  expect(useStore.getState().S.foodLog[canonical.id]).toEqual(tombstone)
  expect(JSON.parse(localStorage.getItem('gym_state_v1')).foodLog[canonical.id]).toEqual(tombstone)
})

test('Undo writes nothing when the saved owner changed before its storage event arrives', async () => {
  await render()
  await click(host.querySelector('[data-entry-kind="legacy"] button'))
  const other = { ...structuredClone(DEF), modules: { nutrition: true }, foodLog: {} }
  localStorage.setItem('gym_owner', 'another-account')
  localStorage.setItem('gym_state_v1', JSON.stringify(other))
  localStorage.setItem('gym_state_owner', 'another-account')
  localStorage.setItem('gym_state_wid', 'other-account-before-undo')
  const before = localStorage.getItem('gym_state_v1'), writes = vi.spyOn(localStorage, 'setItem')
  await click(named('Undo'))
  expect(writes).not.toHaveBeenCalled()
  expect(localStorage.getItem('gym_state_v1')).toBe(before)
  expect(localStorage.getItem('gym_state_owner')).toBe('another-account')
  expect(localStorage.getItem('gym_state_wid')).toBe('other-account-before-undo')
})
