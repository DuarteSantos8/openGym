// @vitest-environment happy-dom
// The level must say when the sensor is not answering, not only when it never answered at all:
// a phone put down mid-reading used to keep the last angle and "Level" on screen forever.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({
  supported: true,
  granted: true,
  watch: null,
  stopped: false,
  toasts: [],
  sheets: [],
}))

vi.mock('../lib/bubble-level.ts', () => ({
  isLevelSupported: () => mocks.supported,
  checkMotionPermission: async () => mocks.granted,
  watchLevel: onAngle => { mocks.watch = onAngle; return () => { mocks.stopped = true } },
}))

vi.mock('../store/useUI.js', () => {
  const snap = () => ({
    toast: msg => mocks.toasts.push(msg),
    openSheet: render => { mocks.sheets.push(render); return {} },
  })
  const useUI = selector => (selector ? selector(snap()) : snap())
  useUI.getState = snap
  return { useUI }
})

import { AngleLevelSheet, angleLevelSheet } from './AngleLevel.tsx'
import { t } from '../lib/i18n.js'

let host, root

beforeEach(() => {
  vi.useFakeTimers()
  mocks.supported = true
  mocks.granted = true
  mocks.watch = null
  mocks.stopped = false
  mocks.toasts = []
  mocks.sheets = []
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => { root.unmount() })
  host.remove()
  vi.useRealTimers()
})

const mount = async el => { await act(async () => { root.render(el) }) }
const reading = () => host.querySelector('.lvl-num')?.textContent
const silence = () => host.querySelector('.lvl-hint.dim')?.textContent
const read = deg => act(async () => { mocks.watch(deg) })
const wait = ms => act(async () => { vi.advanceTimersByTime(ms) })

describe('AngleLevelSheet', () => {
  it('says the sensor is silent when it never answers', async () => {
    await mount(<AngleLevelSheet title="Bench" close={() => {}} />)
    expect(silence()).toBeUndefined()
    await wait(2500)
    expect(silence()).toBe(t('No reading from the sensor. Try again.'))
  })

  it('keeps the reading live while the sensor answers', async () => {
    await mount(<AngleLevelSheet title="Bench" close={() => {}} />)
    await read(30)
    expect(reading()).toBe('30')
    await wait(2000)
    expect(silence()).toBeUndefined()
    await read(31)                              // each reading pushes the silence out
    await wait(2000)
    expect(reading()).toBe('31')
    expect(silence()).toBeUndefined()
  })

  it('clears the reading and reports silence when the sensor stops after one answer', async () => {
    await mount(<AngleLevelSheet title="Bench" close={() => {}} />)
    await read(30)
    expect(reading()).toBe('30')
    await wait(2500)
    expect(reading()).toBe('–')
    expect(silence()).toBe(t('No reading from the sensor. Try again.'))
  })

  it('stops listening when the sheet closes', async () => {
    await mount(<AngleLevelSheet title="Bench" close={() => {}} />)
    await act(async () => { root.unmount() })
    expect(mocks.stopped).toBe(true)
    root = createRoot(host)                     // afterEach unmounts the replacement
  })

  it('asks for the sensor from the tap and opens the sheet', async () => {
    await angleLevelSheet('Bench')
    expect(mocks.sheets).toHaveLength(1)
  })

  it('explains when the sensor is missing or not allowed', async () => {
    mocks.supported = false
    await angleLevelSheet('Bench')
    expect(mocks.toasts).toEqual([t('No motion sensor on this device')])
    mocks.supported = true
    mocks.granted = false
    await angleLevelSheet('Bench')
    expect(mocks.toasts).toEqual([
      t('No motion sensor on this device'),
      t('Allow motion sensors to use the level'),
    ])
    expect(mocks.sheets).toHaveLength(0)
  })
})
