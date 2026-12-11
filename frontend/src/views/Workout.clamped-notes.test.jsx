// @vitest-environment happy-dom
// A line clamped with -webkit-box lays out each direct child as its own box, so a formatted note
// (<strong>, <em>, text) would stack and grow taller. The clamped element holds one child.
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
let root, container
afterEach(() => { act(() => root.unmount()); container.remove(); useUI.getState().stopRest() })
function mount() {
  const S = JSON.parse(JSON.stringify(DEF))
  S.weighIn = false
  S.routines = [{ id: 'push', name: 'Push', ex: [], note: 'Go **hard** today' }]
  S.active = { id: 's', d: '2026-12-08', start: Date.now() - 600_000, routineIds: ['push'], name: 'Push', bw: null, cur: 0, workoutView: 'list', note: 'Felt **great** today',
    entries: [{ id: '0025', rid: 'push', target: { sets: 1, reps: 5, weight: 60 }, sets: [{ w: 60, r: 5, done: false }] }] }
  useStore.setState({ S, user: null })
  useUI.setState({ sheets: [], toastMsg: '', timer: null, work: null })
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container)
  act(() => root.render(<MemoryRouter><Workout /></MemoryRouter>))
}

describe('clamped note lines hold one child', () => {
  it('the session note on the end card', () => {
    mount()
    const el = container.querySelector('.wk-end-note')
    expect(el.querySelector('strong').textContent).toBe('great')
    expect(el.childNodes.length).toBe(1)
  })
  it('the folded routine note', () => {
    mount()
    const el = container.querySelector('.wk-rnote-b')
    expect(el.querySelector('strong').textContent).toBe('hard')
    expect(el.childNodes.length).toBe(1)
  })
})
