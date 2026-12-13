// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, afterEach, expect, test, vi } from 'vitest'
vi.mock('../../lib/api.js', () => ({ api: vi.fn() }))
import EntrySheet from './EntrySheet.jsx'
import { DEF, useStore } from '../../store/useStore.js'
import { createEntry } from '../../lib/nutrition/entry.js'
import { sourceFingerprint } from '../../lib/nutrition/food-source.js'
globalThis.IS_REACT_ACT_ENVIRONMENT = true
let host, root
const render = async node => act(async () => root.render(node))
const input = async (name, value) => act(async () => {
  const el = host.querySelector(`[name="${name}"]`)
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
})
const submit = async () => act(async () => host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
const product = () => ({ source: 'open-food-facts', externalId: '012345678905', label: 'Synthetic oats', brand: 'Fixture', per100: { basis: 'g', energyKcal: 200, proteinG: 8, fatG: 0 }, fetchedAt: '2026-11-14T10:00:00Z', attribution: { text: 'Contains information from Open Food Facts, available under the Open Database License (ODbL).', license: 'ODbL-1.0' } })
const sourced = (patch = {}) => {
  const p = product()
  return createEntry({ label: 'Oats', day: '2026-11-14', meal: 'snack', amount: 100, unit: 'g', energyKcal: 200, proteinG: 8, ...patch }, { source: p.source, externalId: p.externalId, contentFingerprint: sourceFingerprint(p), sourceSnapshot: p })
}
const entry = () => useStore.getState().S.nutritionEntries[0]
beforeEach(() => {
  useStore.setState({ S: { ...structuredClone(DEF), modules: { nutrition: true } }, user: { id: 'one' }, ready: true })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove(); useStore.setState({ user: null, ready: false }) })

test('a reused food that was corrected before keeps saying so', async () => {
  const prefill = sourced({ energyKcal: 250 })
  prefill.editedFromSource = true
  await render(<EntrySheet prefill={prefill} day="2026-11-15" owner="one" close={() => {}} />)
  await submit()
  expect(entry()).toMatchObject({ editedFromSource: true, energyKcal: 250 })
})

test('a reused food whose totals the person changed says so', async () => {
  await render(<EntrySheet prefill={sourced()} day="2026-11-15" owner="one" close={() => {}} />)
  await input('energyKcal', '250')
  await submit()
  expect(entry()).toMatchObject({ editedFromSource: true, energyKcal: 250 })
})

test('a reused food the person left as it is does not claim to be edited', async () => {
  await render(<EntrySheet prefill={sourced()} day="2026-11-15" owner="one" close={() => {}} />)
  await submit()
  expect(entry().editedFromSource).toBeUndefined()
  expect(entry().sourceSnapshot).toBeDefined()
})
