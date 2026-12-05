// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

/* Animations on the web (ADR 0016): the store apps' downloadable packs and their Animation quality
   setting went with the app shells, so there is no row, and an exercise shows the built-in file
   (or the still when that is the choice). The built-in animations here are animated WebP
   (VITE_CLIP_EXT=webp), shown as images. */
vi.hoisted(() => { vi.stubEnv('VITE_CLIP_EXT', 'webp') })
const mocks = vi.hoisted(() => ({
  sheets: [], writes: 0,
  S: { gifSize: 'full', exFigure: 'female', workouts: [{ id: 'w1', entries: [{ id: '0001' }] }] },
}))
vi.mock('../store/useStore.js', () => {
  const snapshot = () => ({ S: mocks.S, update: () => { mocks.writes++ } })
  const useStore = selector => (selector ? selector(snapshot()) : snapshot())
  useStore.getState = snapshot
  return { useStore }
})
vi.mock('../store/useUI.js', () => {
  const snap = () => ({ toast: vi.fn(), openSheet: render => { mocks.sheets.push(render); return {} } })
  const useUI = selector => (selector ? selector(snap()) : snap())
  useUI.getState = snap
  return { useUI }
})

import Media from './Media.jsx'
import { AnimationQualityRow } from './Animations.jsx'
import * as packs from '../lib/anim-packs.js'
import { EXIDX } from '../lib/exercises.js'

let host, root
const settle = () => act(() => new Promise(r => setTimeout(r, 0)))
async function mount(el) { await act(async () => { root.render(el) }); await settle() }
const img = () => host.querySelector('.exmedia img')
const fire = (el, type) => act(() => { el.dispatchEvent(new Event(type)) })

beforeEach(async () => {
  localStorage.clear()
  Object.assign(mocks, { sheets: [], writes: 0 })
  mocks.S = { gifSize: 'full', exFigure: 'female', workouts: [{ id: 'w1', entries: [{ id: '0001' }] }] }
  packs._resetAnimPacks()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove() })

describe('the setting', () => {
  it('is not there on the web', async () => {
    await mount(<AnimationQualityRow />)
    expect(host.textContent).toBe('')
  })
})

describe('what the animation shows', () => {
  const ex = EXIDX['0001']   // drawn on both figures: the female drawing is 2476
  it('the built-in file, then the still when it will not load', async () => {
    await packs.refresh()
    await mount(<Media ex={ex} />)
    expect(img().getAttribute('src')).toBe('exercise-media/clip/2476.webp')
    fire(img(), 'error')
    expect(img().getAttribute('src')).toBe('exercise-media/still/2476.webp')
  })
  it('a choice kept from a store app changes nothing here: the built-in file', async () => {
    for (const choice of ['still', 1080]) {
      packs.writePrefs({ choice })
      await packs.refresh()
      await mount(<Media ex={ex} />)
      expect(img().getAttribute('src')).toBe('exercise-media/clip/2476.webp')
    }
  })
})
