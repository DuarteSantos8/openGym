// @vitest-environment happy-dom
// HydrationCard with the display unit (IronVane completion, slice 2): mL or US fl oz is one synced
// setting (S.waterUnit). The entries and the goal stay whole mL whatever it says; switching never
// writes them; an amount or the goal opened for edit in fl oz and saved unchanged is left exactly as
// it was; typed amounts are refused in both units the way the card already refuses them.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, afterEach, expect, test, vi } from 'vitest'
vi.mock('../../lib/api.js', () => ({ api: vi.fn(), remoteAuth: vi.fn(() => null) }))
import HydrationCard from './HydrationCard.jsx'
import { DEF, useStore } from '../../store/useStore.js'
import { createWater, dailyWater } from '../../lib/nutrition/hydration.js'
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const DAY = '2026-11-14'
const YESTERDAY = '2026-11-13'
let host, root
const render = async () => act(async () => root.render(<HydrationCard day={DAY} />))
const buttons = scope => [...(scope || host).querySelectorAll('button')]
const click = async text => act(async () => buttons().find(b => b.textContent === text).click())
const clickIn = async (scope, text) => act(async () => buttons(scope).find(b => b.textContent === text).click())
const input = async (name, value) => act(async () => {
  const el = host.querySelector(`[name="${name}"]`)
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
})
const choose = async (name, value) => act(async () => {
  const el = host.querySelector(`[name="${name}"]`)
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, value)
  el.dispatchEvent(new Event('change', { bubbles: true }))
})
const field = name => host.querySelector(`[name="${name}"]`)
const S = () => useStore.getState().S
const entry = (ml, day = DAY) => createWater({ day, ml }, { now: new Date('2026-11-14T08:00:00Z'), timeZone: 'UTC' })
// Through update(), as the app writes: the entries carry the stamps a stored profile has.
const seed = async patch => act(async () => { useStore.getState().update(s => { Object.assign(s, patch) }) })
const rows = () => [...host.querySelectorAll('ul.nutrition-list li')]
// What switching the unit must not touch. Compared as values: an update re-stamps with sorted keys.
const stored = () => structuredClone([S().hydrationEntries, S().waterGoalMl])
beforeEach(() => {
  localStorage.clear()
  useStore.setState({ S: { ...structuredClone(DEF), modules: { nutrition: true } }, user: null, config: null, ready: true })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove(); useStore.setState({ user: null, ready: false }) })

test('the unit control is a labelled select that starts on mL and offers US fl oz', async () => {
  await render()
  const select = field('waterUnit')
  expect(select.tagName).toBe('SELECT')
  expect(select.value).toBe('ml')
  // Inside the nutrition field label, so it carries the 44 px target and the shrinkable width
  // every nutrition control has (nutrition.css .nutrition-field select).
  const label = select.closest('label')
  expect(label.className).toContain('nutrition-field')
  expect(label.textContent).toContain('Water unit')
  expect([...select.options].map(o => [o.value, o.textContent])).toEqual([['ml', 'mL'], ['floz', 'US fl oz']])
})

test('switching to US fl oz changes what is shown and writes only the setting', async () => {
  const [a, b] = [entry(250), entry(500)]
  await seed({ hydrationEntries: [a, b], waterGoalMl: 2000 })
  await render()
  expect(host.textContent).toContain('750 mL / 2,000 mL')
  const before = stored()
  const editedBefore = { ...S().edited }
  await choose('waterUnit', 'floz')
  expect(S().waterUnit).toBe('floz')
  expect(host.textContent).toContain('25.4 fl oz / 67.6 fl oz')
  expect(rows().map(r => r.querySelector('strong').textContent)).toEqual(['8.5 fl oz', '16.9 fl oz'])
  expect(buttons().map(x => x.textContent)).toEqual(expect.arrayContaining(['8 fl oz', '16 fl oz']))
  expect(buttons().map(x => x.textContent)).not.toContain('250 mL')
  expect(stored()).toEqual(before)
  // Only the setting was stamped as changed: the goal's own stamp is the one it had.
  expect(Object.keys(S().edited).sort()).toEqual([...Object.keys(editedBefore), 'waterUnit'].sort())
  expect(S().edited.waterGoalMl).toBe(editedBefore.waterGoalMl)
  await choose('waterUnit', 'ml')
  expect(S().waterUnit).toBe('ml')
  expect(host.textContent).toContain('750 mL / 2,000 mL')
  expect(rows().map(r => r.querySelector('strong').textContent)).toEqual(['250 mL', '500 mL'])
  expect(stored()).toEqual(before)
})

test('the setting is saved with the profile', async () => {
  await render()
  await choose('waterUnit', 'floz')
  expect(JSON.parse(localStorage.getItem('gym_state_v1')).waterUnit).toBe('floz')
})

test('a stored unit this version cannot read shows mL and is not rewritten', async () => {
  await seed({ waterUnit: 'gallons', hydrationEntries: [entry(250)] })
  await render()
  expect(field('waterUnit').value).toBe('ml')
  expect(host.textContent).toContain('250 mL')
  expect(S().waterUnit).toBe('gallons')
})

test('in US fl oz the quick adds are a cup and a pint, stored as whole mL', async () => {
  await seed({ waterUnit: 'floz' })
  await render()
  await click('8 fl oz')
  await click('16 fl oz')
  expect(S().hydrationEntries.map(e => e.ml)).toEqual([237, 473])
  expect(rows().map(r => r.querySelector('strong').textContent)).toEqual(['8 fl oz', '16 fl oz'])
  expect(host.textContent).toContain('24 fl oz')
  expect(dailyWater(S(), DAY).ml).toBe(710)
})

test('a custom amount in US fl oz allows decimals and is rounded once to whole mL', async () => {
  await seed({ waterUnit: 'floz' })
  await render()
  await input('waterAmount', '12.5')
  await click('Add water')
  await input('waterAmount', '0.5')
  await click('Add water')
  expect(S().hydrationEntries.map(e => e.ml)).toEqual([370, 15])
  expect(field('waterAmount').value).toBe('')
})

test('each field carries the bounds of its unit', async () => {
  await render()
  const attrs = el => ['min', 'max', 'step', 'inputmode', 'required'].map(a => el.getAttribute(a))
  expect(attrs(field('waterAmount'))).toEqual(['1', '100000', '1', 'numeric', ''])
  expect(attrs(field('waterGoal'))).toEqual(['0', '100000', '1', 'numeric', null])
  await choose('waterUnit', 'floz')
  expect(attrs(field('waterAmount'))).toEqual(['0.02', '3381.4', 'any', 'decimal', ''])
  expect(attrs(field('waterGoal'))).toEqual(['0', '3381.4', 'any', 'decimal', null])
})

for (const [unit, bad] of [
  ['ml', ['', '0', '-5', '1.5', '100001', 'abc']],
  ['floz', ['', '0', '-5', '0.01', '3381.5', '3382', 'abc']],
]) test(`${unit === 'ml' ? 'mL' : 'US fl oz'} refuses empty, zero, negative, not-a-number and over-limit amounts, and the field explains`, async () => {
  await seed({ waterUnit: unit })
  await render()
  const el = field('waterAmount')
  const report = vi.fn()
  el.reportValidity = report
  for (const v of bad) {
    report.mockClear()
    await input('waterAmount', v)
    await click('Add water')
    expect(S().hydrationEntries ?? [], v).toHaveLength(0)
    expect(report, v).toHaveBeenCalledTimes(1)
  }
})

test('the goal is typed in US fl oz, stored in mL and shown in either unit', async () => {
  await seed({ waterUnit: 'floz' })
  await render()
  await input('waterGoal', '64')
  await click('Save')
  expect(S().waterGoalMl).toBe(1893)
  expect(host.textContent).toContain('/ 64 fl oz')
  await choose('waterUnit', 'ml')
  expect(S().waterGoalMl).toBe(1893)
  expect(host.textContent).toContain('/ 1,893 mL')
  expect(field('waterGoal').value).toBe('1893')
})

test('a goal opened in US fl oz and saved unchanged leaves the stored mL, and the whole state, as it was', async () => {
  await seed({ hydrationEntries: [entry(250)], waterGoalMl: 2000 })
  await render()
  await choose('waterUnit', 'floz')
  expect(field('waterGoal').value).toBe('67.6')   // 67.6 fl oz typed back alone would be 1999 mL
  const before = JSON.stringify(S())
  await click('Save')
  expect(JSON.stringify(S())).toBe(before)
  expect(S().waterGoalMl).toBe(2000)
  await input('waterGoal', '70')
  await click('Save')
  expect(S().waterGoalMl).toBe(2070)
  expect(field('waterGoal').value).toBe('70')
})

test('the goal clears on an empty field or zero in either unit, and any other invalid goal leaves it', async () => {
  for (const unit of ['ml', 'floz']) {
    await seed({ waterUnit: unit, waterGoalMl: 2000 })
    await render()
    const bad = unit === 'ml' ? ['1.5', '-5', '100001'] : ['-5', '0.01', '3382']
    for (const v of bad) {
      await input('waterGoal', v)
      await click('Save')
      expect(S().waterGoalMl, `${v} in ${unit}`).toBe(2000)
    }
    await input('waterGoal', '')
    await click('Save')
    expect(S().waterGoalMl, unit).toBeUndefined()
    await seed({ waterGoalMl: 2000 })
    await input('waterGoal', unit === 'ml' ? '0' : '0.0')
    await click('Save')
    expect(S().waterGoalMl, unit).toBeUndefined()
  }
})

test('a goal field holding text it cannot read is refused, not taken for an empty field that clears the goal', async () => {
  await seed({ waterGoalMl: 2000 })
  await render()
  const el = field('waterGoal')
  const report = vi.fn()
  el.reportValidity = report
  // A number field reads "abc" or "1e" as '' and says so in validity.badInput.
  Object.defineProperty(el, 'validity', { value: { badInput: true }, configurable: true })
  await input('waterGoal', '')
  await click('Save')
  expect(S().waterGoalMl).toBe(2000)
  expect(report).toHaveBeenCalledTimes(1)
  expect(el.value).toBe('')   // kept for the person to correct
  Object.defineProperty(el, 'validity', { value: { badInput: false }, configurable: true })
  await click('Save')
  expect(S().waterGoalMl).toBeUndefined()   // really empty: that clears it
})

test('switching units drops what was typed in the old unit instead of reading it in the new one', async () => {
  await seed({ waterGoalMl: 2000 })
  await render()
  await input('waterAmount', '330')
  await input('waterGoal', '2500')
  await choose('waterUnit', 'floz')
  expect(field('waterAmount').value).toBe('')
  expect(field('waterGoal').value).toBe('67.6')
  await click('Add water')
  await click('Save')
  expect(S().hydrationEntries ?? []).toHaveLength(0)
  expect(S().waterGoalMl).toBe(2000)
})

test('an amount opened for edit in US fl oz and saved unchanged is exactly what it was', async () => {
  await seed({ hydrationEntries: [entry(250)], waterGoalMl: 2000, waterUnit: 'floz' })
  const was = structuredClone(S().hydrationEntries[0])
  await render()
  await clickIn(rows()[0], 'Edit')
  expect(field('waterEntry').value).toBe('8.5')   // 8.5 fl oz typed back alone would be 251 mL
  const before = JSON.stringify(S())
  await clickIn(rows()[0], 'Save')
  expect(JSON.stringify(S())).toBe(before)
  expect(S().hydrationEntries[0]).toEqual(was)
  expect(S().hydrationEntries[0].ml).toBe(250)
  expect(field('waterEntry')).toBeNull()
  expect(rows()[0].querySelector('strong').textContent).toBe('8.5 fl oz')
})

test('an amount edited to something else is saved as whole mL; Cancel and a refused amount keep it', async () => {
  const e = entry(250)
  await seed({ hydrationEntries: [e], waterUnit: 'floz' })
  await render()
  await clickIn(rows()[0], 'Edit')
  await input('waterEntry', '9')
  await clickIn(rows()[0], 'Save')
  expect(S().hydrationEntries[0].ml).toBe(266)
  expect(rows()[0].querySelector('strong').textContent).toBe('9 fl oz')

  await clickIn(rows()[0], 'Edit')
  await input('waterEntry', '12')
  await clickIn(rows()[0], 'Cancel')
  expect(S().hydrationEntries[0].ml).toBe(266)
  expect(field('waterEntry')).toBeNull()

  await clickIn(rows()[0], 'Edit')
  const report = vi.fn()
  field('waterEntry').reportValidity = report
  for (const v of ['0', '-3', '3382', '0.01']) {
    report.mockClear()
    await input('waterEntry', v)
    await clickIn(rows()[0], 'Save')
    expect(S().hydrationEntries[0].ml, v).toBe(266)
    expect(report, v).toHaveBeenCalledTimes(1)
    expect(field('waterEntry'), v).not.toBeNull()
  }
})

test('in mL the edit opens on the stored whole mL, and an unreadable record has no Edit', async () => {
  const bad = { ...entry(300), id: '11111111-1111-4111-8111-111111111111', ml: 'lots' }
  await seed({ hydrationEntries: [entry(250), bad] })
  await render()
  await clickIn(rows()[0], 'Edit')
  expect(field('waterEntry').value).toBe('250')
  expect(buttons(rows()[1]).map(b => b.textContent)).toEqual(['Delete'])
  await input('waterEntry', '300')
  await clickIn(rows()[0], 'Save')
  expect(S().hydrationEntries[0].ml).toBe(300)
})

test('switching units closes an open edit instead of reading its text in the new unit', async () => {
  await seed({ hydrationEntries: [entry(250)] })
  await render()
  await clickIn(rows()[0], 'Edit')
  await input('waterEntry', '300')
  await choose('waterUnit', 'floz')
  expect(field('waterEntry')).toBeNull()
  expect(S().hydrationEntries[0].ml).toBe(250)
})

test('delete and undo work in US fl oz and the total follows', async () => {
  await seed({ hydrationEntries: [entry(250), entry(500)], waterUnit: 'floz' })
  await render()
  expect(host.textContent).toContain('25.4 fl oz')
  await clickIn(rows()[0], 'Delete')
  expect(host.textContent).toContain('16.9 fl oz')
  expect(host.textContent).toContain('Water deleted')
  await click('Undo')
  expect(host.textContent).toContain('25.4 fl oz')
  expect(dailyWater(S(), DAY).ml).toBe(750)
})

test('another day\'s water is in neither unit\'s total, and what is logged lands on the day shown', async () => {
  await seed({ hydrationEntries: [entry(330, YESTERDAY), entry(500)] })
  await render()
  expect(host.textContent).toContain('500 mL')
  expect(host.textContent).not.toContain('830')
  await choose('waterUnit', 'floz')
  expect(host.textContent).toContain('16.9 fl oz')
  expect(host.textContent).not.toContain('28.1')
  expect(rows()).toHaveLength(1)
  await click('8 fl oz')
  expect(S().hydrationEntries.at(-1)).toMatchObject({ day: DAY, ml: 237 })
  expect(dailyWater(S(), YESTERDAY).ml).toBe(330)
})
