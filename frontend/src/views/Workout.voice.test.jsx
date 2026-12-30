// @vitest-environment happy-dom
// Workout screen voice commands: real store/useUI, mocked lib/voice-control.js bridge and lib/sound.js.
// Covers transcript dispatch into the existing workout handlers, the mic button/listening
// indicator, lifecycle stops, races and the localized failure/consent notices.
import React, { act } from 'react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Workout from './Workout.jsx'
import Modals from '../components/Modals.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { unlock } from '../lib/sound.js'
import { makeSideSet } from '../lib/workout-model.ts'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const h = vi.hoisted(() => ({
  mobile: true,
  android: true,
  voice: {
    enabled: true, onlineConsent: false, pending: false, sessionActive: false,
    listening: false, starting: false, restarting: false, mode: null, error: null, onlineAvailable: false,
  },
  subs: new Set(),
  enabledSubs: new Set(),
  resultCb: null,
  appCbs: [],
  toggle: null,
  start: null,
  stop: null,
}))

vi.mock('../lib/voice-control.js', () => ({
  getVoiceState: () => ({ ...h.voice }),
  subscribeVoice: fn => { h.subs.add(fn); return () => h.subs.delete(fn) },
  subscribeVoiceEnabled: fn => { h.enabledSubs.add(fn); return () => h.enabledSubs.delete(fn) },
  onVoiceResult: fn => { h.resultCb = fn; return () => { if (h.resultCb === fn) h.resultCb = null } },
  loadVoicePrefs: vi.fn(async () => ({ enabled: h.voice.enabled, onlineConsent: h.voice.onlineConsent })),
  setVoiceEnabled: vi.fn(),
  toggleVoice: (...a) => h.toggle(...a),
  startListening: (...a) => h.start(...a),
  stopListening: (...a) => h.stop(...a),
  stopVoice: (...a) => h.stop(...a),
  stop: (...a) => h.stop(...a),
  VOICE_ERROR_KEYS: {},
  voiceErrorKey: () => null,
}))
vi.mock('../lib/mobile.js', async importOriginal => {
  const actual = await importOriginal()
  return {
    ...actual,
    get MOBILE() { return h.mobile },
    isAndroid: () => Promise.resolve(h.android),
    nativePlatform: async () => null,
    nativeLoad: async () => null,
    nativeSave: async () => {},
    syncReminder: async () => true,
    writeAutoBackup: async () => {},
    initReminderSync: () => {},
    onAppActive: () => {},
    readJsonFile: async () => null,
    writeJsonFile: async () => {},
  }
})
vi.mock('../lib/sound.js', async importOriginal => ({ ...(await importOriginal()), prepareAudio: vi.fn(), beep: vi.fn(), chime: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn() }))
vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})), beacon: vi.fn(), appBase: () => '/' }))
vi.mock('@capacitor/app', () => ({
  App: {
    addListener: (event, cb) => {
      h.appCbs.push({ event, cb })
      return { remove: () => {} }
    },
  },
}))

const clone = value => JSON.parse(JSON.stringify(value))
const plank = (sec = 10) => ({ id: '1001', target: { mode: 'time', sets: 2, sec }, sets: [{ sec, w: 0, done: false }, { sec, w: 0, done: false }] })
const reps = () => ({ id: '1001', target: { mode: 'reps', sets: 2, r: 8 }, sets: [{ w: 40, r: 8, done: false }, { w: 40, r: 8, done: false }] })
const sideReps = () => ({ id: '1001', target: { mode: 'reps', sets: 1, r: 10, side: true }, sets: [makeSideSet({ w: 20, r: 10 })] })
const cardio = () => ({ id: '1001', target: { mode: 'cardio', sets: 1, sec: 600 }, sets: [{ sec: 600, speed: 8, done: false }] })
const sidePlank = () => ({
  id: '1001', target: { mode: 'time', sets: 2, sec: 10, side: true },
  sets: [
    { sec: 10, w: 0, done: false, side: 'L' }, { sec: 10, w: 0, done: false, side: 'R' },
    { sec: 10, w: 0, done: false, side: 'L' }, { sec: 10, w: 0, done: false, side: 'R' },
  ],
})

let root = null
let container = null

const pushVoice = async patch => {
  await act(async () => {
    h.voice = { ...h.voice, ...patch }
    for (const fn of [...h.subs]) fn({ ...h.voice })
    for (const fn of [...h.enabledSubs]) fn(h.voice.enabled)
    await Promise.resolve()
  })
}

const renderWorkout = async (entries, { active = {}, cur = 0 } = {}) => {
  const S = clone(DEF)
  S.sound = true
  S.restSec = 90
  S.active = { id: 'voice-test', d: '2026-09-23', start: Date.now(), routineId: null, name: 'Voice', bw: null, cur, entries, ...active }
  useStore.setState({ S, user: null, sync: null })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => {
    root.render(<MemoryRouter><Workout /><Modals /></MemoryRouter>)
  })
  await act(async () => { await Promise.resolve(); await Promise.resolve() })
}

const mic = () => container.querySelector('button.voice-mic')
const clickMic = async () => {
  expect(mic()).toBeTruthy()
  await act(async () => { mic().click(); await Promise.resolve(); await Promise.resolve() })
}
const listen = () => pushVoice({ listening: true, sessionActive: true, pending: false })
const emitResult = alternatives => act(async () => {
  h.resultCb?.({ alternatives })
  await Promise.resolve()
})
const sheetsText = () => [...document.querySelectorAll('.center, .sheet')].map(el => el.textContent).join('\n')
const clickButton = async text => {
  const btn = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === text)
  expect(btn, text).toBeTruthy()
  await act(async () => { btn.click(); await Promise.resolve(); await Promise.resolve() })
}
const closeSheets = async () => { await act(async () => { useUI.getState().closeAll?.(); await Promise.resolve() }) }
const doneOf = () => useStore.getState().S.active.entries[0].sets.map(s => s.done)
const work = () => useUI.getState().work
const timer = () => useUI.getState().timer

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-28T10:00:00Z'))
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404 })))
  localStorage.clear()
  h.mobile = true
  h.android = true
  h.voice = {
    enabled: true, onlineConsent: false, pending: false, sessionActive: false,
    listening: false, starting: false, restarting: false, mode: null, error: null, onlineAvailable: false,
  }
  h.subs = new Set()
  h.enabledSubs = new Set()
  h.resultCb = null
  h.appCbs = []
  h.toggle = vi.fn(async () => ({ ok: true, mode: 'on-device' }))
  h.start = vi.fn(async () => ({ ok: true, mode: 'online' }))
  h.stop = vi.fn(async () => {
    h.voice = { ...h.voice, listening: false, pending: false, sessionActive: false, starting: false, restarting: false }
    for (const fn of [...h.subs]) fn({ ...h.voice })
    return { ok: true }
  })
  unlock.mockClear()
  useUI.setState({ sheets: [], toastMsg: '', timer: null, work: null })
  root = null
  container = null
})

afterEach(() => {
  if (root) act(() => root.unmount())
  if (container) container.remove()
  if (typeof useUI.getState().stopRest === 'function') {
    act(() => { useUI.getState().stopRest(); useUI.getState().stopWork(); useUI.getState().closeAll?.() })
  }
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
  Object.defineProperty(document, 'hidden', { value: false, configurable: true })
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

describe('mic button and start by voice', () => {
  it('shows the mic only when Android app, voice on and not editing', async () => {
    await renderWorkout([plank()])
    expect(mic()).toBeTruthy()
    expect(mic().getAttribute('aria-label')).toBe('Start voice commands')

    await pushVoice({ enabled: false })
    expect(mic()).toBeNull()
    await pushVoice({ enabled: true })
    expect(mic()).toBeTruthy()

    act(() => root.unmount())
    container.remove()
    h.android = false
    await renderWorkout([plank()])
    expect(mic()).toBeNull()

    act(() => root.unmount())
    container.remove()
    h.android = true
    await renderWorkout([plank()], { active: { editingWorkoutId: 'w1' } })
    expect(mic()).toBeNull()
  })

  it('mic tap runs the voice flow and unlocks audio, but shows listening only after plugin state', async () => {
    await renderWorkout([plank()])
    expect(mic().getAttribute('aria-pressed')).toBe('false')
    await clickMic()
    expect(unlock).toHaveBeenCalledWith(true)
    expect(h.toggle).toHaveBeenCalledTimes(1)
    const opts = h.toggle.mock.calls[0][0]
    expect(typeof opts.askOnlineConsent).toBe('function')
    expect(typeof opts.isMounted).toBe('function')
    expect(h.voice.listening).toBe(false)
    expect(mic().getAttribute('aria-pressed')).toBe('false')
    expect(container.textContent).not.toContain('Listening')

    await pushVoice({ listening: true })
    expect(mic().getAttribute('aria-pressed')).toBe('true')
    expect(container.textContent).toContain('Listening')
  })

  it('final result with any single matching alternative starts the next timed hold, even when top-1 is not a command', async () => {
    await renderWorkout([plank(45)])
    await listen()
    await emitResult(['not a command', 'START!', 'other'])
    expect(work()).toBeTruthy()
    expect(work().total).toBe(45)
    expect(work().owner).toMatchObject({ idx: 0, i: 0 })
  })

  it('does nothing for conflicting command alternatives or partial-like text', async () => {
    await renderWorkout([plank()])
    await listen()
    await emitResult(['start', 'done'])
    expect(work()).toBeNull()
    await emitResult(['start now'])
    await emitResult(['star'])
    expect(work()).toBeNull()
    expect(doneOf()).toEqual([false, false])
  })

  it('a stale render/live editing or gone workout never starts a hold', async () => {
    await renderWorkout([plank()])
    await listen()
    act(() => { useStore.setState({ S: { ...useStore.getState().S, active: { ...useStore.getState().S.active, editingWorkoutId: 'w1' } } }) })
    await emitResult(['start'])
    expect(work()).toBeNull()
    act(() => { useStore.setState({ S: { ...useStore.getState().S, active: null } }) })
    await emitResult(['start'])
    expect(work()).toBeNull()
  })

  it('starts a hold like the play button, stops an active rest, and per-side timed starts Left then Right', async () => {
    await renderWorkout([plank()])
    useUI.setState({ timer: { left: 30, total: 30, endsAt: Date.now() + 30000, forIdx: 0 } })
    await listen()
    await emitResult(['start'])
    expect(work()).toBeTruthy()
    expect(timer()).toBeNull()

    act(() => root.unmount())
    container.remove()
    useUI.setState({ work: null, timer: null })
    await renderWorkout([sidePlank()])
    await listen()
    await emitResult(['start'])
    expect(work().owner).toMatchObject({ idx: 0, i: 0 })
    expect(doneOf()).toEqual([false, false, false, false])
    act(() => { vi.advanceTimersByTime(11_000) })
    expect(doneOf()).toEqual([true, false, false, false])
    expect(timer()).toMatchObject({ kind: 'switch', total: 10 })
    await emitResult(['start'])
    expect(work().owner).toMatchObject({ idx: 0, i: 1 })
    expect(doneOf()).toEqual([true, false, false, false])
  })

  it('never ticks reps, per-side reps or cardio sets', async () => {
    for (const [name, entry] of [['reps', reps()], ['side reps', sideReps()], ['cardio', cardio()]]) {
      if (root) { act(() => root.unmount()); container.remove() }
      useUI.setState({ work: null, timer: null })
      await renderWorkout([entry])
      await listen()
      await emitResult(['start'])
      expect(work(), name).toBeNull()
      expect(useStore.getState().S.active.entries[0].sets.every(s => !s.done), name).toBe(true)
    }
  })

  it('no timer when listening is inactive or a hold is already running', async () => {
    await renderWorkout([plank()])
    await emitResult(['start'])
    expect(work()).toBeNull()
    await listen()
    await emitResult(['start'])
    const first = work()
    expect(first).toBeTruthy()
    await emitResult(['start'])
    expect(work()).toBe(first)
  })
})

describe('done, cancel, skip by voice', () => {
  it('done logs actual elapsed seconds, marks only the held row done and starts the normal rest', async () => {
    await renderWorkout([plank(45)])
    await listen()
    await emitResult(['start'])
    act(() => { vi.advanceTimersByTime(10_000) })
    await emitResult(['ignored', 'Done.'])
    expect(work()).toBeNull()
    expect(doneOf()).toEqual([true, false])
    expect(useStore.getState().S.active.entries[0].sets[0].sec).toBe(10)
    expect(timer()).toMatchObject({ total: 90 })
  })

  it('per-side timed done logs only the held side and starts the switch pause; cancel only affects the held side', async () => {
    await renderWorkout([sidePlank()])
    await listen()
    await emitResult(['start'])
    act(() => { vi.advanceTimersByTime(4_000) })
    await emitResult(['done'])
    expect(doneOf()).toEqual([true, false, false, false])
    expect(useStore.getState().S.active.entries[0].sets[0].sec).toBe(4)
    expect(timer()).toMatchObject({ kind: 'switch', total: 10 })
    useUI.getState().stopRest()
    await emitResult(['start'])
    act(() => { vi.advanceTimersByTime(2_000) })
    await emitResult(['cancel'])
    expect(work()).toBeNull()
    expect(doneOf()).toEqual([true, false, false, false])
    expect(useStore.getState().S.active.entries[0].sets[1].sec).toBe(10)
  })

  it('cancel stops without logging or starting a rest and preserves the planned duration', async () => {
    await renderWorkout([plank(45)])
    await listen()
    await emitResult(['start'])
    act(() => { vi.advanceTimersByTime(5_000) })
    await emitResult(['cancel'])
    expect(work()).toBeNull()
    expect(doneOf()).toEqual([false, false])
    expect(useStore.getState().S.active.entries[0].sets[0].sec).toBe(45)
    expect(timer()).toBeNull()
    expect(useUI.getState().sheets).toHaveLength(0)
  })

  it('skip ends running, paused and switch rest, and conflicts do nothing', async () => {
    await renderWorkout([plank()])
    await listen()
    useUI.setState({ timer: { left: 30, total: 60, endsAt: Date.now() + 30000, forIdx: 0 } })
    await emitResult(['skip', 'cancel'])
    expect(timer()).not.toBeNull()
    await emitResult(['skip'])
    expect(timer()).toBeNull()
    act(() => { vi.advanceTimersByTime(2500) })
    useUI.setState({ timer: { left: 30, total: 60, endsAt: Date.now() + 30000, paused: true } })
    await emitResult(['SKIP!'])
    expect(timer()).toBeNull()
    act(() => { vi.advanceTimersByTime(2500) })
    useUI.setState({ timer: { left: 8, total: 10, endsAt: Date.now() + 8000, kind: 'switch' } })
    await emitResult(['skip'])
    expect(timer()).toBeNull()
  })

  it('"start" in the count-in of a hold that starts by itself goes now, once, and a paused workout stays put', async () => {
    await renderWorkout([plank(10)])
    await clickMic()
    await listen()
    await act(async () => { useUI.getState().startCountIn({ idx: 0, i: 0, id: '1001', current: true, label: 'Plank' }) })
    expect(useUI.getState().countIn).toBeTruthy()
    await act(async () => { useStore.getState().update(s => { s.active.pausedAt = Date.now() }) })
    await emitResult(['start'])
    expect(useUI.getState().work).toBe(null)
    expect(useUI.getState().countIn).toBeTruthy()
    await act(async () => { useStore.getState().update(s => { delete s.active.pausedAt }) })
    await emitResult(['start'])
    expect(useUI.getState().countIn).toBe(null)
    expect(useUI.getState().work).toMatchObject({ total: 10, owner: { idx: 0, i: 0 } })
  })

  it('"skip" on the switch pause starts the other side, as the Skip button does', async () => {
    await renderWorkout([sidePlank()])
    await clickMic()
    await listen()
    await emitResult(['start'])
    await act(async () => { vi.advanceTimersByTime?.(0); useUI.getState().finishWorkEarly() })
    expect(useUI.getState().timer?.kind).toBe('switch')
    await emitResult(['skip'])
    expect(useUI.getState().timer).toBe(null)
    expect(useUI.getState().work?.owner).toMatchObject({ idx: 0, i: 1 })
  })

  it('done/cancel with no hold (or only a rest) and skip during a hold are no-ops', async () => {
    await renderWorkout([plank()])
    await listen()
    useUI.setState({ timer: { left: 30, total: 60, endsAt: Date.now() + 30000, forIdx: 0 } })
    await emitResult(['done'])
    await emitResult(['cancel'])
    expect(doneOf()).toEqual([false, false])
    expect(timer()).not.toBeNull()
    useUI.getState().stopRest()
    await emitResult(['skip'])
    expect(timer()).toBeNull()
    await emitResult(['start'])
    const running = work()
    await emitResult(['skip'])
    expect(work()).toBe(running)
  })

  it('editing or an open sheet blocks commands; repeated commands stay safe', async () => {
    await renderWorkout([plank()])
    await listen()
    await emitResult(['start'])
    act(() => useUI.getState().openSheet(close => <div><button onClick={close}>X</button></div>))
    act(() => { vi.advanceTimersByTime(5_000) })
    await emitResult(['done'])
    expect(work()).not.toBeNull()
    expect(doneOf()).toEqual([false, false])
    await closeSheets()
    await emitResult(['done'])
    expect(work()).toBeNull()
    expect(doneOf()).toEqual([true, false])
    await emitResult(['done'])
    expect(doneOf()).toEqual([true, false])
  })
})

describe('listening indicator, accessibility, lifecycle stops', () => {
  it('aria-pressed and label follow only plugin state.listening, and tapping again stops', async () => {
    await renderWorkout([plank()])
    await clickMic()
    expect(mic().getAttribute('aria-pressed')).toBe('false')
    await pushVoice({ listening: true, sessionActive: true })
    expect(mic().getAttribute('aria-pressed')).toBe('true')
    expect(mic().getAttribute('aria-label')).toBe('Stop voice commands')
    expect(mic().classList.contains('on')).toBe(true)
    h.stop.mockClear()
    await clickMic()
    expect(h.stop).toHaveBeenCalled()
    expect(mic().getAttribute('aria-pressed')).toBe('false')
    expect(mic().classList.contains('on')).toBe(false)
    expect(container.textContent).not.toContain('Listening')
  })

  it('keeps the mic button in place when the Listening label appears (status out of the flex flow)', async () => {
    const css = readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf8')
    expect(css).toMatch(/\.hdr\.whdr-bar\{[^}]*position:relative/)
    expect(css).toMatch(/\.voice-status\{[^}]*position:absolute/)
    expect(css).toMatch(/\.voice-status\{[^}]*pointer-events:none/)
    await renderWorkout([plank()])
    const before = mic()
    expect(before).toBeTruthy()
    expect(container.querySelector('.voice-status')).toBeNull()
    await pushVoice({ listening: true })
    expect(mic()).toBe(before)
    expect(mic().getAttribute('aria-pressed')).toBe('true')
    expect(mic().getAttribute('aria-label')).toBe('Stop voice commands')
    const status = container.querySelector('.voice-status')
    expect(status).toBeTruthy()
    expect(status.textContent).toBe('Listening')
    expect(status.parentElement).not.toBe(mic())
    expect(mic().contains(status)).toBe(false)
  })

  it('one tap keeps listening across several commands without another tap', async () => {
    await renderWorkout([plank(45)])
    await clickMic()
    await pushVoice({ listening: true, sessionActive: true })
    await emitResult(['start'])
    expect(work()).toBeTruthy()
    act(() => { vi.advanceTimersByTime(6_000) })
    await emitResult(['done'])
    expect(doneOf()).toEqual([true, false])
    expect(mic().getAttribute('aria-pressed')).toBe('true')
    expect(h.toggle).toHaveBeenCalledTimes(1)
  })

  it('double tap during a pending flow stops it; stale result events never act', async () => {
    let resolve
    h.toggle = vi.fn(() => new Promise(res => { resolve = res }))
    await renderWorkout([plank()])
    await act(async () => { mic().click(); await Promise.resolve() })
    await pushVoice({ pending: true })
    expect(mic().getAttribute('aria-pressed')).toBe('false')
    await clickMic()
    expect(h.stop).toHaveBeenCalled()
    await act(async () => { resolve({ ok: true, mode: 'on-device' }); await Promise.resolve() })
    await emitResult(['start'])
    expect(work()).toBeNull()
  })

  it('leaving/unmount, visibility hidden, App inactive and voice off stop listening without changing hold/rest/log data', async () => {
    const checkStopped = async (trigger) => {
      if (root) { act(() => root.unmount()); container.remove(); root = null; container = null }
      h.stop.mockClear()
      await renderWorkout([plank(45)])
      await listen()
      await emitResult(['start'])
      act(() => { vi.advanceTimersByTime(5_000) })
      const running = work()
      await trigger()
      expect(h.stop).toHaveBeenCalled()
      expect(work()).toBe(running)
      expect(doneOf()).toEqual([false, false])
      expect(useStore.getState().S.active.entries[0].sets[0].sec).toBe(45)
      // no auto-resume when foreground returns
      for (const { cb } of h.appCbs) cb({ isActive: true })
      await act(async () => {})
      expect(mic()?.getAttribute('aria-pressed') ?? 'false').toBe('false')
      expect(h.toggle).not.toHaveBeenCalled()
    }

    await checkStopped(async () => {
      await pushVoice({ listening: false })
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
      Object.defineProperty(document, 'hidden', { value: true, configurable: true })
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')); await Promise.resolve() })
    })

    await checkStopped(async () => {
      for (let i = 0; i < 10 && !h.appCbs.length; i++) await act(async () => { await Promise.resolve() })
      expect(h.appCbs.length).toBeGreaterThan(0)
      await act(async () => { h.appCbs.at(-1).cb({ isActive: false }); await Promise.resolve() })
    })

    await checkStopped(async () => {
      await pushVoice({ enabled: false, listening: false })
    })

    await checkStopped(async () => {
      act(() => root.unmount())
      container.remove()
      root = null
      await act(async () => { await Promise.resolve() })
    })
  })
})

describe('failures, consent and privacy UI', () => {
  it('permission denial, missing recognizer, busy, network, failure and timeout show clear messages with non-listening state and allow retry', async () => {
    const cases = [
      ['permission-denied', 'Voice commands need microphone access'],
      ['unavailable', 'Speech recognition is not available on this device.'],
      ['busy', 'Speech recognition is busy right now.'],
      ['network', 'Speech recognition needs a network connection right now.'],
      ['failed', 'Speech recognition failed. Try again.'],
      ['timeout', 'Speech recognition did not start in time. Try again.'],
    ]
    await renderWorkout([plank()])
    for (const [code, text] of cases) {
      h.toggle.mockClear()
      h.toggle = vi.fn(async () => ({ ok: false, code, onlineAvailable: false }))
      await clickMic()
      expect(sheetsText(), code).toContain('Voice commands')
      expect(sheetsText(), code).toContain(text)
      expect(mic().getAttribute('aria-pressed')).toBe('false')
      expect(work()).toBeNull()
      await closeSheets()
      // retry allowed
      await clickMic()
      expect(h.toggle).toHaveBeenCalledTimes(2)
      await closeSheets()
    }
  })

  it('a revoked permission while listening shows the message and clears the indicator', async () => {
    await renderWorkout([plank()])
    await listen()
    await pushVoice({ listening: false, sessionActive: false, error: { code: 'permission-denied', key: 'voice.error.permissionDenied', onlineAvailable: false } })
    expect(sheetsText()).toContain('Voice commands need microphone access')
    expect(mic().getAttribute('aria-pressed')).toBe('false')
  })

  it('on-device path skips the online notice; listening is never shown from pending/consent', async () => {
    h.toggle = vi.fn(async opts => {
      await pushVoice({ pending: true })
      return { ok: true, mode: 'on-device' }
    })
    await renderWorkout([plank()])
    await clickMic()
    expect(useUI.getState().sheets).toHaveLength(0)
    expect(mic().getAttribute('aria-pressed')).toBe('false')
    expect(container.textContent).not.toContain('Listening')
  })

  it('on-device-unavailable names the English offline model fix and offers online only through the notice/consent flow', async () => {
    await renderWorkout([plank()])
    h.toggle = vi.fn(async () => ({ ok: false, code: 'on-device-unavailable', onlineAvailable: true }))
    await clickMic()
    expect(sheetsText()).toContain('English offline speech recognition')
    expect(sheetsText()).toContain('phone’s speech settings')
    expect(sheetsText()).toContain('Use online recognition')
    // never silently switched online
    expect(h.start).not.toHaveBeenCalled()

    let consentAnswer = null
    let onlineOpts = null
    h.start = vi.fn(async opts => {
      onlineOpts = opts
      consentAnswer = await opts.askOnlineConsent()
      if (!consentAnswer) return { ok: false, code: 'consent-declined' }
      return { ok: true, mode: 'online' }
    })
    await clickButton('Use online recognition')
    expect(onlineOpts).toMatchObject({ forceOnline: true })
    expect(sheetsText()).toContain('Use online speech recognition?')
    expect(consentAnswer).toBeNull()
    expect(mic().getAttribute('aria-pressed')).toBe('false')
    await clickButton('Not now')
    expect(consentAnswer).toBe(false)
    expect(mic().getAttribute('aria-pressed')).toBe('false')
    expect(work()).toBeNull()

    // Allow path through a fresh offer, then online recognition actually listens and runs a hold
    await closeSheets()
    await clickMic()
    expect(h.toggle).toHaveBeenCalled()
    await clickButton('Use online recognition')
    await clickButton('Allow')
    expect(consentAnswer).toBe(true)
    expect(onlineOpts).toMatchObject({ forceOnline: true })
    expect(h.toggle).not.toHaveBeenCalledWith(expect.objectContaining({ forceOnline: true }))
    await pushVoice({ listening: true, sessionActive: true, mode: 'online' })
    expect(mic().getAttribute('aria-pressed')).toBe('true')
    await emitResult(['start'])
    expect(work()).toBeTruthy()
  })

  it('recorded-consent auto online retry shows no sheet on success and one error sheet when online fails', async () => {
    await renderWorkout([plank()])
    h.voice.onlineConsent = true
    h.toggle = vi.fn(async () => ({ ok: true, mode: 'online' }))
    await clickMic()
    expect(useUI.getState().sheets).toHaveLength(0)
    expect(sheetsText()).not.toContain('English offline speech recognition')
    expect(sheetsText()).not.toContain('Use online speech recognition?')

    h.toggle = vi.fn(async () => {
      await pushVoice({ error: { code: 'network', key: 'voice.error.network', onlineAvailable: true } })
      // The online retry takes long enough that the old time-only dedupe window has passed.
      act(() => { vi.advanceTimersByTime(250) })
      return { ok: false, code: 'network', onlineAvailable: true }
    })
    await clickMic()
    const notices = [...document.querySelectorAll('.voice-notice')]
    expect(notices).toHaveLength(1)
    expect(notices[0].textContent).toContain('Speech recognition needs a network connection')
  })

  it('when no online recognizer exists the on-device message offers no online switch', async () => {
    await renderWorkout([plank()])
    h.toggle = vi.fn(async () => ({ ok: false, code: 'on-device-unavailable', onlineAvailable: false }))
    await clickMic()
    expect(sheetsText()).toContain('English offline speech recognition')
    expect(sheetsText()).not.toContain('Use online recognition')
  })

  it('online notice appears before audio; Not now, backdrop, Escape, back, close and unmount all decline and show it again next tap', async () => {
    const dismissals = ['not now', 'backdrop', 'escape', 'popstate', 'closeSheet']
    for (const how of dismissals) {
      if (root) { act(() => root.unmount()); container.remove(); root = null; container = null }
      useUI.getState().closeAll?.()
      const answers = []
      h.toggle = vi.fn(async opts => {
        const allowed = await opts.askOnlineConsent()
        answers.push(allowed)
        return allowed ? { ok: true, mode: 'online' } : { ok: false, code: 'consent-declined' }
      })
      h.start = vi.fn()
      await renderWorkout([plank()])
      await clickMic()
      expect(sheetsText(), how).toContain('Use online speech recognition?')
      expect(mic().getAttribute('aria-pressed')).toBe('false')
      expect(answers, how).toEqual([])
      if (how === 'not now') await clickButton('Not now')
      else if (how === 'backdrop') await act(async () => { document.querySelector('.mback')?.click(); await Promise.resolve() })
      else if (how === 'escape') await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); await Promise.resolve() })
      else if (how === 'popstate') await act(async () => { window.dispatchEvent(new PopStateEvent('popstate')); await Promise.resolve(); await Promise.resolve() })
      else if (how === 'closeSheet') await act(async () => { const id = useUI.getState().sheets.at(-1)?.id; if (id != null) useUI.getState().closeSheet(id); await Promise.resolve() })
      await act(async () => { await Promise.resolve(); await Promise.resolve() })
      expect(answers, how).toEqual([false])
      expect(mic().getAttribute('aria-pressed')).toBe('false')
      expect(work(), how).toBeNull()
      expect(h.start).not.toHaveBeenCalled()
      // next tap shows the notice again
      await clickMic()
      expect(sheetsText(), how).toContain('Use online speech recognition?')
      await clickButton('Not now')
    }

    // unmount while the notice is open resolves as Not now
    if (root) { act(() => root.unmount()); container.remove(); root = null; container = null }
    useUI.getState().closeAll?.()
    const answers = []
    h.toggle = vi.fn(async opts => {
      const allowed = await opts.askOnlineConsent()
      answers.push(allowed)
      return allowed ? { ok: true, mode: 'online' } : { ok: false, code: 'consent-declined' }
    })
    await renderWorkout([plank()])
    await clickMic()
    expect(sheetsText()).toContain('Use online speech recognition?')
    act(() => root.unmount())
    container.remove()
    root = null; container = null
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    expect(answers).toEqual([false])
    expect(work()).toBeNull()
  })

  it('allowing the notice starts online only after Allow, and persisted consent skips the notice', async () => {
    h.voice.onlineConsent = false
    let consentAsked = 0
    h.toggle = vi.fn(async opts => {
      consentAsked++
      if (!h.voice.onlineConsent) {
        const allowed = await opts.askOnlineConsent()
        if (!allowed) return { ok: false, code: 'consent-declined' }
        h.voice.onlineConsent = true
      }
      return { ok: true, mode: 'online' }
    })
    await renderWorkout([plank()])
    await clickMic()
    expect(sheetsText()).toContain('Use online speech recognition?')
    await clickButton('Allow')
    expect(h.toggle).toHaveBeenCalledTimes(1)
    expect(h.voice.onlineConsent).toBe(true)
    expect(mic().getAttribute('aria-pressed')).toBe('false') // still only plugin state shows listening
    await pushVoice({ listening: true, sessionActive: true })
    expect(mic().getAttribute('aria-pressed')).toBe('true')

    // persisted consent across reload/voice off-on skips the notice
    act(() => root.unmount())
    container.remove()
    useUI.setState({ sheets: [], timer: null, work: null })
    h.voice = { ...h.voice, enabled: true, onlineConsent: true, listening: false, sessionActive: false }
    await renderWorkout([plank()])
    await clickMic()
    expect(sheetsText()).not.toContain('Use online speech recognition?')
    expect(consentAsked).toBe(2)
  })

  it('permission-dialog pause / unmount / voice-off races never show false listening or start', async () => {
    let resolve
    h.toggle = vi.fn(() => new Promise(res => { resolve = res }))
    await renderWorkout([plank()])
    await act(async () => { mic().click(); await Promise.resolve() })
    await pushVoice({ pending: true })
    // App pauses while the permission dialog is up: no false state, stop called
    for (let i = 0; i < 10 && !h.appCbs.length; i++) await act(async () => { await Promise.resolve() })
    await act(async () => { h.appCbs.at(-1).cb({ isActive: false }); await Promise.resolve() })
    expect(h.stop).toHaveBeenCalled()
    expect(mic().getAttribute('aria-pressed')).toBe('false')
    await act(async () => { resolve({ ok: true, mode: 'on-device' }); await Promise.resolve() })
    expect(mic().getAttribute('aria-pressed')).toBe('false')
    expect(work()).toBeNull()
    await emitResult(['start'])
    expect(work()).toBeNull()
  })

  it('never stores, renders or logs transcripts or alternatives', async () => {
    const logs = []
    for (const m of ['log', 'info', 'warn', 'error', 'debug']) vi.spyOn(console, m).mockImplementation((...a) => logs.push([m, a]))
    await renderWorkout([plank()])
    await listen()
    await emitResult(['start now', 'START!', 'other'])
    expect(work()).toBeTruthy()
    const bodyText = document.body.textContent
    expect(bodyText).not.toContain('start now')
    expect(bodyText).not.toContain('START!')
    expect(JSON.stringify(useStore.getState().S)).not.toContain('start now')
    expect(JSON.stringify(useStore.getState().S)).not.toContain('START!')
    for (let i = 0; i < localStorage.length; i++) {
      const v = localStorage.getItem(localStorage.key(i)) || ''
      expect(v).not.toContain('start now')
      expect(v).not.toContain('START!')
    }
    expect(logs).toEqual([])
  })
})
