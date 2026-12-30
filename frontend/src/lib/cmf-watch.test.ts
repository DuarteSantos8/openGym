// @vitest-environment happy-dom
// Native Android BLE integration for CMF Watch 3 Pro / Watch Pro 2 (lib/cmf-watch.ts).
// Bridges openGym's unified watch-sync Protocol 2 over CmfWatchBridgePlugin without cloud
// dependency, server requirement, or Google Play services.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  readCmfPrefs,
  writeCmfPrefs,
  renderCmfSurfaces,
  cmfWatchBridge,
} from './cmf-watch.ts'
import { startLinkSync, bindWatchActions, _resetWatchSync } from './watch-sync.ts'
import type { RestUI, WatchProfile, WatchStore } from '../types/watch.ts'

beforeEach(() => { localStorage.clear(); _resetWatchSync() })
afterEach(() => { _resetWatchSync(); vi.useRealTimers() })

function store<T>(initial: T) {
  let st = initial
  const subs = new Set<(s: T, prev: T) => void>()
  return {
    getState: () => st,
    setState: (patch: Partial<T>) => {
      const prev = st
      st = { ...st, ...patch }
      subs.forEach(fn => fn(st, prev))
    },
    subscribe: (fn: (s: T, prev: T) => void) => {
      subs.add(fn)
      return () => { subs.delete(fn) }
    },
  }
}

function uiStore(): RestUI {
  return store({
    timer: null,
    putRest: vi.fn(),
    stopRest: vi.fn(),
    skipRest: vi.fn(),
    alignRest: vi.fn(),
    addRest: vi.fn(),
  }) as unknown as RestUI
}

const sampleProfile = (): WatchProfile => ({
  unit: 'kg',
  restSec: 90,
  workouts: [],
  routines: [],
  active: {
    id: 'w-cmf-1',
    d: '2026-12-30',
    name: 'Push Day',
    start: Date.now() - 60e3,
    entries: [
      {
        id: '0025',
        topW: null,
        target: { sets: 2, reps: 8, weight: 80 },
        sets: [
          { w: 80, r: 8, done: false, sid: 's-1' },
          { w: 80, r: 8, done: false, sid: 's-2' },
        ],
      },
      {
        id: '0030',
        topW: null,
        target: { sets: 1, reps: 10, weight: 30 },
        sets: [{ w: 30, r: 10, done: false, sid: 's-3' }],
      },
    ],
  },
})

function fakeCmfPlugin(connected = true) {
  const pushes: Record<string, unknown>[] = []
  const notices: Record<string, unknown>[] = []
  let queue: Record<string, unknown>[] = []
  const listeners = new Map<string, Set<(ev: Record<string, unknown>) => void>>()
  return {
    pushes,
    notices,
    emit(ev: Record<string, unknown>) {
      queue.push(ev)
      listeners.get('cmfEvent')?.forEach(fn => fn(ev))
    },
    plugin: {
      async status() {
        return {
          supported: true,
          permission: 'granted',
          paired: connected,
          connected,
          address: connected ? 'AA:BB:CC:DD:EE:FF' : '',
          name: connected ? 'CMF Watch 3 Pro-1234' : '',
          authStored: connected,
        }
      },
      async requestPermissions() { return { granted: true } },
      async scan() { return { devices: [{ address: 'AA:BB:CC:DD:EE:FF', name: 'CMF Watch 3 Pro-1234', rssi: -55 }] } },
      async connect() { return { ok: true, paired: true } },
      async disconnect() { return { ok: true } },
      async unpair() { return { ok: true } },
      async pushSurfaces(payload: Record<string, unknown>) { pushes.push(payload); return { ok: true } },
      async notify(payload: Record<string, unknown>) { notices.push(payload); return { ok: true } },
      async drain() { return { events: queue.slice() } },
      async ack({ ids }: { ids: string[] }) {
        const drop = new Set(ids)
        queue = queue.filter(e => !drop.has(String(e.id)))
        return {}
      },
      addListener(name: string, fn: (ev: Record<string, unknown>) => void) {
        if (!listeners.has(name)) listeners.set(name, new Set())
        listeners.get(name)!.add(fn)
        return { remove: () => { listeners.get(name)?.delete(fn) } }
      },
    },
  }
}

describe('CMF native prefs and surface rendering', () => {
  it('stores CMF bridge opt-in and button override map', () => {
    expect(readCmfPrefs()).toEqual({ enabled: false, buttonMap: {} })
    writeCmfPrefs({ enabled: true, buttonMap: { 9: 'play' } })
    expect(readCmfPrefs()).toEqual({ enabled: true, buttonMap: { 9: 'play' } })
  })

  it('renders music HUD, contacts routine list (<=20), and weather ticker (<=32 bytes)', () => {
    const now = 1700000000000
    const snap = JSON.stringify({
      v: 2,
      unit: 'kg',
      restSec: 90,
      active: {
        id: 'w1',
        name: 'Push Day',
        unit: 'kg',
        cur: 0,
        restSec: 90,
        rest: null,
        entries: [
          { id: '0025', name: 'Bench Press', mode: 'reps', step: 2.5, sets: [{ w: 80, r: 8, done: false }, { w: 80, r: 8, done: false }] },
          { id: '0030', name: 'Incline DB', mode: 'reps', step: 2, sets: [{ w: 30, r: 10, done: false }] },
        ],
      },
    })
    const ui = renderCmfSurfaces(snap, { entryOffset: 0, weightDelta: 2.5, lastHr: 138, lastHrAt: now - 5000, now })
    expect(ui.line1).toContain('Bench Press')
    expect(ui.line1).toContain('1/2')
    expect(ui.line2).toContain('82.5kg')
    expect(ui.line2).toContain('138')
    expect(ui.menu).toHaveLength(2)
    expect(new TextEncoder().encode(ui.ticker).length).toBeLessThanOrEqual(32)
  })
})

describe('cmfWatchBridge end-to-end with watch-sync', () => {
  it('stays silent when disabled or disconnected', async () => {
    vi.useFakeTimers()
    const native = fakeCmfPlugin(true)
    const b = cmfWatchBridge({ plugin: native.plugin })
    expect(await b.status()).toMatchObject({ paired: false })
    const st = store({ S: sampleProfile(), ready: true }) as unknown as WatchStore
    const stop = await startLinkSync(b, { useStore: st, useUI: uiStore() }, { health: false, clips: false })
    await vi.runOnlyPendingTimersAsync()
    expect(native.pushes).toEqual([])
    stop()
  })

  it('pushes surfaces, adjusts weight on vol_up, attaches BLE HR, and logs setDone on play', async () => {
    vi.useFakeTimers()
    writeCmfPrefs({ enabled: true })
    const native = fakeCmfPlugin(true)
    const b = cmfWatchBridge({ plugin: native.plugin })
    const st = store({ S: sampleProfile(), ready: true, saveNow: vi.fn(async () => {}) }) as unknown as WatchStore
    const ui = uiStore()
    const setDone = vi.fn()
    bindWatchActions({ setDone, finish: vi.fn(), discard: vi.fn() })

    const stop = await startLinkSync(b, { useStore: st, useUI: ui }, { health: false, clips: false })
    await vi.runOnlyPendingTimersAsync()
    expect(native.pushes.length).toBeGreaterThanOrEqual(1)
    expect(String(native.pushes.at(-1)!.line1)).toContain('Barbell Bench Press')

    const now = Date.now()
    native.emit({ id: 'hr-1', kind: 'hr', bpm: 132, at: now })
    native.emit({ id: 'hr-2', kind: 'hr', bpm: 144, at: now + 1000 })
    native.emit({ id: 'btn-1', kind: 'button', action: 'vol_up', raw: 4, at: now + 2000 })
    native.emit({ id: 'btn-2', kind: 'button', action: 'play', raw: 0, at: now + 3000 })
    await vi.runOnlyPendingTimersAsync()

    expect(setDone).toHaveBeenCalledTimes(1)
    expect(setDone.mock.calls[0]![0]).toBe(0)
    expect(setDone.mock.calls[0]![1]).toBe(0)
    expect(setDone.mock.calls[0]![2]).toMatchObject({
      // Barbell Bench Press inherits openGym's 1.25 kg default barbell increment in the snapshot
      w: 81.25,
      r: 8,
      hr: { avg: 138, max: 144 },
    })
    stop()
  })
})
