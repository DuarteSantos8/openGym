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
const daysAgo = n => { const d = new Date(); d.setDate(d.getDate() - n); return localDay(d) }
const section = name => [...host.querySelectorAll('section.card')].find(s => s.querySelector('h2')?.textContent === name)
beforeEach(() => {
  localStorage.clear(); useUI.setState({ sheets: [] })
  useStore.setState({ S: { ...structuredClone(DEF), modules: { nutrition: true } }, user: null, ready: true })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove(); useStore.setState({ ready: false }); useUI.setState({ sheets: [] }) })
test('every meal shows its own totals, and the week averages the days that were logged', async () => {
  const day = localDay()
  const entries = [
    createEntry({ label: 'Oats', day, meal: 'breakfast', energyKcal: 400, proteinG: 20 }),
    createEntry({ label: 'Milk', day, meal: 'breakfast', energyKcal: 100 }),
    createEntry({ label: 'Soup', day, meal: 'lunch', energyKcal: 300, proteinG: 10 }),
  ]
  useStore.setState({ S: { ...useStore.getState().S, nutritionEntries: entries } })
  await render(<Nutrition />)
  const breakfast = section('Breakfast').querySelector('.nutrition-meal-totals').textContent
  expect(breakfast).toContain('Energy (kcal) 500')
  expect(breakfast).toContain('Protein (g) 20')
  // The milk entry says nothing about protein: that is one entry unknown, not a zero.
  expect(breakfast).toContain('1 entry unknown')
  expect(section('Lunch').querySelector('.nutrition-meal-totals').textContent).toContain('Energy (kcal) 300')
})
test('the week line counts the logged days only and leaves the empty days out of the average', async () => {
  const day = localDay()
  const entries = [
    createEntry({ label: 'Oats', day, meal: 'breakfast', energyKcal: 400, proteinG: 20 }),
    createEntry({ label: 'Older', day: daysAgo(10), meal: 'breakfast', energyKcal: 999 }),
  ]
  useStore.setState({ S: { ...useStore.getState().S, nutritionEntries: entries } })
  await render(<Nutrition />)
  const week = host.querySelector('.nutrition-week-totals').textContent
  expect(week).toContain('This week')
  expect(week).toContain('Days logged 1')
  expect(week).toContain('Energy (kcal) 400')
  expect(week).not.toContain('999')
})
test('a nutrient no entry of a meal, a day or a week knows is shown as unknown, not as a zero intake', async () => {
  const day = localDay()
  const entries = [
    createEntry({ label: 'Tea', day, meal: 'breakfast', proteinG: 1 }),
    createEntry({ label: 'Toast', day, meal: 'breakfast', proteinG: 4 }),
  ]
  useStore.setState({ S: { ...useStore.getState().S, nutritionEntries: entries } })
  await render(<Nutrition />)
  const breakfast = section('Breakfast').querySelector('.nutrition-meal-totals').textContent
  expect(breakfast).toContain('Energy (kcal) – (2 entries unknown)')
  expect(breakfast).not.toContain('Energy (kcal) 0')
  expect(breakfast).toContain('Protein (g) 5')
  const week = host.querySelector('.nutrition-week-totals').textContent
  expect(week).toContain('Energy (kcal) –')
  expect(week).not.toContain('Energy (kcal) 0')
  const summary = host.querySelector('.nutrition-summary').textContent
  expect(summary).not.toMatch(/Energy \(kcal\)\s*0/)
  expect(summary).toContain('–')
})
