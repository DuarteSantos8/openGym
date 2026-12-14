// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, afterEach, expect, test, vi } from 'vitest'
vi.mock('../../lib/api.js', () => ({ api: vi.fn() }))
import EntrySheet from './EntrySheet.jsx'
import { DEF, useStore } from '../../store/useStore.js'
import { useUI } from '../../store/useUI.js'
import { createEntry } from '../../lib/nutrition/entry.js'
import { deleteEntry, undoEntry } from '../../lib/nutrition/diary.js'
import { visibleOptionalEntries } from '../../lib/sync-merge.js'
import { pickDate } from '../DateField.test-util.js'
globalThis.IS_REACT_ACT_ENVIRONMENT = true
let host, root
const render = async node => act(async () => root.render(node))
const click = async text => act(async () => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === text).click())
const rows = () => visibleOptionalEntries(useStore.getState().S, 'nutritionEntries')
const entry = () => createEntry({ label: 'Oats', day: '2026-11-14', meal: 'breakfast', amount: 100, unit: 'g', energyKcal: 200, proteinG: 10 })
beforeEach(() => {
  useUI.setState({ sheets: [] })
  useStore.setState({ S: { ...structuredClone(DEF), modules: { nutrition: true } }, user: { id: 'one' }, ready: true })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove(); useStore.setState({ user: null, ready: false }); useUI.setState({ sheets: [] }) })
test('copying an entry to another day writes nothing until it is confirmed', async () => {
  const source = entry()
  useStore.setState({ S: { ...useStore.getState().S, nutritionEntries: [source] } })
  const close = vi.fn()
  await render(<EntrySheet entry={source} day="2026-11-14" owner="one" close={close} />)
  expect(host.textContent).toContain('Copy to')
  expect(rows()).toHaveLength(1)
  expect(pickDate(host.querySelector('[data-datefield]'), '2026-11-15')).toBe(true)
  const meal = host.querySelector('[name="copyMeal"]')
  await act(async () => { meal.value = 'dinner'; meal.dispatchEvent(new Event('change', { bubbles: true })) })
  // Choosing a day and a meal writes nothing: the copy waits for the button.
  expect(rows()).toHaveLength(1)
  await click('Copy to')
  expect(rows()).toHaveLength(2)
  expect(rows()[1]).toMatchObject({ day: '2026-11-15', meal: 'dinner', label: 'Oats', amountG: 100, energyKcal: 200, proteinG: 10 })
  expect(rows()[1].id).not.toBe(source.id)
  expect(close).toHaveBeenCalledTimes(1)
})
test('a copy is an entry of its own: it is removed and undone like any added food', async () => {
  const source = entry()
  useStore.setState({ S: { ...useStore.getState().S, nutritionEntries: [source] } })
  await render(<EntrySheet entry={source} day="2026-11-14" owner="one" close={() => {}} />)
  await click('Copy to')
  const copy = rows()[1]
  expect(copy).toBeTruthy()
  expect(copy.id).not.toBe(source.id)
  expect(copy.label).toBe(source.label)
  // The copy is removed like any other entry, and Undo brings it back.
  await act(async () => useStore.getState().update(s => deleteEntry(s, copy.id)))
  expect(rows()).toHaveLength(1)
  await act(async () => useStore.getState().update(s => undoEntry(s, copy.id)))
  expect(rows()).toHaveLength(2)
  expect(rows()[1].id).toBe(copy.id)
})
test('a copy that cannot be made writes nothing and says so', async () => {
  const source = entry()
  useStore.setState({ S: { ...useStore.getState().S, nutritionEntries: [source] } })
  await render(<EntrySheet entry={source} day="2026-11-14" owner="one" close={() => {}} />)
  // The entry is gone on another device: there is nothing left to copy.
  await act(async () => useStore.setState({ S: { ...useStore.getState().S, nutritionEntries: [] } }))
  await click('Copy to')
  expect(rows()).toHaveLength(0)
  expect(host.textContent).toContain('Could not save food')
})
