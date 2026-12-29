// @vitest-environment happy-dom
// #907 in a running workout: a finished set wears a small arrow against the same set last time,
// said in words on its number button; a set not done yet and a warm-up wear none.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Workout from './Workout.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'

vi.mock('../lib/sound.js', () => ({ prepareAudio: vi.fn(), beep: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn(), restOver: vi.fn() }))
vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})) }))
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const clone = value => JSON.parse(JSON.stringify(value))
const BENCH = '0025'

let root, container
beforeEach(() => { useUI.setState({ sheets: [], toastMsg: '', timer: null, work: null }) })
afterEach(() => { if (root) act(() => root.unmount()); container?.remove(); root = container = null })

function mount(patch = {}) {
  const S = clone(DEF)
  Object.assign(S, { unit: 'kg', workoutView: 'list' }, patch)
  S.workouts = [{ id: 'old', d: '2026-10-01', start: new Date('2026-10-01T17:00:00').getTime(), name: 'Push', entries: [
    { id: BENCH, target: { mode: 'reps', sets: 3, reps: 8 }, sets: [{ w: 77.5, r: 8, done: true }, { w: 80, r: 8, done: true }, { w: 80, r: 8, done: true }] },
  ] }]
  S.active = { id: 'a', d: '2026-10-09', start: Date.now(), routineId: null, name: 'Push', bw: null, cur: 0, workoutView: 'list', entries: [
    { id: BENCH, target: { mode: 'reps', sets: 3, reps: 8 }, sets: [
      { w: 40, r: 5, done: true, phase: 'warmup' }, { w: 80, r: 8, done: true }, { w: 80, r: 6, done: true }, { w: 80, r: 8, done: false },
    ] },
  ] }
  useStore.setState({ S, user: null })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => root.render(<MemoryRouter><Workout /></MemoryRouter>))
}

describe('set vs last time in the workout (#907)', () => {
  it('marks the finished work sets only, with a spoken label', () => {
    mount()
    const nums = [...container.querySelectorAll('.setrow .n')]
    expect(nums.map(n => n.querySelector('.settrend')?.textContent || '')).toEqual(['', '↑', '↓', ''])
    expect(nums[1].getAttribute('aria-label')).toBe('Set 1, 2.5 kg more than last time, Barbell Bench Press')
    expect(nums[2].getAttribute('aria-label')).toBe('Set 2, 2 reps fewer than last time, Barbell Bench Press')
  })
  // .cognative on Discord: a heavier band for fewer reps read as a red arrow (only "Added" counted).
  it('counts the bands when every one has a resistance', () => {
    const bands = [{ id: 'b-red', name: 'Red', color: '#eb5757', kg: 10 }, { id: 'b-blue', name: 'Blue', color: '#2f80ed', kg: 20 }]
    mount({ bands, bandEx: { [BENCH]: true } })
    act(() => useStore.setState(st => {
      const S = clone(st.S)
      S.workouts[0].entries[0].sets = [{ w: 0, r: 12, done: true, bands: ['b-red'] }]
      S.active.entries[0].sets = [{ w: 0, r: 8, done: true, bands: ['b-blue'] }]
      return { S }
    }))
    const n = container.querySelector('.setrow .n')
    expect(n.querySelector('.settrend')?.textContent).toBe('↑')
    expect(n.getAttribute('aria-label')).toBe('Set 1, Better estimated 1RM than last time, Barbell Bench Press')
  })
  it('the switch in Settings hides them', () => {
    mount({ setTrend: false })
    expect(container.querySelectorAll('.settrend')).toHaveLength(0)
  })
})

describe('numbers outside the plan', () => {
  const plan = { planned: { sets: 3, reps: 8, weight: 80 }, target: { mode: 'reps', sets: 3, reps: 8, weight: 80 } }
  const withPlan = more => act(() => useStore.setState(st => {
    const S = clone(st.S)
    Object.assign(S.active.entries[0], plan, more)
    return { S }
  }))
  it('mark the field, say what the plan was, and are listed behind the count', () => {
    mount()
    withPlan()
    expect([...container.querySelectorAll('.offplan')].map(el => el.textContent)).toEqual(['−2'])
    expect(container.querySelector('.offplan').closest('.stp').querySelector('input').getAttribute('aria-label')).toMatch(/Plan: 8 reps$/)
    const count = container.querySelector('.offcount')
    expect(count.textContent).toBe('1')
    expect(count.getAttribute('aria-label')).toMatch(/^Outside the plan: 1 set/)
    act(() => count.click())
    expect(useUI.getState().sheets).toHaveLength(1)
  })
  it('stay away without a plan and while a saved workout is edited', () => {
    mount()
    expect(container.querySelectorAll('.offplan, .offcount')).toHaveLength(0)
    withPlan()
    act(() => useStore.setState(st => { const S = clone(st.S); S.active.editingWorkoutId = 'old'; return { S } }))
    expect(container.querySelectorAll('.offplan, .offcount')).toHaveLength(0)
  })
})
