// @vitest-environment happy-dom
// The Android rest notification (#296) and the bar in the app are one rest. The locked-phone bug
// it fixes: the WebView countdown never reaches zero, so the only alert that can fire is the one
// armed when the rest starts — the end must not cancel it, Skip and Dismiss must. And whatever
// moves the rest on one side (a pause, a resume, ±15 s) must leave the other in the same place.
// The native side is mocked at lib/rest-alert.js; MOBILE is on, so useUI takes the app's path.
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'

const h = vi.hoisted(() => ({ native: null }))
vi.mock('../lib/mobile.js', async importOriginal => ({ ...(await importOriginal()), MOBILE: true }))
vi.mock('../lib/rest-alert.js', () => ({
  armRestAlert: vi.fn(() => Promise.resolve(true)),
  holdRestAlert: vi.fn(),
  disarmRestAlert: vi.fn(),
  bindNativeRest: vi.fn(cb => { h.native = cb }),
  toneNative: vi.fn(() => Promise.resolve(true)),
}))
vi.mock('../lib/sound.js', () => ({ prepareAudio: vi.fn(), beep: vi.fn(), chime: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn() }))
vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({ ok: true })) }))

import { useUI, restoreWork, WORK_KEY } from './useUI.js'
import { useStore } from './useStore.js'
import { api } from '../lib/api.js'
import { armRestAlert, disarmRestAlert, holdRestAlert } from '../lib/rest-alert.js'
import { beep, chime } from '../lib/sound.js'
import { toneNative } from '../lib/rest-alert.js'

const hide = hidden => {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => hidden ? 'hidden' : 'visible' })
  document.dispatchEvent(new Event('visibilitychange'))
}
const pushes = () => api.mock.calls.filter(([p]) => p === '/api/push/rest-timer').map(([, o]) => JSON.parse(o.body).seconds)
// What the notification's buttons send (RestTimerService.emit).
const fromNotification = (type, leftSec, totalSec, paused = false) =>
  h.native({ type, leftMs: leftSec * 1000, totalMs: totalSec * 1000, endsAt: paused ? 0 : Date.now() + leftSec * 1000, paused })

let originalSettings
beforeEach(() => {
  vi.useFakeTimers()
  originalSettings = useStore.getState().S
  useStore.setState({ S: { ...originalSettings, sound: true, timerFlash: false }, user: null })
  useUI.setState({ timer: null, timerFlashId: 0 })
  for (const f of [armRestAlert, holdRestAlert, disarmRestAlert, beep, chime, api, toneNative]) f.mockClear()
  hide(false)
})
afterEach(() => {
  useUI.getState().stopRest()
  useStore.setState({ S: originalSettings, user: null })
  hide(false)
  vi.useRealTimers()
})

describe('the rest the app starts, pauses and ends', () => {
  it('arms when the rest starts and rearms when time is added, with the whole rest', () => {
    useUI.getState().startRest(90)
    const first = armRestAlert.mock.calls.at(-1)[0]
    useUI.getState().addRest(15)
    const second = armRestAlert.mock.calls.at(-1)[0]
    expect(second - first).toBe(15_000)
    expect(armRestAlert).toHaveBeenLastCalledWith(second, expect.objectContaining({ totalSec: 105, sound: true }))
  })

  it('holds the notification when paused in the app and books the new end on resume', () => {
    useUI.getState().startRest(90)
    vi.advanceTimersByTime(30_000)
    const disarms = disarmRestAlert.mock.calls.length
    useUI.getState().pauseRest()
    expect(holdRestAlert).toHaveBeenLastCalledWith(60, 90)
    expect(disarmRestAlert.mock.calls.length).toBe(disarms)   // the notification stays, paused

    useUI.getState().addRest(15)   // time added while paused: held again at the new figure
    expect(holdRestAlert).toHaveBeenLastCalledWith(75, 90)

    vi.advanceTimersByTime(5 * 60_000)
    const arms = armRestAlert.mock.calls.length
    useUI.getState().resumeRest()
    expect(armRestAlert.mock.calls.length).toBe(arms + 1)
    expect(armRestAlert).toHaveBeenLastCalledWith(Date.now() + 75_000, expect.objectContaining({ totalSec: 90 }))
  })

  it('keeps the alarm when the countdown ends, including while the app is hidden', () => {
    useUI.getState().startRest(90)
    const armed = disarmRestAlert.mock.calls.length
    hide(true)
    vi.setSystemTime(Date.now() + 91_000)
    hide(false)   // reopening catches up; the alarm armed at the start must still be pending
    expect(disarmRestAlert.mock.calls.length).toBe(armed)
    expect(useUI.getState().timer).toMatchObject({ left: 0, ready: true })
    expect(chime).not.toHaveBeenCalled()
    expect(toneNative).not.toHaveBeenCalled()
  })

  // On screen the native side plays the end tone (it ducks music, the page cannot).
  it('still sounds in the app when the rest finishes on screen, and keeps the alarm', () => {
    useStore.setState({ S: { ...useStore.getState().S, timerFlash: true } })
    useUI.getState().startRest(1)
    const armed = disarmRestAlert.mock.calls.length
    const endsAt = useUI.getState().timer.endsAt
    vi.advanceTimersByTime(1000)
    expect(toneNative).toHaveBeenCalledTimes(1)
    // The end goes with the tone, so the phone rings it once with the alarm (#1007).
    expect(toneNative.mock.calls[0][1]).toMatchObject({ at: endsAt })
    expect(chime).not.toHaveBeenCalled()
    expect(useUI.getState().timerFlashId).toBe(1)
    expect(disarmRestAlert.mock.calls.length).toBe(armed)
  })

  it('falls back to the page\'s chime when the native tone cannot play', async () => {
    toneNative.mockResolvedValueOnce(false)
    useUI.getState().startRest(1)
    await vi.advanceTimersByTimeAsync(1000)
    expect(chime).toHaveBeenCalledTimes(1)
  })

  it('takes the notification down on Skip, and on Dismiss once it is Ready', () => {
    useUI.getState().startRest(90)
    const armed = disarmRestAlert.mock.calls.length
    useUI.getState().stopRest()
    expect(disarmRestAlert.mock.calls.length).toBe(armed + 1)

    useUI.getState().startRest(1)
    vi.advanceTimersByTime(1000)
    expect(useUI.getState().timer.ready).toBe(true)
    const ready = disarmRestAlert.mock.calls.length
    useUI.getState().stopRest()
    expect(disarmRestAlert.mock.calls.length).toBe(ready + 1)
  })

  it('plays the last-seconds ticks', () => {
    useUI.getState().startRest(5)
    vi.advanceTimersByTime(3000)
    expect(beep).toHaveBeenCalled()
  })

  it('still schedules an alert when sound is off', () => {
    useStore.setState({ S: { ...useStore.getState().S, sound: false } })
    useUI.getState().startRest(90)
    expect(armRestAlert).toHaveBeenCalledWith(expect.any(Number), expect.objectContaining({ sound: false }))
  })

  // Settings → Vibrate off buzzed at the end of every rest the phone was locked for: the page's own
  // buzz was off, but the alarm it armed was never told (Android QA, v1.3.9).
  it('tells the alarm whether the end may buzz', () => {
    useUI.getState().startRest(90)
    expect(armRestAlert).toHaveBeenLastCalledWith(expect.any(Number), expect.objectContaining({ vibrate: true }))
    useUI.getState().stopRest()
    useStore.setState({ S: { ...useStore.getState().S, vibrate: false } })
    useUI.getState().startRest(90)
    expect(armRestAlert).toHaveBeenLastCalledWith(expect.any(Number), expect.objectContaining({ vibrate: false }))
  })
})

describe('the server push in the Android app', () => {
  it('is not booked while the alarm is', async () => {
    useStore.setState({ user: { id: 'u1' } })
    useUI.getState().startRest(90)
    await vi.advanceTimersByTimeAsync(0)
    expect(pushes()).toEqual([])
  })

  it('stands in when the alarm could not be scheduled, for that rest only', async () => {
    useStore.setState({ user: { id: 'u1' } })
    armRestAlert.mockResolvedValueOnce(false)
    useUI.getState().startRest(90)
    await vi.advanceTimersByTimeAsync(0)
    expect(pushes()).toEqual([90])

    api.mockClear()
    armRestAlert.mockResolvedValueOnce(false)
    useUI.getState().startRest(60)
    useUI.getState().stopRest()   // skipped before the schedule came back
    await vi.advanceTimersByTimeAsync(0)
    expect(pushes()).toEqual([])
  })
})

describe('the notification’s own buttons', () => {
  it('Pause holds the bar in the app, and Resume runs it out from the notification’s end', () => {
    useUI.getState().startRest(90, 2)
    vi.advanceTimersByTime(10_000)
    fromNotification('pause', 80, 90, true)
    expect(useUI.getState().timer).toMatchObject({ left: 80, total: 90, paused: true, forIdx: 2 })

    vi.advanceTimersByTime(5 * 60_000)   // held: nothing counts, nothing ends
    expect(useUI.getState().timer).toMatchObject({ left: 80, paused: true })
    expect(chime).not.toHaveBeenCalled()

    fromNotification('pause', 80, 90)
    expect(useUI.getState().timer.paused).toBeUndefined()
    vi.advanceTimersByTime(79_000)
    expect(useUI.getState().timer).toMatchObject({ left: 1 })
    vi.advanceTimersByTime(1000)
    expect(useUI.getState().timer).toMatchObject({ left: 0, ready: true, forIdx: 2 })
    // The app made none of these changes, so it sends none of them back.
    expect(holdRestAlert).not.toHaveBeenCalled()
    expect(armRestAlert).toHaveBeenCalledTimes(1)
  })

  it('±15 s moves the end the app counts to', () => {
    useUI.getState().startRest(60)
    vi.advanceTimersByTime(20_000)
    fromNotification('adjust', 55, 75)
    expect(useUI.getState().timer).toMatchObject({ left: 55, total: 75 })
    vi.advanceTimersByTime(54_000)
    expect(useUI.getState().timer).toMatchObject({ left: 1 })
    vi.advanceTimersByTime(1000)
    expect(useUI.getState().timer.ready).toBe(true)
  })

  it('+15 s on a rest the app already called Ready opens it again', () => {
    useUI.getState().startRest(1)
    vi.advanceTimersByTime(1500)
    expect(useUI.getState().timer.ready).toBe(true)
    fromNotification('adjust', 15, 16)
    expect(useUI.getState().timer).toMatchObject({ left: 15, total: 16 })
    expect(useUI.getState().timer.ready).toBeUndefined()
    vi.advanceTimersByTime(2000)
    expect(useUI.getState().timer.left).toBe(13)
  })

  it('a pause in the last half second still holds a second, so the bar does not end under it', () => {
    useUI.getState().startRest(10)
    vi.advanceTimersByTime(9_600)
    h.native({ type: 'pause', leftMs: 400, totalMs: 10_000, endsAt: 0, paused: true })
    vi.advanceTimersByTime(5_000)
    expect(useUI.getState().timer).toMatchObject({ left: 1, paused: true })
  })

  it('Skip ends the rest in the app', () => {
    useUI.getState().startRest(90)
    h.native({ type: 'skip' })
    expect(useUI.getState().timer).toBe(null)
  })
})

// A hold started by hand (the play button on a timed set) booked nothing with the phone, so a
// phone locked mid-plank stayed silent at its end (#1824). It books its end like a rest's.
describe('a hold started by hand on a locked phone', () => {
  afterEach(() => { useUI.getState().stopWork() })
  it('books its end with the phone and takes it back when stopped', () => {
    armRestAlert.mockClear(); disarmRestAlert.mockClear()
    const before = Date.now()
    useUI.getState().startWork(45, 'Plank', () => {})
    expect(armRestAlert).toHaveBeenCalledTimes(1)
    const [at, opts] = armRestAlert.mock.calls[0]
    expect(at).toBeGreaterThanOrEqual(before + 45_000)
    expect(opts.title).toContain('Plank')
    expect(opts.countdown).toBe(false)
    useUI.getState().stopWork()
    expect(disarmRestAlert).toHaveBeenCalled()
  })
  it('books it again from where it was after a pause', () => {
    useUI.getState().startWork(45, 'Plank', () => {})
    useUI.getState().pauseWork()
    armRestAlert.mockClear()
    useUI.getState().resumeWork()
    expect(armRestAlert).toHaveBeenCalledTimes(1)
  })
})

// Stop auto turns a hold that runs itself into one like those above: the chain's alerts go, and
// its own end is booked in their place.
describe('Stop auto on a hold, on a locked phone', () => {
  const owner = { idx: 0, i: 0, id: 'plank' }
  const startAuto = () => {
    useUI.getState().startWork(45, 'Plank', () => {}, owner, { auto: true })
    vi.advanceTimersByTime(5000)
  }
  afterEach(() => { useUI.getState().stopWork() })
  it('books the end again when a paused one is resumed, and takes it back when cancelled', () => {
    startAuto()
    useUI.getState().pauseWork()
    armRestAlert.mockClear()
    useUI.getState().stopAuto()
    expect(armRestAlert).not.toHaveBeenCalled()
    vi.advanceTimersByTime(60_000)
    useUI.getState().resumeWork()
    expect(armRestAlert).toHaveBeenCalledTimes(1)
    const [at, opts] = armRestAlert.mock.calls[0]
    expect(at).toBe(Date.now() + 40_000)
    expect(opts.title).toContain('Plank')
    expect(opts.cues).toBeUndefined()   // no chain after it
    disarmRestAlert.mockClear()
    useUI.getState().stopWork()
    expect(disarmRestAlert).toHaveBeenCalled()
  })
  it('books the end of one that is running in place of the chain', () => {
    startAuto()
    armRestAlert.mockClear(); disarmRestAlert.mockClear()
    useUI.getState().stopAuto()
    expect(armRestAlert).toHaveBeenCalledTimes(1)
    expect(armRestAlert.mock.calls[0][0]).toBe(Date.now() + 40_000)
    expect(armRestAlert.mock.calls[0][1].cues).toBeUndefined()
    expect(disarmRestAlert.mock.invocationCallOrder[0]).toBeLessThan(armRestAlert.mock.invocationCallOrder[0])
  })
  // A reload: the page's state is gone, what was saved and the phone's alert are not.
  const reload = () => {
    const kept = localStorage.getItem(WORK_KEY)
    useUI.getState().stopWork()
    localStorage.setItem(WORK_KEY, kept)
    armRestAlert.mockClear(); disarmRestAlert.mockClear()
    expect(restoreWork()).toBe(true)
  }
  const withPlank = () => useStore.setState({ S: { ...useStore.getState().S, active: { id: 'a', entries: [{ id: 'plank', sets: [{ sec: 45 }] }] } } })
  it('takes the end back when a running one is cancelled after a reload', () => {
    withPlank()
    startAuto()
    useUI.getState().stopAuto()
    reload()
    expect(useUI.getState().work).toMatchObject({ left: 40, booked: true })
    expect(disarmRestAlert).not.toHaveBeenCalled()
    useUI.getState().stopWork()
    expect(disarmRestAlert).toHaveBeenCalled()
  })
  it('books the end when a paused one is resumed after a reload', () => {
    withPlank()
    startAuto()
    useUI.getState().pauseWork()
    useUI.getState().stopAuto()
    reload()
    useUI.getState().resumeWork()
    expect(armRestAlert).toHaveBeenCalledTimes(1)
    expect(armRestAlert.mock.calls[0][0]).toBe(Date.now() + 40_000)
  })
})
