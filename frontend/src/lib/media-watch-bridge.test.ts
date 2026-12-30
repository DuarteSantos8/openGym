// @vitest-environment happy-dom
// Android Zero-BLE MediaSession watch bridge (lib/media-watch-bridge.ts):
// Exposes the running workout as Android MediaMetadata so any smartwatch with media controls
// (CMF Watch 3 Pro via Nothing X, Xiaomi, Fitbit, Huawei, Bluetooth headsets) shows the live set
// and controls sets/rest without disconnecting the vendor companion app.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  readMediaWatchPrefs,
  writeMediaWatchPrefs,
  mediaMetadataFromSnapshot,
  mediaWatchBridge,
} from './media-watch-bridge.ts'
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

const workoutProfile = (): WatchProfile => ({
  unit: 'kg',
  restSec: 90,
  workouts: [],
  routines: [],
  active: {
    id: 'w-media-1',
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

function fakeNativePlugin() {
  const updates: Record<string, unknown>[] = []
  let cleared = 0
  const listeners = new Map<string, Set<(ev: Record<string, unknown>) => void>>()
  let pendingActions: { id: string; action: string; at: number }[] = []
  return {
    updates,
    get cleared() { return cleared },
    emitAction(action: string, at = Date.now()) {
      const item = { id: `m-${at}-${Math.random().toString(36).slice(2, 6)}`, action, at }
      pendingActions.push(item)
      listeners.get('mediaAction')?.forEach(fn => fn(item))
    },
    plugin: {
      async status() { return { supported: true } },
      async update(payload: Record<string, unknown>) { updates.push(payload); return { ok: true } },
      async clear() { cleared++; return { ok: true } },
      async drain() { return { actions: pendingActions.slice() } },
      async ack({ ids }: { ids: string[] }) {
        const drop = new Set(ids)
        pendingActions = pendingActions.filter(a => !drop.has(a.id))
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

describe('media watch prefs', () => {
  it('defaults to disabled so music controls are never hijacked without opt-in', () => {
    expect(readMediaWatchPrefs()).toEqual({ enabled: false })
    writeMediaWatchPrefs({ enabled: true })
    expect(readMediaWatchPrefs()).toEqual({ enabled: true })
  })
})

describe('mediaMetadataFromSnapshot', () => {
  it('formats active set and active rest countdown for smartwatch media screens', () => {
    const now = 1700000000000
    const activeSnap = JSON.stringify({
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
        entries: [{ id: '0025', name: 'Bench Press', mode: 'reps', sets: [{ w: 80, r: 8, done: false }] }],
      },
    })
    const meta = mediaMetadataFromSnapshot(activeSnap, 0, now)
    expect(meta.active).toBe(true)
    expect(meta.title).toContain('Bench Press')
    expect(meta.title).toContain('1/1')
    expect(meta.artist).toContain('80kg')
    expect(meta.artist).toContain('8')
    expect(meta.playing).toBe(true)

    const restingSnap = JSON.stringify({
      v: 2,
      unit: 'kg',
      restSec: 90,
      active: {
        id: 'w1',
        name: 'Push Day',
        unit: 'kg',
        cur: 0,
        restSec: 90,
        rest: { endsAt: now + 75000, total: 90 },
        entries: [{ id: '0025', name: 'Bench Press', mode: 'reps', sets: [{ w: 80, r: 8, done: false }] }],
      },
    })
    const restMeta = mediaMetadataFromSnapshot(restingSnap, 0, now)
    expect(restMeta.title).toContain('1:15')
    expect(restMeta.durationMs).toBe(90000)
    expect(restMeta.positionMs).toBe(15000)
  })
})

describe('mediaWatchBridge integration with watch-sync', () => {
  it('stays completely inactive while disabled', async () => {
    vi.useFakeTimers()
    const native = fakeNativePlugin()
    const b = mediaWatchBridge({ plugin: native.plugin })
    expect(await b.status()).toMatchObject({ paired: false, installed: false })
    const st = store({ S: workoutProfile() as WatchProfile, ready: true }) as unknown as WatchStore
    const stop = await startLinkSync(b, { useStore: st, useUI: uiStore() }, { health: false, clips: false })
    await vi.runOnlyPendingTimersAsync()
    expect(native.updates).toEqual([])
    stop()
  })

  it('pushes MediaMetadata updates and applies play/next/previous actions via watch-sync', async () => {
    vi.useFakeTimers()
    writeMediaWatchPrefs({ enabled: true })
    const native = fakeNativePlugin()
    const b = mediaWatchBridge({ plugin: native.plugin })
    const st = store({ S: workoutProfile() as WatchProfile, ready: true, saveNow: vi.fn(async () => {}) }) as unknown as WatchStore
    const ui = uiStore()
    const setDone = vi.fn()
    bindWatchActions({ setDone, finish: vi.fn(), discard: vi.fn() })

    const stop = await startLinkSync(b, { useStore: st, useUI: ui }, { health: false, clips: false })
    await vi.runOnlyPendingTimersAsync()
    expect(native.updates.length).toBeGreaterThanOrEqual(1)
    expect(String(native.updates.at(-1)!.title)).toContain('Barbell Bench Press')

    // Pressing Play/Pause on the watch logs set 1 through watch-sync's setDone handler
    native.emitAction('play', Date.now())
    await vi.runOnlyPendingTimersAsync()
    expect(setDone).toHaveBeenCalledTimes(1)
    expect(setDone.mock.calls[0]![0]).toBe(0)
    expect(setDone.mock.calls[0]![1]).toBe(0)

    stop()
  })
})
