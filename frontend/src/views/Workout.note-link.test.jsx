// @vitest-environment happy-dom
// A link in a running-workout note opens through openExternal and the tap goes no further.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import Workout from './Workout.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { openExternal } from '../lib/media-refs.js'

vi.mock('../lib/sound.js', () => ({ prepareAudio: vi.fn(), beep: vi.fn(), chime: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn() }))
vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})), appBase: () => '/' }))
vi.mock('../lib/media-refs.js', async orig => ({ ...(await orig()), openExternal: vi.fn() }))
globalThis.IS_REACT_ACT_ENVIRONMENT = true
let root, container
afterEach(() => { act(() => root.unmount()); container.remove(); useUI.getState().stopRest() })

describe('a link in the exercise note (.exnote)', () => {
  it('opens through openExternal and the tap does not bubble to the card', () => {
    const S = JSON.parse(JSON.stringify(DEF))
    S.weighIn = false
    S.routines = []
    S.active = { id: 's', d: '2026-12-08', start: Date.now() - 600_000, routineIds: [], name: 'Push', bw: null, cur: 0, workoutView: 'list',
      entries: [{ id: '0025', note: 'Form video https://x.y/a', target: { sets: 1, reps: 5, weight: 60 }, sets: [{ w: 60, r: 5, done: false }] }] }
    useStore.setState({ S, user: null })
    useUI.setState({ sheets: [], toastMsg: '', timer: null, work: null })
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container)
    act(() => root.render(<MemoryRouter><Workout /></MemoryRouter>))
    const a = container.querySelector('.exnote a.note-a')
    expect(a.closest('button, [role="button"]')).toBeNull()
    const reached = vi.fn()
    document.body.addEventListener('click', reached)
    act(() => a.click())
    document.body.removeEventListener('click', reached)
    expect(openExternal).toHaveBeenCalledWith('https://x.y/a')
    expect(reached).not.toHaveBeenCalled()
  })
})
