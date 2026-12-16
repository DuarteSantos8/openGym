// @vitest-environment happy-dom
import React, { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import ExercisePictures from './ExercisePictures.jsx'
import { EXIDX } from '../lib/exercises.js'
import index from '../../../catalogue/demos/index.json'
import { pilotClip } from '../lib/visual-pilot.js'
import { mediaFor } from '../lib/exercise-pictures.js'

const ex = EXIDX['0025']
const video = index['0025'][0]
const mount = (media = mediaFor(index, ex.id)) => act(() => root.render(<ExercisePictures ex={ex} media={media} only="video" />))
let root, host
const find = s => host.querySelector(s)
const click = s => act(() => find(s).click())
const dispatch = (node, event) => act(() => node.dispatchEvent(new Event(event, { bubbles: true })))
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(async () => {})
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.restoreAllMocks()
})

it('waits for play and offers stable speed, restart and a keyboard seek once duration is known', async () => {
  mount()
  const v = find('video')
  expect(v.preload).toBe('none')
  expect(v.play).not.toHaveBeenCalled()
  expect(find('input[type=range]').disabled).toBe(true)
  click('[data-rate="0.5"]')
  expect(v.playbackRate).toBe(0.5)
  expect(v.play).not.toHaveBeenCalled()
  Object.defineProperty(v, 'duration', { value: 8 })
  dispatch(v, 'loadedmetadata')
  const rail = find('input[type=range]')
  expect(rail.disabled).toBe(false)
  expect(Number(rail.step)).toBeCloseTo(1 / 30, 5)
  rail.value = '2'
  dispatch(rail, 'input')
  expect(v.currentTime).toBeCloseTo(2, 3)
  expect(rail.getAttribute('aria-valuetext')).toContain('0:02.000')
  await act(async () => find('[aria-label="Restart"]').click())
  expect(v.currentTime).toBe(0)
  expect(v.play).toHaveBeenCalledTimes(1)
})

it('tries a second credited encoding, keeps attribution matched, and offers retry on exhaustion', () => {
  const low = { ...video, f: 'files/small.mp4', author: 'Second author', w: 360, h: 640 }
  mount({ video, videos: [video, low], steps: [], sequences: [] })
  dispatch(find('video'), 'error')
  expect(find('video').src).toMatch(/small.mp4$/)
  expect(find('[role=status]').textContent).toContain('Play')
  expect(find('figcaption').textContent).toContain('Second author')
  dispatch(find('video'), 'error')
  expect(find('[role=status]').textContent).toContain('Could not load')
  expect(find('.iv-film-error img').src).toMatch(/video-0025.webp$/)
  click('[aria-label="Retry"]')
  expect(find('video').src).toMatch(/video-0025.mp4$/)
  expect(find('figcaption').textContent).toContain('Your Move')
})

it('pauses when hidden and keeps the comparison link local with no training data', () => {
  mount()
  const v = find('video')
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
  dispatch(document, 'visibilitychange')
  expect(v.pause).toHaveBeenCalled()
  expect(find('a[href*="kinelab"]').getAttribute('href')).toBe('./kinelab/index.html#home')
})

it('can retry a refused play and escape a denied fullscreen request without closing the sheet', async () => {
  mount()
  const v = find('video')
  v.play.mockRejectedValueOnce(new DOMException('Blocked', 'NotAllowedError'))
  await act(async () => find('.iv-film-play').click())
  expect(find('[role=status] button').textContent).toContain('Retry')
  v.play.mockImplementation(async function () {
    Object.defineProperty(this, 'paused', { configurable: true, get: () => false })
    this.dispatchEvent(new Event('playing', { bubbles: true }))
  })
  await act(async () => find('[role=status] button').click())
  expect(v.play).toHaveBeenCalledTimes(2)
  expect(find('[role=status] button')).toBeNull()
  expect(find('.iv-film-play').getAttribute('aria-label')).toMatch(/^Pause/)
  find('.iv-film').requestFullscreen = async () => { throw new Error('Unavailable') }
  await act(async () => find('.iv-film-expand').click())
  expect(find('.expanded')).toBeTruthy()
  act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })))
  expect(find('.expanded')).toBeNull()
})

it('limits the HD default to exact reviewed files and holds the uncertain one-arm match', () => {
  for (const id of ['0025', '0043', '1873']) {
    const { video } = mediaFor(index, id)
    expect(pilotClip(id, video)).toBe(true)
    expect(pilotClip(id, { ...video, author: 'Someone else' })).toBe(false)
  }
  expect(pilotClip('1204', index['1204'][0])).toBe(false)
  expect(mediaFor(index, '1204').video).toBeNull()
})
