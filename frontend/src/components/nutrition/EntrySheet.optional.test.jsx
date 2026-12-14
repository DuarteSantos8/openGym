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
const field = name => host.querySelector(`[name="${name}"]`).value
const submit = async () => act(async () => host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
const saved = () => useStore.getState().S.nutritionEntries[0]
beforeEach(() => {
  useStore.setState({ S: { ...structuredClone(DEF), modules: { nutrition: true } }, user: { id: 'one' }, ready: true })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove(); useStore.setState({ user: null, ready: false }) })
test('the optional totals are fields of their own, and are saved when they are given', async () => {
  await render(<EntrySheet day="2026-11-14" owner="one" close={() => {}} />)
  expect(host.textContent).toContain('Optional totals')
  expect(host.querySelector('[name="fiberG"]')).not.toBeNull()
  expect(host.querySelector('[name="sugarsG"]')).not.toBeNull()
  expect(host.querySelector('[name="sodiumMg"]')).not.toBeNull()
  await input('label', 'Oats'); await input('amount', '100'); await input('energyKcal', '200')
  await input('fiberG', '5.5'); await input('sugarsG', '0'); await input('sodiumMg', '120')
  await submit()
  expect(saved()).toMatchObject({ label: 'Oats', energyKcal: 200, fiberG: 5.5, sugarsG: 0, sodiumMg: 120 })
})
test('an optional field left blank is not a zero', async () => {
  await render(<EntrySheet day="2026-11-14" owner="one" close={() => {}} />)
  await input('label', 'Oats'); await input('amount', '100'); await input('energyKcal', '200')
  await input('fiberG', '')
  await submit()
  expect(saved()).not.toHaveProperty('fiberG')
  expect(saved()).not.toHaveProperty('sodiumMg')
})
test('reusing a food scales its optional totals with the amount', async () => {
  const source = createEntry({ label: 'Oats', day: '2026-11-14', meal: 'breakfast', amount: 100, unit: 'g', energyKcal: 350, fiberG: 5, sodiumMg: 100 })
  await render(<EntrySheet prefill={source} day="2026-11-15" owner="one" close={() => {}} />)
  expect(field('fiberG')).toBe('5')
  await input('amount', '200')
  expect(field('fiberG')).toBe('10')
  expect(field('sodiumMg')).toBe('200')
  await submit()
  expect(saved()).toMatchObject({ amountG: 200, fiberG: 10, sodiumMg: 200 })
})
