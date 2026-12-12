// @vitest-environment happy-dom
// What the phone books for the count-in of a hold started by hand (store/useUI.js bookAutoChain):
// "go" alone where nothing follows by itself, the whole chain where it does, and nothing left
// behind after Go now or Cancel.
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
import { armRestAlert, disarmRestAlert } from '../lib/rest-alert.js'

const owner = { idx: 0, i: 0, id: 'plank', plan: 30, label: 'Plank' }
const booked = () => armRestAlert.mock.calls.at(-1)[1]
let original
const start = autoHolds => {
  useStore.setState({ S: { ...original, autoHolds, countInSec: 5, active: { id: 'w', cur: 0, entries: [{ id: 'plank', target: { mode: 'time' }, sets: [{ sec: 30, done: false }] }] } } })
  useUI.getState().startCountIn(owner, { manual: true })
}
beforeEach(() => {
  vi.useFakeTimers()
  original = useStore.getState().S
  useUI.setState({ timer: null, work: null, countIn: null, sheets: [] })
  armRestAlert.mockClear(); disarmRestAlert.mockClear()
})
afterEach(() => {
  useUI.getState().stopCountIn()
  useStore.setState({ S: original })
  vi.useRealTimers()
})

describe('the alerts of a hand-started count-in', () => {
  it('are "go" alone when holds do not start by themselves', () => {
    start(false)
    expect(booked().cues).toEqual([])
  })
  it('carry on to the hold’s end when they do, through a pause too', () => {
    start(true)
    expect(booked().cues.map(c => c.dt)).toEqual([30_000])
    useUI.getState().pauseAuto()
    useUI.getState().resumeAuto()
    expect(booked().cues.map(c => c.dt)).toEqual([30_000])
  })
  it('go with Go now and with Cancel', () => {
    start(false)
    useUI.getState().goNow()
    expect(disarmRestAlert).toHaveBeenCalled()
    disarmRestAlert.mockClear()
    start(false)
    useUI.getState().stopAuto()
    expect(disarmRestAlert).toHaveBeenCalled()
  })
})
