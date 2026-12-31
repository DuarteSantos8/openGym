// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMockBleHrPlugin } from './ble-hr-mock.js'
import { _setBleHrPluginForTest, _resetBleHrPlugin } from './ble-hr-plugin.js'
import {
  bleSessionPlan, sessionHrFromSamples, loadBleHrConfig, saveBleHrConfig,
  bleHrConnect, bleHrDisconnect, startBleHeartRate, isBleHrConfigured, _resetBleHrForTest,
} from './ble-hr.js'
import { liveHeartRate, _resetLiveHr } from './live-hr.js'
import { phoneSessionPlan } from './phone-workout.js'
import { mergeHeartRate } from './health-read.js'

const T0 = 1_800_000_000_000
const flush = () => new Promise(r => setTimeout(r, 0))

function makeStore (initial) {
  let state = { ready: true, tourSandbox: false, S: initial }
  const subs = new Set()
  return {
    getState: () => state,
    set (next) {
      const prev = state
      state = { ...state, ...next }
      for (const fn of subs) fn(state, prev)
    },
    subscribe (fn) { subs.add(fn); return () => subs.delete(fn) },
  }
}

function makeUI () {
  let state = { timer: null }
  const subs = new Set()
  return {
    getState: () => state,
    setTimer (timer) {
      const prev = state
      state = { ...state, timer }
      for (const fn of subs) fn(state, prev)
    },
    subscribe (fn) { subs.add(fn); return () => subs.delete(fn) },
  }
}

beforeEach(() => {
  _resetBleHrForTest()
  _resetBleHrPlugin()
  _resetLiveHr()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('bleSessionPlan & source priority', () => {
  const active = { id: 'w1', start: T0 - 5000, entries: [] }
  const plan = over => bleSessionPlan({ supported: true, enabled: true, hasDevice: true, S: { active }, ...over })

  it('runs only for live workouts when supported, enabled, paired, and not claimed by a watch', () => {
    expect(plan()).toEqual({ run: true, reason: 'start' })
    expect(plan({ running: true })).toEqual({ run: true, reason: 'run' })
    expect(plan({ supported: false }).reason).toBe('unsupported')
    expect(plan({ enabled: false }).reason).toBe('disabled')
    expect(plan({ hasDevice: false }).reason).toBe('no-device')
    expect(plan({ S: { active: null } }).reason).toBe('none')
    expect(plan({ S: { active: { ...active, backfill: { durationMin: 45 } } } }).reason).toBe('none')
    expect(plan({ tourSandbox: true }).reason).toBe('none')
    expect(plan({ watchClaimed: true })).toEqual({ run: false, reason: 'watch' })
  })

  it('PhoneWorkout yields to BLE HRM when bleActive is true', () => {
    const res = phoneSessionPlan({ supported: true, healthOn: true, S: { active }, now: T0, bleActive: true })
    expect(res).toEqual({ run: false, wait: 0, reason: 'ble' })
  })

  it('Apple Health post-workout read-back never overwrites a BLE session heart rate', () => {
    const w = {
      id: 'w1', d: '2026-12-31', name: 'Push', start: T0, end: T0 + 300_000, _ts: 5,
      hr: { avg: 136, max: 162, src: 'ble', n: 120 },
      entries: [{ id: '0025', target: { mode: 'reps' }, sets: [{ w: 80, r: 8, done: true, at: T0 + 60_000, hr: { avg: 140, max: 155 } }] }],
    }
    const S = { workouts: [w] }
    const ahSamples = Array.from({ length: 300 }, (_, i) => [T0 + i * 1000, 118])
    mergeHeartRate(S, 'w1', ahSamples, 'ah', 99)
    expect(S.workouts[0].hr).toEqual({ avg: 136, max: 162, src: 'ble', n: 120 })
    expect(S.workouts[0].entries[0].sets[0].hr).toEqual({ avg: 140, max: 155 })
  })
})

describe('sessionHrFromSamples', () => {
  it('computes rounded avg/max with src="ble" and requires at least 2 valid samples', () => {
    expect(sessionHrFromSamples([[T0 + 1000, 120]], T0, T0 + 10_000)).toBeNull()
    const samples = [[T0 - 1000, 90], [T0 + 1000, 120], [T0 + 2000, 140], [T0 + 3000, 160], [T0 + 50_000, 180]]
    expect(sessionHrFromSamples(samples, T0, T0 + 10_000)).toEqual({ avg: 140, max: 160, src: 'ble', n: 3 })
  })
})

describe('device-local config & end-to-end mock BLE workout flow', () => {
  it('persists chosen sensor locally without touching synced profile S', async () => {
    const mock = createMockBleHrPlugin()
    _setBleHrPluginForTest(mock, { mock: true })
    expect(isBleHrConfigured()).toBe(false)

    const res = await bleHrConnect({ id: 'mock-fitbit-charge-6', name: 'Fitbit Charge 6 (Mock)' })
    expect(res.ok).toBe(true)
    expect(isBleHrConfigured()).toBe(true)
    expect(await loadBleHrConfig()).toEqual({ enabled: true, device: { id: 'mock-fitbit-charge-6', name: 'Fitbit Charge 6 (Mock)' } })

    await bleHrDisconnect({ forget: true })
    expect(isBleHrConfigured()).toBe(false)
    expect(await loadBleHrConfig()).toEqual({ enabled: false, device: null })
  })

  it('discovers already-connected Fitbit mock, records live BPM + background gap, attributes sets/rests and session w.hr on finish', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(T0)
    const mock = createMockBleHrPlugin()
    _setBleHrPluginForTest(mock, { mock: true })

    // 1. Scan discovers OS-connected peripheral (Fitbit) and advertising strap (Polar)
    const discovered = []
    await mock.addListener('deviceFound', d => discovered.push(d))
    await mock.startScan({ includeConnected: true, timeoutMs: 5000 })
    await vi.advanceTimersByTimeAsync(700)
    expect(discovered.some(d => d.id === 'mock-fitbit-charge-6' && d.alreadyConnected === true)).toBe(true)
    expect(discovered.some(d => d.id === 'mock-polar-h10' && d.alreadyConnected === false)).toBe(true)

    // 2. Connect & save Fitbit sensor locally
    const connP = bleHrConnect({ id: 'mock-fitbit-charge-6', name: 'Fitbit Charge 6 (Mock)' })
    await vi.advanceTimersByTimeAsync(250)
    expect((await connP).ok).toBe(true)

    // 3. Start workout coordinator
    const workoutStart = Date.now()
    const store = makeStore({
      active: { id: 'w-ble-1', start: workoutStart, entries: [{ id: '0025', sets: [{ w: 80, r: 8 }, { w: 80, r: 8 }] }] },
      workouts: [],
    })
    const ui = makeUI()
    const appliedPatches = []
    const appliedSession = []
    const stop = await startBleHeartRate({
      useStore: store,
      useUI: ui,
      apply: patches => appliedPatches.push(...patches),
      applySessionHr: (wid, hr) => appliedSession.push({ wid, hr }),
      watch: { claimed: () => false, onClaim: () => () => {} },
    })

    // Let live beats arrive
    await vi.advanceTimersByTimeAsync(12_000)
    const live = liveHeartRate(Date.now())
    expect(live?.source).toBe('ble')
    expect(live?.device).toBe('Fitbit Charge 6 (Mock)')
    expect(live?.bpm).toBeGreaterThanOrEqual(45)

    // Tick set 0 and start rest timer
    const tick1 = Date.now()
    store.set({
      S: {
        ...store.getState().S,
        active: { id: 'w-ble-1', start: workoutStart, entries: [{ id: '0025', sets: [{ w: 80, r: 8, done: true, at: tick1 }, { w: 80, r: 8 }] }] },
      },
    })
    ui.setTimer({ forIdx: 0, forSet: 0, endsAt: tick1 + 20_000 })

    // Simulate a brief BLE drop + auto-reconnect and a 20s background gap
    expect(mock._simulateDrop(2000)).toBe(true)
    await vi.advanceTimersByTimeAsync(2500)
    expect((await mock.status()).state).toBe('connected')
    await vi.advanceTimersByTimeAsync(20_000)
    expect(mock._simulateBackgroundGap(15)).toBeGreaterThanOrEqual(0)

    // End rest timer and tick set 1
    ui.setTimer(null)
    await vi.advanceTimersByTimeAsync(10_000)
    const tick2 = Date.now()
    const finishedWorkout = {
      id: 'w-ble-1',
      start: workoutStart,
      end: tick2 + 10_000,
      entries: [{ id: '0025', sets: [{ w: 80, r: 8, done: true, at: tick1 }, { w: 80, r: 8, done: true, at: tick2 }] }],
    }
    // Finish workout: active becomes null and workout lands in S.workouts
    store.set({ S: { active: null, workouts: [finishedWorkout] } })
    await vi.advanceTimersByTimeAsync(100)

    // Per-set patches and session w.hr (src: 'ble') must be populated!
    expect(appliedPatches.some(p => p.where.setIdx === 0 && p.fields.hr?.avg > 0)).toBe(true)
    expect(appliedPatches.some(p => p.where.setIdx === 0 && p.fields.restHr?.avg > 0)).toBe(true)
    expect(appliedPatches.some(p => p.where.setIdx === 1 && p.fields.hr?.avg > 0)).toBe(true)
    expect(appliedSession).toHaveLength(1)
    expect(appliedSession[0].wid).toBe('w-ble-1')
    expect(appliedSession[0].hr.src).toBe('ble')
    expect(appliedSession[0].hr.n).toBeGreaterThanOrEqual(10)

    // Sensor disconnects cleanly after workout ends and clears live HR
    expect((await mock.status()).state).toBe('idle')
    expect(liveHeartRate(Date.now())).toBeNull()

    stop()
  })

  it('drops BLE recording immediately if an Apple Watch claims the workout', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(T0)
    const mock = createMockBleHrPlugin()
    _setBleHrPluginForTest(mock, { mock: true })
    await saveBleHrConfig({ enabled: true, device: { id: 'mock-polar-h10', name: 'Polar H10 (Mock)' } })
    const connP = mock.connect({ deviceId: 'mock-polar-h10', name: 'Polar H10 (Mock)' })
    await vi.advanceTimersByTimeAsync(250)
    await connP

    let claimed = false
    let claimCb = null
    const store = makeStore({ active: { id: 'w-watch', start: T0, entries: [] }, workouts: [] })
    const stop = await startBleHeartRate({
      useStore: store,
      useUI: makeUI(),
      apply: () => {},
      applySessionHr: () => {},
      watch: { claimed: () => claimed, onClaim: cb => { claimCb = cb; return () => {} } },
    })
    await vi.advanceTimersByTimeAsync(300)
    expect((await mock.status()).recordingWid).toBe('w-watch')

    claimed = true
    claimCb?.()
    await vi.advanceTimersByTimeAsync(100)
    expect((await mock.status()).recordingWid).toBeNull()
    stop()
  })
})
