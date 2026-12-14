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
let host, root
const render = async node => act(async () => root.render(<MemoryRouter>{node}</MemoryRouter>))
const summary = () => host.querySelector('.nutrition-summary').textContent
const mealTotals = meal => [...host.querySelectorAll('.nutrition-meal-totals')].find(p => p.previousElementSibling?.textContent === meal)?.textContent
beforeEach(() => {
  localStorage.clear(); useUI.setState({ sheets: [] })
  useStore.setState({ S: { ...structuredClone(DEF), modules: { nutrition: true } }, user: null, ready: true })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove(); useStore.setState({ ready: false }); useUI.setState({ sheets: [] }) })
test('the day summary shows an optional total only when an entry of the day has it', async () => {
  const entry = createEntry({ label: 'Oats', day: localDay(), meal: 'breakfast', amount: 100, unit: 'g', energyKcal: 200, fiberG: 5 })
  useStore.setState({ S: { ...useStore.getState().S, nutritionEntries: [entry] } })
  await render(<Nutrition />)
  expect(summary()).toContain('Fiber (g)')
  expect(summary()).toContain('5')
  expect(summary()).not.toContain('Sodium (mg)')
  expect(summary()).not.toContain('Sugars (g)')
})
test('a day whose entries know no optional total shows none', async () => {
  const entry = createEntry({ label: 'Oats', day: localDay(), meal: 'breakfast', amount: 100, unit: 'g', energyKcal: 200 })
  useStore.setState({ S: { ...useStore.getState().S, nutritionEntries: [entry] } })
  await render(<Nutrition />)
  expect(summary()).not.toContain('Fiber (g)')
  expect(summary()).not.toContain('Sodium (mg)')
})
test('the totals of a meal show the optional totals of that meal', async () => {
  const entries = [
    createEntry({ label: 'Oats', day: localDay(), meal: 'breakfast', amount: 100, unit: 'g', energyKcal: 200, fiberG: 5 }),
    createEntry({ label: 'Rice', day: localDay(), meal: 'lunch', amount: 100, unit: 'g', energyKcal: 300, sodiumMg: 400 }),
  ]
  useStore.setState({ S: { ...useStore.getState().S, nutritionEntries: entries } })
  await render(<Nutrition />)
  expect(mealTotals('Breakfast')).toContain('Fiber (g) 5')
  expect(mealTotals('Breakfast')).not.toContain('Sodium (mg)')
  expect(mealTotals('Lunch')).toContain('Sodium (mg) 400')
  expect(mealTotals('Lunch')).not.toContain('Fiber (g)')
})
