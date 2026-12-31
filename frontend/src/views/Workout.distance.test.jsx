// @vitest-environment happy-dom
// #887: a cardio exercise logged by distance. The heading opens Log by (speed, distance or
// sprint), the row takes km (or miles), and the speed is worked out from the distance and the
// minutes. A sprint takes metres and a time to the tenth, with its split per 500 m under it.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import Workout from './Workout.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { distanceKmOf } from '../lib/distance.js'

vi.mock('../lib/sound.js', () => ({ prepareAudio: vi.fn(), beep: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn() }))
vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})) }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const BIKE = '2138'
let root, container

function mount(settings = {}) {
  const S = { ...JSON.parse(JSON.stringify(DEF)), ...settings }
  S.active = { id: 'd', d: '2026-11-03', start: Date.now(), name: 'Cardio', bw: null, cur: 0,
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
// The heading's Log by menu, opened and one of its rows tapped, the way a person picks.
const pickBy = label => {
  act(() => container.querySelector('.sethead .hd-swap').click())
  const sheet = useUI.getState().sheets.at(-1)
  const host = document.createElement('div'); document.body.appendChild(host)
  const r = createRoot(host)
  act(() => r.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  const item = [...host.querySelectorAll('.menu-item')].find(el => el.querySelector('.tt')?.textContent === label)
  act(() => item.click())
  act(() => r.unmount()); host.remove()
}

describe('cardio by distance (#887)', () => {
  it('switches the heading, shows speed × time, and works the speed out from a typed distance', () => {
    mount()
    const swap = () => container.querySelector('.sethead .hd-swap')
    expect(swap().textContent).toBe('Speed (km/h)')
    pickBy('Distance (km)')
    expect(useStore.getState().S.cardioBy).toEqual({ [BIKE]: 'distance' })
    expect(swap().textContent).toBe('Distance (km)')
    expect(cellAt(1).querySelector('input').value).toBe('4')    // 8 km/h for 30 min
    type(1, '5')
    expect(row()).toMatchObject({ km: 5, speed: 10 })
    type(0, '25')
    expect(row()).toMatchObject({ min: 25, km: 5, speed: 12 })
    pickBy('Speed (km/h)')
    expect(useStore.getState().S.cardioBy).toEqual({})
    expect(cellAt(1).querySelector('input').value).toBe('12')
  })
  it('in miles for an mph profile, stored in km', () => {
    mount({ unit: 'lb', cardioBy: { [BIKE]: 'distance' } })
    expect(container.querySelector('.sethead .hd-swap').textContent).toBe('Distance (mi)')
    type(1, '3.1')
    expect(row().km).toBeCloseTo(4.989, 3)
  })

  it('a sprint: metres and a time to the tenth, the speed and the split per 500 m from them', () => {
    mount()
    pickBy('Sprint')
    expect(useStore.getState().S.cardioBy).toEqual({ [BIKE]: 'sprint' })
    expect(container.querySelector('.sethead .hd-swap').textContent).toBe('Distance (m)')
    type(1, '250')
    expect(row().km).toBe(0.25)
    const time = cellAt(0).querySelector('input')
    act(() => time.focus())
    type(0, '41.3')
    act(() => time.blur())
    expect(row().min * 60).toBeCloseTo(41.3, 5)
    expect(row().speed).toBeCloseTo(21.79, 2)
    expect(time.value).toBe('0:41.3')
    expect(container.querySelector('.sprint-split').textContent).toBe('1:22.6 /500 m')
    // m:ss.t reads too; what does not read as a time puts the last one back
    act(() => time.focus()); type(0, '1:32.4'); act(() => time.blur())
    expect(time.value).toBe('1:32.4')
    act(() => time.focus()); type(0, 'soon'); act(() => time.blur())
    expect(time.value).toBe('1:32.4')
  })

  it('a sprint’s stopwatch: ▶ counts up, ■ keeps the time and ticks the sprint done; one at a time', () => {
    vi.useFakeTimers({ now: new Date('2026-12-21T10:00:00'), toFake: ['Date', 'setInterval', 'clearInterval'] })
    try {
      useUI.setState({ sprintClock: null, sheets: [] })
      mount({ cardioBy: { [BIKE]: 'sprint' } })
      const go = () => cellAt(0).querySelector('.sprint-go')
      expect(go().getAttribute('aria-label')).toMatch(/Start the stopwatch/)
      act(() => go().click())
      act(() => { vi.advanceTimersByTime(41300) })
      expect(cellAt(0).querySelector('input').value).toBe('0:41.3')
      expect(go().getAttribute('aria-pressed')).toBe('true')
      act(() => go().click())
      expect(row().min * 60).toBeCloseTo(41.3, 5)
      expect(row().done).toBe(true)
      expect(useUI.getState().sprintClock).toBeNull()
      // a done sprint is retimed by typing, not by its stopwatch
      expect(go().disabled).toBe(true)
    } finally {
      useUI.getState().stopRest?.()
      vi.useRealTimers()
    }
  })

  it('a stopwatch left by a session since ended blocks nothing in the next one', () => {
    useUI.setState({ sprintClock: { session: 'old', entry: BIKE, i: 0, at: Date.now() - 5000 } })
    mount({ cardioBy: { [BIKE]: 'sprint' } })
    expect(cellAt(0).querySelector('.sprint-go').disabled).toBe(false)
    expect(cellAt(0).querySelector('input').readOnly).toBe(false)
    useUI.setState({ sprintClock: null })
  })

  it('a speed row switched to sprints keeps its distance when its time is set', () => {
    mount({ cardioBy: { [BIKE]: 'sprint' } })    // the row: 30 min at 8 km/h, so 4 km
    const time = cellAt(0).querySelector('input')
    act(() => time.focus()); type(0, '600'); act(() => time.blur())
    expect(row().km).toBe(4)
    expect(row().speed).toBe(24)
  })

  it('a speed typed on a row with a distance wins over it, and a later time keeps the speed', () => {
    mount({ cardioBy: { [BIKE]: 'sprint' } })    // the row: 30 min at 8 km/h, so 4 km
    const time = cellAt(0).querySelector('input')
    act(() => time.focus()); type(0, '600'); act(() => time.blur())
    expect(row().km).toBe(4)
    pickBy('Speed (km/h)')
    type(1, '12')
    expect(distanceKmOf(row())).toBe(2)          // 10 min at 12 km/h, not the 4 km from before
    type(0, '20')
    expect(row().speed).toBe(12)
    expect(distanceKmOf(row())).toBe(4)
  })

  it('a stopwatch whose row moved stops rather than time another sprint', () => {
    mount({ cardioBy: { [BIKE]: 'sprint' } })
    act(() => cellAt(0).querySelector('.sprint-go').click())
    expect(cellAt(0).querySelector('.sprint-go').getAttribute('aria-pressed')).toBe('true')
    // a row added to the exercise: the clock has no row any more, and blocks nothing
    act(() => useStore.setState(s => ({ S: { ...s.S, active: { ...s.S.active, entries: [{ ...s.S.active.entries[0], sets: [{ min: 1, done: false }, ...s.S.active.entries[0].sets] }] } } })))
    expect(cellAt(0).querySelector('.sprint-go').getAttribute('aria-pressed')).toBe('false')
    expect(cellAt(0).querySelector('.sprint-go').disabled).toBe(false)
    useUI.setState({ sprintClock: null })
  })
})
