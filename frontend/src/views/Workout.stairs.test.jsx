// @vitest-environment happy-dom
// A stair climber (lib/stairs.js): the row asks for steps per minute where a treadmill asks for a
// speed, and for the climb where a bike asks for a level. The climb's heading switches floors,
// steps and the height; none of them stops at 30.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import Workout from './Workout.jsx'
import { DEF, useStore } from '../store/useStore.js'

vi.mock('../lib/sound.js', () => ({ prepareAudio: vi.fn(), beep: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn() }))
vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})) }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const STEPMILL = '2311'
let root, container

function mount(settings = {}, sets = [{ min: 20, done: false }], target = { sets: 1, min: 20 }) {
  const S = { ...JSON.parse(JSON.stringify(DEF)), ...settings }
  S.active = { id: 'd', d: '2026-12-07', start: Date.now(), name: 'Stairs', bw: null, cur: 0,
    entries: [{ id: STEPMILL, target, sets }] }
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
const heads = () => [...container.querySelectorAll('.sethead > span')].map(s => s.textContent).filter(Boolean)
const swap = () => container.querySelector('.sethead .hd-swap')

describe('a stair climber in the workout', () => {
  it('asks for steps per minute and floors, not mph and a level', () => {
    mount({ unit: 'lb' })
    expect(heads()).toEqual(['Duration (min)', 'Steps/min', 'Floors'])
    // Only the climb has a switch: a stepmill is never logged by distance.
    expect(swap().textContent).toBe('Floors')
    type(1, '75')
    expect(row()).toEqual({ min: 20, spm: 75, done: false })
  })
  it('takes any number of floors: the old level stopped at 30', () => {
    mount({ unit: 'lb' })
    type(2, '140')
    expect(row().floors).toBe(140)
    expect(row()).not.toHaveProperty('level')
    // A total typed pins the column, so the switch goes.
    expect(swap()).toBeNull()
  })
  it('switches floors, steps and the height, in feet for an mph profile, kept in metres', () => {
    mount({ unit: 'lb' })
    act(() => swap().click())
    expect(useStore.getState().S.climbBy).toEqual({ [STEPMILL]: 'steps' })
    expect(swap().textContent).toBe('Steps')
    expect(swap().getAttribute('aria-label')).toBe('Switch to Climbed (ft)')
    act(() => swap().click())
    expect(swap().textContent).toBe('Climbed (ft)')
    type(2, '500')
    expect(row().climbM).toBe(152.4)
    expect(heads()).toEqual(['Duration (min)', 'Steps/min', 'Climbed (ft)'])
  })
  it('a row logged with a speed and a level before keeps those columns', () => {
    mount({ unit: 'lb' }, [{ min: 20, speed: 8.05, level: 8, done: true }], { sets: 1, min: 20, speed: 8.05, level: 8 })
    expect(heads()).toEqual(['Duration (min)', 'Speed (mph)', 'Level'])
  })
})
