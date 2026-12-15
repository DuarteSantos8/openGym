// @vitest-environment happy-dom
// A row made a warm-up or a work set during a rest (views/Workout.jsx phaseActiveSet, or the live
// widget's toggle): the rest's booked alert was worded once, when it was booked, so it has to be
// booked again for the set that is next now, with the same end. The native side is mocked.
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'

vi.mock('../lib/mobile.js', async importOriginal => ({ ...(await importOriginal()), MOBILE: true }))
vi.mock('../lib/rest-alert.js', () => ({
  armRestAlert: vi.fn(() => Promise.resolve(true)),
  holdRestAlert: vi.fn(),
  disarmRestAlert: vi.fn(),
  bindNativeRest: vi.fn(),
  toneNative: vi.fn(() => Promise.resolve(true)),
}))
vi.mock('../lib/sound.js', () => ({ prepareAudio: vi.fn(), beep: vi.fn(), chime: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn() }))
vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({ ok: true })) }))

import { useUI } from './useUI.js'
import { useStore } from './useStore.js'
import { armRestAlert } from '../lib/rest-alert.js'
import { api } from '../lib/api.js'
import { makeWorkAt } from '../lib/history.ts'

const warm = (w, done = false) => ({ w, r: 5, done, phase: 'warmup', warmup: true })
const work = (w, done = false) => ({ w, r: 8, done })
// A superset of two members; A's second warm-up was ticked before its first.
const rowsA = [warm(20), warm(30, true), work(60)]
const withA = sets => ({ id: 'a', cur: 0, entries: [{ id: 'bench', sg: 1, sets }, { id: 'squat', sg: 1, sets: [work(140)] }] })

let original
beforeEach(() => {
  vi.useFakeTimers()
  original = useStore.getState().S
  useStore.setState({ S: { ...original, unit: 'kg', active: withA(rowsA) }, user: null })
  useUI.setState({ timer: null })
  armRestAlert.mockClear()
  armRestAlert.mockImplementation(() => Promise.resolve(true))
})
afterEach(() => {
  useUI.getState().stopRest()
  useStore.setState({ S: original, user: null })
  vi.useRealTimers()
})

const turnRow1IntoWork = () => {
  useStore.setState({ S: { ...useStore.getState().S, active: withA(makeWorkAt(rowsA, 1)) } })
  useUI.getState().followPhaseMove(0, rowsA, 1)
}

describe('followPhaseMove', () => {
  it('books the running rest again, same end, naming the set that is next now', () => {
    useUI.getState().startRest(90, 0, { forSet: 1 })
    const [endsAt, first] = armRestAlert.mock.calls.at(-1)
    expect(first.title).toContain('20')
    vi.advanceTimersByTime(10_000)
    turnRow1IntoWork()
    const [again, second] = armRestAlert.mock.calls.at(-1)
    expect(again).toBe(endsAt)
    expect(second.title).toContain('140')
    expect(useUI.getState().timer.forSet).toBe(1)
  })

  it('moves the rest with its row and books nothing while the rest is paused', () => {
    useUI.getState().startRest(90, 0, { forSet: 0 })
    useUI.getState().pauseRest()
    expect(useUI.getState().timer.paused).toBeTruthy()
    armRestAlert.mockClear()
    useStore.setState({ S: { ...useStore.getState().S, active: withA(makeWorkAt(rowsA, 0)) } })
    useUI.getState().followPhaseMove(0, rowsA, 0)
    expect(useUI.getState().timer.forSet).toBe(1)
    expect(armRestAlert).not.toHaveBeenCalled()
  })
  it('lets a booking superseded by the move push no stale fallback', async () => {
    useStore.setState({ user: { id: 1 } })
    const pending = []
    armRestAlert.mockImplementation(() => new Promise(res => pending.push(res)))
    useUI.getState().startRest(90, 0, { forSet: 1 })
    turnRow1IntoWork()
    api.mockClear()
    // The first booking was replaced by the move's (rest-alert returns false for it); the second one took.
    pending[0](false)
    pending[1](true)
    await vi.advanceTimersByTimeAsync(0)
    expect(api.mock.calls.filter(([url]) => url === '/api/push/rest-timer')).toEqual([])
  })
})
