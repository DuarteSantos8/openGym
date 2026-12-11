// @vitest-environment happy-dom
// #1742: the note of each routine the session holds, read only, at the top of the workout.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import Workout from './Workout.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'

vi.mock('../lib/sound.js', () => ({ prepareAudio: vi.fn(), beep: vi.fn(), chime: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn() }))
vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})), appBase: () => '/' }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const clone = v => JSON.parse(JSON.stringify(v))
let root, container
const entry = (id, rid) => ({ id, rid, target: { sets: 1, reps: 5, weight: 60 }, sets: [{ w: 60, r: 5, done: false }] })
function mount({ entries, routines, editing = false, view = 'list', started = routines.map(r => r.id) }) {
  const S = clone(DEF)
  S.weighIn = false
  S.routines = routines
  S.active = { id: 's', d: '2026-12-08', start: Date.now() - 600_000, routineIds: started, name: 'Push', bw: null, cur: 0, workoutView: view,
    ...(editing ? { editingWorkoutId: 'w1' } : {}), entries }
  useStore.setState({ S, user: null })
  useUI.setState({ sheets: [], toastMsg: '', timer: null, work: null })
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container)
  act(() => root.render(<MemoryRouter><Workout /></MemoryRouter>))
}
afterEach(() => { act(() => root.unmount()); container.remove(); useUI.getState().stopRest() })
const cards = () => [...container.querySelectorAll('[data-routine-note]')]

describe('the routine note in a workout (#1742)', () => {
  const push = { id: 'push', name: 'Push', ex: [], note: 'Strict rests.\nDrop the last set if short.' }
  const core = { id: 'core', name: 'Core', ex: [] }
  const arms = { id: 'arms', name: 'Arms', ex: [], note: 'Squeeze at the top' }

  it('shows each routine\'s note once, under its name, for the routines the exercises came from', () => {
    mount({ routines: [push, core, arms], entries: [entry('0025', 'push'), entry('0032', 'core'), entry('0289', 'arms'), entry('0026', 'push')] })
    expect(cards().map(c => c.querySelector('.wk-rnote-n').textContent)).toEqual(['Push', 'Arms'])
    expect(cards()[0].querySelector('.wk-rnote-b').textContent).toBe('Strict rests.\nDrop the last set if short.')
    // read only: nothing in it to type into
    expect(cards()[0].querySelector('textarea, input')).toBeNull()
  })

  it('keeps the note of the routine the session started from when its exercises are gone or carry no routine', () => {
    mount({ routines: [push], entries: [entry('0025', undefined)] })
    expect(cards()).toHaveLength(1)
  })

  it('is there in the one-at-a-time view too', () => {
    mount({ routines: [push], entries: [entry('0025', 'push')], view: 'focus' })
    expect(cards()).toHaveLength(1)
  })

  it('a long note folds to a few lines and opens on a tap', () => {
    // the clamped body reads taller than it shows, the way a browser lays out a long note
    const proto = HTMLElement.prototype
    const was = { s: Object.getOwnPropertyDescriptor(proto, 'scrollHeight'), c: Object.getOwnPropertyDescriptor(proto, 'clientHeight') }
    Object.defineProperty(proto, 'scrollHeight', { configurable: true, get() { return this.classList?.contains('wk-rnote-b') ? 200 : 0 } })
    Object.defineProperty(proto, 'clientHeight', { configurable: true, get() { return this.classList?.contains('wk-rnote-b') ? 60 : 0 } })
    try { mount({ routines: [push], entries: [entry('0025', 'push')] }) } finally {
      for (const [k, d] of [['scrollHeight', was.s], ['clientHeight', was.c]]) { if (d) Object.defineProperty(proto, k, d); else delete proto[k] }
    }
    const card = cards()[0]
    expect(card.tagName).toBe('BUTTON')
    expect(card.getAttribute('aria-expanded')).toBe('false')
    act(() => card.click())
    expect(cards()[0].getAttribute('aria-expanded')).toBe('true')
    expect(cards()[0].querySelector('.wk-rnote-b').classList.contains('open')).toBe(true)
  })

  it('stays out of a freestyle session and of editing a saved workout', () => {
    mount({ routines: [push], entries: [entry('0025', undefined)], started: [] })
    expect(cards()).toHaveLength(0)
    act(() => root.unmount()); container.remove()
    mount({ routines: [push], entries: [entry('0025', 'push')], editing: true })
    expect(cards()).toHaveLength(0)
  })
})
