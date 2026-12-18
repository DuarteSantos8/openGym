// @vitest-environment happy-dom
// FE-5: the nutrition Today card. Module opt-in (hidden when off); today's kcal/protein when food
// is logged, otherwise one line and a Log food action; the whole card opens the diary.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { useStore } from '../store/useStore.js'
import Home from './Home.jsx'
import { createEntry, localDay } from '../lib/nutrition/entry.js'

const mocks = vi.hoisted(() => ({ nav: vi.fn() }))
vi.mock('react-router-dom', () => ({ useNavigate: () => mocks.nav }))
vi.mock('../sheets.jsx', () => ({
  starterPlanSheet: vi.fn(), bwSheet: vi.fn(), goalSheet: vi.fn(), dayOverrideSheet: vi.fn(),
  calendarSheet: vi.fn(), startFlow: vi.fn(), bwDeltaColor: () => '', weighInsSheet: vi.fn(),
}))

let host, root
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  mocks.nav.mockClear()
  localStorage.clear()
})
afterEach(() => { act(() => root.unmount()); host.remove() })

const food = (patch = {}) => createEntry({ label: 'Oats', day: localDay(), meal: 'breakfast', energyKcal: 228, proteinG: 8, ...patch })
const mountWith = (extra = {}) => {
  useStore.setState(s => ({
    S: { ...s.S, routines: [], workouts: [], bodyweight: [], dayPlan: {}, week: {}, active: null, homeMuscleSets: false, foodLog: {}, foodTargetKcal: undefined, foodTargetProteinG: undefined, ...extra },
    user: null,
  }))
  act(() => root.render(<Home />))
}
const card = () => host.querySelector('.nutrition-card')
const heads = () => [...host.querySelectorAll('.card-head-title')].map(el => el.textContent)
const buttonNamed = (scope, text) => [...scope.querySelectorAll('button')].find(b => b.textContent.includes(text))

describe('Home nutrition Today card', () => {
  it('is hidden while the nutrition module is off (opt-in)', () => {
    mountWith({ modules: { nutrition: false }, nutritionEntries: [food()] })
    expect(card()).toBeNull()
    expect(heads()).not.toContain('Nutrition diary')
  })

  it('is hidden by default for a profile that never opted in', () => {
    mountWith({ modules: {} })
    expect(card()).toBeNull()
  })

  it('shows a proper card with a one-line value and a Log food action when nothing is logged today', () => {
    mountWith({ modules: { nutrition: true }, nutritionEntries: [] })
    expect(card()).toBeTruthy()
    expect(heads()).toContain('Nutrition diary')
    expect(card().textContent).toContain('No food logged for this day.')
    const log = buttonNamed(card(), 'Log food')
    expect(log).toBeTruthy()
    act(() => log.click())
    expect(mocks.nav).toHaveBeenCalledWith('/nutrition')
  })

  it('treats food logged on another day as an empty today', () => {
    mountWith({ modules: { nutrition: true }, nutritionEntries: [food({ day: '2020-01-01' })] })
    expect(card().textContent).toContain('No food logged for this day.')
    expect(buttonNamed(card(), 'Log food')).toBeTruthy()
  })

  it("shows today's kcal and protein once food is logged, and opens the diary from the card", () => {
    mountWith({ modules: { nutrition: true }, nutritionEntries: [food(), food({ label: 'Rice', energyKcal: 100, proteinG: 2 })] })
    expect(card()).toBeTruthy()
    const values = [...card().querySelectorAll('.metric-v')].map(el => el.textContent)
    expect(values).toEqual(['328', '10'])
    expect(card().textContent).toContain('Energy (kcal)')
    expect(card().textContent).toContain('Protein (g)')
    // With food logged the trailing control is the open chevron, not a second Log food button.
    expect(buttonNamed(card(), 'Log food')).toBeFalsy()
    act(() => card().querySelector('.tap-main').click())
    expect(mocks.nav).toHaveBeenCalledWith('/nutrition')
  })

  it('shows an unrecorded nutrient as unknown, never as 0', () => {
    mountWith({ modules: { nutrition: true }, nutritionEntries: [food({ energyKcal: null, proteinG: null })] })
    expect([...card().querySelectorAll('.metric-v')].map(el => el.textContent)).toEqual(['–', '–'])
  })

  it('totals what was recorded and says how many entries left a nutrient out', () => {
    mountWith({ modules: { nutrition: true }, nutritionEntries: [food(), food({ label: 'Tea', energyKcal: null, proteinG: 1 })] })
    expect([...card().querySelectorAll('.metric-v')].map(el => el.textContent)).toEqual(['228', '9'])
    // The note belongs to the nutrient that was left out: Energy only, Protein was recorded by both.
    const notes = [...card().querySelectorAll('.metric')].map(m => m.querySelector('.muted.small')?.textContent ?? null)
    expect(notes).toEqual(['1 entry unknown', null])
  })

  it('uses the plural note for more than one unknown entry', () => {
    mountWith({ modules: { nutrition: true }, nutritionEntries: [food(), food({ label: 'Tea', energyKcal: null }), food({ label: 'Water', energyKcal: null })] })
    const notes = [...card().querySelectorAll('.metric')].map(m => m.querySelector('.muted.small')?.textContent ?? null)
    expect(notes).toEqual(['2 entries unknown', null])
  })

  it("puts the person's own energy and protein targets beside today's totals, only when set (R8)", () => {
    mountWith({ modules: { nutrition: true }, nutritionEntries: [food()], foodTargetKcal: 2200, foodTargetCarbsG: 250 })
    expect([...card().querySelectorAll('.metric-v')].map(el => el.textContent)).toEqual(['228 / 2,200', '8'])
    expect(card().querySelector('.nutrition-today [style], .nutrition-today .metric-d')).toBeNull()
  })

  it('keeps an unknown total unknown beside a target', () => {
    mountWith({ modules: { nutrition: true }, nutritionEntries: [food({ energyKcal: null })], foodTargetKcal: 2200 })
    expect([...card().querySelectorAll('.metric-v')].map(el => el.textContent)).toEqual(['– / 2,200', '8'])
  })

  it('counts an entry it cannot read as unknown for every nutrient', () => {
    // Both a gram and a millilitre amount: normalizeEntry rejects it, so nothing of it is summed.
    const unreadable = { ...food({ label: 'Soup' }), amountG: 100, amountMl: 100 }
    mountWith({ modules: { nutrition: true }, nutritionEntries: [food(), unreadable] })
    expect([...card().querySelectorAll('.metric-v')].map(el => el.textContent)).toEqual(['228', '8'])
    const notes = [...card().querySelectorAll('.metric')].map(m => m.querySelector('.muted.small')?.textContent ?? null)
    expect(notes).toEqual(['1 entry unknown', '1 entry unknown'])
  })

  it('shows the same totals as the diary when today includes earlier food records', () => {
    mountWith({ modules: { nutrition: true }, nutritionEntries: [food({ energyKcal: 228.125, proteinG: 8.024 })],
      foodLog: { earlier: { d: localDay(), meal: 'lunch', name: 'Lentils', amount: 100, basis: 'g',
        per100: { kcal: 120.125, proteinG: 9.024 }, _ts: 1 } } })
    expect([...card().querySelectorAll('.metric-v')].map(el => el.textContent)).toEqual(['348.25', '17.048'])
  })
})
