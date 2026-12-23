// @vitest-environment happy-dom
// The last three seconds of a rest or a hold are queued on the audio clock when it starts, so they
// sound with the page in the background too (queueCount in useUI.js), and they follow every change to
// the timer's end.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/sound.js', () => ({ prepareAudio: vi.fn(), beep: vi.fn(), chime: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), queueTones: vi.fn() }))
vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})), appBase: () => '/' }))

import { useUI } from './useUI.js'
import { DEF, useStore } from './useStore.js'
import { beep, queueTones } from '../lib/sound.js'

const queue = vi.mocked(queueTones)
const silence = vi.fn()
// When the beeps of the last queue sound, in seconds from the moment it was queued.
const beepsAt = () => (queue.mock.lastCall![1] as number[][]).map(([freq, , when]) => { expect(freq).toBe(660); return Math.round(when! * 10) / 10 })
const ui = () => useUI.getState()
const setSound = (sound: boolean) => useStore.setState({ S: { ...useStore.getState().S, sound } })
let hidden = false
const setHidden = (v: boolean) => { hidden = v; document.dispatchEvent(new Event('visibilitychange')) }

beforeEach(() => {
  vi.useFakeTimers()
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
  useStore.setState({ S: { ...structuredClone(DEF), sound: true }, user: null })
  queue.mockReset().mockReturnValue(silence)
  silence.mockClear(); vi.mocked(beep).mockClear()
})
afterEach(() => {
  ui().stopWork(); ui().stopRest()
  hidden = false
  vi.useRealTimers()
})

describe('the queued 3-2-1', () => {
  it('is queued once when a rest starts, and the ticks add no beep of their own', () => {
    ui().startRest(90, 0)
    expect(beepsAt()).toEqual([87, 88, 89])
    vi.advanceTimersByTime(91_000)
    expect(queue).toHaveBeenCalledTimes(1)
    expect(beep).not.toHaveBeenCalled()
  })

  it('is queued for a hold, whole seconds shorter than three included', () => {
    ui().startWork(30, 'Plank', vi.fn())
    expect(beepsAt()).toEqual([27, 28, 29])
    ui().startWork(2, 'Plank', vi.fn())
    expect(beepsAt()).toEqual([1])
  })

  it('moves with the end: +15 s, a pause and its resume', () => {
    ui().startRest(60, 0)
    vi.advanceTimersByTime(10_000)
    ui().addRest(15)
    expect(silence).toHaveBeenCalledTimes(1)
    expect(beepsAt()).toEqual([62, 63, 64])
    ui().pauseRest()
    expect(silence).toHaveBeenCalledTimes(2)
    expect(queue).toHaveBeenCalledTimes(2)
    ui().resumeRest()
    expect(beepsAt()).toEqual([62, 63, 64])
  })

  it('is called off by Skip and by a cancelled hold', () => {
    ui().startRest(60, 0)
    ui().stopRest()
    expect(silence).toHaveBeenCalledTimes(1)
    ui().startWork(30, 'Plank', vi.fn())
    ui().stopWork()
    expect(silence).toHaveBeenCalledTimes(2)
  })

  it('follows the Sounds switch while the timer runs', () => {
    ui().startRest(60, 0)
    setSound(false)
    expect(silence).toHaveBeenCalledTimes(1)
    expect(queue.mock.lastCall![0]).toBe(false)
    vi.advanceTimersByTime(20_000)
    setSound(true)
    expect(queue.mock.lastCall![0]).toBe(true)
    expect(beepsAt()).toEqual([37, 38, 39])
  })

  it('is queued again against the real time left when the page is back', () => {
    ui().startRest(60, 0)
    setHidden(true)
    vi.advanceTimersByTime(20_000)
    setHidden(false)
    expect(beepsAt()).toEqual([37, 38, 39])
  })

  it('leaves a rest that a reload brought back to its ticks', async () => {
    ui().startRest(10, 0)
    localStorage.setItem('gym_state_v1', JSON.stringify({ sound: true, active: { id: 'a', entries: [] } }))
    vi.resetModules()
    const again = (await import('./useUI.js')).useUI
    expect(again.getState().timer?.total).toBe(10)
    queue.mockClear()
    vi.advanceTimersByTime(9_600)
    expect(queue).not.toHaveBeenCalled()
    expect(beep).toHaveBeenCalledTimes(3)
    again.getState().stopRest()
    localStorage.clear()
  })
})
