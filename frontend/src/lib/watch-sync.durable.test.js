// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  files: new Map(),
  failWrite: new Set(),
}))

vi.mock('./mobile.js', () => ({
  MOBILE: true,
  nativePlatform: async () => 'android',
  readJsonFileResult: async (name) => {
    if (!mocks.files.has(name)) return { status: 'missing', data: null }
    try {
      return { status: 'ok', data: JSON.parse(mocks.files.get(name)) }
    } catch (e) {
      return { status: 'error', data: null, error: e }
    }
  },
  writeJsonFile: async (name, data) => {
    if (mocks.failWrite.has(name)) return false
    mocks.files.set(name, JSON.stringify(data))
    return true
  },
}))

import {
  applyEventsAsync,
  bindWatchActions,
  bindWatchAppActions,
  drainWatchEvents,
  watchClaimed,
  _resetWatchSync,
  _setWatchPluginForTest,
} from './watch-sync.ts'

beforeEach(() => {
  localStorage.clear()
  mocks.files.clear()
  mocks.failWrite.clear()
  _resetWatchSync()
})

afterEach(() => {
  _resetWatchSync()
  vi.useRealTimers()
})

describe('watch-sync mobile durability and verified provenance', () => {
  it('confirms accepted finish via opengym-watch-finishes.json when localStorage refuses writes and authorizes delayed HR after restart', async () => {
    const T = 1_700_000_000_000
    const origSetItem = localStorage.setItem.bind(localStorage)
    const setItemSpy = vi.spyOn(localStorage, 'setItem').mockImplementation((k, v) => {
      if (k === 'gym_watch_accepted_finishes') throw new Error('quota exceeded')
      return origSetItem(k, v)
    })
    try {
      let S = {
        unit: 'kg',
        active: { id: 'w-file', start: T, entries: [{ id: '0025', sets: [{ done: true, at: T + 30e3 }] }] },
        workouts: [],
      }
      const finishSpy = vi.fn(() => {
        S = { ...S, active: null, workouts: [{ id: 'w-file', start: T, end: T + 60e3, entries: [] }] }
        return true
      })
      const workoutHr = vi.fn()
      const edit = fn => {
        const next = JSON.parse(JSON.stringify(S))
        const ok = !!fn(next)
        if (ok) S = next
        return ok
      }
      bindWatchAppActions({ start: vi.fn(), patchSet: vi.fn(), workoutHr, edit })
      bindWatchActions({ setDone: vi.fn(), finish: finishSpy })

      const finEv = { id: 'fin-file', type: 'finish', wid: 'w-file', at: T + 60e3 }
      expect(await applyEventsAsync([finEv], () => ({ S }), T + 60e3)).toEqual(['fin-file'])
      expect(finishSpy).toHaveBeenCalledTimes(1)
      expect(JSON.parse(mocks.files.get('opengym-watch-finishes.json')).accepted).toEqual([['fin-file', 'w-file']])

      // Restart: clear in-memory caches and localStorage, keeping only the durable decision file.
      // Also strip watchFinishIds from S to prove authorization comes from opengym-watch-finishes.json.
      _resetWatchSync()
      localStorage.clear()
      S = { unit: 'kg', active: null, workouts: [{ id: 'w-file', start: T, end: T + 60e3, entries: [] }] }
      const workoutHrLate = vi.fn()
      bindWatchAppActions({ start: vi.fn(), patchSet: vi.fn(), workoutHr: workoutHrLate, edit })
      const hrEv = { id: 'whr-file-late', type: 'workoutHr', _src: 'wear', wid: 'w-file', finishId: 'fin-file', at: T + 60e3, hr: { avg: 142, max: 162, n: 1 }, samples: [[T + 15e3, 142]] }
      expect(await applyEventsAsync([hrEv], () => ({ S }), T + 120e3)).toEqual(['whr-file-late'])
      expect(workoutHrLate).toHaveBeenCalledTimes(1)
    } finally {
      setItemSpy.mockRestore()
    }
  })

  it('keeps finish unacknowledged when both localStorage and opengym-watch-finishes.json fail even if edit updates RAM', async () => {
    const T = 1_700_000_000_000
    const origSetItem = localStorage.setItem.bind(localStorage)
    const setItemSpy = vi.spyOn(localStorage, 'setItem').mockImplementation((k, v) => {
      if (k === 'gym_watch_accepted_finishes') throw new Error('quota exceeded')
      return origSetItem(k, v)
    })
    mocks.failWrite.add('opengym-watch-finishes.json')
    try {
      let S = {
        unit: 'kg',
        active: { id: 'w-both-fail', start: T, entries: [{ id: '0025', sets: [{ done: true, at: T + 30e3 }] }] },
        workouts: [],
      }
      const finishSpy = vi.fn(() => {
        S = { ...S, active: null, workouts: [{ id: 'w-both-fail', start: T, end: T + 60e3, entries: [] }] }
        return true
      })
      const workoutHr = vi.fn()
      const edit = fn => {
        const next = JSON.parse(JSON.stringify(S))
        const ok = !!fn(next)
        if (ok) S = next
        return ok
      }
      bindWatchAppActions({ start: vi.fn(), patchSet: vi.fn(), workoutHr, edit })
      bindWatchActions({ setDone: vi.fn(), finish: finishSpy })

      const finEv = { id: 'fin-both', type: 'finish', wid: 'w-both-fail', at: T + 60e3 }
      const hrEv = { id: 'whr-both', type: 'workoutHr', _src: 'wear', wid: 'w-both-fail', finishId: 'fin-both', at: T + 60e3, samples: [[T + 10e3, 140]] }
      expect(await applyEventsAsync([hrEv, finEv], () => ({ S }), T + 60e3)).toEqual([])
      expect(finishSpy).toHaveBeenCalledTimes(1)
      expect(workoutHr).not.toHaveBeenCalled()
      expect(S.workouts[0].watchFinishIds).toEqual(['fin-both'])
    } finally {
      setItemSpy.mockRestore()
    }
  })

  it('requires verified wear provenance for workoutHr on mobile without claiming from untrusted sources', async () => {
    const T = 1_700_000_000_000
    const S = {
      unit: 'kg',
      active: null,
      workouts: [{ id: 'w-src', start: T, end: T + 60e3, entries: [] }],
    }
    const workoutHr = vi.fn()
    bindWatchAppActions({ start: vi.fn(), patchSet: vi.fn(), workoutHr })

    for (const badSrc of [undefined, 'garmin', 'zepp', 'watch', 'notification']) {
      const ev = {
        id: `whr-bad-${badSrc ?? 'none'}`,
        type: 'workoutHr',
        ...(badSrc !== undefined ? { _src: badSrc } : {}),
        wid: 'w-src',
        at: T + 60e3,
        hr: { avg: 150, max: 170, n: 1 },
        samples: [[T + 10e3, 150]],
      }
      expect(await applyEventsAsync([ev], () => ({ S }), T + 60e3)).toEqual([ev.id])
      expect(watchClaimed('w-src')).toBe(false)
      expect(workoutHr).not.toHaveBeenCalled()
    }

    // Verified Wear OS event succeeds for a phone-ended workout without finishId.
    const goodEv = {
      id: 'whr-good-wear',
      type: 'workoutHr',
      _src: 'wear',
      wid: 'w-src',
      at: T + 60e3,
      hr: { avg: 145, max: 165, n: 1 },
      samples: [[T + 10e3, 145]],
    }
    expect(await applyEventsAsync([goodEv], () => ({ S }), T + 60e3)).toEqual(['whr-good-wear'])
    expect(workoutHr).toHaveBeenCalledTimes(1)
    expect(workoutHr).toHaveBeenCalledWith(expect.objectContaining({ wid: 'w-src' }))
  })

  it('skips WatchBridge.ack when saveNow returns false', async () => {
    const T = 1_700_000_000_000
    const S = {
      unit: 'kg',
      active: null,
      workouts: [{ id: 'w-ack', start: T, end: T + 60e3, entries: [] }],
    }
    const ack = vi.fn(async () => {})
    const plugin = {
      status: async () => ({ paired: true, installed: true }),
      sendSnapshot: async () => ({ sent: true }),
      sendClips: async () => {},
      drain: async () => ({ events: [{ id: 'bw-ack', type: 'weighIn', w: 80, at: T + 60e3 }] }),
      ack,
      openOnWatch: async () => {},
      addListener: () => ({ remove: () => {} }),
    }
    const weighIn = vi.fn()
    _setWatchPluginForTest(plugin, () => ({ S, ready: true, saveNow: async () => false }))
    bindWatchAppActions({ start: vi.fn(), patchSet: vi.fn(), weighIn })

    await drainWatchEvents()
    expect(weighIn).toHaveBeenCalledTimes(1)
    expect(ack).not.toHaveBeenCalled()
  })
})
