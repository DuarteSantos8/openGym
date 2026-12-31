// @vitest-environment happy-dom
// Each watch has its own send switch and display settings. Turning one off must leave the others
// sending, including the Wear OS and Zepp links that share the native/relay plumbing.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mobile = vi.hoisted(() => ({ platform: 'android' }))
vi.mock('./mobile.js', async orig => ({ ...(await orig()), MOBILE: true, nativePlatform: async () => mobile.platform }))
vi.mock('./health-sync.js', () => ({ loadHealth: async () => ({ on: false }), onHealthChange: () => () => {} }))

import { startWatchSync, startLinkSync, _setWatchPluginForTest, _resetWatchSync } from './watch-sync.ts'
import { noteRoutinesSent, readRoutinesSent, writeWatchPrefs } from './watch-settings.js'

function store(initial) {
  let st = initial
  const subs = new Set()
  return {
    getState: () => st,
    setState: patch => { const prev = st; st = { ...st, ...patch }; subs.forEach(fn => fn(st, prev)) },
    subscribe: fn => { subs.add(fn); return () => subs.delete(fn) },
  }
}

function bridge(status = { paired: true, installed: true, garmin: true }) {
  return {
    status: vi.fn(async () => status),
    sendSnapshot: vi.fn(async () => ({ sent: true })),
    sendClips: vi.fn(async () => ({})),
    dropClips: vi.fn(async () => ({})),
    openOnWatch: vi.fn(async () => ({ ok: true })),
    drain: vi.fn(async () => ({ events: [] })),
    ack: vi.fn(async () => ({})),
    addListener: vi.fn(async () => ({ remove: () => {} })),
  }
}

const S0 = { unit: 'kg', restSec: 90, workouts: [], routines: [], active: null }
const active = { id: 'w-1', start: 1, cur: 0, entries: [{ id: '0025', sets: [{ w: 60, r: 8 }, { w: 60, r: 8 }] }] }
const ui = store({ timer: null })
const lastCall = b => b.sendSnapshot.mock.calls.at(-1)[0]

async function runNative(b, S) {
  _setWatchPluginForTest(b)
  const st = store({ S })
  _setWatchPluginForTest(b, () => st.getState())
  const stop = await startWatchSync({ useStore: st, useUI: ui })
  st.setState({ S: { ...S } })
  await vi.runAllTimersAsync()
  return stop
}

async function runRelay(b, S) {
  const st = store({ S })
  const stop = await startLinkSync(b, { useStore: st, useUI: ui }, { health: false, clips: false, watch: 'zepp' })
  st.setState({ S: { ...S } })
  await vi.runAllTimersAsync()
  return stop
}

beforeEach(() => { localStorage.clear(); _resetWatchSync(); noteRoutinesSent(null); mobile.platform = 'android'; vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('per-watch send switches', () => {
  it('Garmin off leaves Wear OS on, and Wear OS off leaves Garmin on', async () => {
    writeWatchPrefs({ enabled: false }, 'garmin')
    const b = bridge({ paired: true, installed: true, garmin: true, wear: { paired: true, installed: true } })
    const first = await runNative(b, { ...S0, active })
    expect(JSON.parse(lastCall(b).json).active.id).toBe('w-1')
    expect(JSON.parse(lastCall(b).garmin).active).toBe(null)
    first()

    localStorage.clear()
    _resetWatchSync()
    writeWatchPrefs({ enabled: false }, 'wear')
    const b2 = bridge({ paired: true, installed: true, garmin: true, wear: { paired: true, installed: true } })
    const second = await runNative(b2, { ...S0, active })
    expect(JSON.parse(lastCall(b2).json).active).toBe(null)
    expect(JSON.parse(lastCall(b2).garmin).active.id).toBe('w-1')
    second()
  })

  it('Garmin off leaves the Zepp relay on, and Zepp off leaves Garmin on', async () => {
    writeWatchPrefs({ enabled: false }, 'garmin')
    const b = bridge()
    const first = await runRelay(b, { ...S0, active })
    expect(JSON.parse(lastCall(b).json).active.id).toBe('w-1')
    first()

    localStorage.clear()
    _resetWatchSync()
    writeWatchPrefs({ enabled: false }, 'zepp')
    const b2 = bridge({ paired: true, installed: true, garmin: true, wear: { paired: true, installed: true } })
    const second = await runNative(b2, { ...S0, active })
    expect(JSON.parse(lastCall(b2).garmin).active.id).toBe('w-1')
    second()
  })

  it('a disabled Zepp relay does not clear the native watch\'s routine status', async () => {
    const S = {
      ...S0,
      week: {},
      dayPlan: {},
      routines: [{ id: 'r1', name: 'Push', ex: [{ id: '0025', target: { sets: 1, reps: 5 } }] }],
    }
    writeWatchPrefs({ enabled: false }, 'zepp')
    const native = bridge({ paired: true, installed: true, garmin: false })
    _setWatchPluginForTest(native)
    const st = store({ S, ready: true })
    _setWatchPluginForTest(native, () => st.getState())
    const nativeStop = await startWatchSync({ useStore: st, useUI: ui })
    const relay = bridge()
    const relayStop = await startLinkSync(relay, { useStore: st, useUI: ui }, { health: false, clips: false, watch: 'zepp' })
    st.setState({ S: { ...S, restSec: 120 } })
    await vi.runAllTimersAsync()
    const sent = readRoutinesSent()
    expect(sent).not.toBeNull()
    expect(sent.hash).toBe(JSON.parse(lastCall(native).json).routinesHash)
    nativeStop()
    relayStop()
  })
})

describe('per-watch open on watch', () => {
  it('opens only the watch whose own autoShow is on', async () => {
    writeWatchPrefs({ autoShow: false }, 'wear')
    writeWatchPrefs({ autoShow: true }, 'garmin')
    const b = bridge({ paired: true, installed: true, garmin: true, wear: { paired: true, installed: true } })
    const st = store({ S: S0 })
    _setWatchPluginForTest(b, () => st.getState())
    const stop = await startWatchSync({ useStore: st, useUI: ui })
    st.setState({ S: { ...S0, active: { ...active, start: Date.now() } } })
    await vi.runAllTimersAsync()
    expect(b.openOnWatch).toHaveBeenCalledTimes(1)
    expect(b.openOnWatch).toHaveBeenCalledWith({ type: 'strength_training', watch: 'garmin' })
    stop()
  })
})
