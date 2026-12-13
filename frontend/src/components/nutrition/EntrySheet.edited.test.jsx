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
const product = () => ({ source: 'open-food-facts', externalId: '012345678905', label: 'Synthetic oats', brand: 'Fixture', quantityText: '330 ml', per100: { basis: 'g', energyKcal: 200, proteinG: 8, fatG: 0 }, serving: { label: '30 g', grams: 30 }, fetchedAt: '2026-11-14T10:00:00Z', attribution: { text: 'Contains information from Open Food Facts, available under the Open Database License (ODbL).', license: 'ODbL-1.0' } })
const sourced = () => {
  const p = product()
  return createEntry({ label: 'Oats', day: '2026-11-14', meal: 'snack', amount: 100, unit: 'g', energyKcal: 200 }, { source: p.source, externalId: p.externalId, contentFingerprint: sourceFingerprint(p), sourceSnapshot: p })
}
beforeEach(() => {
  useStore.setState({ S: { ...structuredClone(DEF), modules: { nutrition: true } }, user: { id: 'one' }, ready: true })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove(); useStore.setState({ user: null, ready: false }) })
test('an entry whose totals the person changed says so, and the source is still there', async () => {
  const record = sourced()
  record.editedFromSource = true
  await render(<EntrySheet entry={record} owner="one" close={() => {}} />)
  expect(host.textContent).toContain('You changed these totals. The source stays as it was.')
  expect(host.textContent).toContain('Open Food Facts')
})
test('an entry that still says what its source says does not claim to be edited', async () => {
  await render(<EntrySheet entry={sourced()} owner="one" close={() => {}} />)
  expect(host.textContent).toContain('Open Food Facts')
  expect(host.textContent).not.toContain('You changed these totals')
})
