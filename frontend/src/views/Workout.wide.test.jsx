// @vitest-environment happy-dom
// The workout on an unfolded phone (#1654, lib/workout-wide.js): the same elements move into two
// columns, so folding the phone mid-set keeps the field, what is typed in it and the rest.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Workout from './Workout.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { wideQuery } from '../lib/workout-wide.js'
import { TEXT_SCALE_EVENT } from '../lib/display-prefs.js'

vi.mock('../lib/sound.js', () => ({ prepareAudio: vi.fn(), beep: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn() }))
vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})) }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
let root, container, width, lists
const real = window.matchMedia

function mount(workoutView, settings = {}) {
  const S = { ...JSON.parse(JSON.stringify(DEF)), ...settings }
  S.active = { id: 'w', d: '2026-12-27', start: Date.now(), name: 'Push', bw: null, cur: 0, workoutView,
    entries: [{ id: '0025', target: { sets: 2, reps: 8 }, sets: [{ w: 60, r: 8, done: false }, { w: 60, r: 8, done: false }] }] }
  useStore.setState({ S, user: null })
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container)
  act(() => root.render(<MemoryRouter><Workout /></MemoryRouter>))
}
const resize = w => act(() => { width = w; for (const l of [...lists]) l() })
const two = () => document.body.classList.contains('wk-wide')

beforeEach(() => {
  width = 390; lists = new Set()
  window.matchMedia = q => ({
    get matches() { const m = /min-width: (\d+)px/.exec(q); return m ? width >= +m[1] : false },
    addEventListener: (_, f) => lists.add(f), removeEventListener: (_, f) => lists.delete(f),
  })
})
afterEach(() => {
  act(() => root?.unmount()); container?.remove(); root = container = null; window.matchMedia = real
  document.documentElement.style.removeProperty('--text-k'); useUI.getState().stopRest()
})

describe('two columns on a wide screen', () => {
  it('needs a wider screen for larger text, not a narrower one for smaller', () => {
    expect(wideQuery()).toBe('(min-width: 660px)')
    expect(wideQuery(1.25)).toBe('(min-width: 825px)')
    expect(wideQuery(0.82)).toBe('(min-width: 660px)')
  })

  it.each(['cards', 'list'])('%s: unfolding and folding keeps the field and the rest', view => {
    mount(view)
    expect(two()).toBe(false)
    const field = container.querySelector('.setrow input')
    act(() => { field.focus(); useUI.getState().startRest(60) })
    const timer = useUI.getState().timer
    resize(841)
    expect(two()).toBe(true)
    expect(field.closest('.exb-sets').previousElementSibling.querySelector('.exmedia')).toBeTruthy()
    resize(390)
    expect(two()).toBe(false)
    expect(container.contains(field)).toBe(true)
    expect(document.activeElement).toBe(field)
    expect(useUI.getState().timer.endsAt).toBe(timer.endsAt)
  })

  it('brings the field you type in back when folding pushed it off the screen', () => {
    mount('cards'); resize(841)
    const field = container.querySelector('.setrow input')
    act(() => field.focus())
    field.getBoundingClientRect = () => ({ top: 1200, bottom: 1240 })
    field.scrollIntoView = vi.fn()
    resize(390)
    expect(field.scrollIntoView).toHaveBeenCalledTimes(1)
  })

  it('Focus shows the animation only beside the set, and not when animations are off', () => {
    mount('focus')
    const field = container.querySelector('.focus-do input')
    expect(container.querySelector('.exmedia')).toBeNull()
    resize(841)
    expect(container.querySelector('.focus-info .exmedia')).toBeTruthy()
    expect(container.contains(field)).toBe(true)
    act(() => useStore.getState().update(s => { s.gifSize = 'off' }))
    expect(container.querySelector('.exmedia')).toBeNull()
  })

  it('leaves the compact layout in one column, and the page alone once the workout is gone', () => {
    width = 841
    mount('compact')
    expect(two()).toBe(false)
    act(() => useStore.getState().update(s => { s.active.workoutView = 'cards' }))
    expect(two()).toBe(true)
    act(() => root.render(null))
    expect(two()).toBe(false)
  })

  it('follows the text size while the workout is open', () => {
    width = 700
    mount('cards')
    expect(two()).toBe(true)
    act(() => { document.documentElement.style.setProperty('--text-k', '1.4'); window.dispatchEvent(new Event(TEXT_SCALE_EVENT)) })
    expect(two()).toBe(false)
    // Android has no event for it: read again when the app comes back to the front.
    act(() => { document.documentElement.style.setProperty('--text-k', '1'); document.dispatchEvent(new Event('visibilitychange')) })
    expect(two()).toBe(true)
  })
})
