// @vitest-environment happy-dom
// HydrationCard (pack Task 3.1): quick-add and custom mL, daily total, optional goal, delete/undo.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, afterEach, expect, test, vi } from 'vitest'
vi.mock('../../lib/api.js', () => ({ api: vi.fn(), remoteAuth: vi.fn(() => null) }))
vi.mock('../../lib/mobile.js', async original => ({ ...await original(), MOBILE: false }))
import HydrationCard from './HydrationCard.jsx'
import { DEF, useStore } from '../../store/useStore.js'
import { dailyWater } from '../../lib/nutrition/hydration.js'
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const DAY = '2026-11-14'
let host, root
const render = async () => act(async () => root.render(<HydrationCard day={DAY} />))
const click = async text => act(async () => [...host.querySelectorAll('button')].find(b => b.textContent === text).click())
const input = async (name, value) => act(async () => {
  const el = host.querySelector(`[name="${name}"]`)
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
})
const events = () => useStore.getState().S.hydrationEntries || []
beforeEach(() => {
  localStorage.clear()
  useStore.setState({ S: { ...structuredClone(DEF), modules: { nutrition: true } }, user: null, config: null, ready: true })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove(); useStore.setState({ user: null, ready: false }) })

test('quick-add 250 then 500 totals 750 mL and stores two events', async () => {
  await render()
  expect(host.textContent).toContain('No water logged for this day.')
  await click('250 mL')
  await click('500 mL')
  expect(events()).toHaveLength(2)
  expect(dailyWater(useStore.getState().S, DAY).ml).toBe(750)
  expect(host.textContent).toContain('750 mL')
})

test('a custom amount adds once and clears the field', async () => {
  await render()
  await input('waterAmount', '330')
  await click('Add water')
  expect(events()).toHaveLength(1)
  expect(events()[0].ml).toBe(330)
  expect(host.querySelector('[name="waterAmount"]').value).toBe('')
})

test('a nonpositive or fractional custom amount is ignored', async () => {
  await render()
  for (const v of ['0', '-5', '1.5', 'abc', '100001']) {
    await input('waterAmount', v)
    await click('Add water')
  }
  expect(events()).toHaveLength(0)
})

test('delete hides the event and undo brings it back', async () => {
  await render()
  await click('250 mL')
  await click('Delete')
  expect(dailyWater(useStore.getState().S, DAY).ml).toBe(0)
  expect(host.textContent).toContain('Water deleted')
  await click('Undo')
  expect(dailyWater(useStore.getState().S, DAY).ml).toBe(250)
})

test('the person can set and clear their own goal', async () => {
  await render()
  await input('waterGoal', '2000')
  await click('Save')
  expect(useStore.getState().S.waterGoalMl).toBe(2000)
  expect(host.textContent).toContain('2,000 mL')
  await input('waterGoal', '0')
  await click('Save')
  expect(useStore.getState().S.waterGoalMl).toBeUndefined()
})
test('an out-of-range custom amount saves nothing, throws nothing and asks the field to explain', async () => {
  await render()
  const field = host.querySelector('[name="waterAmount"]')
  expect(field.getAttribute('max')).toBe('100000')
  const report = vi.fn()
  field.reportValidity = report
  await input('waterAmount', '100001')
  await click('Add water')
  expect(events()).toHaveLength(0)
  expect(report).toHaveBeenCalledTimes(1)
  expect(field.value).toBe('100001')   // kept for the person to correct
})

test('an invalid goal leaves the saved goal as it is; empty clears it', async () => {
  await render()
  await input('waterGoal', '2000')
  await click('Save')
  for (const v of ['1.5', '-5', '100001']) {
    await input('waterGoal', v)
    await click('Save')
    expect(useStore.getState().S.waterGoalMl, v).toBe(2000)
  }
  await input('waterGoal', '')
  await click('Save')
  expect(useStore.getState().S.waterGoalMl).toBeUndefined()
})

test('a synced record this version cannot read shows as unsupported, not as a quantity', async () => {
  const bad = { id: '11111111-1111-4111-8111-111111111111', schemaVersion: 1, createdAt: '2026-11-14T08:00:00.000Z', createdBy: 'manual', day: DAY, timeZone: 'UTC', ml: 'lots' }
  const future = { ...bad, id: '22222222-2222-4222-8222-222222222222', schemaVersion: 2, ml: 300 }
  useStore.setState(s => ({ S: { ...s.S, hydrationEntries: [bad, future] } }))
  await render()
  expect(host.textContent).not.toContain('NaN')
  expect(host.textContent).not.toContain('300 mL')
  expect(host.textContent.match(/Unsupported entry/g)).toHaveLength(2)
  expect(dailyWater(useStore.getState().S, DAY).ml).toBe(0)
})

test('records without a valid day are reachable in their own undated section', async () => {
  const undated = { id: '33333333-3333-4333-8333-333333333333', schemaVersion: 1, createdAt: '2026-11-14T08:00:00.000Z', createdBy: 'manual', day: 'someday', timeZone: 'UTC', ml: 200 }
  useStore.setState(s => ({ S: { ...s.S, hydrationEntries: [undated] } }))
  await render()
  const section = host.querySelector('[data-water-undated]')
  expect(section).not.toBeNull()
  expect(host.textContent).toContain('Undated entries')
  await act(async () => section.querySelector('button').click())
  expect(host.querySelector('[data-water-undated]')).toBeNull()
})
