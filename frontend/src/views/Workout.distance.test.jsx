// @vitest-environment happy-dom
// #887: a cardio exercise logged by distance. The heading switches Speed and Distance, the row
// takes km (or miles), and the speed is worked out from the distance and the minutes.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import Workout from './Workout.jsx'
import { DEF, useStore } from '../store/useStore.js'

vi.mock('../lib/sound.js', () => ({ prepareAudio: vi.fn(), beep: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn() }))
vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})) }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const BIKE = '2138'
let root, container

function mount(settings = {}, active = null) {
  const S = { ...JSON.parse(JSON.stringify(DEF)), ...settings }
  S.active = active || { id: 'd', d: '2026-11-03', start: Date.now(), name: 'Cardio', bw: null, cur: 0,
    entries: [{ id: BIKE, target: { sets: 1, min: 30, speed: 8 }, sets: [{ min: 30, speed: 8, done: false }] }] }
  useStore.setState({ S, user: null })
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container)
  act(() => root.render(<MemoryRouter><Workout /></MemoryRouter>))
}
afterEach(() => { act(() => root.unmount()); container.remove() })
const cellAt = n => container.querySelector('.setrow').querySelectorAll('.stp')[n]
const type = (n, value) => {
  const input = cellAt(n).querySelector('input')
  act(() => {
    Object.getOwnPropertyDescriptor(input.constructor.prototype, 'value').set.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const row = () => useStore.getState().S.active.entries[0].sets[0]

describe('cardio by distance (#887)', () => {
  it('switches speed → distance → calories, and works the speed out from a typed distance', () => {
    mount()
    const swap = () => container.querySelector('.sethead .hd-swap')
    expect(swap().textContent).toBe('Speed (km/h)')
    act(() => swap().click())
    expect(useStore.getState().S.cardioBy).toEqual({ [BIKE]: 'distance' })
    expect(swap().textContent).toBe('Distance (km)')
    expect(cellAt(1).querySelector('input').value).toBe('4')    // 8 km/h for 30 min
    type(1, '5')
    expect(row()).toMatchObject({ km: 5, speed: 10 })
    type(0, '25')
    expect(row()).toMatchObject({ min: 25, km: 5, speed: 12 })
    // A bike's monitor counts calories too (#1847): the same swap reaches it.
    act(() => swap().click())
    expect(useStore.getState().S.cardioBy).toEqual({ [BIKE]: 'cal' })
    expect(swap().textContent).toBe('Calories')
    type(0, '21')
    expect(row()).toMatchObject({ cal: 21 })
    expect(row().min).toBeUndefined()
    expect(row().km).toBeUndefined()
    act(() => swap().click())
    expect(useStore.getState().S.cardioBy).toEqual({})
    expect(swap().textContent).toBe('Speed (km/h)')
  })
  it('in miles for an mph profile, stored in km', () => {
    mount({ unit: 'lb', cardioBy: { [BIKE]: 'distance' } })
    expect(container.querySelector('.sethead .hd-swap').textContent).toBe('Distance (mi)')
    type(1, '3.1')
    expect(row().km).toBeCloseTo(4.989, 3)
  })
  it('editing a saved workout shows each row it was logged as (#1847)', () => {
    mount({}, { id: 'd', d: '2026-11-03', start: Date.now(), name: 'Cardio', bw: null, cur: 0, editingWorkoutId: 'w-saved',
      entries: [{ id: BIKE, target: { id: BIKE, mode: 'cardio' }, sets: [{ cal: 21, done: true }, { min: 20, speed: 8, done: true }] }] })
    const cellValue = (i, name) => {
      const row = container.querySelectorAll('.setrow')[i]
      const group = [...row.querySelectorAll('.stp')].find(x => (x.getAttribute('aria-label') || '').endsWith(name))
      return group?.querySelector('input')?.value
    }
    // A calorie row logged through MCP has no cardioBy: it still opens on its count.
    expect(cellValue(0, 'Calories')).toBe('21')
    // A minutes row in the same exercise keeps its minutes and speed.
    expect(cellValue(1, 'Duration (min)')).toBe('20')
    expect(cellValue(1, 'Speed (km/h)')).toBe('8')
    // Both metrics are labelled, not just the exercise-wide preference.
    expect(container.querySelector('.sethead').textContent).toContain('Calories / Duration (min)')
    expect(container.querySelector('.sethead').textContent).toContain('Speed (km/h)')
    // Clearing the count keeps the calorie input, so a count can be retyped.
    type(0, '')
    expect(useStore.getState().S.active.entries[0].sets[0].cal).toBeUndefined()
    expect(cellValue(0, 'Calories')).toBe('')
  })
  it('a live calorie switch still takes the remaining sets (#1847)', () => {
    mount({}, { id: 'd', d: '2026-11-03', start: Date.now(), name: 'Cardio', bw: null, cur: 0,
      entries: [{ id: BIKE, target: { sets: 2, min: 20, speed: 8 }, sets: [
        { min: 20, speed: 8, done: false }, { min: 20, speed: 8, done: false },
      ] }] })
    const swap = () => container.querySelector('.sethead .hd-swap')
    act(() => swap().click())
    act(() => swap().click())
    expect(swap().textContent).toBe('Calories')
    const input = (i, name) => {
      const row = container.querySelectorAll('.setrow')[i]
      return [...row.querySelectorAll('.stp')].find(x => (x.getAttribute('aria-label') || '').endsWith(name))?.querySelector('input')
    }
    type(0, '21')
    // The first count does not turn the next set back into a minutes row.
    expect(swap()).toBeTruthy()
    expect(input(1, 'Calories')).toBeTruthy()
    const second = input(1, 'Calories')
    act(() => {
      Object.getOwnPropertyDescriptor(second.constructor.prototype, 'value').set.call(second, '15')
      second.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(useStore.getState().S.active.entries[0].sets[1].cal).toBe(15)
  })
})
