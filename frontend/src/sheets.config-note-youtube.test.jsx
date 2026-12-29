// @vitest-environment happy-dom
// Exercise settings pass the slot's note to Media so YouTube links appear as tap-to-play cards.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { EXDB, registerCustom } from './lib/exercises.ts'
import { useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { exConfigSheet } from './sheets.jsx'

const ex = EXDB.find(e => e.id === '0009')
const URL = 'https://www.youtube.com/watch?v=99QhMQoxmOk'
const roots = []

function render(sheet) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  roots.push(root)
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  return { host, root }
}

describe('exConfigSheet note YouTube links', () => {
  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    window.happyDOM.settings.disableIframePageLoading = true
    useUI.setState({ sheets: [] })
    useStore.setState(s => ({ S: { ...s.S, unit: 'kg', restSec: 120, gifSize: 'full' } }))
    document.body.innerHTML = ''
  })
  afterEach(() => {
    act(() => { roots.splice(0).forEach(r => { try { r.unmount() } catch (e) { /* gone */ } }) })
    registerCustom([])
  })

  it('renders a tap-to-play YouTube card when the slot note contains a YouTube URL', () => {
    exConfigSheet(ex, { sets: 3, reps: 10, weight: 40, mode: 'reps', note: 'Demo: ' + URL }, vi.fn())
    const { host } = render(useUI.getState().sheets.at(-1))
    const btn = host.querySelector('.youtube-video button')
    expect(btn).toBeTruthy()
    expect(host.querySelector('iframe')).toBeNull()
    act(() => btn.click())
    expect(host.querySelector('iframe')?.src).toBe('https://www.youtube-nocookie.com/embed/99QhMQoxmOk?autoplay=1&playsinline=1')
  })

  it('renders no YouTube card when the note has no YouTube URL', () => {
    exConfigSheet(ex, { sets: 3, reps: 10, weight: 40, mode: 'reps', note: 'Slow and controlled' }, vi.fn())
    const { host } = render(useUI.getState().sheets.at(-1))
    expect(host.querySelector('.youtube-video')).toBeNull()
  })

  it('does not duplicate the YouTube card when a custom exercise already links the same video', () => {
    const custom = { id: 'c-yt', custom: true, n: 'Custom stretch', bp: 'upper legs', eq: 'body weight', url: URL }
    registerCustom([custom])
    exConfigSheet(custom, { sets: 3, reps: 10, weight: 0, mode: 'reps', note: 'Same: https://youtu.be/99QhMQoxmOk' }, vi.fn())
    const { host } = render(useUI.getState().sheets.at(-1))
    expect(host.querySelectorAll('.youtube-video')).toHaveLength(1)
  })
})
