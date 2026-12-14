// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, afterEach, expect, test, vi } from 'vitest'
vi.mock('../../lib/api.js', () => ({ api: vi.fn() }))
import EntrySheet from './EntrySheet.jsx'
import { DEF, useStore } from '../../store/useStore.js'
import { createEntry } from '../../lib/nutrition/entry.js'
globalThis.IS_REACT_ACT_ENVIRONMENT = true
let host, root
const render = async node => act(async () => root.render(node))
const input = async (name, value) => act(async () => {
  const el = host.querySelector(`[name="${name}"]`)
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
})
const change = async (name, value) => act(async () => {
  const el = host.querySelector(`[name="${name}"]`)
  el.value = value
  el.dispatchEvent(new Event('change', { bubbles: true }))
})
const field = name => host.querySelector(`[name="${name}"]`).value
const reused = () => createEntry({ label: 'Oats', day: '2026-11-14', meal: 'breakfast', amount: 100, unit: 'g', energyKcal: 350, proteinG: 10 })
beforeEach(() => {
  useStore.setState({ S: { ...structuredClone(DEF), modules: { nutrition: true } }, user: { id: 'one' }, ready: true })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove(); useStore.setState({ user: null, ready: false }) })
test('reusing a food scales its totals with the amount', async () => {
  const source = reused()
  await render(<EntrySheet prefill={source} day="2026-11-15" owner="one" close={() => {}} />)
  expect(field('energyKcal')).toBe('350')
  await input('amount', '200')
  expect(field('energyKcal')).toBe('700')
  expect(field('proteinG')).toBe('20')
  await act(async () => host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
  expect(useStore.getState().S.nutritionEntries[0]).toMatchObject({ amountG: 200, energyKcal: 700, proteinG: 20 })
})
test('another unit scales nothing: the totals stay as they are', async () => {
  await render(<EntrySheet prefill={reused()} day="2026-11-15" owner="one" close={() => {}} />)
  await change('unit', 'mL')
  await input('amount', '200')
  expect(field('energyKcal')).toBe('350')
  expect(field('proteinG')).toBe('10')
})
test('editing a food that is already in the diary does not scale its totals', async () => {
  const entry = reused()
  useStore.setState({ S: { ...useStore.getState().S, nutritionEntries: [entry] } })
  await render(<EntrySheet entry={entry} day="2026-11-14" owner="one" close={() => {}} />)
  await input('amount', '200')
  expect(field('energyKcal')).toBe('350')
})
test('a reused food says that the amount scales its totals', async () => {
  await render(<EntrySheet prefill={reused()} day="2026-11-15" owner="one" close={() => {}} />)
  expect(host.textContent).toContain('Changing the amount scales these totals')
})
const servingOf = unit => createEntry({ label: 'Soup', day: '2026-11-14', meal: 'lunch', amount: 1, unit: 'serving', servingLabel: 'bowl', servingSize: 300, servingUnit: unit, energyKcal: 150, proteinG: 6 })
test('a serving switched from grams to millilitres scales nothing: there is no density between them', async () => {
  await render(<EntrySheet prefill={servingOf('g')} day="2026-11-15" owner="one" close={() => {}} />)
  await change('servingUnit', 'mL')
  await input('amount', '2')
  expect(field('energyKcal')).toBe('150')
  expect(field('proteinG')).toBe('6')
  await input('servingSize', '600')
  expect(field('energyKcal')).toBe('150')
  // Back in the unit the food was measured in, the totals follow the amount again.
  await change('servingUnit', 'g')
  expect(field('energyKcal')).toBe('600')
})
test('a total the person typed or cleared is theirs: a later amount change leaves it alone', async () => {
  await render(<EntrySheet prefill={reused()} day="2026-11-15" owner="one" close={() => {}} />)
  await input('proteinG', '12')
  await input('energyKcal', '')
  await input('amount', '200')
  expect(field('proteinG')).toBe('12')
  expect(field('energyKcal')).toBe('')
  await act(async () => host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
  const saved = useStore.getState().S.nutritionEntries[0]
  expect(saved).toMatchObject({ amountG: 200, proteinG: 12 })
  expect('energyKcal' in saved).toBe(false)
})
