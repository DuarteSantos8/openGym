// @vitest-environment happy-dom
// Routine exercise notes carrying a YouTube URL surface the tap-to-play card in the workout.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Workout from './Workout.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { registerCustom } from '../lib/exercises.ts'

vi.mock('../lib/sound.js', () => ({ prepareAudio: vi.fn(), beep: vi.fn(), chime: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn() }))
vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})), appBase: () => '/' }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const clone = v => JSON.parse(JSON.stringify(v))
const URL = 'https://www.youtube.com/watch?v=99QhMQoxmOk'

let root, container
function mount({ id = '0025', note, customEx = [] } = {}) {
  registerCustom(customEx)
  const S = clone(DEF)
  S.weighIn = false
  S.gifSize = 'full'
  S.customEx = customEx
  S.active = {
    id: 's', d: '2026-12-29', start: Date.now() - 60_000, routineIds: [], name: 'Test', bw: null, cur: 0, workoutView: 'cards',
    entries: [{ id, target: { sets: 1, reps: 8, weight: 40, ...(note != null ? { note } : {}) }, sets: [{ w: 40, r: 8, done: false }] }],
  }
  useStore.setState({ S, user: null })
  useUI.setState({ sheets: [], toastMsg: '', timer: null, work: null })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => root.render(<MemoryRouter><Workout /></MemoryRouter>))
}

beforeEach(() => {
  window.happyDOM.settings.disableIframePageLoading = true
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  registerCustom([])
  useUI.getState().stopRest()
})

describe('Workout exercise note YouTube links', () => {
  it('renders a tap-to-play YouTube card when the routine slot note contains a YouTube URL', () => {
    mount({ note: 'Form cue: ' + URL })
    const btn = container.querySelector('.youtube-video button')
    expect(btn).toBeTruthy()
    expect(container.querySelector('iframe')).toBeNull()
    act(() => btn.click())
    expect(container.querySelector('iframe')?.src).toBe('https://www.youtube-nocookie.com/embed/99QhMQoxmOk?autoplay=1&playsinline=1')
  })

  it('renders no YouTube card when the note has no YouTube URL', () => {
    mount({ note: 'Keep elbows tucked, slow eccentric' })
    expect(container.querySelector('.youtube-video')).toBeNull()
  })

  it('does not duplicate the YouTube card when a custom exercise already links the same video', () => {
    const custom = { id: 'c-yt', custom: true, n: 'Custom stretch', bp: 'upper legs', eq: 'body weight', url: URL }
    mount({ id: custom.id, note: 'Demo: https://youtu.be/99QhMQoxmOk', customEx: [custom] })
    expect(container.querySelectorAll('.youtube-video')).toHaveLength(1)
  })
})
